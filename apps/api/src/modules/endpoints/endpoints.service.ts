import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import { ApiDomainError, NotFoundError } from '../../common/errors.js';
import { sanitizeEndpoint } from '../../common/http-helpers.js';
import { validateWebhookUrlStatic } from '../../common/ssrf.js';
import type { UserDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type { CreateEndpointDto, UpdateEndpointDto } from './dto/endpoints.dto.js';

@Injectable()
export class EndpointsService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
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

    let targetUrl = dto.url || '';
    let testReceiverToken: string | null = null;
    if (dto.isBuiltInTestReceiver) {
      testReceiverToken = `tr_${crypto.randomBytes(8).toString('hex')}`;
      targetUrl = `${this.config.appUrl.replace(/\/$/, '')}/api/v1/test-receiver/${testReceiverToken}`;
    } else {
      if (!targetUrl) {
        throw new ApiDomainError(400, 'ValidationError', 'Endpoint URL is required');
      }
      validateWebhookUrlStatic(targetUrl, { allowHttp: this.config.allowHttpWebhooks });
    }

    const rawSigningSecret = this.cryptoService.generateSigningSecret();
    const encryptedSecret = this.cryptoService.encryptSigningSecret(rawSigningSecret);

    const endpoint = await this.db.createEndpoint({
      workspaceId,
      url: targetUrl,
      description: dto.description,
      status: 'enabled',
      subscribedEventTypes: dto.subscribedEventTypes,
      metadata: dto.metadata,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      timeoutMs: dto.timeoutMs,
      maxConcurrency: dto.maxConcurrency,
      encryptedSecret,
      previousEncryptedSecret: null,
      secretRotatedAt: null,
      isBuiltInTestReceiver: dto.isBuiltInTestReceiver,
      testReceiverToken,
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
        subscribedEventTypes: endpoint.subscribedEventTypes,
        isBuiltInTestReceiver: endpoint.isBuiltInTestReceiver,
      },
    });

    return {
      endpoint: sanitizeEndpoint(endpoint),
      signingSecret: rawSigningSecret,
    };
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
    if (dto.url && !existing.isBuiltInTestReceiver) {
      validateWebhookUrlStatic(dto.url, { allowHttp: this.config.allowHttpWebhooks });
    }
    const updated = await this.db.updateEndpoint(workspaceId, existing.id, dto);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'endpoint.updated',
      resourceType: 'endpoint',
      resourceId: updated.id,
      correlationId,
      metadata: { updatedFields: Object.keys(dto) },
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
    this.deliveryEngine.triggerOutboxSoon();
    return {
      event: ingested.event,
      scheduledDeliveries: ingested.deliveries.length,
      deliveries: ingested.deliveries,
    };
  }
}
