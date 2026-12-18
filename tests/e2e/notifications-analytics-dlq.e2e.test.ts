import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.Zenvoket_DISABLE_DISK_STORE = 'true';
process.env.WEBHOOK_MAX_ATTEMPTS = '2';

import {
  createNestTestingApp,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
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
  timeoutMs = 5000,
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

async function connectLocalAgentEndpoint(params: {
  app: NestTestingHandle['httpApp'];
  token: string;
  wsId: string;
  description: string;
  localTargetUrl?: string;
}) {
  const epRes = await request(params.app)
    .post('/api/v1/endpoints')
    .set('Authorization', `Bearer ${params.token}`)
    .set('X-Workspace-Id', params.wsId)
    .send({
      deliveryMode: 'local_agent',
      description: params.description,
      localTargetUrl: params.localTargetUrl || 'http://localhost:4999/webhooks',
    })
    .expect(201);

  const endpointId = epRes.body.endpoint.id as string;
  const agentToken = epRes.body.localAgentToken as string;
  expect(agentToken).toBeTruthy();

  await request(params.app)
    .post('/api/v1/local-agent/heartbeat')
    .set('Authorization', `Bearer ${agentToken}`)
    .send({ version: '1.0.0' })
    .expect(200);

  return {
    endpointId,
    agentToken,
    secret: epRes.body.signingSecret as string,
  };
}

async function pollLocalAgentDeliveries(
  app: NestTestingHandle['httpApp'],
  agentToken: string,
  expectedCount = 1,
  limit = 10
) {
  const collected: Array<{
    deliveryId: string;
    eventId: string;
    eventType: string;
    attemptNumber: number;
    headers: Record<string, string>;
    rawBody: string;
  }> = [];

  await waitUntil(
    async () => {
      const res = await request(app)
        .post('/api/v1/local-agent/poll')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ limit })
        .expect(200);
      const batch = (res.body.deliveries || []) as typeof collected;
      for (const item of batch) {
        if (!collected.some((c) => c.deliveryId === item.deliveryId)) {
          collected.push(item);
        }
      }
      return collected;
    },
    (items) => items.length >= expectedCount
  );

  return collected;
}

