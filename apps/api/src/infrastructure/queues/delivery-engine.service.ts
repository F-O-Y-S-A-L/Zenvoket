import crypto from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import Redis from 'ioredis';
import { CryptoService, verifyWebhookSignature } from '../../common/crypto.service.js';
import { sendPinnedWebhookRequest, SsrfBlockedError } from '../../common/ssrf.js';
import type { DeliveryDoc, EndpointDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../database/database.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';

interface DeliveryJobPayload {
  deliveryId: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
}

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
]);

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      safe[key] = '[REDACTED]';
    } else {
      safe[key] = String(val).slice(0, 512);
    }
  }
  return safe;
}

export function computeBackoffMs(attemptNumber: number, baseMs = 1000, maxMs = 60_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptNumber - 1)));
  const jitter = Math.floor(Math.random() * Math.min(500, exp * 0.25));
  return Math.min(maxMs, exp + jitter);
}

@Injectable()
export class DeliveryEngineService implements OnModuleInit, OnModuleDestroy {
  private bullConnection: Redis | null = null;
  private deliveryQueue: Queue<DeliveryJobPayload> | null = null;
  private dlqQueue: Queue<DeliveryJobPayload & { reason: string }> | null = null;
  private worker: Worker<DeliveryJobPayload> | null = null;
  private usingBullMq = false;
  private initialized = false;

