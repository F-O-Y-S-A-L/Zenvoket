import { Inject, Injectable, Optional } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import { ApiDomainError, ConflictError, NotFoundError } from '../../common/errors.js';
import { RealtimeBusService } from '../../common/realtime-bus.service.js';
import type { EndpointDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { computeBackoffMs, redactHeaders } from '../../infrastructure/queues/delivery-engine.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { LocalAgentAckDto } from './dto/local-agent.dto.js';

@Injectable()
export class LocalAgentService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService
  ) {}

  async authenticateAgentToken(authHeader: string | undefined): Promise<EndpointDoc> {
    if (!authHeader?.startsWith('Bearer ')) {
      throw new ApiDomainError(
        401,
        'Unauthorized',
        'Bearer local agent token (hra_...) is required'
      );
    }
    const rawToken = authHeader.slice(7).trim();
    if (!rawToken.startsWith('hra_')) {
      throw new ApiDomainError(
        401,
        'Unauthorized',
        'Invalid local agent token format (expected hra_...)'
      );
    }
    const tokenHash = this.cryptoService.hashApiKey(rawToken);
    const endpoint = await this.db.findEndpointByLocalAgentTokenHash(tokenHash);
    if (!endpoint) {
      throw new ApiDomainError(401, 'Unauthorized', 'Invalid or rotated local agent token');
    }
    if (endpoint.status !== 'enabled') {
      throw new ApiDomainError(403, 'EndpointDisabled', 'Endpoint is currently disabled');
    }
    return endpoint;
  }

  async recordHeartbeat(endpoint: EndpointDoc): Promise<{ ok: true; endpointId: string; lastSeenAt: string }> {
    const now = new Date().toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now,
    });
    return {
      ok: true,
      endpointId: endpoint.id,
      lastSeenAt: now,
    };
  }

  async pollDeliveries(endpoint: EndpointDoc, limit = 5) {
    const now = new Date().toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now,
    });

    // Proactively recover any expired local-agent leases for this endpoint before polling
    const expiredForEndpoint = await this.db.findExpiredLocalAgentProcessingDeliveries(
      now,
      endpoint.id
    );
    for (const staleDel of expiredForEndpoint) {
      const recovered = await this.db.recoverExpiredLocalAgentDelivery(staleDel);
      if (recovered) {
        this.realtimeBus.publish({
          kind: 'delivery.updated',
          workspaceId: endpoint.workspaceId,
          delivery: recovered,
          timestamp: now,
        });
        const updatedEvent = await this.db.updateEventStatus(endpoint.workspaceId, staleDel.eventId);
        if (updatedEvent) {
          this.realtimeBus.publish({
            kind: 'event.updated',
            workspaceId: endpoint.workspaceId,
            event: updatedEvent,
            timestamp: now,
          });
        }
      }
    }

    const claimed = await this.db.claimNextLocalAgentDeliveries(endpoint.id, endpoint.workspaceId, limit);
    if (claimed.length === 0) {
      return {
        endpointId: endpoint.id,
        lastSeenAt: now,
        deliveries: [],
      };
    }

    const primarySecret = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
    const previousSecret = endpoint.previousEncryptedSecret
      ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret)
      : null;

    const payloads = [];
    for (const delivery of claimed) {
      const event = await this.db.findEventById(endpoint.workspaceId, delivery.eventId);
      if (!event) {
        await this.db.updateDelivery(delivery.id, {
          status: 'dlq',
          completedAt: now,
          lastError: 'Missing event reference',
          dlqReason: 'Missing event reference',
          dlqEnteredAt: now,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
        });
        continue;
      }

      const rawBody = JSON.stringify({
        id: event.id,
        type: event.type,
        createdAt: event.createdAt,
        data: event.data,
        metadata: event.metadata,
      });
      const timestampSec = Math.floor(Date.now() / 1000);
      const signature = this.cryptoService.signWebhookPayload({
        secret: primarySecret,
        previousSecret,
        timestamp: timestampSec,
        eventId: event.id,
        eventType: event.type,
        rawBody,
      });

      this.realtimeBus.publish({
        kind: 'delivery.updated',
        workspaceId: endpoint.workspaceId,
        delivery,
        timestamp: now,
      });

      payloads.push({
        deliveryId: delivery.id,
        eventId: event.id,
        eventType: event.type,
        attemptNumber: delivery.attemptCount,
        leaseToken: delivery.leaseToken ?? undefined,
        leaseOwner: delivery.leaseOwner ?? undefined,
        maxAttempts: delivery.maxAttempts,
        timeoutMs: endpoint.timeoutMs,
        targetHint: endpoint.url,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Zenvoket-LocalAgent/1.0',
          'X-Zenvoket-Event-Id': event.id,
          'X-Zenvoket-Event-Type': event.type,
          'X-Zenvoket-Timestamp': String(timestampSec),
          'X-Zenvoket-Signature': signature,
          'X-Zenvoket-Delivery-Id': delivery.id,
        },
        rawBody,
      });
    }

    return {
      endpointId: endpoint.id,
      lastSeenAt: now,
      deliveries: payloads,
    };
  }

  async acknowledgeDelivery(endpoint: EndpointDoc, dto: LocalAgentAckDto) {
    const now = new Date().toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now,
    });

    const delivery = await this.db.findDeliveryById(endpoint.workspaceId, dto.deliveryId);
    if (!delivery || delivery.endpointId !== endpoint.id) {
      throw new NotFoundError('Delivery not found for this local agent endpoint');
    }
    if (delivery.status !== 'processing') {
      throw new ConflictError(
        `Delivery "${delivery.id}" is in status "${delivery.status}" and is not awaiting agent acknowledgment`
      );
    }
    if (!delivery.leaseOwner?.startsWith('local-agent')) {
      throw new ConflictError('Delivery is not currently leased by a local agent');
    }
    if (delivery.leaseExpiresAt && delivery.leaseExpiresAt < now) {
      throw new ConflictError('Local agent lease has expired');
    }
    if (dto.leaseToken !== undefined && delivery.leaseToken !== dto.leaseToken) {
      throw new ConflictError('Stale or mismatched local agent lease token');
    }
    if (dto.attemptNumber !== undefined && dto.attemptNumber !== delivery.attemptCount) {
      throw new ConflictError(
        `Stale attemptNumber ${dto.attemptNumber}; active attempt is ${delivery.attemptCount}`
      );
    }

    const attemptNumber = dto.attemptNumber ?? delivery.attemptCount;
    const reqTs = dto.requestTimestamp || delivery.lastAttemptAt || now;
    const httpStatus = dto.httpStatus ?? null;
    const isSuccess =
      httpStatus !== null && httpStatus >= 200 && httpStatus < 300 && !dto.errorMessage;
    const safeHeaders = dto.responseHeadersPreview
      ? redactHeaders(dto.responseHeadersPreview)
      : null;

    if (isSuccess) {
      const wasFailing =
        endpoint.circuitBreaker.consecutiveFailures > 0 ||
        endpoint.circuitBreaker.state !== 'closed' ||
        Boolean(
          endpoint.lastFailedDeliveryAt &&
            (!endpoint.lastSuccessfulDeliveryAt ||
              endpoint.lastFailedDeliveryAt > endpoint.lastSuccessfulDeliveryAt)
        );
      const previousFailures = endpoint.circuitBreaker.consecutiveFailures;
      const previousFailedAt = endpoint.lastFailedDeliveryAt ?? null;
      const isDlqRecovered =
        (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === 'replaying';

      const ackRes = await this.db.completeLocalAgentAckAtomic({
        workspaceId: delivery.workspaceId,
        endpointId: endpoint.id,
        deliveryId: delivery.id,
        expectedAttemptNumber: attemptNumber,
        expectedLeaseToken: dto.leaseToken,
        deliveryPatch: {
          status: 'succeeded',
          completedAt: now,
          lastHttpStatus: httpStatus,
          lastError: null,
          nextAttemptAt: null,
          ...(isDlqRecovered ? { dlqRecoveryStatus: 'recovered', dlqRecoveredAt: now } : {}),
        },
        attemptInput: {
          workspaceId: delivery.workspaceId,
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          endpointId: delivery.endpointId,
          attemptNumber,
          requestTimestamp: reqTs,
          responseTimestamp: now,
          httpStatus,
          responseBodyPreview: dto.responseBodyPreview ?? null,
          responseHeadersPreview: safeHeaders,
          durationMs: dto.durationMs,
          errorMessage: null,
          success: true,
          willRetry: false,
          nextRetryAt: null,
        },
        endpointPatch: {
          lastSuccessfulDeliveryAt: now,
          circuitBreaker: {
            state: 'closed',
            consecutiveFailures: 0,
            openedAt: null,
            nextAttemptAt: null,
          },
        },
      });
      if (!ackRes.ok) {
        throw new ConflictError(ackRes.reason);
      }

      const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
      this.realtimeBus.publish({
        kind: 'delivery.updated',
        workspaceId: delivery.workspaceId,
        delivery: ackRes.delivery,
        timestamp: now,
      });
      if (updatedEvent) {
        this.realtimeBus.publish({
          kind: 'event.updated',
          workspaceId: delivery.workspaceId,
          event: updatedEvent,
          timestamp: now,
        });
      }
      if (wasFailing) {
        void this.notifications?.handleEndpointRecovered({
          workspaceId: delivery.workspaceId,
          endpoint: ackRes.endpoint,
          delivery: ackRes.delivery,
          httpStatus: httpStatus!,
          previousConsecutiveFailures: previousFailures,
          lastFailedAt: previousFailedAt,
        });
      }
      return { ok: true, status: 'succeeded' };
    }

    const finalError =
      dto.errorMessage ||
      (httpStatus ? `Local receiver returned HTTP ${httpStatus}` : 'Local delivery failed');
    const nonRetryable =
      httpStatus !== null && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429 && httpStatus !== 408;
    const canRetry = !nonRetryable && attemptNumber < delivery.maxAttempts;
    const baseMs = process.env.NODE_ENV === 'test' ? 60 : 1200;
    const nextDelayMs = canRetry ? computeBackoffMs(attemptNumber, baseMs) : undefined;
    const nextRetryAt =
      canRetry && nextDelayMs !== undefined ? new Date(Date.now() + nextDelayMs).toISOString() : null;

    const isReFailed =
      (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === 'replaying';

    const newFailures = endpoint.circuitBreaker.consecutiveFailures + 1;
    const ackRes = await this.db.completeLocalAgentAckAtomic({
      workspaceId: delivery.workspaceId,
      endpointId: endpoint.id,
      deliveryId: delivery.id,
      expectedAttemptNumber: attemptNumber,
      expectedLeaseToken: dto.leaseToken,
      deliveryPatch: canRetry
        ? {
            status: 'retrying',
            attemptCount: attemptNumber,
            nextAttemptAt: nextRetryAt,
            lastHttpStatus: httpStatus,
            lastError: finalError,
          }
        : {
            status: 'dlq',
            attemptCount: attemptNumber,
            completedAt: now,
            nextAttemptAt: null,
            lastHttpStatus: httpStatus,
            lastError: finalError,
            dlqReason: finalError,
            dlqEnteredAt: now,
            dlqRecoveryStatus: isReFailed ? 're_failed' : 'in_dlq',
          },
      attemptInput: {
        workspaceId: delivery.workspaceId,
        deliveryId: delivery.id,
        eventId: delivery.eventId,
        endpointId: delivery.endpointId,
        attemptNumber,
        requestTimestamp: reqTs,
        responseTimestamp: now,
        httpStatus,
        responseBodyPreview: dto.responseBodyPreview ?? null,
        responseHeadersPreview: safeHeaders,
        durationMs: dto.durationMs,
        errorMessage: finalError,
        success: false,
        willRetry: canRetry,
        nextRetryAt,
      },
      endpointPatch: {
        lastFailedDeliveryAt: now,
        circuitBreaker: {
          ...endpoint.circuitBreaker,
          consecutiveFailures: newFailures,
        },
      },
    });

    if (!ackRes.ok) {
      throw new ConflictError(ackRes.reason);
    }

    const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
    this.realtimeBus.publish({
      kind: 'delivery.updated',
      workspaceId: delivery.workspaceId,
      delivery: ackRes.delivery,
      timestamp: now,
    });
    if (canRetry) {
      void this.notifications?.handleDeliveryAttemptFailed({
        workspaceId: delivery.workspaceId,
        endpoint: ackRes.endpoint,
        delivery: ackRes.delivery,
        attemptNumber,
        consecutiveFailures: newFailures,
        errorMessage: finalError,
        httpStatus,
      });
    } else {
      void this.notifications?.handleDeliveryExhausted({
        workspaceId: delivery.workspaceId,
        endpoint: ackRes.endpoint,
        delivery: ackRes.delivery,
        consecutiveFailures: newFailures,
        reason: finalError,
        httpStatus,
      });
    }
    if (updatedEvent) {
      this.realtimeBus.publish({
        kind: 'event.updated',
        workspaceId: delivery.workspaceId,
        event: updatedEvent,
        timestamp: now,
      });
    }

    return { ok: true, status: canRetry ? 'retrying' : 'dlq', nextRetryAt };
  }

  getAgentCliScript(): string {
    const apiBase = `${this.config.appUrl.replace(/\/$/, '')}/api/v1`;
    return `#!/usr/bin/env node
// Zenvoket Local Development Agent (Pull-based localhost bridge - SSRF-safe)
// Usage: node local-agent.mjs --token hra_... --target http://localhost:4000/webhooks [--api ${apiBase}]
import { argv, exit } from 'node:process';

function readArg(name, fallback) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return fallback;
}

const token = readArg('--token', process.env.Zenvoket_AGENT_TOKEN || '');
const targetUrl = readArg('--target', process.env.Zenvoket_LOCAL_TARGET || 'http://127.0.0.1:4000/webhooks');
const apiBase = readArg('--api', process.env.Zenvoket_API_URL || '${apiBase}').replace(/\\/+$/, '');

if (!token) {
  console.error('Missing --token hra_... (or Zenvoket_AGENT_TOKEN)');
  exit(1);
}

console.log(\`[Zenvoket Agent] Polling \${apiBase}/local-agent/poll -> forwarding to \${targetUrl}\`);

async function pollLoop() {
  while (true) {
    try {
      const pollRes = await fetch(\`\${apiBase}/local-agent/poll\`, {
        method: 'POST',
        headers: {
          Authorization: \`Bearer \${token}\`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ limit: 5 }),
      });

      if (!pollRes.ok) {
        const text = await pollRes.text();
        console.error(\`[Zenvoket Agent] Poll error \${pollRes.status}: \${text}\`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }

      const { deliveries } = await pollRes.json();
      for (const item of deliveries || []) {
        const reqTs = new Date().toISOString();
        const start = Date.now();
        let httpStatus = null;
        let responseBodyPreview = null;
        let responseHeadersPreview = null;
        let errorMessage = null;

        try {
          const forwardRes = await fetch(targetUrl, {
            method: 'POST',
            headers: item.headers,
            body: item.rawBody,
            signal: AbortSignal.timeout(item.timeoutMs || 5000),
          });
          httpStatus = forwardRes.status;
          responseBodyPreview = (await forwardRes.text()).slice(0, 4096);
          responseHeadersPreview = Object.fromEntries(forwardRes.headers.entries());
          console.log(\`[Zenvoket Agent] Delivered \${item.eventType} (\${item.deliveryId}) -> HTTP \${httpStatus}\`);
        } catch (err) {
          errorMessage = err instanceof Error ? err.message : String(err);
          console.error(\`[Zenvoket Agent] Local forward error (\${item.deliveryId}): \${errorMessage}\`);
        }

        await fetch(\`\${apiBase}/local-agent/ack\`, {
          method: 'POST',
          headers: {
            Authorization: \`Bearer \${token}\`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            deliveryId: item.deliveryId,
            attemptNumber: item.attemptNumber,
            leaseToken: item.leaseToken,
            requestTimestamp: reqTs,
            httpStatus,
            durationMs: Date.now() - start,
            responseBodyPreview,
            responseHeadersPreview,
            errorMessage,
          }),
        }).catch((ackErr) => {
          console.error('[Zenvoket Agent] Ack failed:', ackErr);
        });
      }
    } catch (err) {
      console.error('[Zenvoket Agent] Connection error:', err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

void pollLoop();
`;
  }
}
