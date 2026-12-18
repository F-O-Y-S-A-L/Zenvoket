import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  timeoutMs = 4000,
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

describe('Endpoint Setup Modes, Local Agent Bridge, Live SSE Stream & Delivery Debugger', () => {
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

  afterEach(() => {
    // ensure no leftover timers/sockets
  });

  afterAll(async () => {
    await nest.close();
  });

  it('enforces 3 endpoint setup modes and strict SSRF protection', async () => {
    const user = await registerAndVerifyUser(app, {
      name: 'Setup Tester',
      email: 'setup@example.com',
      password: 'Password123',
    });
    const token = user.body.accessToken as string;
    const wsId = user.body.defaultWorkspace.id as string;

    // 1. Production mode rejects HTTP and localhost/metadata IPs with suggestion
    const httpReject = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'production', url: 'http://api.example.com/webhooks' })
      .expect(400);
    expect(httpReject.body.suggestion).toBeTruthy();

    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'production', url: 'https://127.0.0.1:4000/webhooks' })
      .expect(400);

    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'production', url: 'https://169.254.169.254/latest/meta-data/' })
      .expect(400);

    // 2. Local tunnel mode accepts public HTTPS tunnel and rejects localhost/http
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'local_tunnel', url: 'http://dev.trycloudflare.com/webhooks' })
      .expect(400);

    const tunnelEp = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        deliveryMode: 'local_tunnel',
        url: 'https://dev-tunnel.trycloudflare.com/webhooks',
        description: 'Cloudflare dev tunnel',
      })
      .expect(201);
    expect(tunnelEp.body.endpoint.deliveryMode).toBe('local_tunnel');

    // 3. Test-connection refuses unsafe HTTP / localhost / metadata targets without socket dial
    const ssrfTestRes = await request(app)
      .post('/api/v1/endpoints/test-connection')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ url: 'https://169.254.169.254/latest/meta-data/' })
      .expect(200);
    expect(ssrfTestRes.body.ok).toBe(false);
    expect(ssrfTestRes.body.ssrfSafe).toBe(false);
    expect(ssrfTestRes.body.suggestion).toBeTruthy();

    const localhostTestRes = await request(app)
      .post('/api/v1/endpoints/test-connection')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ url: 'http://localhost:4000/webhooks' })
      .expect(200);
    expect(localhostTestRes.body.ok).toBe(false);
    expect(localhostTestRes.body.ssrfSafe).toBe(false);

    // 4. Built-in test receiver mode
    const trRes = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'test_receiver', description: 'Built-in test endpoint' })
      .expect(201);
    expect(trRes.body.endpoint.deliveryMode).toBe('test_receiver');
    expect(trRes.body.endpoint.isBuiltInTestReceiver).toBe(true);

    // 5. Local agent mode rejects non-localhost target hint, issues hra_ token, never leaks hash
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ deliveryMode: 'local_agent', localTargetUrl: 'https://remote.example.com/hook' })
      .expect(400);

    const agentEp = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        deliveryMode: 'local_agent',
        localTargetUrl: 'http://localhost:4100/webhooks',
        description: 'Local laptop bridge',
      })
      .expect(201);

    expect(agentEp.body.endpoint.deliveryMode).toBe('local_agent');
    expect(agentEp.body.localAgentToken).toMatch(/^hra_/);
    expect(agentEp.body.endpoint.localAgentTokenPrefix).toBe(
      (agentEp.body.localAgentToken as string).slice(0, 12)
    );
    expect(agentEp.body.endpoint.localAgentTokenHash).toBeUndefined();
    expect(agentEp.body.endpoint.encryptedSecret).toBeUndefined();

    // Rotate agent token -> old token rejected, new token accepted
    const oldToken = agentEp.body.localAgentToken as string;
    const rotated = await request(app)
      .post(`/api/v1/endpoints/${agentEp.body.endpoint.id}/rotate-agent-token`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    const newToken = rotated.body.localAgentToken as string;
    expect(newToken).toMatch(/^hra_/);
    expect(newToken).not.toBe(oldToken);

    await request(app)
      .post('/api/v1/local-agent/heartbeat')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(401);

    const hbRes = await request(app)
      .post('/api/v1/local-agent/heartbeat')
      .set('Authorization', `Bearer ${newToken}`)
      .expect(200);
    expect(hbRes.body.ok).toBe(true);
    expect(hbRes.body.endpointId).toBe(agentEp.body.endpoint.id);
  });

  it('delivers events through pull-based Local Agent bridge, handles offline fallback, and records attempts & DLQ', async () => {
    const user = await registerAndVerifyUser(app, {
      name: 'Agent Dev',
      email: 'agent-dev@example.com',
      password: 'Password123',
    });
    const token = user.body.accessToken as string;
    const wsId = user.body.defaultWorkspace.id as string;

    const epRes = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        deliveryMode: 'local_agent',
        localTargetUrl: 'http://127.0.0.1:4555/webhooks',
        subscribedEventTypes: ['invoice.*'],
      })
      .expect(201);
    const endpointId = epRes.body.endpoint.id as string;
    const agentToken = epRes.body.localAgentToken as string;

    // 1. Offline agent (never polled) fails cleanly with actionable error and lands in DLQ after retries
    const offlineEvent = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.failed_offline', data: { invoiceId: 'inv_1' } })
      .expect(201);

    const offlineDeliveries = await waitUntil(
      async () => {
        const res = await request(app)
          .get(`/api/v1/deliveries?eventId=${offlineEvent.body.event.id}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId);
        return res.body.items as Array<{ id: string; status: string; lastError?: string }>;
      },
      (items) => items.length > 0 && items[0].status === 'dlq'
    );
    expect(offlineDeliveries[0].status).toBe('dlq');
    expect(offlineDeliveries[0].lastError).toMatch(/Local development agent is offline/i);

    // 2. Agent comes online via heartbeat, ingests event, polls signed payload, and acknowledges 200 OK
    await request(app)
      .post('/api/v1/local-agent/heartbeat')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);

    const onlineEvent = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.paid', data: { invoiceId: 'inv_2', amount: 4200 } })
      .expect(201);

    const pollRes = await waitUntil(
      async () => {
        const res = await request(app)
          .post('/api/v1/local-agent/poll')
          .set('Authorization', `Bearer ${agentToken}`)
          .send({ limit: 5 })
          .expect(200);
        return res.body.deliveries as Array<{
          deliveryId: string;
          eventId: string;
          eventType: string;
          attemptNumber: number;
          headers: Record<string, string>;
          rawBody: string;
        }>;
      },
      (items) => items.some((d) => d.eventId === onlineEvent.body.event.id)
    );

    const claimed = pollRes.find((d) => d.eventId === onlineEvent.body.event.id)!;
    expect(claimed).toBeTruthy();
    expect(claimed.headers['X-Zenvoket-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]+/);
    expect(claimed.headers['X-Zenvoket-Event-Type']).toBe('invoice.paid');

    await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        deliveryId: claimed.deliveryId,
        attemptNumber: claimed.attemptNumber,
        httpStatus: 200,
        durationMs: 18,
        responseBodyPreview: '{"ok":true}',
        responseHeadersPreview: {
          'content-type': 'application/json',
          authorization: 'Bearer should-be-redacted',
        },
      })
      .expect(200);

    const delDetail = await request(app)
      .get(`/api/v1/deliveries/${claimed.deliveryId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(delDetail.body.delivery.status).toBe('succeeded');
    expect(delDetail.body.delivery.lastHttpStatus).toBe(200);

    const attemptsRes = await request(app)
      .get(`/api/v1/deliveries/${claimed.deliveryId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(attemptsRes.body.items).toHaveLength(1);
    expect(attemptsRes.body.items[0].responseHeadersPreview.authorization).toBe('[REDACTED]');

    // 3. Replay delivery -> new attempt queued for local agent -> ack with 500 -> retrying -> ack 500 -> dlq
    await request(app)
      .post(`/api/v1/deliveries/${claimed.deliveryId}/replay`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    const replayedPoll = await request(app)
      .post('/api/v1/local-agent/poll')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ limit: 5 })
      .expect(200);
    expect(replayedPoll.body.deliveries.length).toBeGreaterThanOrEqual(1);

    const ackFail = await request(app)
      .post('/api/v1/local-agent/ack')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        deliveryId: claimed.deliveryId,
        attemptNumber: replayedPoll.body.deliveries[0].attemptNumber,
        leaseToken: replayedPoll.body.deliveries[0].leaseToken,
        httpStatus: 500,
        durationMs: 42,
        responseBodyPreview: 'Internal Server Error',
      })
      .expect(200);
    expect(ackFail.body.status).toBe('retrying');

    // Cancel scheduled retry via debugger action
    const cancelRes = await request(app)
      .post(`/api/v1/deliveries/${claimed.deliveryId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(cancelRes.body.delivery.status).toBe('cancelled');

    // Verify local-agent CLI script download endpoint
    const scriptRes = await request(app).get('/api/v1/local-agent/script').expect(200);
    expect(scriptRes.text).toContain('/local-agent/poll');
    expect(scriptRes.text).toContain('/local-agent/ack');
    expect(endpointId).toBeTruthy();
  });

  it('streams workspace-scoped SSE events on /api/v1/events/stream and blocks cross-tenant access', async () => {
    const userA = await registerAndVerifyUser(app, {
      name: 'Stream User A',
      email: 'stream-a@example.com',
      password: 'Password123',
    });
    const userB = await registerAndVerifyUser(app, {
      name: 'Stream User B',
      email: 'stream-b@example.com',
      password: 'Password123',
    });

    const tokenA = userA.body.accessToken as string;
    const wsA = userA.body.defaultWorkspace.id as string;
    const tokenB = userB.body.accessToken as string;

    // Cross-tenant & unauthenticated rejections
    await request(app).get('/api/v1/events/stream').expect(401);
    await request(app)
      .get('/api/v1/events/stream')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Workspace-Id', wsA)
      .expect(403);

    // Create a built-in test receiver in wsA so ingesting emits event.created + delivery.updated + event.updated
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Workspace-Id', wsA)
      .send({ deliveryMode: 'test_receiver', description: 'SSE receiver' })
      .expect(201);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const controller = new AbortController();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/events/stream`, {
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'X-Workspace-Id': wsA,
        },
        signal: controller.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const readUntilMatch = async (needle: string, timeoutMs = 4000) => {
        const deadline = Date.now() + timeoutMs;
        while (!buffer.includes(needle)) {
          if (Date.now() > deadline) break;
          const chunk = await Promise.race([
            reader.read(),
            sleep(100).then(() => ({ done: false, value: undefined })),
          ]);
          if (chunk.done) break;
          if (chunk.value) {
            buffer += decoder.decode(chunk.value, { stream: true });
          }
        }
      };

      await readUntilMatch('event: connected');
      expect(buffer).toContain('event: connected');

      const ingestRes = await request(app)
        .post('/api/v1/events')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('X-Workspace-Id', wsA)
        .send({ type: 'stream.test', data: { seq: 1 } })
        .expect(201);

      await readUntilMatch('event: event.created');
      await readUntilMatch('event: delivery.updated');
      expect(buffer).toContain(ingestRes.body.event.id);
      expect(buffer).toContain('event: event.created');
      expect(buffer).toContain('event: delivery.updated');
    } finally {
      controller.abort();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
