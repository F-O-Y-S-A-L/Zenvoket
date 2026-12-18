import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import { ApiDomainError, NotFoundError } from '../../common/errors.js';
import { sanitizeEndpoint } from '../../common/http-helpers.js';
import { RealtimeBusService } from '../../common/realtime-bus.service.js';
import {
  resolveAndValidateDestination,
  sendPinnedWebhookRequest,
  SsrfBlockedError,
  validateWebhookUrlStatic,
} from '../../common/ssrf.js';
import type { EndpointDeliveryMode, UserDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type { CreateEndpointDto, TestConnectionDto, UpdateEndpointDto } from './dto/endpoints.dto.js';

const LOCAL_FORWARD_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function validateLocalForwardHint(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ApiDomainError(
      400,
      'ValidationError',
      'Local target URL must be a valid URL such as http://localhost:4000/webhooks'
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiDomainError(
      400,
      'ValidationError',
      'Local target URL must use http:// or https:// (for example http://localhost:4000/webhooks)'
    );
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!LOCAL_FORWARD_HOSTNAMES.has(hostname) && !hostname.endsWith('.localhost')) {
    throw new ApiDomainError(
      400,
      'ValidationError',
      'Local Agent target hint must point to localhost or 127.0.0.1. For remote servers, choose Production Endpoint or HTTPS Tunnel.'
    );
  }
  if (parsed.username || parsed.password) {
    throw new ApiDomainError(400, 'ValidationError', 'Embedded credentials are not allowed in target URLs');
  }
  return parsed.toString();
}

@Injectable()
export class EndpointsService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService
  ) {}

  async listEndpoints(workspaceId: string) {
    const endpoints = await this.db.listEndpoints(workspaceId);
    return { items: endpoints.map(sanitizeEndpoint) };
  }

  async createEndpoint(
    workspaceId: string,
    user: UserDoc,
    dto: CreateEndpointDto,
    correlationId: string
  ) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    const currentCount = await this.db.countEndpoints(workspaceId);
    if (ws && currentCount >= ws.quotas.maxEndpoints) {
      throw new ApiDomainError(403, 'QuotaExceeded', 'Maximum endpoint quota reached');
    }

    const deliveryMode: EndpointDeliveryMode = dto.deliveryMode
      ? dto.deliveryMode
      : dto.isBuiltInTestReceiver
        ? 'test_receiver'
        : 'production';

    let targetUrl = (dto.url || '').trim();
    let isBuiltInTestReceiver = false;
    let testReceiverToken: string | null = null;
    let rawLocalAgentToken: string | null = null;
    let localAgentTokenHash: string | null = null;
    let localAgentTokenPrefix: string | null = null;

    if (deliveryMode === 'test_receiver') {
      isBuiltInTestReceiver = true;
      testReceiverToken = `tr_${crypto.randomBytes(8).toString('hex')}`;
      targetUrl = `${this.config.appUrl.replace(/\/$/, '')}/api/v1/test-receiver/${testReceiverToken}`;
    } else if (deliveryMode === 'local_agent') {
      const hintSource = (dto.localTargetUrl || dto.url || 'http://127.0.0.1:4000/webhooks').trim();
      targetUrl = validateLocalForwardHint(hintSource);
      rawLocalAgentToken = `hra_${crypto.randomBytes(24).toString('base64url')}`;
      localAgentTokenHash = this.cryptoService.hashApiKey(rawLocalAgentToken);
      localAgentTokenPrefix = rawLocalAgentToken.slice(0, 12);
    } else {
      if (!targetUrl) {
        throw new ApiDomainError(
          400,
          'ValidationError',
          deliveryMode === 'local_tunnel'
            ? 'Public HTTPS tunnel URL is required (e.g., https://dev.trycloudflare.com/webhooks)'
            : 'Production HTTPS endpoint URL is required'
        );
      }
      try {
        validateWebhookUrlStatic(targetUrl, { allowHttp: false });
      } catch (err) {
        if (err instanceof SsrfBlockedError) {
          throw new ApiDomainError(400, 'SsrfBlockedError', err.message, {
            suggestion:
              'For local development, either use an HTTPS tunnel URL (ngrok, Cloudflare Tunnel) or switch to Local Agent mode so Zenvoket never makes SSRF-unsafe outbound calls.',
          });
        }
        throw err;
      }
    }

    const rawSigningSecret = this.cryptoService.generateSigningSecret();
    const encryptedSecret = this.cryptoService.encryptSigningSecret(rawSigningSecret);

    const endpoint = await this.db.createEndpoint({
      workspaceId,
      url: targetUrl,
      description: dto.description,
      status: 'enabled',
      deliveryMode,
      subscribedEventTypes: dto.subscribedEventTypes,
      metadata: dto.metadata,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      timeoutMs: dto.timeoutMs,
      maxConcurrency: dto.maxConcurrency,
      encryptedSecret,
      previousEncryptedSecret: null,
      secretRotatedAt: null,
      isBuiltInTestReceiver,
      testReceiverToken,
      localAgentTokenHash,
      localAgentTokenPrefix,
      localAgentLastSeenAt: null,
      lastSuccessfulDeliveryAt: null,
      lastFailedDeliveryAt: null,
    });

    if (testReceiverToken) {
      await this.db.upsertTestReceiverConfig({
        token: testReceiverToken,
        workspaceId,
        endpointId: endpoint.id,
        responseStatus: 200,
        delayMs: 25,
        responseBody: JSON.stringify({ received: true, source: 'zenvoket-test-receiver' }),
      });
    }

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.created',
      resourceType: 'endpoint',
      resourceId: endpoint.id,
      correlationId,
      metadata: {
        url: endpoint.url,
        deliveryMode,
        subscribedEventTypes: endpoint.subscribedEventTypes,
        isBuiltInTestReceiver: endpoint.isBuiltInTestReceiver,
      },
    });

    return {
      endpoint: sanitizeEndpoint(endpoint),
      signingSecret: rawSigningSecret,
      ...(rawLocalAgentToken ? { localAgentToken: rawLocalAgentToken } : {}),
    };
  }

  async testConnection(dto: TestConnectionDto) {
    const rawUrl = dto.url.trim();
    const start = Date.now();
    try {
      await resolveAndValidateDestination(rawUrl, { allowHttp: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'URL validation failed';
      const isSsrf = err instanceof SsrfBlockedError;
      return {
        ok: false,
        reachable: false,
        ssrfSafe: !isSsrf,
        statusCode: null,
        latencyMs: Date.now() - start,
        message,
        suggestion: isSsrf
          ? 'External destinations must use HTTPS and resolve to public IP addresses. Use HTTPS Tunnel or Zenvoket Local Agent for localhost receivers.'
          : 'Check the hostname and DNS configuration, then retry.',
      };
    }

    const pingPayload = JSON.stringify({
      type: 'zenvoket.connection_test',
      sentAt: new Date().toISOString(),
    });

    try {
      const res = await sendPinnedWebhookRequest({
        url: rawUrl,
        body: pingPayload,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Zenvoket-ConnectionTest/1.0',
          'X-Zenvoket-Event-Type': 'zenvoket.connection_test',
        },
        timeoutMs: dto.timeoutMs,
        allowHttp: false,
      });
      const healthy = res.statusCode >= 200 && res.statusCode < 300;
      return {
        ok: healthy,
        reachable: true,
        ssrfSafe: true,
        statusCode: res.statusCode,
        latencyMs: res.durationMs,
        responsePreview: res.bodyPreview.slice(0, 500),
        message: healthy
          ? `Connected successfully (HTTP ${res.statusCode} in ${res.durationMs}ms)`
          : `Endpoint responded with HTTP ${res.statusCode}`,
        suggestion: healthy
          ? null
          : res.statusCode === 401 || res.statusCode === 403
            ? 'Your receiver rejected the unsigned preflight probe with 401/403 (normal if it checks X-Zenvoket-Signature). You can save the endpoint and verify using Send Test Webhook.'
            : res.statusCode === 404
              ? 'Check that your webhook route path exists and accepts POST requests.'
              : 'Verify your receiver returns a 2xx status code for POST webhook requests.',
      };
    } catch (err) {
      const isSsrf = err instanceof SsrfBlockedError;
      return {
        ok: false,
        reachable: false,
        ssrfSafe: !isSsrf,
        statusCode: null,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Connection failed',
        suggestion: isSsrf
          ? 'Redirect or target address violated SSRF safety policy.'
          : 'Ensure the destination server is online, listens on HTTPS (TLS valid), and responds within the timeout.',
      };
    }
  }

  async getEndpointDetails(workspaceId: string, endpointId: string) {
    const endpoint = await this.db.findEndpointById(workspaceId, endpointId);
    if (!endpoint) {
      throw new NotFoundError('Endpoint not found');
    }
    const deliveries = await this.db.listDeliveries({
      workspaceId,
      endpointId: endpoint.id,
      limit: 50,
    });
    return { endpoint: sanitizeEndpoint(endpoint), deliveries: deliveries.items };
  }

  async updateEndpoint(
    workspaceId: string,
    user: UserDoc,
    endpointId: string,
    dto: UpdateEndpointDto,
    correlationId: string
  ) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError('Endpoint not found');
    }

    const mode: EndpointDeliveryMode =
      existing.deliveryMode || (existing.isBuiltInTestReceiver ? 'test_receiver' : 'production');

    const patch: Partial<Parameters<DatabaseService['updateEndpoint']>[2]> = {
      description: dto.description,
      status: dto.status,
      subscribedEventTypes: dto.subscribedEventTypes,
      metadata: dto.metadata,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      timeoutMs: dto.timeoutMs,
      maxConcurrency: dto.maxConcurrency,
    };

    if (mode === 'local_agent' && (dto.localTargetUrl || dto.url)) {
      patch.url = validateLocalForwardHint((dto.localTargetUrl || dto.url)!);
    } else if (dto.url && !existing.isBuiltInTestReceiver) {
      validateWebhookUrlStatic(dto.url, { allowHttp: false });
      patch.url = dto.url.trim();
    }

    const cleanedPatch = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined)
    );

    const updated = await this.db.updateEndpoint(workspaceId, existing.id, cleanedPatch);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.updated',
      resourceType: 'endpoint',
      resourceId: updated.id,
      correlationId,
      metadata: { updatedFields: Object.keys(cleanedPatch) },
    });
    return { endpoint: sanitizeEndpoint(updated) };
  }

  async deleteEndpoint(workspaceId: string, user: UserDoc, endpointId: string, correlationId: string) {
    await this.db.deleteEndpoint(workspaceId, endpointId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.deleted',
      resourceType: 'endpoint',
      resourceId: endpointId,
      correlationId,
      metadata: {},
    });
    return { ok: true };
  }

  async rotateSecret(workspaceId: string, user: UserDoc, endpointId: string, correlationId: string) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError('Endpoint not found');
    }
    const newSecret = this.cryptoService.generateSigningSecret();
    const newEncrypted = this.cryptoService.encryptSigningSecret(
      newSecret,
      this.config.signingKeyVersion
    );
    const updated = await this.db.updateEndpoint(workspaceId, existing.id, {
      previousEncryptedSecret: existing.encryptedSecret,
      encryptedSecret: newEncrypted,
      secretRotatedAt: new Date().toISOString(),
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.secret_rotated',
      resourceType: 'endpoint',
      resourceId: existing.id,
      correlationId,
      metadata: { keyVersion: newEncrypted.keyVersion },
    });
    return { endpoint: sanitizeEndpoint(updated), signingSecret: newSecret };
  }

  async rotateAgentToken(workspaceId: string, user: UserDoc, endpointId: string, correlationId: string) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError('Endpoint not found');
    }
    const mode = existing.deliveryMode || (existing.isBuiltInTestReceiver ? 'test_receiver' : 'production');
    if (mode !== 'local_agent') {
      throw new ApiDomainError(
        400,
        'InvalidState',
        'Agent tokens are only supported on Local Agent endpoints'
      );
    }

    const rawToken = `hra_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = this.cryptoService.hashApiKey(rawToken);
    const tokenPrefix = rawToken.slice(0, 12);

    const updated = await this.db.updateEndpoint(workspaceId, existing.id, {
      localAgentTokenHash: tokenHash,
      localAgentTokenPrefix: tokenPrefix,
      localAgentLastSeenAt: null,
    });

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.agent_token_rotated',
      resourceType: 'endpoint',
      resourceId: existing.id,
      correlationId,
      metadata: { tokenPrefix },
    });

    return {
      endpoint: sanitizeEndpoint(updated),
      localAgentToken: rawToken,
    };
  }

  async sendTestPing(workspaceId: string, user: UserDoc, endpointId: string) {
    const endpoint = await this.db.findEndpointById(workspaceId, endpointId);
    if (!endpoint) {
      throw new NotFoundError('Endpoint not found');
    }
    if (endpoint.status !== 'enabled') {
      throw new ApiDomainError(
        400,
        'InvalidState',
        'Endpoint must be enabled before sending a test webhook'
      );
    }
    const sampleType =
      endpoint.subscribedEventTypes.find((t) => t !== '*' && !t.endsWith('.*')) ||
      'zenvoket.test.ping';
    const testData = {
      ping: true,
      endpointId: endpoint.id,
      triggeredBy: user.email,
      sentAt: new Date().toISOString(),
    };
    const ingested = await this.db.ingestEventAtomic({
      workspaceId,
      type: sampleType,
      data: testData,
      metadata: { source: 'endpoint_test_button', targetEndpointId: endpoint.id },
      payloadSizeBytes: Buffer.byteLength(JSON.stringify(testData), 'utf8'),
      maxAttempts: this.config.maxAttempts,
    });

    const now = new Date().toISOString();
    this.realtimeBus.publish({
      kind: 'event.created',
      workspaceId,
      event: ingested.event,
      deliveries: ingested.deliveries,
      timestamp: now,
    });
    for (const del of ingested.deliveries) {
      this.realtimeBus.publish({
        kind: 'delivery.updated',
        workspaceId,
        delivery: del,
        timestamp: now,
      });
    }

    this.deliveryEngine.triggerOutboxSoon();
    return {
      event: ingested.event,
      scheduledDeliveries: ingested.deliveries.length,
      deliveries: ingested.deliveries,
    };
  }
}
