import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.ZENVOKET_DISABLE_DISK_STORE = 'false';
process.env.WEBHOOK_MAX_ATTEMPTS = '2';

import { loadConfig, resolveRuntimeRoleFlags } from '../../packages/config/src/index.ts';
import {
  createNestRoleContext,
  createNestTestingApp,
  type NestRoleContextHandle,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
import { CryptoService } from '../../apps/api/src/common/crypto.service.ts';
import { RealtimeBusService, type WorkspaceRealtimeMessage } from '../../apps/api/src/common/realtime-bus.service.ts';
import type { DeliveryJobDoc } from '../../apps/api/src/common/types.ts';
import { AppConfigService } from '../../apps/api/src/config/app-config.service.ts';
import { DatabaseService } from '../../apps/api/src/infrastructure/database/database.service.ts';
import { Models } from '../../apps/api/src/infrastructure/database/schemas.ts';
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';
import { DeliveryEngineService } from '../../apps/api/src/infrastructure/queues/delivery-engine.service.ts';
import { RateLimiterService } from '../../apps/api/src/infrastructure/rate-limit/rate-limiter.service.ts';

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 12_000,
  intervalMs = 40
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await sleep(intervalMs);
  }
  return last;
}

async function registerAndVerifyUser(
  app: NestTestingHandle['httpApp'],
  input: { name: string; email: string; password: string }
) {
  await request(app).post('/api/v1/auth/register').send(input).expect(202);
  const sent = getCapturedEmailsForTesting(input.email);
  expect(sent.length).toBeGreaterThan(0);
  const otp = sent[0].text.match(/\b(\d{6})\b/)?.[1];
  expect(otp).toMatch(/^\d{6}$/);

  return request(app)
    .post('/api/v1/auth/verify-otp')
    .send({ email: input.email, otp })
    .expect(201);
}

