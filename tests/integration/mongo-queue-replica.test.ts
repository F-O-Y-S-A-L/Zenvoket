import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.ZENVOKET_DISABLE_DISK_STORE = 'false';
process.env.WEBHOOK_MAX_ATTEMPTS = '2';

import {
  createNestRoleContext,
  createNestTestingApp,
  type NestRoleContextHandle,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
import { RealtimeBusService, type WorkspaceRealtimeMessage } from '../../apps/api/src/common/realtime-bus.service.ts';
import { Models } from '../../apps/api/src/infrastructure/database/schemas.ts';
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 10_000,
  intervalMs = 50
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

async function withRoleEnv<T>(
  env: {
    PROCESS_ROLE: 'api' | 'worker' | 'outbox' | 'all';
    ENABLE_HTTP: 'true' | 'false';
    ENABLE_WORKER: 'true' | 'false';
    ENABLE_OUTBOX: 'true' | 'false';
  },
  fn: () => Promise<T>
): Promise<T> {
  const prev = {
    PROCESS_ROLE: process.env.PROCESS_ROLE,
    ENABLE_HTTP: process.env.ENABLE_HTTP,
    ENABLE_WORKER: process.env.ENABLE_WORKER,
    ENABLE_OUTBOX: process.env.ENABLE_OUTBOX,
  };
  process.env.PROCESS_ROLE = env.PROCESS_ROLE;
  process.env.ENABLE_HTTP = env.ENABLE_HTTP;
  process.env.ENABLE_WORKER = env.ENABLE_WORKER;
  process.env.ENABLE_OUTBOX = env.ENABLE_OUTBOX;
  try {
    return await fn();
  } finally {
    if (prev.PROCESS_ROLE === undefined) delete process.env.PROCESS_ROLE;
    else process.env.PROCESS_ROLE = prev.PROCESS_ROLE;
    if (prev.ENABLE_HTTP === undefined) delete process.env.ENABLE_HTTP;
    else process.env.ENABLE_HTTP = prev.ENABLE_HTTP;
    if (prev.ENABLE_WORKER === undefined) delete process.env.ENABLE_WORKER;
    else process.env.ENABLE_WORKER = prev.ENABLE_WORKER;
    if (prev.ENABLE_OUTBOX === undefined) delete process.env.ENABLE_OUTBOX;
    else process.env.ENABLE_OUTBOX = prev.ENABLE_OUTBOX;
  }
}

describe('Redis-Free MongoDB Replica Set Queue, Workers, Change Streams & Role Separation', () => {
  let replSet: MongoMemoryReplSet;
  let apiHandle: NestTestingHandle;
  let outboxApp: NestRoleContextHandle;
  let workerAppA: NestRoleContextHandle;
  let workerAppB: NestRoleContextHandle;
  let prevMongoUri: string | undefined;

  beforeAll(async () => {
    prevMongoUri = process.env.MONGODB_URI;
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'zenvoket_rs' },
    });
    process.env.MONGODB_URI = replSet.getUri('zenvoket_replica_test');
    process.env.MONGODB_DB_NAME = 'zenvoket_replica_test';

    apiHandle = await withRoleEnv(
      {
        PROCESS_ROLE: 'api',
        ENABLE_HTTP: 'true',
        ENABLE_WORKER: 'false',
        ENABLE_OUTBOX: 'false',
      },
      () => createNestTestingApp()
    );

    outboxApp = await withRoleEnv(
      {
        PROCESS_ROLE: 'outbox',
        ENABLE_HTTP: 'false',
        ENABLE_WORKER: 'false',
        ENABLE_OUTBOX: 'true',
      },
      () => createNestRoleContext()
    );

    workerAppA = await withRoleEnv(
      {
        PROCESS_ROLE: 'worker',
        ENABLE_HTTP: 'false',
        ENABLE_WORKER: 'true',
        ENABLE_OUTBOX: 'false',
      },
      () => createNestRoleContext()
    );

    workerAppB = await withRoleEnv(
      {
        PROCESS_ROLE: 'worker',
        ENABLE_HTTP: 'false',
        ENABLE_WORKER: 'true',
        ENABLE_OUTBOX: 'false',
      },
      () => createNestRoleContext()
    );
  }, 90_000);

  afterAll(async () => {
    await workerAppB?.close().catch(() => undefined);
    await workerAppA?.close().catch(() => undefined);
    await outboxApp?.close().catch(() => undefined);
    await apiHandle?.close().catch(() => undefined);
    if (replSet) {
      await replSet.stop().catch(() => undefined);
    }
    if (prevMongoUri === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = prevMongoUri;
    }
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

  async function setupWorkspaceAndTestEndpoint(options?: {
    responseStatus?: number;
    delayMs?: number;
    maxConcurrency?: number;
    rateLimitPerMinute?: number;
  }) {
    const auth = await registerAndVerifyUser(apiHandle.httpApp, {
      name: 'Replica Tester',
      email: `replica-${Date.now()}-${Math.random().toString(16).slice(2)}@zenvoket.dev`,
      password: 'StrongPassword#2026!',
    });
    const token = auth.body.accessToken as string;
    const wsId = auth.body.defaultWorkspace.id as string;

    const epRes = await request(apiHandle.httpApp)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        deliveryMode: 'test_receiver',
        description: 'Replica test receiver',
        subscribedEventTypes: ['*'],
        maxConcurrency: options?.maxConcurrency ?? 10,
        rateLimitPerMinute: options?.rateLimitPerMinute ?? 500,
      })
      .expect(201);

    const endpoint = epRes.body.endpoint;
    if (options?.responseStatus !== undefined || options?.delayMs !== undefined) {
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
      .send({ name: 'Replica ingest key', scopes: ['events:write', 'events:read'] })
      .expect(201);

    return {
      token,
      wsId,
      endpoint,
      apiKey: keyRes.body.rawKey as string,
    };
  }

  it('runs split api/outbox/worker NestJS roles on MongoDB Replica Set with readiness free of Redis', async () => {
    expect(apiHandle.db.isUsingMongo()).toBe(true);
    expect(apiHandle.db.isReplicaSet()).toBe(true);
    expect(apiHandle.deliveryEngine.isWorkerActive()).toBe(false);
    expect(apiHandle.deliveryEngine.isOutboxActive()).toBe(false);

    expect(outboxApp.deliveryEngine.isOutboxActive()).toBe(true);
    expect(outboxApp.deliveryEngine.isWorkerActive()).toBe(false);
    expect(workerAppA.deliveryEngine.isWorkerActive()).toBe(true);
    expect(workerAppA.deliveryEngine.isOutboxActive()).toBe(false);
    expect(workerAppB.deliveryEngine.isWorkerActive()).toBe(true);

    const readyRes = await request(apiHandle.httpApp).get('/api/v1/health/ready').expect(200);
    expect(readyRes.body.status).toBe('ready');
    expect(readyRes.body.redis).toBeUndefined();
    expect(readyRes.body.rolesActive).toEqual({ http: true, worker: false, outbox: false });
    expect(readyRes.body.rateLimiter.backend).toBe('mongodb');
    expect(readyRes.body.queue.mode).toBe('mongodb-queue');
    expect(readyRes.body.database.replicaSetTransactions).toBe(true);
  });

  it('processes concurrent multi-worker deliveries once each and propagates SSE updates via MongoDB Change Streams', async () => {
    const { token, wsId, endpoint, apiKey } = await setupWorkspaceAndTestEndpoint({
      responseStatus: 200,
      delayMs: 25,
    });

    const apiBus = apiHandle.app.get(RealtimeBusService);
    const streamMessages: WorkspaceRealtimeMessage[] = [];
    const unsubscribe = apiBus.subscribeWorkspace(wsId, (msg) => {
      streamMessages.push(msg);
    });

    // Ensure Change Stream subscription initializes before worker emits
    await sleep(150);

    const eventIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const ingest = await request(apiHandle.httpApp)
        .post('/api/v1/events')
        .set('X-API-Key', apiKey)
        .send({
          type: 'order.created',
          idempotencyKey: `idem_multi_${i}`,
          data: { index: i },
        })
        .expect(201);
      eventIds.push(ingest.body.event.id);
    }

    const captures = await waitUntil(
      async () => {
        const res = await request(apiHandle.httpApp)
          .get(`/api/v1/test-receiver/captures?token=${encodeURIComponent(endpoint.testReceiverToken!)}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200);
        return res.body.captures as Array<{ body: string; signatureValid: boolean }>;
      },
      (items) => items.length >= 6,
      10_000,
      60
    );

    expect(captures).toHaveLength(6);
    expect(captures.every((c) => c.signatureValid)).toBe(true);

    for (const evtId of eventIds) {
      const ev = await waitUntil(
        async () => {
          const r = await request(apiHandle.httpApp)
            .get(`/api/v1/events/${evtId}`)
            .set('Authorization', `Bearer ${token}`)
            .set('X-Workspace-Id', wsId)
            .expect(200);
          return r.body;
        },
        (body) => body.event.status === 'delivered',
        6_000,
        50
      );
      expect(ev.deliveries).toHaveLength(1);
      expect(ev.deliveries[0].status).toBe('succeeded');
      expect(ev.deliveries[0].attemptCount).toBe(1);
    }

    const deliveryJobs = await Models.DeliveryJob.find({ workspaceId: wsId }).lean();
    expect(deliveryJobs).toHaveLength(6);
    expect(deliveryJobs.every((j) => j.status === 'completed')).toBe(true);

    // Cross-process Change Stream check: workerAppA/B published delivery.updated -> apiHandle RealtimeBus received it!
    const receivedCrossProcessUpdate = await waitUntil(
      async () => streamMessages,
      (msgs) => msgs.some((m) => m.kind === 'delivery.updated' && m.delivery.status === 'succeeded'),
      5_000,
      50
    );
    expect(
      receivedCrossProcessUpdate.some(
        (m) => m.kind === 'delivery.updated' && m.delivery.status === 'succeeded'
      )
    ).toBe(true);

    unsubscribe();
  });

  it('prevents duplicate jobs via jobKey, reclaims expired worker leases after simulated crash, and fences stale completions', async () => {
    // Pause active background workers during manual raw lease-fencing simulation
    await workerAppA.close();
    await workerAppB.close();

    try {
      const db = apiHandle.db;
      const job1 = await db.enqueueDeliveryJobIdempotent({
        deliveryId: 'del_lease_test_1',
        workspaceId: 'ws_lease_test',
        eventId: 'evt_lease_test',
        endpointId: 'ep_lease_test',
        maxAttempts: 3,
        generation: 0,
      });
      const job2 = await db.enqueueDeliveryJobIdempotent({
        deliveryId: 'del_lease_test_1',
        workspaceId: 'ws_lease_test',
        eventId: 'evt_lease_test',
        endpointId: 'ep_lease_test',
        maxAttempts: 3,
        generation: 0,
      });
      expect(job1.inserted).toBe(true);
      expect(job2.inserted).toBe(false);
      expect(job2.job.id).toBe(job1.job.id);

      // Worker 1 claims with short 80ms lease and crashes
      const claimed1 = await db.claimNextDeliveryJob({ lockOwner: 'crashed-worker-1', leaseMs: 80 });
      expect(claimed1).toBeTruthy();
      expect(claimed1!.status).toBe('processing');
      expect(claimed1!.lockOwner).toBe('crashed-worker-1');
      const staleToken = claimed1!.attemptToken!;

      // While lease is valid, Worker 2 cannot claim it
      const preemptAttempt = await db.claimNextDeliveryJob({ lockOwner: 'healthy-worker-2', leaseMs: 5000 });
      expect(preemptAttempt).toBeNull();

      // Wait past lease expiry -> Worker 2 reclaims
      await sleep(140);
      const reclaimed = await db.claimNextDeliveryJob({ lockOwner: 'healthy-worker-2', leaseMs: 5000 });
      expect(reclaimed).toBeTruthy();
      expect(reclaimed!.id).toBe(claimed1!.id);
      expect(reclaimed!.lockOwner).toBe('healthy-worker-2');
      expect(reclaimed!.attempts).toBe(2);
      expect(reclaimed!.attemptToken).not.toBe(staleToken);

      // Stale worker 1 tries to reschedule or complete using old fencing token -> rejected
      const staleReschedule = await db.rescheduleDeliveryJob(
        claimed1!.id,
        'crashed-worker-1',
        staleToken,
        new Date(),
        'stale'
      );
      const staleComplete = await db.completeDeliveryJob(
        claimed1!.id,
        'crashed-worker-1',
        staleToken,
        'completed',
        null
      );
      expect(staleReschedule).toBe(false);
      expect(staleComplete).toBe(false);

      // Healthy worker 2 renews & completes with valid token
      expect(
        await db.renewDeliveryJobLease(reclaimed!.id, 'healthy-worker-2', reclaimed!.attemptToken!, 5000)
      ).toBe(true);
      expect(
        await db.completeDeliveryJob(reclaimed!.id, 'healthy-worker-2', reclaimed!.attemptToken!, 'completed')
      ).toBe(true);

      // Test end-to-end worker lease expiration reclamation against a real delivery
      const { token, wsId, endpoint } = await setupWorkspaceAndTestEndpoint({ responseStatus: 200 });
      const sendRes = await request(apiHandle.httpApp)
        .post(`/api/v1/endpoints/${endpoint.id}/test`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .send({ eventType: 'crash.recovery', payload: { recover: true } })
        .expect(201);
      const delId = sendRes.body.deliveries[0].id as string;

      // Wait for Outbox Change Stream/poller to produce the DeliveryJob, then simulate crashed worker holding an expired lease
      const stolen = await waitUntil(
        async () => {
          await outboxApp.deliveryEngine.dispatchOutboxOnce();
          return outboxApp.db.claimNextDeliveryJob({
            lockOwner: 'dead-worker-node',
            leaseMs: 1,
          });
        },
        (job) => Boolean(job),
        5_000,
        30
      );
      expect(stolen?.deliveryId).toBe(delId);
      await sleep(30);

      // Start fresh workerAppA -> should reclaim the expired DeliveryJob and finish delivery!
      workerAppA = await withRoleEnv(
        {
          PROCESS_ROLE: 'worker',
          ENABLE_HTTP: 'false',
          ENABLE_WORKER: 'true',
          ENABLE_OUTBOX: 'false',
        },
        () => createNestRoleContext()
      );

      const recoveredDelivery = await waitUntil(
        async () => {
          const r = await request(apiHandle.httpApp)
            .get(`/api/v1/deliveries/${delId}`)
            .set('Authorization', `Bearer ${token}`)
            .set('X-Workspace-Id', wsId)
            .expect(200);
          return r.body.delivery;
        },
        (d) => d.status === 'succeeded',
        6_000,
        50
      );
      expect(recoveredDelivery.status).toBe('succeeded');
      expect(recoveredDelivery.attemptCount).toBe(1);
    } finally {
      // Restore workerAppB for subsequent tests
      workerAppB = await withRoleEnv(
        {
          PROCESS_ROLE: 'worker',
          ENABLE_HTTP: 'false',
          ENABLE_WORKER: 'true',
          ENABLE_OUTBOX: 'false',
        },
        () => createNestRoleContext()
      );
    }
  }, 30_000);

  it('retries failed deliveries via MongoDB backoff schedule, enforces DLQ + concurrent replay safety, and defers on concurrency limits without burning attempts', async () => {
    const { token, wsId, endpoint } = await setupWorkspaceAndTestEndpoint({
      responseStatus: 500,
      delayMs: 15,
      maxConcurrency: 1,
    });

    // Insert an already-processing dummy job for this endpoint so concurrency limit (maxConcurrency: 1) triggers deferral
    const dummyJob = await apiHandle.db.enqueueDeliveryJobIdempotent({
      deliveryId: 'del_concurrency_blocker',
      workspaceId: wsId,
      eventId: 'evt_blocker',
      endpointId: endpoint.id,
      maxAttempts: 2,
      generation: 99,
    });
    const claimedBlocker = await Models.DeliveryJob.findOneAndUpdate(
      { id: dummyJob.job.id },
      {
        $set: {
          status: 'processing',
          lockOwner: 'blocker-worker',
          leaseExpiresAt: new Date(Date.now() + 10_000),
          attemptToken: 'tok_blocker',
        },
      },
      { new: true }
    );
    expect(claimedBlocker).toBeTruthy();

    const firstSend = await request(apiHandle.httpApp)
      .post(`/api/v1/endpoints/${endpoint.id}/test`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ eventType: 'dlq.flow', payload: { step: 1 } })
      .expect(201);
    const delId = firstSend.body.deliveries[0].id as string;

    // While blocker is active for ~200ms, the delivery stays queued with 0 attempts burned!
    await sleep(220);
    const deferredCheck = await request(apiHandle.httpApp)
      .get(`/api/v1/deliveries/${delId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(deferredCheck.body.attempts).toHaveLength(0);
    expect(deferredCheck.body.delivery.status).toBe('queued');

    // Release blocker -> delivery attempts run (2 attempts at HTTP 500 -> DLQ)
    await Models.DeliveryJob.updateOne(
      { id: dummyJob.job.id },
      { $set: { status: 'completed', leaseExpiresAt: null, completedAt: new Date() } }
    );

    const dlqDelivery = await waitUntil(
      async () => {
        const r = await request(apiHandle.httpApp)
          .get(`/api/v1/deliveries/${delId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200);
        return r.body;
      },
      (b) => b.delivery.status === 'dlq',
      8_000,
      60
    );
    expect(dlqDelivery.delivery.status).toBe('dlq');
    expect(dlqDelivery.delivery.attemptCount).toBe(2);
    expect(dlqDelivery.attempts).toHaveLength(2);

    // Fix receiver to HTTP 200 and trigger concurrent DLQ replays -> only 1 succeeds with 202, other gets 409
    await apiHandle.db.upsertTestReceiverConfig({
      token: endpoint.testReceiverToken,
      workspaceId: wsId,
      endpointId: endpoint.id,
      responseStatus: 200,
      delayMs: 15,
      responseBody: JSON.stringify({ recovered: true }),
    });

    const [repA, repB] = await Promise.all([
      request(apiHandle.httpApp)
        .post(`/api/v1/dlq/${delId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .send({ additionalAttempts: 2 }),
      request(apiHandle.httpApp)
        .post(`/api/v1/dlq/${delId}/replay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .send({ additionalAttempts: 2 }),
    ]);

    expect([repA.status, repB.status].sort()).toEqual([200, 409]);

    const recovered = await waitUntil(
      async () => {
        const r = await request(apiHandle.httpApp)
          .get(`/api/v1/deliveries/${delId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200);
        return r.body.delivery;
      },
      (d) => d.status === 'succeeded',
      6_000,
      50
    );
    expect(recovered.status).toBe('succeeded');
    expect(recovered.dlqRecoveryStatus).toBe('recovered');
  });

  it('enforces atomic MongoDB rate limiting and recovers crashed Local Agent leases with duplicate ACK protection', async () => {
    const uniqueKey = `rl_mongo_${Date.now()}`;
    const r1 = await apiHandle.rateLimiter.consume(uniqueKey, 2, 10_000);
    const r2 = await apiHandle.rateLimiter.consume(uniqueKey, 2, 10_000);
    const r3 = await apiHandle.rateLimiter.consume(uniqueKey, 2, 10_000);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);

    const auth = await registerAndVerifyUser(apiHandle.httpApp, {
      name: 'Agent Tester',
      email: `agent-${Date.now()}@zenvoket.dev`,
      password: 'StrongPassword#2026!',
    });
    const token = auth.body.accessToken as string;
    const wsId = auth.body.defaultWorkspace.id as string;

    const epRes = await request(apiHandle.httpApp)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        deliveryMode: 'local_agent',
        description: 'Local agent endpoint',
        localTargetUrl: 'http://localhost:4009/webhooks',
      })
      .expect(201);
    const epId = epRes.body.endpoint.id as string;
    const agentToken = epRes.body.localAgentToken as string;

    await request(apiHandle.httpApp)
      .post('/api/v1/local-agent/heartbeat')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ version: '1.0.0' })
      .expect(200);

    const sendRes = await request(apiHandle.httpApp)
      .post(`/api/v1/endpoints/${epId}/test`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ eventType: 'agent.crash_test', payload: { hello: 'local' } })
      .expect(201);
    const delId = sendRes.body.deliveries[0].id as string;

    // Poll claims delivery -> status: 'processing', leaseExpiresAt set
    const poll1 = await request(apiHandle.httpApp)
      .post('/api/v1/local-agent/poll')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ limit: 5 })
      .expect(200);
    expect(poll1.body.deliveries).toHaveLength(1);

    // Expire local agent lease artificially and run outbox reconciler
    await Models.Delivery.updateOne(
      { id: delId },
      { $set: { leaseExpiresAt: new Date(Date.now() - 5000).toISOString() } }
    );
    await outboxApp.deliveryEngine.reconcileOrphanedDeliveries();

    const afterRecovery = await request(apiHandle.httpApp)
      .get(`/api/v1/deliveries/${delId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(afterRecovery.body.delivery.status).toBe('retrying');
    expect(afterRecovery.body.delivery.lastError).toMatch(/lease expired/i);
    expect(afterRecovery.body.attempts).toHaveLength(0);

    // Poll again (make sure nextAttemptAt is due) & ACK once; duplicate ACK rejected with 409
    await Models.Delivery.updateOne(
      { id: delId },
      { $set: { nextAttemptAt: new Date(Date.now() - 1000).toISOString() } }
    );
    const poll2 = await request(apiHandle.httpApp)
      .post('/api/v1/local-agent/poll')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ limit: 5 })
      .expect(200);
    expect(poll2.body.deliveries).toHaveLength(1);

    const ackPayload = {
      deliveryId: delId,
      attemptNumber: poll2.body.deliveries[0].attemptNumber,
      success: true,
      httpStatus: 200,
      durationMs: 12,
    };

    const [ackA, ackB] = await Promise.all([
      request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${agentToken}`)
        .send(ackPayload),
      request(apiHandle.httpApp)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${agentToken}`)
        .send(ackPayload),
    ]);
    expect([ackA.status, ackB.status].sort()).toEqual([200, 409]);

    const finalDel = await request(apiHandle.httpApp)
      .get(`/api/v1/deliveries/${delId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(finalDel.body.delivery.status).toBe('succeeded');
    expect(finalDel.body.attempts).toHaveLength(1);
  });
});