  private outboxTimer: NodeJS.Timeout | null = null;
  private reconcilerTimer: NodeJS.Timeout | null = null;
  private localTimers = new Map<string, NodeJS.Timeout>();
  private inFlightGlobal = 0;
  private inFlightWorkspace = new Map<string, number>();
  private inFlightEndpoint = new Map<string, number>();
  private globalMaxConcurrency = 25;
  private instanceId = `dispatcher_${crypto.randomBytes(4).toString('hex')}`;
  private baseBackoffMs = process.env.NODE_ENV === 'test' ? 80 : 1200;
  private halfOpenProbing = new Set<string>();
  private deletingWorkspaces = new Set<string>();
  private stopped = false;

  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService
  ) {}

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.stopped = false;

    if (this.config.redisUrl) {
      try {
        this.bullConnection = new Redis(this.config.redisUrl, {
          maxRetriesPerRequest: null,
          enableReadyCheck: true,
        });
        await this.bullConnection.ping();
        this.deliveryQueue = new Queue<DeliveryJobPayload>('zenvoket-deliveries', {
          connection: this.bullConnection,
          defaultJobOptions: {
            attempts: this.config.maxAttempts,
            backoff: { type: 'exponential', delay: this.baseBackoffMs },
            removeOnComplete: { age: 3600, count: 1000 },
            removeOnFail: false,
          },
        });
        this.dlqQueue = new Queue<DeliveryJobPayload & { reason: string }>('zenvoket-dlq', {
          connection: this.bullConnection,
        });
        this.worker = new Worker<DeliveryJobPayload>(
          'zenvoket-deliveries',
          async (job: Job<DeliveryJobPayload>) => {
            await this.executeBullMqAttempt(job);
          },
          {
            connection: this.bullConnection,
            concurrency: this.globalMaxConcurrency,
            stalledInterval: 15_000,
            maxStalledCount: 2,
          }
        );
        this.worker.on('error', (err) => {
          this.config.logger.error({ err: err.message }, 'BullMQ worker error');
        });
        this.usingBullMq = true;
        this.config.logger.info('BullMQ delivery queue and worker initialized');
      } catch (err) {
        this.config.logger.warn(
          { err: (err as Error).message },
          'BullMQ init failed; using local delivery queue fallback'
        );
        this.usingBullMq = false;
      }
    }

    this.outboxTimer = setInterval(() => {
      void this.dispatchOutboxOnce();
    }, 350);
    this.outboxTimer.unref();

    this.reconcilerTimer = setInterval(() => {
      void this.reconcileOrphanedDeliveries();
    }, 15_000);
    this.reconcilerTimer.unref();
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.outboxTimer) {
      clearInterval(this.outboxTimer);
      this.outboxTimer = null;
    }
    if (this.reconcilerTimer) {
      clearInterval(this.reconcilerTimer);
      this.reconcilerTimer = null;
    }
    for (const timer of this.localTimers.values()) {
      clearTimeout(timer);
    }
    this.localTimers.clear();
    this.deletingWorkspaces.clear();
    if (this.worker) await this.worker.close().catch(() => undefined);
    if (this.deliveryQueue) await this.deliveryQueue.close().catch(() => undefined);
    if (this.dlqQueue) await this.dlqQueue.close().catch(() => undefined);
    if (this.bullConnection) await this.bullConnection.quit().catch(() => undefined);
    this.initialized = false;
  }

  resetForTesting(): void {
    for (const timer of this.localTimers.values()) {
      clearTimeout(timer);
    }
    this.localTimers.clear();
    this.deletingWorkspaces.clear();
    this.halfOpenProbing.clear();
    this.inFlightGlobal = 0;
    this.inFlightWorkspace.clear();
    this.inFlightEndpoint.clear();
  }

  markWorkspacesDeleting(workspaceIds: string[]): void {
    for (const wsId of workspaceIds) {
      this.deletingWorkspaces.add(wsId);
    }
  }

  async cancelDeliveriesForWorkspaces(workspaceIds: string[]): Promise<number> {
    if (workspaceIds.length === 0) return 0;
    this.markWorkspacesDeleting(workspaceIds);

    const activeDeliveryIds = await this.db.listActiveDeliveryIdsForWorkspaces(workspaceIds);
    for (const deliveryId of activeDeliveryIds) {
      this.cancelLocalScheduled(deliveryId);
    }

    const cancelledCount = await this.db.cancelDeliveriesForWorkspaces(workspaceIds);

    if (this.usingBullMq && this.deliveryQueue) {
      try {
        const wsSet = new Set(workspaceIds);
        const queuedJobs = await this.deliveryQueue.getJobs(['waiting', 'delayed'], 0, 1000);
        for (const job of queuedJobs) {
          if (job.data && wsSet.has(job.data.workspaceId)) {
            await job.remove().catch(() => undefined);
          }
        }
      } catch (err) {
        this.config.logger.warn(
          { err: (err as Error).message },
          'Failed to remove queued BullMQ jobs during workspace deletion'
        );
      }
    }

    return cancelledCount;
  }

  isUsingBullMq(): boolean {
    return this.usingBullMq;
  }

  async getQueueMetrics(): Promise<{
    mode: 'bullmq' | 'local-queue-fallback';
    inFlight: number;
    pendingLocalTimers: number;
    outboxBacklog: { pending: number; claimed: number; stuck: number };
    bullCounts?: Record<string, number>;
  }> {
    const outboxBacklog = await this.db.countOutboxBacklog();
    let bullCounts: Record<string, number> | undefined;
    if (this.deliveryQueue) {
      try {
        bullCounts = await this.deliveryQueue.getJobCounts('waiting', 'active', 'delayed', 'failed');
      } catch {
        bullCounts = undefined;
      }
    }
    return {
      mode: this.usingBullMq ? 'bullmq' : 'local-queue-fallback',
      inFlight: this.inFlightGlobal,
      pendingLocalTimers: this.localTimers.size,
      outboxBacklog,
      bullCounts,
    };
  }

  triggerOutboxSoon(): void {
    setImmediate(() => {
      void this.dispatchOutboxOnce();
    });
  }

  async dispatchOutboxOnce(): Promise<number> {
    if (this.stopped) return 0;
    const claimed = await this.db.claimPendingOutboxBatch(this.instanceId, 20);
    if (claimed.length === 0) return 0;

    let dispatched = 0;
    for (const record of claimed) {
      if (this.deletingWorkspaces.has(record.workspaceId)) {
        await this.db.markOutboxPublished(record.id).catch(() => undefined);
        continue;
      }
      try {
        await this.publishDeliveryJob(record.payload);
        await this.db.markOutboxPublished(record.id);
        dispatched++;
      } catch (err) {
        await this.db.markOutboxFailed(record.id, (err as Error).message);
      }
    }
    return dispatched;
  }

  async reconcileOrphanedDeliveries(): Promise<void> {
    if (this.stopped) return;
    try {
      const orphaned = await this.db.findOrphanedQueuedDeliveries(15_000);
      for (const del of orphaned) {
        if (this.deletingWorkspaces.has(del.workspaceId)) continue;
        await this.publishDeliveryJob({
          deliveryId: del.id,
          workspaceId: del.workspaceId,
          eventId: del.eventId,
          endpointId: del.endpointId,
        });
      }
    } catch (err) {
      this.config.logger.warn({ err: (err as Error).message }, 'Delivery reconciler error');
    }
  }

  private async publishDeliveryJob(payload: DeliveryJobPayload): Promise<void> {
    if (this.deletingWorkspaces.has(payload.workspaceId)) return;
    const [del, ws] = await Promise.all([
      this.db.findDeliveryByIdInternal(payload.deliveryId),
      this.db.getWorkspaceById(payload.workspaceId),
    ]);
    if (!ws || !del || del.status === 'succeeded' || del.status === 'cancelled' || del.status === 'dlq') {
      return;
    }

    if (this.usingBullMq && this.deliveryQueue) {
      await this.deliveryQueue.add('deliver', payload, {
        jobId: `${payload.deliveryId}_gen_${del.attemptCount}`,
        attempts: Math.max(1, del.maxAttempts - del.attemptCount),
      });
      return;
    }

    this.scheduleLocalDelivery(payload.deliveryId, 5);
  }

  private scheduleLocalDelivery(deliveryId: string, delayMs: number): void {
    if (this.stopped) return;
    if (this.localTimers.has(deliveryId)) return;
    const timer = setTimeout(() => {
      this.localTimers.delete(deliveryId);
      void this.executeLocalAttempt(deliveryId);
    }, delayMs);
    this.localTimers.set(deliveryId, timer);
  }

  cancelLocalScheduled(deliveryId: string): void {
    const timer = this.localTimers.get(deliveryId);
    if (timer) {
      clearTimeout(timer);
      this.localTimers.delete(deliveryId);
    }
  }

  private async executeBullMqAttempt(job: Job<DeliveryJobPayload>): Promise<void> {
    const outcome = await this.performSingleAttempt(job.data.deliveryId, false);
    if (!outcome.ok && outcome.retryable) {
      throw new Error(outcome.errorMessage || 'Webhook delivery failed');
    }
    if (!outcome.ok && !outcome.retryable && this.dlqQueue) {
      await this.dlqQueue.add('dlq-entry', {
        ...job.data,
        reason: outcome.errorMessage || 'Permanent failure',
      });
    }
  }

  private async executeLocalAttempt(deliveryId: string): Promise<void> {
    if (this.stopped) return;
    const outcome = await this.performSingleAttempt(deliveryId, true);
    if (!outcome.ok && outcome.retryable && outcome.nextDelayMs !== undefined) {
      this.scheduleLocalDelivery(deliveryId, outcome.nextDelayMs);
    }
  }

  private acquireConcurrency(workspaceId: string, endpoint: EndpointDoc, wsMax: number): boolean {
    const wsActive = this.inFlightWorkspace.get(workspaceId) || 0;
    const epActive = this.inFlightEndpoint.get(endpoint.id) || 0;
    if (
      this.inFlightGlobal >= this.globalMaxConcurrency ||
      wsActive >= wsMax ||
      epActive >= endpoint.maxConcurrency
    ) {
      return false;
    }
    this.inFlightGlobal += 1;
    this.inFlightWorkspace.set(workspaceId, wsActive + 1);
    this.inFlightEndpoint.set(endpoint.id, epActive + 1);
    return true;
  }

  private releaseConcurrency(workspaceId: string, endpointId: string): void {
    this.inFlightGlobal = Math.max(0, this.inFlightGlobal - 1);
    this.inFlightWorkspace.set(workspaceId, Math.max(0, (this.inFlightWorkspace.get(workspaceId) || 1) - 1));
    this.inFlightEndpoint.set(endpointId, Math.max(0, (this.inFlightEndpoint.get(endpointId) || 1) - 1));
  }

  private async performSingleAttempt(
    deliveryId: string,
    manageLocalBackoff: boolean
  ): Promise<{ ok: boolean; retryable: boolean; nextDelayMs?: number; errorMessage?: string }> {
    const delivery = await this.db.findDeliveryByIdInternal(deliveryId);
    if (!delivery) return { ok: true, retryable: false };
    if (this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { ok: true, retryable: false };
    }
    if (
      delivery.status === 'succeeded' ||
      delivery.status === 'cancelled' ||
      delivery.status === 'dlq'
    ) {
      return { ok: true, retryable: false };
    }

    const [event, endpoint, workspace] = await Promise.all([
      this.db.findEventById(delivery.workspaceId, delivery.eventId),
      this.db.findEndpointById(delivery.workspaceId, delivery.endpointId),
      this.db.getWorkspaceById(delivery.workspaceId),
    ]);

    if (!workspace || this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { ok: true, retryable: false };
    }

    if (!event || !endpoint) {
      await this.moveToDlq(delivery, 'Missing event or endpoint reference');
      return { ok: false, retryable: false, errorMessage: 'Missing entity reference' };
    }

    if (endpoint.status === 'disabled') {
      await this.db.updateDelivery(delivery.id, {
        status: 'cancelled',
        completedAt: new Date().toISOString(),
        lastError: 'Endpoint is disabled',
      });
      await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
      return { ok: true, retryable: false };
    }

    if (
      !this.acquireConcurrency(delivery.workspaceId, endpoint, workspace.quotas.maxConcurrentDeliveries)
    ) {
      if (manageLocalBackoff) {
        this.scheduleLocalDelivery(delivery.id, 300);
        return { ok: true, retryable: false };
      }
      return { ok: false, retryable: true, errorMessage: 'Concurrency limit deferred' };
    }

    let claimedHalfOpenProbe = false;
    try {
      const nowMs = Date.now();
      if (endpoint.circuitBreaker.state === 'open') {
        const reopenAt = endpoint.circuitBreaker.nextAttemptAt
          ? Date.parse(endpoint.circuitBreaker.nextAttemptAt)
          : 0;
        if (nowMs < reopenAt || this.halfOpenProbing.has(endpoint.id)) {
          return await this.recordFailureAndSchedule({
            delivery,
            endpoint,
            attemptNumber: delivery.attemptCount + 1,
            requestTimestamp: new Date().toISOString(),
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: 'Circuit breaker is open for this endpoint',
            forceNonRetryable: false,
            manageLocalBackoff,
          });
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
        endpoint.circuitBreaker = { ...endpoint.circuitBreaker, state: 'half-open' };
        await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
          circuitBreaker: endpoint.circuitBreaker,
        });
      } else if (endpoint.circuitBreaker.state === 'half-open') {
        if (this.halfOpenProbing.has(endpoint.id)) {
          return await this.recordFailureAndSchedule({
            delivery,
            endpoint,
            attemptNumber: delivery.attemptCount + 1,
            requestTimestamp: new Date().toISOString(),
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: 'Circuit breaker half-open probe already in progress',
            forceNonRetryable: false,
            manageLocalBackoff,
          });
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
      }

      const rl = await this.rateLimiter.consume(
        `ep:${endpoint.id}`,
        endpoint.rateLimitPerMinute,
        60_000
      );
      if (!rl.allowed) {
        return await this.recordFailureAndSchedule({
          delivery,
          endpoint,
          attemptNumber: delivery.attemptCount + 1,
          requestTimestamp: new Date().toISOString(),
          durationMs: 0,
          httpStatus: 429,
          responseBodyPreview: null,
          responseHeadersPreview: null,
          errorMessage: `Endpoint rate limit (${endpoint.rateLimitPerMinute}/min) exceeded`,
          forceNonRetryable: false,
          manageLocalBackoff,
        });
      }

      const attemptNumber = delivery.attemptCount + 1;
      const reqTs = new Date().toISOString();
      await this.db.updateDelivery(delivery.id, {
        status: 'processing',
        attemptCount: attemptNumber,
        lastAttemptAt: reqTs,
      });

      const payloadObj = {
        id: event.id,
        type: event.type,
        createdAt: event.createdAt,
        data: event.data,
        metadata: event.metadata,
      };
      const rawBody = JSON.stringify(payloadObj);
      const timestampSec = Math.floor(Date.now() / 1000);
      const primarySecret = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
      const previousSecret = endpoint.previousEncryptedSecret
        ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret)
        : null;

      const signature = this.cryptoService.signWebhookPayload({
        secret: primarySecret,
        previousSecret,
        timestamp: timestampSec,
        eventId: event.id,
        eventType: event.type,
        rawBody,
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'zenvoket-Delivery/1.0',
        'X-zenvoket-Event-Id': event.id,
        'X-zenvoket-Event-Type': event.type,
        'X-zenvoket-Timestamp': String(timestampSec),
        'X-zenvoket-Signature': signature,
        'X-zenvoket-Delivery-Id': delivery.id,
      };

      let statusCode: number | null = null;
      let bodyPreview: string | null = null;
      let headersPreview: Record<string, string> | null = null;
      let durationMs = 0;
      let errorMessage: string | null = null;
      let ssrfBlocked = false;

      if (endpoint.isBuiltInTestReceiver && endpoint.testReceiverToken) {
        const res = await this.deliverToBuiltInTestReceiver({
          token: endpoint.testReceiverToken,
          endpoint,
          headers,
          rawBody,
          eventId: event.id,
          eventType: event.type,
          timestampHeader: String(timestampSec),
          signatureHeader: signature,
        });
        statusCode = res.statusCode;
        bodyPreview = res.bodyPreview;
        headersPreview = redactHeaders(res.headers);
        durationMs = res.durationMs;
      } else {
        const start = Date.now();
        try {
          const res = await sendPinnedWebhookRequest({
            url: endpoint.url,
            body: rawBody,
            headers,
            timeoutMs: endpoint.timeoutMs,
            allowHttp: this.config.allowHttpWebhooks,
          });
          statusCode = res.statusCode;
          bodyPreview = res.bodyPreview;
          headersPreview = redactHeaders(res.headers);
          durationMs = res.durationMs;
        } catch (err) {
          durationMs = Date.now() - start;
          errorMessage = (err as Error).message;
          if (err instanceof SsrfBlockedError) {
            ssrfBlocked = true;
          }
        }
      }

      if (
        this.deletingWorkspaces.has(delivery.workspaceId) ||
        !(await this.db.getWorkspaceById(delivery.workspaceId))
      ) {
        return { ok: true, retryable: false };
      }

      const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300 && !errorMessage;
      const respTs = new Date().toISOString();

      if (isSuccess) {
        await this.db.createDeliveryAttempt({
          workspaceId: delivery.workspaceId,
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          endpointId: delivery.endpointId,
          attemptNumber,
          requestTimestamp: reqTs,
          responseTimestamp: respTs,
          httpStatus: statusCode,
          responseBodyPreview: bodyPreview,
          responseHeadersPreview: headersPreview,
          durationMs,
          errorMessage: null,
          success: true,
          willRetry: false,
          nextRetryAt: null,
        });
        await this.db.updateDelivery(delivery.id, {
          status: 'succeeded',
          completedAt: respTs,
          lastHttpStatus: statusCode,
          lastError: null,
          nextAttemptAt: null,
        });
        await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
          lastSuccessfulDeliveryAt: respTs,
          circuitBreaker: {
            state: 'closed',
            consecutiveFailures: 0,
            openedAt: null,
            nextAttemptAt: null,
          },
        });
        await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        return { ok: true, retryable: false };
      }

      const finalErr =
        errorMessage || (statusCode ? `Receiver returned HTTP ${statusCode}` : 'Delivery failed');
      const nonRetryable =
        ssrfBlocked ||
        (statusCode !== null &&
          statusCode >= 400 &&
          statusCode < 500 &&
          statusCode !== 429 &&
          statusCode !== 408);

      return await this.recordFailureAndSchedule({
        delivery: { ...delivery, attemptCount: attemptNumber },
        endpoint,
        attemptNumber,
        requestTimestamp: reqTs,
        durationMs,
        httpStatus: statusCode,
        responseBodyPreview: bodyPreview,
        responseHeadersPreview: headersPreview,
        errorMessage: finalErr,
        forceNonRetryable: nonRetryable,
        manageLocalBackoff,
      });
    } finally {
      if (claimedHalfOpenProbe) {
        this.halfOpenProbing.delete(endpoint.id);
      }
      this.releaseConcurrency(delivery.workspaceId, endpoint.id);
    }
  }

  private async recordFailureAndSchedule(params: {
    delivery: DeliveryDoc;
    endpoint: EndpointDoc;
    attemptNumber: number;
    requestTimestamp: string;
    durationMs: number;
    httpStatus: number | null;
    responseBodyPreview: string | null;
    responseHeadersPreview: Record<string, string> | null;
    errorMessage: string;
    forceNonRetryable: boolean;
    manageLocalBackoff: boolean;
  }): Promise<{ ok: false; retryable: boolean; nextDelayMs?: number; errorMessage: string }> {
    const { delivery, endpoint } = params;
    const respTs = new Date().toISOString();
    const canRetry = !params.forceNonRetryable && params.attemptNumber < delivery.maxAttempts;
    const nextDelayMs = canRetry ? computeBackoffMs(params.attemptNumber, this.baseBackoffMs) : undefined;
    const nextRetryAt =
      canRetry && nextDelayMs !== undefined ? new Date(Date.now() + nextDelayMs).toISOString() : null;

    await this.db.createDeliveryAttempt({
      workspaceId: delivery.workspaceId,
      deliveryId: delivery.id,
      eventId: delivery.eventId,
      endpointId: delivery.endpointId,
      attemptNumber: params.attemptNumber,
      requestTimestamp: params.requestTimestamp,
      responseTimestamp: respTs,
      httpStatus: params.httpStatus,
      responseBodyPreview: params.responseBodyPreview,
      responseHeadersPreview: params.responseHeadersPreview,
      durationMs: params.durationMs,
      errorMessage: params.errorMessage,
      success: false,
      willRetry: canRetry,
      nextRetryAt,
    });

    const newFailures = endpoint.circuitBreaker.consecutiveFailures + 1;
    const shouldOpenBreaker = newFailures >= 5;
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      lastFailedDeliveryAt: respTs,
      circuitBreaker: shouldOpenBreaker
        ? {
            state: 'open',
            consecutiveFailures: newFailures,
            openedAt: respTs,
            nextAttemptAt: new Date(Date.now() + 30_000).toISOString(),
          }
        : {
            state: endpoint.circuitBreaker.state,
            consecutiveFailures: newFailures,
            openedAt: endpoint.circuitBreaker.openedAt || null,
            nextAttemptAt: endpoint.circuitBreaker.nextAttemptAt || null,
          },
    });

    if (canRetry) {
      await this.db.updateDelivery(delivery.id, {
        status: 'retrying',
        attemptCount: params.attemptNumber,
        nextAttemptAt: nextRetryAt,
        lastHttpStatus: params.httpStatus,
        lastError: params.errorMessage,
      });
      await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
      return {
        ok: false,
        retryable: true,
        nextDelayMs: params.manageLocalBackoff ? nextDelayMs : undefined,
        errorMessage: params.errorMessage,
      };
    }

    await this.moveToDlq(
      { ...delivery, attemptCount: params.attemptNumber, lastHttpStatus: params.httpStatus },
      params.errorMessage
    );
    return { ok: false, retryable: false, errorMessage: params.errorMessage };
  }

  private async moveToDlq(delivery: DeliveryDoc, reason: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.updateDelivery(delivery.id, {
      status: 'dlq',
      attemptCount: delivery.attemptCount,
      completedAt: now,
      nextAttemptAt: null,
      lastHttpStatus: delivery.lastHttpStatus ?? null,
      lastError: reason,
      dlqReason: reason,
      dlqEnteredAt: now,
    });
    await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
  }

  async deliverToBuiltInTestReceiver(params: {
    token: string;
    endpoint: EndpointDoc;
    headers: Record<string, string>;
    rawBody: string;
    eventId: string;
    eventType: string;
    timestampHeader: string;
    signatureHeader: string;
  }): Promise<{
    statusCode: number;
    headers: Record<string, string>;
    bodyPreview: string;
    durationMs: number;
  }> {
    const start = Date.now();
    const cfg = (await this.db.getTestReceiverConfig(params.token)) || {
      token: params.token,
      workspaceId: params.endpoint.workspaceId,
      endpointId: params.endpoint.id,
      responseStatus: 200,
      delayMs: 25,
      responseBody: JSON.stringify({ received: true, verifiedBy: 'zenvoket-TestReceiver' }),
    };

    if (cfg.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(cfg.delayMs, params.endpoint.timeoutMs + 200)));
    }

    const secrets = [this.cryptoService.decryptSigningSecret(params.endpoint.encryptedSecret)];
    if (params.endpoint.previousEncryptedSecret) {
      secrets.push(this.cryptoService.decryptSigningSecret(params.endpoint.previousEncryptedSecret));
    }

    const sigCheck = verifyWebhookSignature({
      secrets,
      signatureHeader: params.signatureHeader,
      timestampHeader: params.timestampHeader,
      eventId: params.eventId,
      eventType: params.eventType,
      rawBody: params.rawBody,
    });

    if (
      !this.deletingWorkspaces.has(params.endpoint.workspaceId) &&
      (await this.db.getWorkspaceById(params.endpoint.workspaceId))
    ) {
      await this.db.addTestReceiverCapture({
        token: params.token,
        workspaceId: params.endpoint.workspaceId,
        endpointId: params.endpoint.id,
        headers: redactHeaders(params.headers),
        body: params.rawBody,
        signatureValid: sigCheck.valid,
        signatureError: sigCheck.reason || null,
        simulatedStatus: cfg.responseStatus,
        receivedAt: new Date().toISOString(),
      });
    }

    return {
      statusCode: cfg.responseStatus,
      headers: {
        'content-type': 'application/json',
        'x-test-receiver-signature-valid': String(sigCheck.valid),
      },
      bodyPreview: cfg.responseBody.slice(0, 4096),
      durationMs: Date.now() - start,
    };
  }
}