describe('Alerts & Notification Center, Advanced Analytics & Observability, and Production DLQ', () => {
  let nest: NestTestingHandle;
  let app: NestTestingHandle['httpApp'];
  let store: NestTestingHandle['db'];

  beforeAll(async () => {
    nest = await createNestTestingApp();
    app = nest.httpApp;
    store = nest.db;
  });

  beforeEach(() => {
    store.resetForTesting();
    nest.rateLimiter.resetForTesting();
    nest.deliveryEngine.resetForTesting();
    clearCapturedEmailsForTesting();
  });

  afterAll(async () => {
    await nest.close();
  });

  it('triggers delivery failure, retry exhaustion, endpoint failing, and endpoint recovery alerts with dedupe, read tracking, preferences, and workspace isolation', async () => {
    const owner = await registerAndVerifyUser(app, {
      name: 'Alert Owner',
      email: 'alert-owner@example.com',
      password: 'Password123',
    });
    const ownerToken = owner.body.accessToken as string;
    const wsId = owner.body.defaultWorkspace.id as string;

    const outsider = await registerAndVerifyUser(app, {
      name: 'Other User',
      email: 'outsider-alerts@example.com',
      password: 'Password123',
    });
    const outsiderToken = outsider.body.accessToken as string;
    const outsiderWsId = outsider.body.defaultWorkspace.id as string;

    clearCapturedEmailsForTesting();

    // Verify default alert rules were seeded automatically for the workspace
    const rulesRes = await request(app)
      .get('/api/v1/notifications/rules')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(rulesRes.body.items.length).toBeGreaterThanOrEqual(4);

    // Lower consecutive failure threshold to 2 and set cooldownMinutes to 5 on endpoint_failing for fast deterministic dedupe check
    const failingRule = rulesRes.body.items.find((r: any) => r.ruleType === 'endpoint_failing');
    expect(failingRule).toBeTruthy();
    await request(app)
      .patch(`/api/v1/notifications/rules/${failingRule.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ consecutiveFailuresThreshold: 2, cooldownMinutes: 5 })
      .expect(200);

    // Also set delivery_failed & retry_exhausted cooldownMinutes to 0 if needed? Keep defaults (0 on those two or let's verify behavior)
    const ep = await connectLocalAgentEndpoint({
      app,
      token: ownerToken,
      wsId,
      description: 'Alerted Billing Target',
    });

    // Ingest Event #1 and fail with non-retryable 400 (immediate DLQ -> delivery_failed + retry_exhausted)
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.payment_failed', data: { invoiceId: 'inv_1' } })
      .expect(201);

    const jobs1 = await pollLocalAgentDeliveries(app, ep.agentToken, 1);
    expect(jobs1.length).toBe(1);
    const del1 = jobs1[0].deliveryId;

    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: del1,
        attemptNumber: jobs1[0].attemptNumber,
        httpStatus: 400,
        durationMs: 32,
        errorMessage: 'HTTP 400 Bad Request',
      })
      .expect(200);

    // Ingest Event #2 and fail with 400 -> consecutiveFailures hits 2 -> triggers endpoint_failing
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.payment_failed', data: { invoiceId: 'inv_2' } })
      .expect(201);

    const jobs2 = await pollLocalAgentDeliveries(app, ep.agentToken, 1);
    expect(jobs2.length).toBe(1);
    const del2 = jobs2[0].deliveryId;

    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: del2,
        attemptNumber: jobs2[0].attemptNumber,
        httpStatus: 400,
        durationMs: 28,
        errorMessage: 'HTTP 400 Still Failing',
      })
      .expect(200);

    // Ingest Event #3 and fail with 400 -> within 5-minute cooldown window, endpoint_failing MUST NOT duplicate
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.payment_failed', data: { invoiceId: 'inv_3' } })
      .expect(201);

    const jobs3 = await pollLocalAgentDeliveries(app, ep.agentToken, 1);
    const del3 = jobs3[0].deliveryId;
    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: del3,
        attemptNumber: jobs3[0].attemptNumber,
        httpStatus: 400,
        durationMs: 25,
        errorMessage: 'HTTP 400 Third Failure',
      })
      .expect(200);

    // Wait for notifications & emails to be emitted
    const notifsAfterFail = await waitUntil(
      async () =>
        request(app)
          .get('/api/v1/notifications')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) =>
        res.body.items.some((n: any) => n.category === 'endpoint_failing') &&
        res.body.items.some((n: any) => n.category === 'retry_exhausted') &&
        res.body.items.some((n: any) => n.category === 'delivery_failed')
    );

    const endpointFailingCount = notifsAfterFail.body.items.filter(
      (n: any) => n.category === 'endpoint_failing'
    ).length;
    expect(endpointFailingCount).toBe(1); // Duplicate prevented by cooldown + atomic dedupe

    const emailsAfterFail = getCapturedEmailsForTesting('alert-owner@example.com');
    expect(emailsAfterFail.length).toBeGreaterThanOrEqual(3);
    expect(
      emailsAfterFail.some(
        (e) =>
          e.subject.toLowerCase().includes('dlq') ||
          e.subject.toLowerCase().includes('exhausted') ||
          e.subject.toLowerCase().includes('failing')
      )
    ).toBe(true);

    // Recover endpoint on Event #4 -> should trigger endpoint_recovered notification & email
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.paid', data: { invoiceId: 'inv_4' } })
      .expect(201);

    const jobs4 = await pollLocalAgentDeliveries(app, ep.agentToken, 1);
    const del4 = jobs4[0].deliveryId;
    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: del4,
        attemptNumber: jobs4[0].attemptNumber,
        httpStatus: 200,
        durationMs: 19,
        responseBodyPreview: '{"ok":true}',
      })
      .expect(200);

    const notifsAfterRecovery = await waitUntil(
      async () =>
        request(app)
          .get('/api/v1/notifications')
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) => res.body.items.some((n: any) => n.category === 'endpoint_recovered')
    );
    expect(notifsAfterRecovery.body.unreadCount).toBeGreaterThanOrEqual(4);

    // Unread count endpoint + single mark-read + mark-all-read
    const unreadRes = await request(app)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(unreadRes.body.unreadCount).toBe(notifsAfterRecovery.body.unreadCount);

    const firstId = notifsAfterRecovery.body.items[0].id as string;
    await request(app)
      .post(`/api/v1/notifications/${firstId}/read`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    const unreadAfterOne = await request(app)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(unreadAfterOne.body.unreadCount).toBe(notifsAfterRecovery.body.unreadCount - 1);

    await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    const unreadAfterAll = await request(app)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(unreadAfterAll.body.unreadCount).toBe(0);

    // Preferences opt-out updates persist
    const prefRes = await request(app)
      .put('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ emailEnabled: false, notifyOnDeliveryFailed: false })
      .expect(200);
    expect(prefRes.body.preferences.emailEnabled).toBe(false);
    expect(prefRes.body.preferences.notifyOnDeliveryFailed).toBe(false);

    // Custom rule creation & deletion
    const createdRule = await request(app)
      .post('/api/v1/notifications/rules')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({
        name: 'Custom Failure Rate Alert',
        ruleType: 'endpoint_failing',
        endpointId: ep.endpointId,
        consecutiveFailuresThreshold: 4,
        failureRateThresholdPercent: 50,
        windowMinutes: 10,
        cooldownMinutes: 10,
        channels: { inApp: true, email: false },
      })
      .expect(201);
    expect(createdRule.body.rule.name).toBe('Custom Failure Rate Alert');

    await request(app)
      .delete(`/api/v1/notifications/rules/${createdRule.body.rule.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    // Strict workspace isolation: outsider cannot read owner workspace notifications/rules
    await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(403);

    await request(app)
      .get('/api/v1/notifications/rules')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(403);

    const outsiderNotifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('X-Workspace-Id', outsiderWsId)
      .expect(200);
    expect(outsiderNotifs.body.items.length).toBe(0);

    // Verify opt-out preference stops further alert emails and delivery_failed notifications
    clearCapturedEmailsForTesting();
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.payment_failed', data: { invoiceId: 'inv_optout' } })
      .expect(201);
    const jobsOptOut = await pollLocalAgentDeliveries(app, ep.agentToken, 1);
    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: jobsOptOut[0].deliveryId,
        attemptNumber: jobsOptOut[0].attemptNumber,
        httpStatus: 400,
        durationMs: 22,
        errorMessage: 'HTTP 400 Opt-Out Check',
      })
      .expect(200);

    // Wait briefly for retry_exhausted in-app processing (emailEnabled is false -> 0 emails sent)
    await sleep(150);
    expect(getCapturedEmailsForTesting('alert-owner@example.com').length).toBe(0);

    // Account deletion cleans up notification preferences, notifications, and workspace rules
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);

    const presence = await store.inspectUserDataPresenceForTesting(
      owner.body.user.id,
      'alert-owner@example.com',
      [wsId]
    );
    expect(presence.notificationsByUserOrSolo).toBe(0);
    expect(presence.notificationPreferencesByUserOrSolo).toBe(0);
    expect(presence.alertRulesInSolo).toBe(0);
  }, 20000);

  it('computes accurate latency percentiles (P50/P95/P99), first-attempt success rate, endpoint health history, queue metrics, and filters efficiently', async () => {
    const user = await registerAndVerifyUser(app, {
      name: 'Analytics Lead',
      email: 'analytics@example.com',
      password: 'Password123',
    });
    const token = user.body.accessToken as string;
    const wsId = user.body.defaultWorkspace.id as string;

    const epA = await connectLocalAgentEndpoint({
      app,
      token,
      wsId,
      description: 'Primary Orders Endpoint',
    });
    const epB = await connectLocalAgentEndpoint({
      app,
      token,
      wsId,
      description: 'Secondary Audit Endpoint',
    });

    // Ingest 4 events routed to both endpoints (8 deliveries total)
    const eventTypes = ['order.created', 'order.created', 'order.shipped', 'order.shipped'];
    for (let i = 0; i < eventTypes.length; i++) {
      await request(app)
        .post('/api/v1/events')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Workspace-Id', wsId)
        .send({ type: eventTypes[i], data: { seq: i + 1 } })
        .expect(201);
    }

    const epAJobs = await pollLocalAgentDeliveries(app, epA.agentToken, 4, 10);
    expect(epAJobs.length).toBe(4);

    // Acknowledge epA jobs: latencies [20, 40, 80, 200] ms -> 3 first-attempt successes, 1 non-retryable 400 failure -> DLQ
    const epALatencies = [20, 40, 80, 200];
    for (let i = 0; i < epAJobs.length; i++) {
      const job = epAJobs[i];
      const isFailure = i === 3;
      await request(app)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${epA.agentToken}`)
        .send({
          deliveryId: job.deliveryId,
          attemptNumber: job.attemptNumber,
          httpStatus: isFailure ? 400 : 200,
          durationMs: epALatencies[i],
          errorMessage: isFailure ? 'Validation failed' : undefined,
        })
        .expect(200);
    }

    const epBJobs = await pollLocalAgentDeliveries(app, epB.agentToken, 4, 10);
    expect(epBJobs.length).toBe(4);

    // Acknowledge epB jobs: all 4 succeed on first attempt with latencies [10, 15, 25, 30] ms
    const epBLatencies = [10, 15, 25, 30];
    for (let i = 0; i < epBJobs.length; i++) {
      await request(app)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${epB.agentToken}`)
        .send({
          deliveryId: epBJobs[i].deliveryId,
          attemptNumber: epBJobs[i].attemptNumber,
          httpStatus: 200,
          durationMs: epBLatencies[i],
        })
        .expect(200);
    }

    // Sorted latencies across 8 attempts: [10, 15, 20, 25, 30, 40, 80, 200]
    // P50 = 25, P95 = 200, P99 = 200, avg = 53, totalDeliveries = 8, succeeded = 7, dlq = 1
    // First-attempt success rate: 7/8 = 87.5%, successRate = 87.5%, failureRate = 12.5%
    const analytics = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    expect(analytics.body.overview.totalEvents).toBe(4);
    expect(analytics.body.overview.totalDeliveries).toBe(8);
    expect(analytics.body.overview.succeededDeliveries).toBe(7);
    expect(analytics.body.overview.dlqDeliveries).toBe(1);
    expect(analytics.body.overview.failedDeliveries).toBe(1);
    expect(analytics.body.overview.successRatePercent).toBe(87.5);
    expect(analytics.body.overview.failureRatePercent).toBe(12.5);
    expect(analytics.body.overview.firstAttemptSuccessRatePercent).toBe(87.5);
    expect(analytics.body.overview.p50LatencyMs).toBe(25);
    expect(analytics.body.overview.p95LatencyMs).toBe(200);
    expect(analytics.body.overview.p99LatencyMs).toBe(200);
    expect(analytics.body.overview.avgLatencyMs).toBe(53);
    expect(analytics.body.queue).toBeTruthy();
    expect(typeof analytics.body.queue.outboxBacklog.pending).toBe('number');
    expect(analytics.body.dlqSummary.inDlqCount).toBe(1);

    // Endpoint health history populated per endpoint
    const healthA = analytics.body.endpointHealth.find((h: any) => h.endpointId === epA.endpointId);
    expect(healthA).toBeTruthy();
    expect(healthA.dlqCount).toBe(1);
    expect(healthA.firstAttemptSuccessRatePercent).toBe(75);
    expect(healthA.recentHistory.length).toBe(4);

    // Filter by endpointId & eventType
    const filtered = await request(app)
      .get(
        `/api/v1/analytics/deliveries?endpointId=${epB.endpointId}&eventType=${encodeURIComponent('order.shipped')}`
      )
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    expect(filtered.body.overview.totalDeliveries).toBe(2);
    expect(filtered.body.overview.succeededDeliveries).toBe(2);
    expect(filtered.body.overview.successRatePercent).toBe(100);
    expect(filtered.body.queue).toBeTruthy();

    // Time-range exclusion check (future window returns 0 events/deliveries)
    const futureFrom = new Date(Date.now() + 3600_000).toISOString();
    const emptyWindow = await request(app)
      .get(`/api/v1/analytics/overview?from=${encodeURIComponent(futureFrom)}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(emptyWindow.body.overview.totalEvents).toBe(0);
    expect(emptyWindow.body.overview.totalDeliveries).toBe(0);
  }, 20000);

  it('supports searchable DLQ filtering, concurrent replay atomicity (409 conflict), recovery status lifecycle, retention config, and safe expired cleanup', async () => {
    const admin = await registerAndVerifyUser(app, {
      name: 'DLQ Admin',
      email: 'dlq-admin@example.com',
      password: 'Password123',
    });
    const adminToken = admin.body.accessToken as string;
    const wsId = admin.body.defaultWorkspace.id as string;

    const ep = await connectLocalAgentEndpoint({
      app,
      token: adminToken,
      wsId,
      description: 'DLQ Target Endpoint',
    });

    // Ingest 3 events and fail them into DLQ (2 payment.failed, 1 user.deleted)
    const ev1 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'payment.failed', data: { order: 'ord_alpha' } })
      .expect(201);
    const ev2 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'payment.failed', data: { order: 'ord_beta' } })
      .expect(201);
    const ev3 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'user.deleted', data: { userId: 'usr_99' } })
      .expect(201);

    const polled = await pollLocalAgentDeliveries(app, ep.agentToken, 3, 10);
    expect(polled.length).toBe(3);

    const dlqDeliveryIdByEventId = new Map(polled.map((j) => [j.eventId, j.deliveryId]));
    const dlqDeliveryIds = [
      dlqDeliveryIdByEventId.get(ev1.body.event.id as string)!,
      dlqDeliveryIdByEventId.get(ev2.body.event.id as string)!,
      dlqDeliveryIdByEventId.get(ev3.body.event.id as string)!,
    ];
    expect(dlqDeliveryIds.every(Boolean)).toBe(true);

    for (const job of polled) {
      await request(app)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${ep.agentToken}`)
        .send({
          deliveryId: job.deliveryId,
          attemptNumber: job.attemptNumber,
          httpStatus: 422,
          durationMs: 18,
          errorMessage: 'HTTP 422 Unprocessable',
        })
        .expect(200);
    }

    // Wait for all 3 items to enter DLQ
    const dlqAll = await waitUntil(
      async () =>
        request(app)
          .get('/api/v1/dlq')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) => res.body.items.length === 3
    );
    expect(dlqAll.body.summary.inDlqCount).toBe(3);
    expect(dlqAll.body.items[0].dlqRecoveryStatus).toBe('in_dlq');

    // Search & filter DLQ by eventType and search query
    const filteredPayment = await request(app)
      .get('/api/v1/dlq?eventType=payment.failed')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(filteredPayment.body.items.length).toBe(2);

    const searchRes = await request(app)
      .get('/api/v1/dlq?search=user.deleted')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(searchRes.body.items.length).toBe(1);
    expect(searchRes.body.items[0].id).toBe(dlqDeliveryIds[2]);

    // Concurrency test: race 5 parallel single replay calls on the exact same DLQ item -> 1 succeeds (200), 4 return 409 Conflict
    const targetId = dlqDeliveryIds[0];
    const raceResponses = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        request(app)
          .post(`/api/v1/dlq/${targetId}/replay`)
          .set('Authorization', `Bearer ${adminToken}`)
          .set('X-Workspace-Id', wsId)
      )
    );
    const successes = raceResponses.filter((r) => r.status === 200);
    const conflicts = raceResponses.filter((r) => r.status === 409);
    expect(successes.length).toBe(1);
    expect(conflicts.length).toBe(4);

    // Poll replayed job, verify signed headers still valid, and acknowledge success -> dlqRecoveryStatus becomes 'recovered'
    const replayedJobs = await pollLocalAgentDeliveries(app, ep.agentToken, 1, 10);
    const replayedJob = replayedJobs.find((j) => j.deliveryId === targetId);
    expect(replayedJob).toBeTruthy();

    // Verify HMAC signature on the replayed webhook payload matches endpoint secret
    const sigHeader = String(replayedJob!.headers['X-Zenvoket-Signature'] || '');
    const match = sigHeader.match(/^t=(\d+),v1=([a-f0-9]+)$/);
    expect(match).toBeTruthy();
    const canonical = `${match![1]}.${replayedJob!.eventId}.${replayedJob!.eventType}.${replayedJob!.rawBody}`;
    const expectedHmac = createHmac('sha256', ep.secret)
      .update(canonical)
      .digest('hex');
    expect(match![2]).toBe(expectedHmac);

    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${ep.agentToken}`)
      .send({
        deliveryId: targetId,
        attemptNumber: replayedJob!.attemptNumber,
        httpStatus: 200,
        durationMs: 21,
      })
      .expect(200);

    const recoveredDlq = await request(app)
      .get('/api/v1/dlq?recoveryStatus=recovered')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(recoveredDlq.body.items.length).toBe(1);
    expect(recoveredDlq.body.items[0].id).toBe(targetId);
    expect(recoveredDlq.body.items[0].dlqRecoveryStatus).toBe('recovered');
    expect(recoveredDlq.body.items[0].dlqReplayCount).toBe(1);

    // Bulk replay remaining 2 DLQ items with concurrent duplicate call -> zero duplicate claims
    const [bulk1, bulk2] = await Promise.all([
      request(app)
        .post('/api/v1/dlq/bulk-replay')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Workspace-Id', wsId)
        .send({ deliveryIds: [dlqDeliveryIds[1], dlqDeliveryIds[2]] }),
      request(app)
        .post('/api/v1/dlq/bulk-replay')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Workspace-Id', wsId)
        .send({ deliveryIds: [dlqDeliveryIds[1], dlqDeliveryIds[2]] }),
    ]);
    expect(bulk1.status).toBe(200);
    expect(bulk2.status).toBe(200);
    expect(bulk1.body.replayedCount + bulk2.body.replayedCount).toBe(2);
    expect(bulk1.body.skippedConflictCount + bulk2.body.skippedConflictCount).toBe(2);

    const remainingJobs = await pollLocalAgentDeliveries(app, ep.agentToken, 2, 10);
    expect(remainingJobs.length).toBe(2);

    for (const job of remainingJobs) {
      const shouldFail = job.deliveryId === dlqDeliveryIds[2];
      await request(app)
        .post('/api/v1/local-agent/ack')
        .set('Authorization', `Bearer ${ep.agentToken}`)
        .send({
          deliveryId: job.deliveryId,
          attemptNumber: job.attemptNumber,
          httpStatus: shouldFail ? 400 : 200,
          durationMs: 16,
          errorMessage: shouldFail ? 'Still broken on replay' : undefined,
        })
        .expect(200);
    }

    const reFailedRes = await request(app)
      .get('/api/v1/dlq?recoveryStatus=re_failed')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(reFailedRes.body.items.length).toBe(1);
    expect(reFailedRes.body.items[0].id).toBe(dlqDeliveryIds[2]);
    expect(reFailedRes.body.items[0].dlqRecoveryStatus).toBe('re_failed');

    // Retention configuration & safe cleanup: age ev3's dlqEnteredAt by 40 days, keep retention 30 days
    await request(app)
      .patch('/api/v1/dlq/retention')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ retentionDays: 30 })
      .expect(200);

    const oldTimestamp = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    await store.updateDelivery(dlqDeliveryIds[2], { dlqEnteredAt: oldTimestamp });
    // Also backdate a recovered delivery to prove safe cleanup does NOT delete recovered deliveries!
    await store.updateDelivery(dlqDeliveryIds[0], { dlqEnteredAt: oldTimestamp });

    const cleanupRes = await request(app)
      .post('/api/v1/dlq/cleanup')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('X-Workspace-Id', wsId)
      .send({})
      .expect(200);

    expect(cleanupRes.body.deletedCount).toBe(1);
    expect(cleanupRes.body.deletedDeliveryIds).toEqual([dlqDeliveryIds[2]]);

    // Verify recovered deliveries & original events remain intact while expired DLQ row was deleted
    const stillRecovered = await store.findDeliveryById(wsId, dlqDeliveryIds[0]);
    expect(stillRecovered).toBeTruthy();
    expect(stillRecovered?.dlqRecoveryStatus).toBe('recovered');

    const deletedDlq = await store.findDeliveryById(wsId, dlqDeliveryIds[2]);
    expect(deletedDlq).toBeNull();

    const originalEventStillPresent = await store.findEventById(wsId, ev3.body.event.id);
    expect(originalEventStillPresent).toBeTruthy();

    // Cross-workspace user cannot access or mutate DLQ retention/cleanup/replay
    const outsider = await registerAndVerifyUser(app, {
      name: 'Outsider DLQ',
      email: 'outsider-dlq@example.com',
      password: 'Password123',
    });
    await request(app)
      .patch('/api/v1/dlq/retention')
      .set('Authorization', `Bearer ${outsider.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ retentionDays: 7 })
      .expect(403);
    await request(app)
      .post('/api/v1/dlq/cleanup')
      .set('Authorization', `Bearer ${outsider.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({})
      .expect(403);
  }, 20000);
});
