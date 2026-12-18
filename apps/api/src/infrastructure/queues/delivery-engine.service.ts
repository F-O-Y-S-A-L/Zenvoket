import crypto from 'node:crypto';
import { Inject, Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type mongoose from 'mongoose';
import { CryptoService, verifyWebhookSignature } from '../../common/crypto.service.js';
import { isInvalidResumeTokenError, RealtimeBusService } from '../../common/realtime-bus.service.js';
import { sendPinnedWebhookRequest, SsrfBlockedError } from '../../common/ssrf.js';
import type { DeliveryDoc, DeliveryJobDoc, EndpointDoc, EventDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { NotificationsService } from '../../modules/notifications/notifications.service.js';
import { DatabaseService } from '../database/database.service.js';
import { Models } from '../database/schemas.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';

interface DeliveryJobPayload {
  deliveryId: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
  jobGeneration?: number;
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
  private initialized = false;
  private outboxTimer: NodeJS.Timeout | null = null;
  private workerTimer: NodeJS.Timeout | null = null;
  private reconcilerTimer: NodeJS.Timeout | null = null;
  private dlqCleanupTimer: NodeJS.Timeout | null = null;
  private outboxChangeStream: mongoose.mongo.ChangeStream | null = null;
  private jobChangeStream: mongoose.mongo.ChangeStream | null = null;
  private outboxReconnectTimer: NodeJS.Timeout | null = null;
  private jobReconnectTimer: NodeJS.Timeout | null = null;
  private outboxReconnectAttempt = 0;
  private jobReconnectAttempt = 0;
  private outboxResumeToken: unknown = null;
  private jobResumeToken: unknown = null;

  private activeWorkerPromises = new Set<Promise<void>>();
  private activeAbortControllers = new Set<AbortController>();
  private outboxRunning = false;
  private workerPumping = false;
  private lastAgentRecoverySweepMs = 0;

  private inFlightGlobal = 0;
  private inFlightWorkspace = new Map<string, number>();
  private inFlightEndpoint = new Map<string, number>();
  private instanceId = `node_${crypto.randomBytes(4).toString('hex')}`;
  private baseBackoffMs = process.env.NODE_ENV === 'test' ? 60 : 1200;
  private halfOpenProbing = new Set<string>();
  private deletingWorkspaces = new Set<string>();
  private stopped = false;

  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService
  ) {}

  private emitDeliveryUpdated(delivery: DeliveryDoc | null): void {
    if (!delivery) return;
    this.realtimeBus.publish({
      kind: 'delivery.updated',
      workspaceId: delivery.workspaceId,
      delivery,
      timestamp: new Date().toISOString(),
    });
  }

  private emitEventUpdated(event: EventDoc | null): void {
    if (!event) return;
    this.realtimeBus.publish({
      kind: 'event.updated',
      workspaceId: event.workspaceId,
      event,
      timestamp: new Date().toISOString(),
    });
  }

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

    if (this.config.isServerless) {
      this.config.logger.info(
        { instanceId: this.instanceId, role: this.config.serviceRole },
        'Serverless runtime detected; background outbox/worker loops disabled'
      );
      return;
    }

    const isTest = process.env.NODE_ENV === 'test';
    const outboxPollMs = isTest ? Math.min(this.config.outboxPollMs, 50) : this.config.outboxPollMs;
    const workerPollMs = isTest ? Math.min(this.config.workerPollMs, 40) : this.config.workerPollMs;

    if (this.config.enableOutbox) {
      this.outboxTimer = setInterval(() => {
        void this.dispatchOutboxOnce();
      }, outboxPollMs);
      this.outboxTimer.unref();

      this.reconcilerTimer = setInterval(() => {
        void this.reconcileOrphanedDeliveries();
      }, isTest ? 2000 : 15_000);
      this.reconcilerTimer.unref();

      this.dlqCleanupTimer = setInterval(() => {
        void this.db.cleanupAllWorkspacesExpiredDlq().catch(() => undefined);
      }, 60 * 60 * 1000);
      this.dlqCleanupTimer.unref();

      void this.startOutboxChangeStream();
      this.config.logger.info(
        { instanceId: this.instanceId, pollMs: outboxPollMs },
        'Canonical NestJS outbox dispatcher started (MongoDB-backed)'
      );
    }

    if (this.config.enableWorker) {
      this.workerTimer = setInterval(() => {
        void this.pumpWorkerQueueOnce();
      }, workerPollMs);
      this.workerTimer.unref();

      void this.startJobChangeStream();
      this.config.logger.info(
        {
          instanceId: this.instanceId,
          concurrency: this.config.workerConcurrency,
          leaseMs: this.config.jobLeaseMs,
          pollMs: workerPollMs,
        },
        'Canonical NestJS delivery worker started (durable MongoDB job queue)'
      );
    }
  }

  private get outboxStreamKey(): string {
    return `engine_outbox:${this.config.serviceRole}`;
  }

  private get jobStreamKey(): string {
    return `engine_jobs:${this.config.serviceRole}`;
  }

  private async startOutboxChangeStream(): Promise<void> {
    if (
      this.stopped ||
      this.config.isServerless ||
      !this.config.enableOutbox ||
      !this.db.isReplicaSet() ||
      this.outboxChangeStream
    ) {
      return;
    }
    try {
      if (!this.outboxResumeToken) {
        this.outboxResumeToken = await this.db
          .getChangeStreamResumeToken(this.outboxStreamKey)
          .catch(() => null);
      }
      if (this.stopped) return;

      const options: Record<string, unknown> = { fullDocument: 'updateLookup' };
      if (this.outboxResumeToken) {
        options.resumeAfter = this.outboxResumeToken;
      }

      const stream = Models.OutboxRecord.watch(
        [{ $match: { operationType: 'insert' } }],
        options
      ) as unknown as mongoose.mongo.ChangeStream;

      const handleDisconnect = (err: unknown) => {
        if (this.outboxChangeStream === stream) {
          this.outboxChangeStream = null;
        }
        void stream.close().catch(() => undefined);
        const invalidToken = isInvalidResumeTokenError(err);
        if (invalidToken) {
          this.outboxResumeToken = null;
          void this.db.clearChangeStreamResumeToken(this.outboxStreamKey).catch(() => undefined);
          this.triggerOutboxSoon();
        }
        this.scheduleOutboxStreamReconnect(invalidToken);
      };

      stream.on('change', (change: unknown) => {
        this.outboxReconnectAttempt = 0;
        const changeId = (change as { _id?: unknown })._id;
        if (changeId) {
          this.outboxResumeToken = changeId;
          void this.db.saveChangeStreamResumeToken(this.outboxStreamKey, changeId).catch(() => undefined);
        }
        this.triggerOutboxSoon();
      });
      stream.on('invalidate', () => handleDisconnect(new Error('Outbox ChangeStream invalidated')));
      stream.on('error', (err: unknown) => handleDisconnect(err));
      stream.on('close', () => {
        if (!this.stopped && this.outboxChangeStream === stream) {
          handleDisconnect(new Error('Outbox ChangeStream closed'));
        }
      });

      this.outboxChangeStream = stream;
      this.triggerOutboxSoon();
    } catch (err) {
      if (isInvalidResumeTokenError(err)) {
        this.outboxResumeToken = null;
        await this.db.clearChangeStreamResumeToken(this.outboxStreamKey).catch(() => undefined);
      }
      this.scheduleOutboxStreamReconnect(isInvalidResumeTokenError(err));
    }
  }

  private scheduleOutboxStreamReconnect(immediate = false): void {
    if (
      this.stopped ||
      this.config.isServerless ||
      !this.config.enableOutbox ||
      !this.db.isReplicaSet() ||
      this.outboxReconnectTimer ||
      this.outboxChangeStream
    ) {
      return;
    }
    const baseMs = process.env.NODE_ENV === 'test' ? 60 : 500;
    const maxMs = process.env.NODE_ENV === 'test' ? 1000 : 30_000;
    const delayMs = immediate
      ? 25
      : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.outboxReconnectAttempt, 7)));
    this.outboxReconnectAttempt += 1;
    this.outboxReconnectTimer = setTimeout(() => {
      this.outboxReconnectTimer = null;
      void this.startOutboxChangeStream();
    }, delayMs);
    this.outboxReconnectTimer.unref();
  }

  private async startJobChangeStream(): Promise<void> {
    if (
      this.stopped ||
      this.config.isServerless ||
      !this.config.enableWorker ||
      !this.db.isReplicaSet() ||
      this.jobChangeStream
    ) {
      return;
    }
    try {
      if (!this.jobResumeToken) {
        this.jobResumeToken = await this.db
          .getChangeStreamResumeToken(this.jobStreamKey)
          .catch(() => null);
      }
      if (this.stopped) return;

      const options: Record<string, unknown> = { fullDocument: 'updateLookup' };
      if (this.jobResumeToken) {
        options.resumeAfter = this.jobResumeToken;
      }

      const stream = Models.DeliveryJob.watch(
        [{ $match: { operationType: { $in: ['insert', 'update'] } } }],
        options
      ) as unknown as mongoose.mongo.ChangeStream;

      const handleDisconnect = (err: unknown) => {
        if (this.jobChangeStream === stream) {
          this.jobChangeStream = null;
        }
        void stream.close().catch(() => undefined);
        const invalidToken = isInvalidResumeTokenError(err);
        if (invalidToken) {
          this.jobResumeToken = null;
          void this.db.clearChangeStreamResumeToken(this.jobStreamKey).catch(() => undefined);
          this.triggerWorkerSoon();
        }
        this.scheduleJobStreamReconnect(invalidToken);
      };

      stream.on('change', (change: unknown) => {
        this.jobReconnectAttempt = 0;
        const changeId = (change as { _id?: unknown })._id;
        if (changeId) {
          this.jobResumeToken = changeId;
          void this.db.saveChangeStreamResumeToken(this.jobStreamKey, changeId).catch(() => undefined);
        }
        this.triggerWorkerSoon();
      });
      stream.on('invalidate', () => handleDisconnect(new Error('Job ChangeStream invalidated')));
      stream.on('error', (err: unknown) => handleDisconnect(err));
      stream.on('close', () => {
        if (!this.stopped && this.jobChangeStream === stream) {
          handleDisconnect(new Error('Job ChangeStream closed'));
        }
      });

      this.jobChangeStream = stream;
      this.triggerWorkerSoon();
    } catch (err) {
      if (isInvalidResumeTokenError(err)) {
        this.jobResumeToken = null;
        await this.db.clearChangeStreamResumeToken(this.jobStreamKey).catch(() => undefined);
      }
      this.scheduleJobStreamReconnect(isInvalidResumeTokenError(err));
    }
  }

  private scheduleJobStreamReconnect(immediate = false): void {
    if (
      this.stopped ||
      this.config.isServerless ||
      !this.config.enableWorker ||
      !this.db.isReplicaSet() ||
      this.jobReconnectTimer ||
      this.jobChangeStream
    ) {
      return;
    }
    const baseMs = process.env.NODE_ENV === 'test' ? 60 : 500;
    const maxMs = process.env.NODE_ENV === 'test' ? 1000 : 30_000;
    const delayMs = immediate
      ? 25
      : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.jobReconnectAttempt, 7)));
    this.jobReconnectAttempt += 1;
    this.jobReconnectTimer = setTimeout(() => {
      this.jobReconnectTimer = null;
      void this.startJobChangeStream();
    }, delayMs);
    this.jobReconnectTimer.unref();
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.outboxTimer) {
      clearInterval(this.outboxTimer);
      this.outboxTimer = null;
    }
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    if (this.reconcilerTimer) {
      clearInterval(this.reconcilerTimer);
      this.reconcilerTimer = null;
    }
    if (this.dlqCleanupTimer) {
      clearInterval(this.dlqCleanupTimer);
      this.dlqCleanupTimer = null;
    }
    if (this.outboxReconnectTimer) {
      clearTimeout(this.outboxReconnectTimer);
      this.outboxReconnectTimer = null;
    }
    if (this.jobReconnectTimer) {
      clearTimeout(this.jobReconnectTimer);
      this.jobReconnectTimer = null;
    }
    if (this.outboxChangeStream) {
      const s = this.outboxChangeStream;
      this.outboxChangeStream = null;
      await s.close().catch(() => undefined);
    }
    if (this.jobChangeStream) {
      const s = this.jobChangeStream;
      this.jobChangeStream = null;
      await s.close().catch(() => undefined);
    }

    if (this.activeWorkerPromises.size > 0) {
      const drainTimeoutMs = process.env.NODE_ENV === 'test' ? 1500 : 5000;
      const drainPromise = Promise.allSettled(Array.from(this.activeWorkerPromises));
      await Promise.race([
        drainPromise,
        new Promise<void>((resolve) => setTimeout(resolve, drainTimeoutMs)),
      ]);

      if (this.activeWorkerPromises.size > 0) {
        for (const ac of this.activeAbortControllers) {
          if (!ac.signal.aborted) {
            ac.abort(new Error('Worker graceful shutdown timeout'));
          }
        }
        await Promise.allSettled(Array.from(this.activeWorkerPromises));
      }
    }

    this.deletingWorkspaces.clear();
    this.initialized = false;
  }

  async resetForTesting(): Promise<void> {
    this.deletingWorkspaces.clear();
    this.halfOpenProbing.clear();
    for (const ac of this.activeAbortControllers) {
      if (!ac.signal.aborted) {
        ac.abort(new Error('Test reset'));
      }
    }
    if (this.activeWorkerPromises.size > 0) {
      await Promise.allSettled(Array.from(this.activeWorkerPromises));
    }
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
    await this.db.cancelDeliveryJobsForWorkspaces(workspaceIds);
    return this.db.cancelDeliveriesForWorkspaces(workspaceIds);
  }

  async cancelScheduledDelivery(deliveryId: string): Promise<void> {
    await this.db.cancelDeliveryJobsForDelivery(deliveryId);
  }

  cancelLocalScheduled(deliveryId: string): void {
    void this.db.cancelDeliveryJobsForDelivery(deliveryId).catch(() => undefined);
  }

  getInstanceId(): string {
    return this.instanceId;
  }

  isWorkerActive(): boolean {
    return !this.config.isServerless && this.config.enableWorker && !this.stopped;
  }

  isOutboxActive(): boolean {
    return !this.config.isServerless && this.config.enableOutbox && !this.stopped;
  }

  isStopped(): boolean {
    return this.stopped;
  }

  getActiveWorkerCount(): number {
    return this.activeWorkerPromises.size;
  }

  async getQueueMetrics(): Promise<{
    mode: 'mongodb-queue' | 'local-queue-fallback';
    role: string;
    inFlight: number;
    pendingLocalTimers: number;
    outboxBacklog: { pending: number; claimed: number; stuck: number };
    jobCounts: {
      pending: number;
      delayed: number;
      processing: number;
      completed: number;
      dead: number;
      expiredLeases: number;
    };
  }> {
    const [outboxBacklog, jobCounts] = await Promise.all([
      this.db.countOutboxBacklog(),
      this.db.getDeliveryJobMetrics(),
    ]);
    return {
      mode: this.db.isUsingMongo() ? 'mongodb-queue' : 'local-queue-fallback',
      role: this.config.serviceRole,
      inFlight: Math.max(this.inFlightGlobal, jobCounts.processing),
      pendingLocalTimers: jobCounts.delayed,
      outboxBacklog,
      jobCounts,
    };
  }

  triggerOutboxSoon(): void {
    if (this.stopped || this.config.isServerless || !this.config.enableOutbox) return;
    setImmediate(() => {
      void this.dispatchOutboxOnce();
    });
  }

  triggerWorkerSoon(): void {
    if (this.stopped || this.config.isServerless || !this.config.enableWorker) return;
    setImmediate(() => {
      void this.pumpWorkerQueueOnce();
    });
  }

  async dispatchOutboxOnce(): Promise<number> {
    if (this.stopped || this.outboxRunning || !this.config.enableOutbox || this.config.isServerless) {
      return 0;
    }
    this.outboxRunning = true;
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastAgentRecoverySweepMs >= 1000) {
        this.lastAgentRecoverySweepMs = nowMs;
        await this.recoverExpiredLocalAgentDeliveriesOnce();
      }

      const claimed = await this.db.claimPendingOutboxBatch(this.instanceId, 20);
      if (claimed.length === 0) return 0;

      let dispatched = 0;
      for (const record of claimed) {
        if (this.stopped) break;
        if (this.deletingWorkspaces.has(record.workspaceId)) {
          await this.db.markOutboxPublished(record.id).catch(() => undefined);
          continue;
        }
        try {
          await this.publishDeliveryJob(record.payload);
          await this.db.markOutboxPublished(record.id);
          dispatched++;
        } catch (err) {
          await this.db.markOutboxFailed(record.id, (err as Error).message, record.attempts);
        }
      }
      if (dispatched > 0 && this.config.enableWorker && !this.stopped) {
        this.triggerWorkerSoon();
      }
      return dispatched;
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: (err as Error).message }, 'Outbox poll iteration failed');
      }
      return 0;
    } finally {
      this.outboxRunning = false;
    }
  }

  async recoverExpiredLocalAgentDeliveriesOnce(): Promise<number> {
    if (this.stopped) return 0;
    let recoveredCount = 0;
    const expiredAgentDeliveries = await this.db.findExpiredLocalAgentProcessingDeliveries();
    for (const del of expiredAgentDeliveries) {
      if (this.stopped || this.deletingWorkspaces.has(del.workspaceId)) continue;
      const recovered = await this.db.recoverExpiredLocalAgentDelivery(del);
      if (recovered) {
        recoveredCount += 1;
        this.emitDeliveryUpdated(recovered);
        const updatedEvent = await this.db.updateEventStatus(del.workspaceId, del.eventId);
        this.emitEventUpdated(updatedEvent);
        if (recovered.status === 'dlq') {
          const ep = await this.db.findEndpointById(del.workspaceId, del.endpointId);
          if (ep) {
            void this.notifications?.handleDeliveryExhausted({
              workspaceId: del.workspaceId,
              endpoint: ep,
              delivery: recovered,
              consecutiveFailures: ep.circuitBreaker.consecutiveFailures,
              reason: recovered.dlqReason || 'Local agent lease expired',
              httpStatus: null,
            });
          }
        } else if (this.config.enableWorker) {
          this.triggerWorkerSoon();
        }
      }
    }
    return recoveredCount;
  }

  async reconcileOrphanedDeliveries(): Promise<void> {
    if (this.stopped || this.config.isServerless) return;
    try {
      const orphaned = await this.db.findOrphanedQueuedDeliveries(15_000);
      for (const del of orphaned) {
        if (this.stopped || this.deletingWorkspaces.has(del.workspaceId)) continue;
        let current = del;
        const currentGen = current.jobGeneration ?? 0;
        const hasJobAtCurrentGen = await this.db.hasDeliveryJobForKey(
          `${current.id}_gen_${currentGen}`
        );
        if (hasJobAtCurrentGen) {
          const bumped = await this.db.bumpDeliveryGenerationForReconcile(current.id, currentGen);
          if (!bumped) continue;
          current = bumped;
        }
        await this.publishDeliveryJob({
          deliveryId: current.id,
          workspaceId: current.workspaceId,
          eventId: current.eventId,
          endpointId: current.endpointId,
          jobGeneration: current.jobGeneration ?? 0,
        });
      }

      await this.recoverExpiredLocalAgentDeliveriesOnce();
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: (err as Error).message }, 'Delivery reconciler error');
      }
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

    const currentGeneration = del.jobGeneration ?? 0;
    if (typeof payload.jobGeneration === 'number' && payload.jobGeneration < currentGeneration) {
      // Stale outbox message from an older superseded dispatch epoch; skip safely.
      return;
    }

    const generation = payload.jobGeneration ?? currentGeneration;
    const availableAt =
      del.status === 'retrying' && del.nextAttemptAt
        ? new Date(del.nextAttemptAt)
        : new Date();

    await this.db.enqueueDeliveryJobIdempotent({
      deliveryId: del.id,
      workspaceId: del.workspaceId,
      eventId: del.eventId,
      endpointId: del.endpointId,
      maxAttempts: del.maxAttempts,
      generation,
      availableAt,
    });
  }

  async pumpWorkerQueueOnce(): Promise<number> {
    if (this.stopped || this.workerPumping || !this.config.enableWorker || this.config.isServerless) {
      return 0;
    }
    this.workerPumping = true;
    let started = 0;
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastAgentRecoverySweepMs >= 1000) {
        this.lastAgentRecoverySweepMs = nowMs;
        await this.recoverExpiredLocalAgentDeliveriesOnce();
      }

      while (!this.stopped && this.activeWorkerPromises.size < this.config.workerConcurrency) {
        const job = await this.db.claimNextDeliveryJob({
          lockOwner: this.instanceId,
          leaseMs: this.config.jobLeaseMs,
        });
        if (!job) break;
        started++;
        const task = this.runClaimedJob(job).finally(() => {
          this.activeWorkerPromises.delete(task);
        });
        this.activeWorkerPromises.add(task);
      }
      return started;
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: (err as Error).message }, 'Worker queue poll iteration failed');
      }
      return 0;
    } finally {
      this.workerPumping = false;
    }
  }

  private async runClaimedJob(job: DeliveryJobDoc): Promise<void> {
    const token = job.attemptToken || '';
    const abortController = new AbortController();
    this.activeAbortControllers.add(abortController);

    let leaseLost = false;
    let renewInFlight = false;
    const renewIntervalMs = Math.max(50, Math.floor(this.config.jobLeaseMs / 3));
    const renewTimer = setInterval(() => {
      if (this.stopped || leaseLost || abortController.signal.aborted || renewInFlight) return;
      renewInFlight = true;
      void this.db
        .renewDeliveryJobLease(job.id, this.instanceId, token, this.config.jobLeaseMs)
        .then((ok) => {
          if (!ok) {
            leaseLost = true;
            abortController.abort(new Error('Worker lease renewal failed'));
          }
        })
        .catch(() => {
          leaseLost = true;
          abortController.abort(new Error('Worker lease renewal error'));
        })
        .finally(() => {
          renewInFlight = false;
        });
    }, renewIntervalMs);
    renewTimer.unref();

    try {
      const outcome = await this.performSingleAttempt(job, abortController.signal);
      if (leaseLost) {
        this.config.logger.warn(
          { jobId: job.id, deliveryId: job.deliveryId },
          'Worker lost lease during job execution; skipping DeliveryJob state update'
        );
        return;
      }

      if (outcome.outcome === 'deferred') {
        const ok = await this.db.rescheduleDeliveryJob(
          job.id,
          this.instanceId,
          token,
          new Date(Date.now() + (outcome.deferMs ?? 250)),
          outcome.reason || 'Deferred'
        );
        if (!ok) {
          this.config.logger.warn({ jobId: job.id }, 'Lost lease before deferring DeliveryJob');
        }
        return;
      }
      if (outcome.outcome === 'retry') {
        const availableAt = new Date(Date.now() + (outcome.nextDelayMs ?? this.baseBackoffMs));
        const ok = await this.db.rescheduleDeliveryJob(
          job.id,
          this.instanceId,
          token,
          availableAt,
          outcome.errorMessage || 'Retry scheduled'
        );
        if (!ok) {
          this.config.logger.warn({ jobId: job.id }, 'Lost lease before rescheduling DeliveryJob');
        }
        return;
      }
      if (outcome.outcome === 'dlq') {
        const ok = await this.db.completeDeliveryJob(
          job.id,
          this.instanceId,
          token,
          'dead',
          outcome.errorMessage || 'Moved to DLQ'
        );
        if (!ok) {
          this.config.logger.warn({ jobId: job.id }, 'Lost lease before marking DeliveryJob dead');
        }
        return;
      }
      if (outcome.outcome === 'cancelled') {
        // When aborted due to shutdown (and not leaseLost), reschedule pending so another healthy worker picks it up
        if (this.stopped && !leaseLost && abortController.signal.aborted) {
          await this.db
            .rescheduleDeliveryJob(
              job.id,
              this.instanceId,
              token,
              new Date(),
              'Worker shut down during execution'
            )
            .catch(() => undefined);
          return;
        }
        const ok = await this.db.completeDeliveryJob(
          job.id,
          this.instanceId,
          token,
          'cancelled',
          outcome.reason || 'Delivery cancelled'
        );
        if (!ok) {
          this.config.logger.warn({ jobId: job.id }, 'Lost lease before cancelling DeliveryJob');
        }
        return;
      }
      const ok = await this.db.completeDeliveryJob(job.id, this.instanceId, token, 'completed', null);
      if (!ok) {
        this.config.logger.warn({ jobId: job.id }, 'Lost lease before completing DeliveryJob');
      }
    } catch (err) {
      if (leaseLost) {
        this.config.logger.warn(
          { jobId: job.id, deliveryId: job.deliveryId },
          'Worker lost lease during job error handling; exiting cleanly'
        );
        return;
      }
      const msg = (err as Error).message || 'Unhandled worker execution error';
      this.config.logger.error({ err: msg, jobId: job.id, deliveryId: job.deliveryId }, 'Worker job error');
      await this.db
        .rescheduleDeliveryJob(job.id, this.instanceId, token, new Date(Date.now() + 1000), msg)
        .catch(() => undefined);
    } finally {
      clearInterval(renewTimer);
      this.activeAbortControllers.delete(abortController);
    }
  }

  private acquireLocalConcurrency(workspaceId: string, endpoint: EndpointDoc, wsMax: number): boolean {
    const wsActive = this.inFlightWorkspace.get(workspaceId) || 0;
    const epActive = this.inFlightEndpoint.get(endpoint.id) || 0;
    if (
      this.inFlightGlobal >= this.config.workerConcurrency ||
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

  private releaseLocalConcurrency(workspaceId: string, endpointId: string): void {
    this.inFlightGlobal = Math.max(0, this.inFlightGlobal - 1);
    this.inFlightWorkspace.set(workspaceId, Math.max(0, (this.inFlightWorkspace.get(workspaceId) || 1) - 1));
    this.inFlightEndpoint.set(endpointId, Math.max(0, (this.inFlightEndpoint.get(endpointId) || 1) - 1));
  }

  private async performSingleAttempt(
    job: DeliveryJobDoc,
    signal: AbortSignal
  ): Promise<
    | { outcome: 'completed' }
    | { outcome: 'cancelled'; reason?: string }
    | { outcome: 'deferred'; deferMs: number; reason: string }
    | { outcome: 'retry'; nextDelayMs: number; errorMessage: string }
    | { outcome: 'dlq'; errorMessage: string }
  > {
    const token = job.attemptToken || '';
    if (signal.aborted) {
      return { outcome: 'cancelled', reason: 'Worker aborted before execution' };
    }

    const delivery = await this.db.findDeliveryByIdInternal(job.deliveryId);
    if (!delivery) return { outcome: 'cancelled', reason: 'Delivery not found' };
    if (this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { outcome: 'cancelled', reason: 'Workspace deleting' };
    }
    if (
      delivery.status === 'succeeded' ||
      delivery.status === 'cancelled' ||
      delivery.status === 'dlq'
    ) {
      return { outcome: 'completed' };
    }

    const jobGeneration = delivery.jobGeneration ?? 0;
    if (typeof job.jobGeneration === 'number' && job.jobGeneration !== jobGeneration) {
      return { outcome: 'cancelled', reason: 'Stale jobGeneration superseded by newer dispatch' };
    }

    if (!(await this.db.verifyDeliveryJobLeaseActive(job.id, this.instanceId, token))) {
      return { outcome: 'cancelled', reason: 'Worker job lease lost before execution' };
    }

    const [event, endpoint, workspace] = await Promise.all([
      this.db.findEventById(delivery.workspaceId, delivery.eventId),
      this.db.findEndpointById(delivery.workspaceId, delivery.endpointId),
      this.db.getWorkspaceById(delivery.workspaceId),
    ]);

    if (!workspace || this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { outcome: 'cancelled', reason: 'Workspace not found' };
    }

    if (!event || !endpoint) {
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: new Date().toISOString(),
      });
      if (!claim.claimed) {
        return { outcome: 'cancelled', reason: claim.reason };
      }
      const dlqResult = await this.db.completeWorkerAttemptFenced({
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        endpointId: delivery.endpointId,
        jobGeneration,
        attemptInput: {
          workspaceId: delivery.workspaceId,
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          endpointId: delivery.endpointId,
          attemptNumber: claim.attemptNumber,
          requestTimestamp: new Date().toISOString(),
          responseTimestamp: new Date().toISOString(),
          httpStatus: null,
          responseBodyPreview: null,
          responseHeadersPreview: null,
          durationMs: 0,
          errorMessage: 'Missing event or endpoint reference',
          success: false,
          willRetry: false,
          nextRetryAt: null,
        },
        deliveryPatch: {
          status: 'dlq',
          attemptCount: claim.attemptNumber,
          completedAt: new Date().toISOString(),
          nextAttemptAt: null,
          lastError: 'Missing event or endpoint reference',
          dlqReason: 'Missing event or endpoint reference',
          dlqEnteredAt: new Date().toISOString(),
          dlqRecoveryStatus:
            (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === 'replaying'
              ? 're_failed'
              : 'in_dlq',
        },
      });
      if (dlqResult.committed) {
        this.emitDeliveryUpdated(dlqResult.delivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
      }
      return { outcome: 'dlq', errorMessage: 'Missing entity reference' };
    }

    if (endpoint.status === 'disabled') {
      const updatedDelivery = await this.db.fencedCancelDeliveryByWorker({
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobGeneration,
        lastError: 'Endpoint is disabled',
      });
      if (updatedDelivery) {
        this.emitDeliveryUpdated(updatedDelivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
      }
      return { outcome: 'cancelled', reason: 'Endpoint disabled' };
    }

    if (endpoint.deliveryMode === 'local_agent') {
      // Check if an active local-agent lease holds this delivery
      if (
        delivery.status === 'processing' &&
        delivery.leaseOwner?.startsWith('local-agent') &&
        delivery.leaseExpiresAt &&
        delivery.leaseExpiresAt >= new Date().toISOString()
      ) {
        return {
          outcome: 'deferred',
          deferMs: 3000,
          reason: 'Active local agent lease holds delivery',
        };
      }

      const agentOnline = Boolean(
        endpoint.localAgentLastSeenAt && Date.now() - Date.parse(endpoint.localAgentLastSeenAt) < 30_000
      );
      if (agentOnline) {
        // Defer instead of completing immediately so if the agent goes offline without polling,
        // this job wakes up cleanly and enforces retries/DLQ. Polling cancels active DeliveryJobs.
        return {
          outcome: 'deferred',
          deferMs: 5000,
          reason: 'Waiting for online local agent poll',
        };
      }

      const reqTs = new Date().toISOString();
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: reqTs,
      });
      if (!claim.claimed) {
        if (claim.reason.toLowerCase().includes('local agent lease')) {
          return { outcome: 'deferred', deferMs: 2000, reason: claim.reason };
        }
        return { outcome: 'cancelled', reason: claim.reason };
      }

      return this.recordFencedFailureAndSchedule({
        job,
        token,
        jobGeneration,
        delivery: claim.delivery,
        endpoint,
        attemptNumber: claim.attemptNumber,
        requestTimestamp: reqTs,
        durationMs: 0,
        httpStatus: null,
        responseBodyPreview: null,
        responseHeadersPreview: null,
        errorMessage:
          'Local development agent is offline. Start the Zenvoket Local Agent CLI to deliver events.',
        forceNonRetryable: false,
      });
    }

    // Distributed MongoDB concurrency check + local slot check (deferred without counting against attemptCount)
    if (this.db.isUsingMongo()) {
      const counts = await this.db.countActiveProcessingJobs(
        delivery.workspaceId,
        endpoint.id,
        job.id
      );
      if (
        counts.workspace >= workspace.quotas.maxConcurrentDeliveries ||
        counts.endpoint >= endpoint.maxConcurrency
      ) {
        return {
          outcome: 'deferred',
          deferMs: 180 + Math.floor(Math.random() * 180),
          reason: 'Distributed concurrency limit deferred',
        };
      }
    }

    if (
      !this.acquireLocalConcurrency(delivery.workspaceId, endpoint, workspace.quotas.maxConcurrentDeliveries)
    ) {
      return {
        outcome: 'deferred',
        deferMs: 180 + Math.floor(Math.random() * 180),
        reason: 'Worker concurrency limit deferred',
      };
    }

    let claimedHalfOpenProbe = false;
    try {
      const nowMs = Date.now();
      if (endpoint.circuitBreaker.state === 'open') {
        const reopenAt = endpoint.circuitBreaker.nextAttemptAt
          ? Date.parse(endpoint.circuitBreaker.nextAttemptAt)
          : 0;
        if (nowMs < reopenAt || this.halfOpenProbing.has(endpoint.id)) {
          const reqTs = new Date().toISOString();
          const claim = await this.db.claimDeliveryForWorkerAttempt({
            deliveryId: delivery.id,
            workspaceId: delivery.workspaceId,
            jobId: job.id,
            lockOwner: this.instanceId,
            attemptToken: token,
            leaseMs: this.config.jobLeaseMs,
            jobGeneration,
            requestTimestamp: reqTs,
          });
          if (!claim.claimed) {
            return { outcome: 'cancelled', reason: claim.reason };
          }
          return await this.recordFencedFailureAndSchedule({
            job,
            token,
            jobGeneration,
            delivery: claim.delivery,
            endpoint,
            attemptNumber: claim.attemptNumber,
            requestTimestamp: reqTs,
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: 'Circuit breaker is open for this endpoint',
            forceNonRetryable: false,
          });
        }

        const transitioned = await this.db.fencedTransitionCircuitBreakerHalfOpen({
          jobId: job.id,
          lockOwner: this.instanceId,
          attemptToken: token,
          workspaceId: endpoint.workspaceId,
          endpointId: endpoint.id,
          circuitBreaker: { ...endpoint.circuitBreaker, state: 'half-open' },
        });
        if (!transitioned) {
          if (!(await this.db.verifyDeliveryJobLeaseActive(job.id, this.instanceId, token))) {
            return { outcome: 'cancelled', reason: 'Worker lease lost transitioning circuit breaker' };
          }
          return {
            outcome: 'deferred',
            deferMs: 250,
            reason: 'Circuit breaker half-open contention deferred',
          };
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
        endpoint.circuitBreaker = transitioned.circuitBreaker;
      } else if (endpoint.circuitBreaker.state === 'half-open') {
        if (this.halfOpenProbing.has(endpoint.id)) {
          const reqTs = new Date().toISOString();
          const claim = await this.db.claimDeliveryForWorkerAttempt({
            deliveryId: delivery.id,
            workspaceId: delivery.workspaceId,
            jobId: job.id,
            lockOwner: this.instanceId,
            attemptToken: token,
            leaseMs: this.config.jobLeaseMs,
            jobGeneration,
            requestTimestamp: reqTs,
          });
          if (!claim.claimed) {
            return { outcome: 'cancelled', reason: claim.reason };
          }
          return await this.recordFencedFailureAndSchedule({
            job,
            token,
            jobGeneration,
            delivery: claim.delivery,
            endpoint,
            attemptNumber: claim.attemptNumber,
            requestTimestamp: reqTs,
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: 'Circuit breaker half-open probe already in progress',
            forceNonRetryable: false,
          });
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
      }

      // Endpoint rate limits defer cleanly without burning attemptCount, creating failed attempts, or tripping breakers
      const rl = await this.rateLimiter.consume(
        `ep:${endpoint.id}`,
        endpoint.rateLimitPerMinute,
        60_000
      );
      if (!rl.allowed) {
        const deferMs = Math.max(200, Math.min(10_000, rl.retryAfterSeconds * 1000));
        return {
          outcome: 'deferred',
          deferMs,
          reason: rl.storageUnavailable
            ? 'Rate limit store unavailable; deferred without burning attempts'
            : `Endpoint rate limit (${endpoint.rateLimitPerMinute}/min) deferred without burning attempts`,
        };
      }

      const reqTs = new Date().toISOString();
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: reqTs,
      });
      if (!claim.claimed) {
        if (claim.reason.toLowerCase().includes('local agent lease')) {
          return { outcome: 'deferred', deferMs: 2000, reason: claim.reason };
        }
        return { outcome: 'cancelled', reason: claim.reason };
      }

      const claimedDelivery = claim.delivery;
      const attemptNumber = claim.attemptNumber;
      this.emitDeliveryUpdated(claimedDelivery);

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
        'User-Agent': 'Zenvoket-Delivery/1.0',
        'X-Zenvoket-Event-Id': event.id,
        'X-Zenvoket-Event-Type': event.type,
        'X-Zenvoket-Timestamp': String(timestampSec),
        'X-Zenvoket-Signature': signature,
        'X-Zenvoket-Delivery-Id': delivery.id,
      };

      let statusCode: number | null = null;
      let bodyPreview: string | null = null;
      let headersPreview: Record<string, string> | null = null;
      let durationMs = 0;
      let errorMessage: string | null = null;
      let ssrfBlocked = false;

      if (endpoint.isBuiltInTestReceiver && endpoint.testReceiverToken) {
        try {
          const res = await this.deliverToBuiltInTestReceiver({
            token: endpoint.testReceiverToken,
            endpoint,
            headers,
            rawBody,
            eventId: event.id,
            eventType: event.type,
            timestampHeader: String(timestampSec),
            signatureHeader: signature,
            signal,
          });
          statusCode = res.statusCode;
          bodyPreview = res.bodyPreview;
          headersPreview = redactHeaders(res.headers);
          durationMs = res.durationMs;
        } catch (err) {
          if (signal.aborted) {
            return { outcome: 'cancelled', reason: 'Worker lease aborted during test receiver execution' };
          }
          errorMessage = (err as Error).message;
        }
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
          if (signal.aborted) {
            return { outcome: 'cancelled', reason: 'Worker lease aborted active HTTP request' };
          }
          durationMs = Date.now() - start;
          errorMessage = (err as Error).message;
          if (err instanceof SsrfBlockedError) {
            ssrfBlocked = true;
          }
        }
      }

      if (signal.aborted) {
        return { outcome: 'cancelled', reason: 'Worker lease aborted before committing outcome' };
      }

      if (
        this.deletingWorkspaces.has(delivery.workspaceId) ||
        !(await this.db.getWorkspaceById(delivery.workspaceId))
      ) {
        return { outcome: 'cancelled', reason: 'Workspace deleted during attempt' };
      }

      const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300 && !errorMessage;
      const respTs = new Date().toISOString();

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
          (claimedDelivery.dlqReplayCount || 0) > 0 ||
          claimedDelivery.dlqRecoveryStatus === 'replaying';

        const commitRes = await this.db.completeWorkerAttemptFenced({
          jobId: job.id,
          lockOwner: this.instanceId,
          attemptToken: token,
          deliveryId: delivery.id,
          workspaceId: delivery.workspaceId,
          endpointId: endpoint.id,
          jobGeneration,
          attemptInput: {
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
          },
          deliveryPatch: {
            status: 'succeeded',
            attemptCount: attemptNumber,
            completedAt: respTs,
            lastHttpStatus: statusCode,
            lastError: null,
            nextAttemptAt: null,
            ...(isDlqRecovered
              ? { dlqRecoveryStatus: 'recovered', dlqRecoveredAt: respTs }
              : {}),
          },
          endpointPatch: {
            lastSuccessfulDeliveryAt: respTs,
            circuitBreaker: {
              state: 'closed',
              consecutiveFailures: 0,
              openedAt: null,
              nextAttemptAt: null,
            },
          },
        });

        if (!commitRes.committed) {
          this.config.logger.warn(
            { jobId: job.id, deliveryId: delivery.id, reason: commitRes.reason },
            'Fenced worker completion rejected because lease or generation changed'
          );
          return { outcome: 'cancelled', reason: commitRes.reason };
        }

        this.emitDeliveryUpdated(commitRes.delivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
        if (wasFailing && commitRes.endpoint) {
          void this.notifications?.handleEndpointRecovered({
            workspaceId: delivery.workspaceId,
            endpoint: commitRes.endpoint,
            delivery: commitRes.delivery,
            httpStatus: statusCode!,
            previousConsecutiveFailures: previousFailures,
            lastFailedAt: previousFailedAt,
          });
        }
        return { outcome: 'completed' };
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

      return await this.recordFencedFailureAndSchedule({
        job,
        token,
        jobGeneration,
        delivery: claimedDelivery,
        endpoint,
        attemptNumber,
        requestTimestamp: reqTs,
        durationMs,
        httpStatus: statusCode,
        responseBodyPreview: bodyPreview,
        responseHeadersPreview: headersPreview,
        errorMessage: finalErr,
        forceNonRetryable: nonRetryable,
      });
    } finally {
      if (claimedHalfOpenProbe) {
        this.halfOpenProbing.delete(endpoint.id);
      }
      this.releaseLocalConcurrency(delivery.workspaceId, endpoint.id);
    }
  }

  private async recordFencedFailureAndSchedule(params: {
    job: DeliveryJobDoc;
    token: string;
    jobGeneration: number;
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
  }): Promise<
    | { outcome: 'retry'; nextDelayMs: number; errorMessage: string }
    | { outcome: 'dlq'; errorMessage: string }
    | { outcome: 'cancelled'; reason: string }
  > {
    const { delivery, endpoint } = params;
    const respTs = new Date().toISOString();
    const canRetry = !params.forceNonRetryable && params.attemptNumber < delivery.maxAttempts;
    const nextDelayMs = canRetry ? computeBackoffMs(params.attemptNumber, this.baseBackoffMs) : undefined;
    const nextRetryAt =
      canRetry && nextDelayMs !== undefined ? new Date(Date.now() + nextDelayMs).toISOString() : null;

    const newFailures = endpoint.circuitBreaker.consecutiveFailures + 1;
    const shouldOpenBreaker = newFailures >= 5;
    const endpointPatch = {
      lastFailedDeliveryAt: respTs,
      circuitBreaker: shouldOpenBreaker
        ? {
            state: 'open' as const,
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
    };

    const isReFailed =
      (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === 'replaying';

    const deliveryPatch: Partial<DeliveryDoc> =
      canRetry && nextDelayMs !== undefined
        ? {
            status: 'retrying',
            attemptCount: params.attemptNumber,
            nextAttemptAt: nextRetryAt,
            lastHttpStatus: params.httpStatus,
            lastError: params.errorMessage,
          }
        : {
            status: 'dlq',
            attemptCount: params.attemptNumber,
            completedAt: respTs,
            nextAttemptAt: null,
            lastHttpStatus: params.httpStatus,
            lastError: params.errorMessage,
            dlqReason: params.errorMessage,
            dlqEnteredAt: respTs,
            dlqRecoveryStatus: isReFailed ? 're_failed' : 'in_dlq',
          };

    const commitRes = await this.db.completeWorkerAttemptFenced({
      jobId: params.job.id,
      lockOwner: this.instanceId,
      attemptToken: params.token,
      deliveryId: delivery.id,
      workspaceId: delivery.workspaceId,
      endpointId: endpoint.id,
      jobGeneration: params.jobGeneration,
      attemptInput: {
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
      },
      deliveryPatch,
      endpointPatch,
    });

    if (!commitRes.committed) {
      this.config.logger.warn(
        { jobId: params.job.id, deliveryId: delivery.id, reason: commitRes.reason },
        'Fenced failure persistence rejected because lease or generation changed'
      );
      return { outcome: 'cancelled', reason: commitRes.reason };
    }

    this.emitDeliveryUpdated(commitRes.delivery);
    const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
    this.emitEventUpdated(updatedEvent);

    if (canRetry && nextDelayMs !== undefined) {
      if (commitRes.endpoint) {
        void this.notifications?.handleDeliveryAttemptFailed({
          workspaceId: delivery.workspaceId,
          endpoint: commitRes.endpoint,
          delivery: commitRes.delivery,
          attemptNumber: params.attemptNumber,
          consecutiveFailures: newFailures,
          errorMessage: params.errorMessage,
          httpStatus: params.httpStatus,
        });
      }
      return {
        outcome: 'retry',
        nextDelayMs,
        errorMessage: params.errorMessage,
      };
    }

    if (commitRes.endpoint) {
      void this.notifications?.handleDeliveryExhausted({
        workspaceId: delivery.workspaceId,
        endpoint: commitRes.endpoint,
        delivery: commitRes.delivery,
        consecutiveFailures: newFailures,
        reason: params.errorMessage,
        httpStatus: params.httpStatus,
      });
    }
    return { outcome: 'dlq', errorMessage: params.errorMessage };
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
    signal?: AbortSignal;
  }): Promise<{
    statusCode: number;
    headers: Record<string, string>;
    bodyPreview: string;
    durationMs: number;
  }> {
    if (params.signal?.aborted) {
      throw params.signal.reason instanceof Error
        ? params.signal.reason
        : new Error('Test receiver request aborted');
    }

    const start = Date.now();
    const cfg = (await this.db.getTestReceiverConfig(params.token)) || {
      token: params.token,
      workspaceId: params.endpoint.workspaceId,
      endpointId: params.endpoint.id,
      responseStatus: 200,
      delayMs: 25,
      responseBody: JSON.stringify({ received: true, verifiedBy: 'Zenvoket-TestReceiver' }),
    };

    if (cfg.delayMs > 0) {
      const waitMs = Math.min(cfg.delayMs, params.endpoint.timeoutMs + 200);
      await new Promise<void>((resolve, reject) => {
        if (params.signal?.aborted) {
          reject(new Error('Test receiver delay aborted'));
          return;
        }
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error('Test receiver delay aborted'));
        };
        const timer = setTimeout(() => {
          params.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        params.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }

    if (params.signal?.aborted) {
      throw new Error('Test receiver request aborted');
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
      !params.signal?.aborted &&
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