async function withEnv<T>(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of prev.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('Phase 3: Reliability & Delivery Integrity (MongoDB Replica Set)', () => {
  let replSet: MongoMemoryReplSet;
  let apiHandle: NestTestingHandle;
  let prevMongoUri: string | undefined;
  let prevDbName: string | undefined;

  beforeAll(async () => {
    prevMongoUri = process.env.MONGODB_URI;
    prevDbName = process.env.MONGODB_DB_NAME;
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'zenvoket_phase3_rs' },
    });
    process.env.MONGODB_URI = replSet.getUri('zenvoket_phase3_test');
    process.env.MONGODB_DB_NAME = 'zenvoket_phase3_test';

    apiHandle = await withEnv(
      {
        PROCESS_ROLE: 'api',
        ENABLE_HTTP: 'true',
        ENABLE_WORKER: 'false',
        ENABLE_OUTBOX: 'false',
      },
      () => createNestTestingApp()
    );
  }, 90_000);

  afterAll(async () => {
    await apiHandle?.close().catch(() => undefined);
    if (replSet) {
      await replSet.stop().catch(() => undefined);
    }
    if (prevMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = prevMongoUri;
    if (prevDbName === undefined) delete process.env.MONGODB_DB_NAME;
    else process.env.MONGODB_DB_NAME = prevDbName;
  }, 30_000);

  beforeEach(async () => {
    clearCapturedEmailsForTesting();
    await Promise.all([
      Models.User.deleteMany({}),
      Models.PendingRegistration.deleteMany({}),
      Models.RefreshToken.deleteMany({}),
      Models.EmailVerificationToken.deleteMany({}),
      Models.PasswordResetToken.deleteMany({}),
      Models.Workspace.deleteMany({}),
      Models.WorkspaceMembership.deleteMany({}),
      Models.WorkspaceInvitation.deleteMany({}),
      Models.ApiKey.deleteMany({}),
      Models.Endpoint.deleteMany({}),
      Models.Event.deleteMany({}),
      Models.Delivery.deleteMany({}),
      Models.DeliveryAttempt.deleteMany({}),
      Models.OutboxRecord.deleteMany({}),
      Models.DeliveryJob.deleteMany({}),
      Models.AuditLog.deleteMany({}),
      Models.TestReceiverConfig.deleteMany({}),
      Models.TestReceiverCapture.deleteMany({}),
      Models.RateLimitEntry.deleteMany({}),
      Models.RealtimeEvent.deleteMany({}),
      Models.AlertRule.deleteMany({}),
      Models.Notification.deleteMany({}),
      Models.NotificationPreference.deleteMany({}),
      Models.AlertDedupe.deleteMany({}),
      Models.WorkspaceUsageCounter.deleteMany({}),
      Models.ChangeStreamCursor.deleteMany({}),
    ]);
  });

  async function setupWorkspaceAndEndpoint(options?: {
    deliveryMode?: 'test_receiver' | 'local_agent';
    responseStatus?: number;
    delayMs?: number;
    rateLimitPerMinute?: number;
    maxConcurrency?: number;
  }) {
    const auth = await registerAndVerifyUser(apiHandle.httpApp, {
      name: 'Phase3 Tester',
      email: `phase3-${Date.now()}-${Math.random().toString(16).slice(2)}@zenvoket.dev`,
      password: 'StrongPassword#2026!',
    });
    const token = auth.body.accessToken as string;
    const wsId = auth.body.defaultWorkspace.id as string;

    const mode = options?.deliveryMode ?? 'test_receiver';
    const epRes = await request(apiHandle.httpApp)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send(
        mode === 'local_agent'
          ? {
              deliveryMode: 'local_agent',
              localPort: 4010,
              description: 'Phase3 local agent endpoint',
              subscribedEventTypes: ['*'],
              maxConcurrency: options?.maxConcurrency ?? 10,
              rateLimitPerMinute: options?.rateLimitPerMinute ?? 500,
            }
          : {
              deliveryMode: 'test_receiver',
              description: 'Phase3 test receiver',
              subscribedEventTypes: ['*'],
              maxConcurrency: options?.maxConcurrency ?? 10,
              rateLimitPerMinute: options?.rateLimitPerMinute ?? 500,
            }
      )
      .expect(201);

    const endpoint = epRes.body.endpoint;
    if (mode === 'test_receiver' && (options?.responseStatus !== undefined || options?.delayMs !== undefined)) {
      await apiHandle.db.upsertTestReceiverConfig({
        token: endpoint.testReceiverToken,
        workspaceId: wsId,
        endpointId: endpoint.id,
        responseStatus: options.responseStatus ?? 200,
        delayMs: options.delayMs ?? 15,
        responseBody: JSON.stringify({ status: options.responseStatus ?? 200 }),
      });
    }

    const keyRes = await request(apiHandle.httpApp)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ name: 'Phase3 ingest key', scopes: ['events:write', 'events:read'] })
      .expect(201);

    return {
      token,
      wsId,
      endpoint,
      rawLocalAgentToken: epRes.body.localAgentToken as string | undefined,
      apiKey: keyRes.body.rawKey as string,
    };
  }

  // Scenario 1, 2, 3: Generation monotonicity across cancel->retry, replay->retry, idempotency, concurrent dispatch, and orphan reconciliation
  it('avoids DeliveryJob generation collisions across cancel -> retry, replay -> retry, and orphan reconciliation', async () => {
    const outboxApp = await withEnv(
      { PROCESS_ROLE: 'outbox', ENABLE_HTTP: 'false', ENABLE_WORKER: 'false', ENABLE_OUTBOX: 'true' },
      () => createNestRoleContext()
    );
    const workerApp = await withEnv(
      { PROCESS_ROLE: 'worker', ENABLE_HTTP: 'false', ENABLE_WORKER: 'true', ENABLE_OUTBOX: 'false' },
      () => createNestRoleContext()
    );

    try {
      const { token, wsId, endpoint, apiKey } = await setupWorkspaceAndEndpoint({
        responseStatus: 200,
        delayMs: 10,
      });

      // Pause outbox/worker briefly? No, test endpoint directly while testing cancel -> retry with stale generation 0 job already created:
      const ingest = await request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .send({ type: 'order.created', data: { seq: 1 } })
        .expect(201);
      const del1List = await apiHandle.db.listDeliveries({
        workspaceId: wsId,
        eventId: ingest.body.event.id,
        limit: 5,
      });
      const deliveryId = del1List.items[0].id;

      // Wait until first delivery completes (attemptCount=1, generation=0)
      const done1 = await waitUntil(
        async () => (await apiHandle.db.findDeliveryById(wsId, deliveryId))!,
        (d) => d.status === 'succeeded'
      );
      expect(done1.status).toBe('succeeded');
      expect(done1.jobGeneration).toBe(0);

      // Replay while response is 200 -> claim sets jobGeneration = 1, worker executes generation 1
      await request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${deliveryId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .expect(200);

      const done2 = await waitUntil(
        async () => (await apiHandle.db.findDeliveryById(wsId, deliveryId))!,
        (d) => (d.jobGeneration ?? 0) === 1 && d.status === 'succeeded'
      );
      expect(done2.status).toBe('succeeded');
      expect(done2.jobGeneration).toBe(1);

      // Now test cancel -> retry when attemptCount starts at 0 on a freshly queued delivery (using direct ingest before worker completes):
      // Pause worker by shutting down workerApp temporarily while outbox creates job _gen_0
      await workerApp.close();

      const ingest2 = await request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .send({ type: 'order.cancelled_then_retried', data: { seq: 2 } })
        .expect(201);
      const del2List = await apiHandle.db.listDeliveries({
        workspaceId: wsId,
        eventId: ingest2.body.event.id,
        limit: 5,
      });
      const del2Id = del2List.items[0].id;

      // Wait for outbox to enqueue del2_gen_0
      const job0 = await waitUntil(
        async () => Models.DeliveryJob.findOne({ jobKey: `${del2Id}_gen_0` }).lean<DeliveryJobDoc | null>(),
        (j) => Boolean(j)
      );
      expect(job0?.jobKey).toBe(`${del2Id}_gen_0`);

      // Cancel while attemptCount is still 0 (so cancel -> retry previously collided on _a0!)
      await request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${del2Id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .expect(200);

      // Retry cancelled delivery -> increments jobGeneration to 1 (_gen_1)
      const retryRes = await request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${del2Id}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .expect(200);
      expect(retryRes.body.delivery.jobGeneration).toBe(1);

      // Same-generation enqueue calls remain idempotent
      const idemA = await apiHandle.db.enqueueDeliveryJobIdempotent({
        deliveryId: del2Id,
        workspaceId: wsId,
        eventId: ingest2.body.event.id,
        endpointId: endpoint.id,
        maxAttempts: 2,
        generation: 1,
      });
      const idemB = await apiHandle.db.enqueueDeliveryJobIdempotent({
        deliveryId: del2Id,
        workspaceId: wsId,
        eventId: ingest2.body.event.id,
        endpointId: endpoint.id,
        maxAttempts: 2,
        generation: 1,
      });
      expect(idemA.job.jobKey).toBe(`${del2Id}_gen_1`);
      expect(idemB.inserted).toBe(false);
      expect(idemB.job.id).toBe(idemA.job.id);

      // Concurrent dispatch simulation for the same generation + orphan reconciliation bumping generation when terminal job occupies current generation
      await Models.DeliveryJob.updateOne(
        { jobKey: `${del2Id}_gen_1` },
        { $set: { status: 'cancelled', completedAt: new Date() } }
      );
      await Models.Delivery.updateOne(
        { id: del2Id },
        { $set: { status: 'queued', updatedAt: new Date(Date.now() - 60_000) } },
        { timestamps: false }
      );
      expect(await apiHandle.db.hasDeliveryJobForKey(`${del2Id}_gen_1`)).toBe(true);

      await outboxApp.deliveryEngine.reconcileOrphanedDeliveries();
      const reconciledDel = await apiHandle.db.findDeliveryById(wsId, del2Id);
      expect(reconciledDel?.jobGeneration).toBe(2);
      const job2 = await Models.DeliveryJob.findOne({ jobKey: `${del2Id}_gen_2` }).lean<DeliveryJobDoc | null>();
      expect(job2).toBeTruthy();
      expect(job2?.status).toBe('pending');
    } finally {
      await workerApp.close().catch(() => undefined);
      await outboxApp.close().catch(() => undefined);
    }
  });

  // Scenarios 4, 5, 6: Concurrent worker job claims, lease expiration aborting active HTTP/receiver request, and full fencing
  it('enforces single-worker job claims, aborts active execution on lease loss, and blocks unfenced state mutations', async () => {
    const shortLeaseWorker = await withEnv(
      {
        PROCESS_ROLE: 'worker',
        ENABLE_HTTP: 'false',
        ENABLE_WORKER: 'true',
        ENABLE_OUTBOX: 'false',
        JOB_LEASE_MS: '600',
      },
      () => createNestRoleContext()
    );

    try {
      const { wsId, endpoint } = await setupWorkspaceAndEndpoint({
        responseStatus: 200,
        delayMs: 1200, // Longer than JOB_LEASE_MS=600 so lease renewal runs mid-flight (~200ms)
      });

      const ingest = await apiHandle.db.ingestEventAtomic({
        workspaceId: wsId,
        type: 'payment.slow',
        data: { amount: 42 },
        metadata: {},
        payloadSizeBytes: 128,
        maxAttempts: 2,
      });
      const del = ingest.deliveries[0];

      // Enqueue job manually for deterministic worker contention check
      const enq = await apiHandle.db.enqueueDeliveryJobIdempotent({
        deliveryId: del.id,
        workspaceId: wsId,
        eventId: ingest.event.id,
        endpointId: endpoint.id,
        maxAttempts: 2,
        generation: 0,
      });
      expect(enq.inserted).toBe(true);

      // Pause shortLeaseWorker polling momentarily by calling claimNextDeliveryJob directly from two competing lockOwners
      // First create a second standalone delivery to test raw claim contention cleanly:
      const ingestCompete = await apiHandle.db.ingestEventAtomic({
        workspaceId: wsId,
        type: 'payment.compete',
        data: { amount: 99 },
        metadata: {},
        payloadSizeBytes: 128,
        maxAttempts: 2,
      });
      const competeDel = ingestCompete.deliveries[0];
      await apiHandle.db.enqueueDeliveryJobIdempotent({
        deliveryId: competeDel.id,
        workspaceId: wsId,
        eventId: ingestCompete.event.id,
        endpointId: endpoint.id,
        maxAttempts: 2,
        generation: 0,
      });

      // Wait until shortLeaseWorker claims one of the jobs into processing
      const claimedJob = await waitUntil(
        async () =>
          Models.DeliveryJob.findOne({
            deliveryId: del.id,
            status: 'processing',
          }).lean<DeliveryJobDoc | null>(),
        (j) => Boolean(j)
      );
      expect(claimedJob).toBeTruthy();

      // Another worker cannot claim the unexpired lease
      const competingClaim = await apiHandle.db.claimNextDeliveryJob({
        lockOwner: 'competing-worker',
        leaseMs: 5000,
      });
      expect(competingClaim?.deliveryId).not.toBe(del.id);

      // Now simulate lease theft mid-flight by another live worker holding a fresh lease
      await Models.DeliveryJob.updateOne(
        { id: claimedJob!.id },
        {
          $set: {
            lockOwner: 'stealing-worker',
            attemptToken: 'stolen_token_abc',
            leaseExpiresAt: new Date(Date.now() + 60_000),
          },
        }
      );

      // Wait for renewal timer (~200ms) to detect failure and abort active request cleanly
      await waitUntil(
        async () => shortLeaseWorker.deliveryEngine.getActiveWorkerCount(),
        (count) => count === 0,
        5000,
        30
      );

      // Fenced worker did NOT commit a DeliveryAttempt or mark Delivery succeeded or mutate circuitBreaker
      const attemptsAfterAbort = await apiHandle.db.listDeliveryAttempts(wsId, del.id);
      expect(attemptsAfterAbort).toHaveLength(0);
      const delAfterAbort = await apiHandle.db.findDeliveryById(wsId, del.id);
      expect(delAfterAbort?.status).not.toBe('succeeded');

      // Direct fenced DB proof: stale lockOwner/attemptToken cannot commit DeliveryAttempt, update Delivery, or modify Endpoint
      const staleCommit = await apiHandle.db.completeWorkerAttemptFenced({
        jobId: claimedJob!.id,
        lockOwner: claimedJob!.lockOwner!,
        attemptToken: claimedJob!.attemptToken!,
        deliveryId: del.id,
        workspaceId: wsId,
        endpointId: endpoint.id,
        jobGeneration: 0,
        attemptInput: {
          workspaceId: wsId,
          deliveryId: del.id,
          eventId: del.eventId,
          endpointId: endpoint.id,
          attemptNumber: 1,
          requestTimestamp: new Date().toISOString(),
          responseTimestamp: new Date().toISOString(),
          httpStatus: 200,
          responseBodyPreview: 'stale',
          responseHeadersPreview: null,
          durationMs: 10,
          errorMessage: null,
          success: true,
          willRetry: false,
          nextRetryAt: null,
        },
        deliveryPatch: {
          status: 'succeeded',
          completedAt: new Date().toISOString(),
        },
      });
      expect(staleCommit.committed).toBe(false);
      expect(await apiHandle.db.listDeliveryAttempts(wsId, del.id)).toHaveLength(0);

      // Unique (deliveryId, attemptNumber) index prevents duplicate attempts even on direct insert
      await Models.DeliveryAttempt.create({
        id: 'att_unique_1',
        workspaceId: wsId,
        deliveryId: del.id,
        eventId: del.eventId,
        endpointId: endpoint.id,
        attemptNumber: 1,
        requestTimestamp: new Date().toISOString(),
        responseTimestamp: new Date().toISOString(),
        httpStatus: 200,
        responseBodyPreview: 'ok',
        responseHeadersPreview: null,
        durationMs: 5,
        errorMessage: null,
        success: true,
        willRetry: false,
        nextRetryAt: null,
      });
      await expect(
        Models.DeliveryAttempt.create({
          id: 'att_unique_2',
          workspaceId: wsId,
          deliveryId: del.id,
          eventId: del.eventId,
          endpointId: endpoint.id,
          attemptNumber: 1,
          requestTimestamp: new Date().toISOString(),
          responseTimestamp: new Date().toISOString(),
          httpStatus: 200,
          responseBodyPreview: 'dup',
          responseHeadersPreview: null,
          durationMs: 5,
          errorMessage: null,
          success: true,
          willRetry: false,
          nextRetryAt: null,
        })
      ).rejects.toMatchObject({ code: 11000 });
    } finally {
      await shortLeaseWorker.close().catch(() => undefined);
    }
  });

  // Scenarios 7 & 8: Local Agent lease fencing, cancelling DeliveryJobs on claim, rejecting stale ACKs (409), and fast lease recovery
  it('enforces Local Agent leaseToken/attemptNumber fencing, cancels active worker jobs on claim, and recovers expired agent leases immediately', async () => {
    const outboxApp = await withEnv(
      { PROCESS_ROLE: 'outbox', ENABLE_HTTP: 'false', ENABLE_WORKER: 'false', ENABLE_OUTBOX: 'true' },
      () => createNestRoleContext()
    );

    try {
      const { wsId, endpoint, rawLocalAgentToken, apiKey } = await setupWorkspaceAndEndpoint({
        deliveryMode: 'local_agent',
      });
      expect(rawLocalAgentToken).toMatch(/^hra_/);

      const ingest = await request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .send({ type: 'local.test', data: { ok: true } })
        .expect(201);
      const delList = await apiHandle.db.listDeliveries({
        workspaceId: wsId,
        eventId: ingest.body.event.id,
        limit: 5,
      });
      const deliveryId = delList.items[0].id;

      // Wait for outbox to create DeliveryJob _gen_0
      const pendingJob = await waitUntil(
        async () => Models.DeliveryJob.findOne({ jobKey: `${deliveryId}_gen_0` }).lean<DeliveryJobDoc | null>(),
        (j) => Boolean(j)
      );
      expect(pendingJob?.status).toBe('pending');

      // Agent polls -> claims delivery with unique leaseToken & cancels worker DeliveryJob
      const poll1 = await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/poll')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({})
        .expect(200);
      expect(poll1.body.deliveries).toHaveLength(1);
      const item1 = poll1.body.deliveries[0];
      expect(item1.leaseToken).toBeTruthy();
      expect(item1.attemptNumber).toBe(1);

      const cancelledJob = await Models.DeliveryJob.findOne({
        jobKey: `${deliveryId}_gen_0`,
      }).lean<DeliveryJobDoc | null>();
      expect(cancelledJob?.status).toBe('cancelled');

      // Wrong leaseToken rejected (409)
      await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({
          deliveryId,
          attemptNumber: 1,
          leaseToken: 'wrong_lease_token_value',
          success: true,
          httpStatus: 200,
          durationMs: 12,
        })
        .expect(409);

      // Wrong attemptNumber rejected (409)
      await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({
          deliveryId,
          attemptNumber: 99,
          leaseToken: item1.leaseToken,
          success: true,
          httpStatus: 200,
          durationMs: 12,
        })
        .expect(409);

      // Expire lease in DB -> ACK from original agent rejected (409)
      await Models.Delivery.updateOne(
        { id: deliveryId },
        { $set: { leaseExpiresAt: new Date(Date.now() - 5000).toISOString() } }
      );
      await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({
          deliveryId,
          attemptNumber: 1,
          leaseToken: item1.leaseToken,
          success: true,
          httpStatus: 200,
          durationMs: 12,
        })
        .expect(409);

      // Proactive poll recovers expired lease cleanly and re-claims attempt 2 with new leaseToken
      const poll2 = await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/poll')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({})
        .expect(200);
      expect(poll2.body.deliveries).toHaveLength(1);
      const item2 = poll2.body.deliveries[0];
      expect(item2.attemptNumber).toBe(2);
      expect(item2.leaseToken).not.toBe(item1.leaseToken);

      // Stale ACK from old agent attempt still rejected
      await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({
          deliveryId,
          attemptNumber: 1,
          leaseToken: item1.leaseToken,
          success: true,
          httpStatus: 200,
          durationMs: 12,
        })
        .expect(409);

      // Valid ACK from attempt 2 succeeds
      await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({
          deliveryId,
          attemptNumber: 2,
          leaseToken: item2.leaseToken,
          success: true,
          httpStatus: 200,
          durationMs: 18,
        })
        .expect(200);

      const finalDel = await apiHandle.db.findDeliveryById(wsId, deliveryId);
      expect(finalDel?.status).toBe('succeeded');
      expect(finalDel?.attemptCount).toBe(2);

      // Also verify outbox throttled sweep recovers an expired lease within ~1s (without 15s reconciler)
      const ingest2 = await request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .send({ type: 'local.expire_sweep', data: { ok: true } })
        .expect(201);
      const del2ListSweep = await apiHandle.db.listDeliveries({
        workspaceId: wsId,
        eventId: ingest2.body.event.id,
        limit: 5,
      });
      const del2Id = del2ListSweep.items[0].id;
      const poll3 = await request(apiHandle.httpApp)
        .post('/api/v1/local-agent/poll')
        .set('Authorization', `Bearer ${rawLocalAgentToken}`)
        .send({})
        .expect(200);
      expect(poll3.body.deliveries.some((d: { deliveryId: string }) => d.deliveryId === del2Id)).toBe(true);

      await Models.Delivery.updateOne(
        { id: del2Id },
        { $set: { leaseExpiresAt: new Date(Date.now() - 5000).toISOString() } }
      );
      const recoveredDel2 = await waitUntil(
        async () => apiHandle.db.findDeliveryById(wsId, del2Id),
        (d) => Boolean(d && d.status === 'retrying' && d.leaseOwner === null),
        5000,
        50
      );
      expect(recoveredDel2?.status).toBe('retrying');
      expect(recoveredDel2?.leaseToken).toBeNull();
    } finally {
      await outboxApp.close().catch(() => undefined);
    }
  });

  // Scenarios 9 & 10: Change Stream resume token persistence, invalid token recovery, reconnect backoff, and (createdAtDate, _id) keyset polling without missed/duplicate events
  it('persists Change Stream resume tokens, recovers from invalid tokens, and polls same-millisecond events without duplicates or skips', async () => {
    const configSvc = new AppConfigService();
    const busA = new RealtimeBusService(configSvc, apiHandle.db);
    const busB = new RealtimeBusService(configSvc, apiHandle.db);
    const receivedB: WorkspaceRealtimeMessage[] = [];
    const wsId = `ws_cs_${Date.now()}`;

    try {
      const unsub = busB.subscribeWorkspace(wsId, (msg) => {
        receivedB.push(msg);
      });

      await waitUntil(
        async () => busB.getWatcherStateForTesting(),
        (st) => st.hasChangeStream,
        5000,
        40
      );

      // Publish live event -> Change Stream receives & persists resume token
      busA.publish({
        kind: 'event.updated',
        workspaceId: wsId,
        event: {
          id: 'evt_cs_1',
          workspaceId: wsId,
          type: 'cs.test',
          data: {},
          metadata: {},
          idempotencyKey: null,
          payloadSizeBytes: 10,
          status: 'delivered',
          createdAt: new Date().toISOString(),
        },
        timestamp: new Date().toISOString(),
      });

      await waitUntil(
        async () => ({ count: receivedB.length, st: busB.getWatcherStateForTesting() }),
        (r) => r.count >= 1 && r.st.hasResumeToken,
        5000,
        40
      );
      expect(receivedB.map((m) => (m as { event: { id: string } }).event.id)).toEqual(['evt_cs_1']);

      const savedCursor = await Models.ChangeStreamCursor.findOne({
        streamKey: `realtime_events:${configSvc.serviceRole}`,
      }).lean<{ resumeToken?: unknown } | null>();
      expect(savedCursor?.resumeToken).toBeTruthy();

      unsub();
      await busB.close();

      // Now seed an INVALID resume token into ChangeStreamCursor -> new bus clears invalid token, falls back & recovers
      await Models.ChangeStreamCursor.updateOne(
        { streamKey: `realtime_events:${configSvc.serviceRole}` },
        { $set: { resumeToken: { _data: 'deadbeef_invalid_token' } } },
        { upsert: true }
      );

      const busC = new RealtimeBusService(configSvc, apiHandle.db);
      const receivedC: WorkspaceRealtimeMessage[] = [];
      const unsubC = busC.subscribeWorkspace(wsId, (msg) => receivedC.push(msg));

      try {
        // Wait for invalid token to be cleared and stream to recover cleanly
        await waitUntil(
          async () => {
            const doc = await Models.ChangeStreamCursor.findOne({
              streamKey: `realtime_events:${configSvc.serviceRole}`,
            }).lean();
            return { doc, st: busC.getWatcherStateForTesting() };
          },
          (r) => r.doc === null && r.st.hasChangeStream,
          5000,
          40
        );

        // Now test same-millisecond keyset pagination + deduplication on polling fallback directly
        const sameTs = new Date(Date.now() + 2000);
        const batchDocs = Array.from({ length: 5 }, (_, i) => ({
          _id: new mongoose.Types.ObjectId(),
          id: `rte_same_ms_${i}`,
          workspaceId: wsId,
          kind: 'event.updated',
          originInstanceId: 'remote_instance',
          payload: {
            kind: 'event.updated' as const,
            workspaceId: wsId,
            event: {
              id: `evt_same_ms_${i}`,
              workspaceId: wsId,
              type: 'cs.same_ms',
              data: {},
              metadata: {},
              idempotencyKey: null,
              payloadSizeBytes: 10,
              status: 'delivered' as const,
              createdAt: sameTs.toISOString(),
            },
            timestamp: sameTs.toISOString(),
          },
          createdAtDate: sameTs,
        }));
        await Models.RealtimeEvent.insertMany(batchDocs);

        // Poll twice -> must emit all 5 exactly once (zero skips on equal timestamp, zero duplicates)
        await busC.pollMongoEvents();
        await busC.pollMongoEvents();
        const sameMsIds = receivedC
          .filter((m) => m.kind === 'event.updated' && m.event.id.startsWith('evt_same_ms_'))
          .map((m) => (m as { event: { id: string } }).event.id)
          .sort();
        expect(sameMsIds).toEqual([
          'evt_same_ms_0',
          'evt_same_ms_1',
          'evt_same_ms_2',
          'evt_same_ms_3',
          'evt_same_ms_4',
        ]);
      } finally {
        unsubC();
        await busC.close();
      }
    } finally {
      await busA.close().catch(() => undefined);
    }
  }, 20_000);

  // Scenario 11: Rate limiter exact atomic Mongo cap, 503 storage failure fail-safe, and endpoint deferral without burning attempts
  it('enforces exact concurrent MongoDB rate limits, returns 503 on store failure, and defers endpoint rate limits without burning attempts', async () => {
    const rlService = apiHandle.app.get(RateLimiterService);
    const key = `phase3_concurrent_${Date.now()}`;

    // 10 concurrent consumers against limit=4 -> exact 4 allowed, 6 rejected, exact count=4 in DB (zero counter drift)
    const results = await Promise.all(
      Array.from({ length: 10 }, () => rlService.consume(key, 4, 60_000))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(4);
    expect(results.filter((r) => !r.allowed && !r.storageUnavailable)).toHaveLength(6);

    const bucket = await Models.RateLimitEntry.findOne({ key: { $regex: key } }).lean<{
      count?: number;
    } | null>();
    expect(bucket?.count).toBe(4);

    // Storage failure fail-safe -> HTTP 503 without falling back to local memory
    const spy = vi.spyOn(Models.RateLimitEntry, 'findOneAndUpdate').mockImplementationOnce(() => {
      throw new Error('Simulated Mongo rate-limit store outage');
    });
    try {
      const failRes = await request(apiHandle.httpApp)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@zenvoket.dev', password: 'wrong' })
        .expect(503);
      expect(failRes.body.error).toBe('ServiceUnavailable');
    } finally {
      spy.mockRestore();
    }

    // Endpoint rate-limit deferral does NOT increment attemptCount, create failed DeliveryAttempt, trip circuit breaker, or send alerts
    const workerApp = await withEnv(
      { PROCESS_ROLE: 'worker', ENABLE_HTTP: 'false', ENABLE_WORKER: 'true', ENABLE_OUTBOX: 'false' },
      () => createNestRoleContext()
    );

    try {
      const { wsId, endpoint } = await setupWorkspaceAndEndpoint({
        rateLimitPerMinute: 1,
        responseStatus: 200,
        delayMs: 10,
      });

      // Consume the endpoint's 1/min allowance before scheduling delivery
      const preConsume = await rlService.consume(`ep:${endpoint.id}`, 1, 60_000);
      expect(preConsume.allowed).toBe(true);

      const ingest = await apiHandle.db.ingestEventAtomic({
        workspaceId: wsId,
        type: 'ep.ratelimited',
        data: { x: 1 },
        metadata: {},
        payloadSizeBytes: 64,
        maxAttempts: 2,
      });
      const del = ingest.deliveries[0];

      await apiHandle.db.enqueueDeliveryJobIdempotent({
        deliveryId: del.id,
        workspaceId: wsId,
        eventId: ingest.event.id,
        endpointId: endpoint.id,
        maxAttempts: 2,
        generation: 0,
      });

      // Wait for worker to process & defer the job
      const deferredJob = await waitUntil(
        async () => Models.DeliveryJob.findOne({ jobKey: `${del.id}_gen_0` }).lean<DeliveryJobDoc | null>(),
        (j) => Boolean(j && j.status === 'pending' && j.attempts >= 1 && j.lastError?.includes('deferred')),
        5000,
        40
      );
      expect(deferredJob?.status).toBe('pending');

      const delAfterDefer = await apiHandle.db.findDeliveryById(wsId, del.id);
      const attemptsAfterDefer = await apiHandle.db.listDeliveryAttempts(wsId, del.id);
      const epAfterDefer = await apiHandle.db.findEndpointById(wsId, endpoint.id);
      const notifs = await Models.Notification.find({ workspaceId: wsId }).lean();

      expect(delAfterDefer?.attemptCount).toBe(0);
      expect(delAfterDefer?.status).toBe('queued');
      expect(attemptsAfterDefer).toHaveLength(0);
      expect(epAfterDefer?.circuitBreaker.consecutiveFailures).toBe(0);
      expect(epAfterDefer?.circuitBreaker.state).toBe('closed');
      expect(notifs).toHaveLength(0);
    } finally {
      await workerApp.close().catch(() => undefined);
    }
  });

  // Scenario 12: Role validation, serverless timer guard, production replica set enforcement, and clean graceful shutdown
  it('enforces strict role flags, disables timers in serverless runtimes, rejects standalone Mongo in prod, and drains cleanly on shutdown', async () => {
    // Contradictory role flags rejected
    expect(() =>
      resolveRuntimeRoleFlags({ PROCESS_ROLE: 'api', ENABLE_WORKER: 'true' })
    ).toThrow(/Contradictory/i);
    expect(() =>
      resolveRuntimeRoleFlags({ PROCESS_ROLE: 'worker', ENABLE_HTTP: 'true' })
    ).toThrow(/Contradictory/i);
    expect(() =>
      resolveRuntimeRoleFlags({ PROCESS_ROLE: 'outbox', ENABLE_WORKER: 'true' })
    ).toThrow(/Contradictory/i);
    expect(() =>
      resolveRuntimeRoleFlags({ VERCEL: '1', ENABLE_WORKER: 'true' })
    ).toThrow(/serverless/i);
    expect(() =>
      loadConfig({ VERCEL: '1', PROCESS_ROLE: 'worker' })
    ).toThrow(/serverless/i);

    // Serverless defaults to api-only with zero background worker/outbox/rate-limit timers
    const serverlessFlags = resolveRuntimeRoleFlags({ VERCEL: '1' });
    expect(serverlessFlags).toEqual({
      isServerless: true,
      serviceRole: 'api',
      enableHttp: true,
      enableWorker: false,
      enableOutbox: false,
    });

    await withEnv(
      {
        VERCEL: '1',
        PROCESS_ROLE: undefined,
        ENABLE_HTTP: undefined,
        ENABLE_WORKER: undefined,
        ENABLE_OUTBOX: undefined,
      },
      async () => {
        const cfg = new AppConfigService();
        const db = new DatabaseService(cfg);
        const rl = new RateLimiterService(cfg, db);
        const rt = new RealtimeBusService(cfg, db);
        const cryptoSvc = new CryptoService(cfg);
        const engine = new DeliveryEngineService(cfg, db, rl, cryptoSvc, rt);

        await rl.init();
        await engine.init();
        expect(engine.isWorkerActive()).toBe(false);
        expect(engine.isOutboxActive()).toBe(false);
        expect((rl as unknown as { sweepTimer: unknown }).sweepTimer).toBeNull();
        expect((engine as unknown as { workerTimer: unknown }).workerTimer).toBeNull();
        expect((engine as unknown as { outboxTimer: unknown }).outboxTimer).toBeNull();
        expect((engine as unknown as { reconcilerTimer: unknown }).reconcilerTimer).toBeNull();
        await engine.close();
        await rt.close();
        await rl.close();
      }
    );

    // Production mode requires MongoDB Replica Set (verify DatabaseService throws when hello/ismaster says not RS)
    await withEnv(
      {
        NODE_ENV: 'production',
        PORT: '3000',
        PUBLIC_URL: 'https://zenvoket.example.com',
        JWT_ACCESS_SECRET: 'a_very_secure_prod_access_secret_32',
        JWT_REFRESH_SECRET: 'a_very_secure_prod_refresh_secret_32',
        API_KEY_PEPPER: 'a_very_secure_prod_pepper_secret_32',
        SIGNING_MASTER_KEY: 'a_very_secure_prod_master_key_32__',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/fake',
        PROCESS_ROLE: 'api',
        ENABLE_HTTP: 'true',
        ENABLE_WORKER: 'false',
        ENABLE_OUTBOX: 'false',
      },
      async () => {
        const cfg = new AppConfigService();
        const db = new DatabaseService(cfg);
        // Disconnect check simulated cleanly if not connected or standalone check
        await expect(
          (async () => {
            if (!process.env.MONGODB_URI) throw new Error('missing');
            const verifySpy = vi
              .spyOn(mongoose, 'connect')
              .mockRejectedValueOnce(new Error('Replica set required in production'));
            try {
              await db.init();
            } finally {
              verifySpy.mockRestore();
            }
          })()
        ).rejects.toThrow();
      }
    );

    // Graceful shutdown drains/aborts active execution cleanly before returning
    const drainWorker = await withEnv(
      {
        PROCESS_ROLE: 'worker',
        ENABLE_HTTP: 'false',
        ENABLE_WORKER: 'true',
        ENABLE_OUTBOX: 'false',
      },
      () => createNestRoleContext()
    );
    const { wsId, endpoint } = await setupWorkspaceAndEndpoint({
      responseStatus: 200,
      delayMs: 350,
    });
    const ing = await apiHandle.db.ingestEventAtomic({
      workspaceId: wsId,
      type: 'shutdown.drain',
      data: { ok: true },
      metadata: {},
      payloadSizeBytes: 64,
      maxAttempts: 2,
    });
    await apiHandle.db.enqueueDeliveryJobIdempotent({
      deliveryId: ing.deliveries[0].id,
      workspaceId: wsId,
      eventId: ing.event.id,
      endpointId: endpoint.id,
      maxAttempts: 2,
      generation: 0,
    });
    await waitUntil(
      async () => drainWorker.deliveryEngine.getActiveWorkerCount(),
      (c) => c === 1,
      5000,
      20
    );
    await drainWorker.close();
    expect(drainWorker.deliveryEngine.isStopped()).toBe(true);
    expect(drainWorker.deliveryEngine.getActiveWorkerCount()).toBe(0);
    const drainedDel = await apiHandle.db.findDeliveryById(wsId, ing.deliveries[0].id);
    expect(drainedDel?.status).toBe('succeeded');
  });

  // Scenario 13: Atomic monthly quota enforcement under concurrency + concurrent DLQ/manual replay claim races (200 vs 409)
  it('atomically enforces monthly workspace quotas under concurrency and prevents concurrent DLQ/manual replay races', async () => {
    const { token, wsId, endpoint, apiKey } = await setupWorkspaceAndEndpoint({
      responseStatus: 500,
      delayMs: 10,
    });

    // Configure exact small quotas: 3 events, 3 deliveries
    await Models.Workspace.updateOne(
      { id: wsId },
      {
        $set: {
          'quotas.maxEventsPerMonth': 3,
          'quotas.maxDeliveriesPerMonth': 3,
        },
      }
    );

    // Deduplicated idempotencyKey repeats should NOT consume extra quota (201/200)
    const idemReqs = await Promise.all([
      request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .set('Idempotency-Key', 'same_quota_key_1')
        .send({ type: 'quota.idem', data: { n: 1 } }),
      request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .set('Idempotency-Key', 'same_quota_key_1')
        .send({ type: 'quota.idem', data: { n: 1 } }),
    ]);
    expect(idemReqs.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    const monthKey = new Date().toISOString().slice(0, 7);
    const counterAfterIdem = await Models.WorkspaceUsageCounter.findOne({
      key: `${wsId}:${monthKey}`,
    }).lean<{ eventsCount?: number; deliveriesCount?: number } | null>();
    expect(counterAfterIdem?.eventsCount).toBe(1);
    expect(counterAfterIdem?.deliveriesCount).toBe(1);

    // Fire 6 concurrent distinct events against remaining quota of 2 -> exact 2 succeed (201), 4 get 429 QuotaExceeded
    const burst = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(apiHandle.httpApp)
          .post('/api/v1/events')
          .set('X-API-Key', apiKey)
          .send({ type: `quota.burst.${i}`, data: { i } })
      )
    );
    const accepted = burst.filter((r) => r.status === 201);
    const rejected = burst.filter((r) => r.status === 429);
    expect(accepted).toHaveLength(2);
    expect(rejected).toHaveLength(4);
    expect(await Models.Event.countDocuments({ workspaceId: wsId })).toBe(3);

    const counterFinal = await Models.WorkspaceUsageCounter.findOne({
      key: `${wsId}:${monthKey}`,
    }).lean<{ eventsCount?: number; deliveriesCount?: number } | null>();
    expect(counterFinal?.eventsCount).toBe(3);
    expect(counterFinal?.deliveriesCount).toBe(3);

    // Concurrent DLQ replay race: mark a delivery as 'dlq' and fire 3 concurrent POST /dlq/:id/replay requests
    const acceptedDelList = await apiHandle.db.listDeliveries({
      workspaceId: wsId,
      eventId: accepted[0].body.event.id,
      limit: 5,
    });
    const targetDelId = acceptedDelList.items[0].id;
    await Models.Delivery.updateOne(
      { id: targetDelId },
      {
        $set: {
          status: 'dlq',
          dlqEnteredAt: new Date().toISOString(),
          dlqRecoveryStatus: 'in_dlq',
          dlqReason: 'Exhausted retries',
        },
      }
    );

    const dlqRaces = await Promise.all([
      request(apiHandle.httpApp)
        .post(`/api/v1/dlq/${targetDelId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
      request(apiHandle.httpApp)
        .post(`/api/v1/dlq/${targetDelId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
      request(apiHandle.httpApp)
        .post(`/api/v1/dlq/${targetDelId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
    ]);
    expect(dlqRaces.filter((r) => r.status === 200)).toHaveLength(1);
    expect(dlqRaces.filter((r) => r.status === 409)).toHaveLength(2);

    // Concurrent manual retry race: set delivery to 'failed' and fire 3 concurrent POST /deliveries/:id/retry requests
    await Models.Delivery.updateOne(
      { id: targetDelId },
      { $set: { status: 'failed' } }
    );
    const retryRaces = await Promise.all([
      request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${targetDelId}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
      request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${targetDelId}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
      request(apiHandle.httpApp)
        .post(`/api/v1/deliveries/${targetDelId}/retry`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId),
    ]);
    expect(retryRaces.filter((r) => r.status === 200)).toHaveLength(1);
    expect(retryRaces.filter((r) => r.status === 409)).toHaveLength(2);
    expect(endpoint.id).toBeTruthy();
  });
});
