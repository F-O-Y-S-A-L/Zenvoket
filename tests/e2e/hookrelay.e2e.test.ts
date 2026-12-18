import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.ZENVOKET_DISABLE_DISK_STORE = 'true';
process.env.WEBHOOK_MAX_ATTEMPTS = '2';

import {
  createNestTestingApp,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';
import { ZenvoketClient, ZenvoketApiError } from '../../packages/sdk-node/src/index.ts';

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 3000,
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

function extractOtpFromLatestEmail(email: string): string {
  const sent = getCapturedEmailsForTesting(email);
  expect(sent.length).toBeGreaterThan(0);
  const match = sent[0].text.match(/\b(\d{6})\b/);
  expect(match?.[1]).toMatch(/^\d{6}$/);
  return match![1];
}

async function registerAndVerifyUser(
  app: NestTestingHandle['httpApp'],
  input: { name: string; email: string; password: string }
) {
  const regRes = await request(app)
    .post('/api/v1/auth/register')
    .send(input)
    .expect(202);

  expect(regRes.body.verificationRequired).toBe(true);
  expect(regRes.body.accessToken).toBeUndefined();
  expect(regRes.body.refreshToken).toBeUndefined();
  expect(regRes.body.user).toBeUndefined();

  const otp = extractOtpFromLatestEmail(input.email);
  return request(app)
    .post('/api/v1/auth/verify-otp')
    .send({ email: input.email, otp })
    .expect(201);
}

describe('Zenvoket Full End-to-End Platform Verification', () => {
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
    vi.useRealTimers();
  });

  afterAll(async () => {
    await nest.close();
  });

  it('verifies 2-phase OTP registration, login, refresh token rotation, and reuse family revocation', async () => {
    const verifyRes = await registerAndVerifyUser(app, {
      name: 'Alice Dev',
      email: 'alice@example.com',
      password: 'Password123',
    });

    expect(verifyRes.body.user.emailVerified).toBe(true);
    expect(verifyRes.body.accessToken).toBeTruthy();
    expect(verifyRes.body.refreshToken).toBeTruthy();
    expect(verifyRes.body.defaultWorkspace.id).toBeTruthy();

    // Login
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@example.com', password: 'Password123' })
      .expect(200);

    const rt1 = loginRes.body.refreshToken;

    // Refresh rotation
    const refRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rt1 })
      .expect(200);
    const rt2 = refRes.body.refreshToken;
    expect(rt2).not.toBe(rt1);

    // Reuse of old rotated token rt1 MUST detect reuse and revoke entire family (including rt2)
    await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt1 }).expect(401);
    await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt2 }).expect(401);
  });

  it('enforces multi-tenant workspace isolation across users', async () => {
    const userA = await registerAndVerifyUser(app, {
      name: 'User A',
      email: 'usera@example.com',
      password: 'Password123',
    });
    const userB = await registerAndVerifyUser(app, {
      name: 'User B',
      email: 'userb@example.com',
      password: 'Password123',
    });

    const wsA = userA.body.defaultWorkspace.id;
    const wsB = userB.body.defaultWorkspace.id;

    // User A creates endpoint in wsA
    const epA = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${userA.body.accessToken}`)
      .set('X-Workspace-Id', wsA)
      .send({ isBuiltInTestReceiver: true, description: 'Tenant A receiver' })
      .expect(201);

    // User B tries to read wsA endpoints, events, and specific endpoint -> 403 Forbidden
    await request(app)
      .get('/api/v1/endpoints')
      .set('Authorization', `Bearer ${userB.body.accessToken}`)
      .set('X-Workspace-Id', wsA)
      .expect(403);

    await request(app)
      .get(`/api/v1/endpoints/${epA.body.endpoint.id}`)
      .set('Authorization', `Bearer ${userB.body.accessToken}`)
      .set('X-Workspace-Id', wsA)
      .expect(403);

    // User B lists own wsB endpoints -> empty, isolated
    const listB = await request(app)
      .get('/api/v1/endpoints')
      .set('Authorization', `Bearer ${userB.body.accessToken}`)
      .set('X-Workspace-Id', wsB)
      .expect(200);
    expect(listB.body.items).toHaveLength(0);
  });

  it('supports API key ingestion, idempotency deduplication, atomic outbox, controlled delivery, retries, DLQ, replay, and real analytics', async () => {
    const reg = await registerAndVerifyUser(app, {
      name: 'Ops Engineer',
      email: 'ops@example.com',
      password: 'Password123',
    });
    const token = reg.body.accessToken;
    const wsId = reg.body.defaultWorkspace.id;

    // 1. Create scoped API key
    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ name: 'Order Service', scopes: ['events:write', 'events:read'] })
      .expect(201);
    const apiKey = keyRes.body.rawKey;
    expect(apiKey.startsWith('hr_live_')).toBe(true);

    // 2. Reject SSRF destination when creating external endpoint
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ url: 'https://169.254.169.254/latest/meta-data/' })
      .expect(400);

    // 3. Create controlled built-in test receiver endpoint subscribed to order.*
    const epRes = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({
        isBuiltInTestReceiver: true,
        description: 'Live Test Receiver',
        subscribedEventTypes: ['order.*'],
      })
      .expect(201);
    const receiverToken = epRes.body.endpoint.testReceiverToken;
    expect(epRes.body.signingSecret).toMatch(/^whsec_/);

    // 4. Ingest event with API key + Idempotency-Key
    const ev1 = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${apiKey}`)
      .set('Idempotency-Key', 'idem-ord-123')
      .send({ type: 'order.created', data: { orderId: 'ord_123', amount: 1500, currency: 'BDT' } })
      .expect(201);
    expect(ev1.body.deduplicated).toBe(false);
    expect(ev1.body.scheduling.matchedEndpoints).toBe(1);

    // Duplicate idempotency key returns original eventId without creating duplicate deliveries
    const evDup = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${apiKey}`)
      .set('Idempotency-Key', 'idem-ord-123')
      .send({ type: 'order.created', data: { orderId: 'ord_123', amount: 1500, currency: 'BDT' } })
      .expect(200);
    expect(evDup.body.deduplicated).toBe(true);
    expect(evDup.body.eventId).toBe(ev1.body.eventId);

    // Wait for outbox dispatcher + delivery worker to deliver & verify signature
    const deliveryId = ev1.body.scheduling.deliveries[0].id;
    const delDetail = await waitUntil(
      () =>
        request(app)
          .get(`/api/v1/deliveries/${deliveryId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) => res.body.delivery.status === 'succeeded'
    );
    expect(delDetail.body.delivery.status).toBe('succeeded');
    expect(delDetail.body.attempts).toHaveLength(1);
    expect(delDetail.body.attempts[0].httpStatus).toBe(200);

    // Check captured payload + HMAC signature verification in test receiver
    const capturesRes = await request(app)
      .get(`/api/v1/test-receiver/captures?token=${receiverToken}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(capturesRes.body.captures).toHaveLength(1);
    expect(capturesRes.body.captures[0].signatureValid).toBe(true);

    // 5. Configure test receiver to return 500 -> verify retries, immutable attempts, and DLQ entry
    await request(app)
      .put('/api/v1/test-receiver/config')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ token: receiverToken, responseStatus: 500, delayMs: 5, responseBody: '{"err":"fail"}' })
      .expect(200);

    const failEv = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ type: 'order.failed_test', data: { orderId: 'ord_999' } })
      .expect(201);
    const failDelId = failEv.body.scheduling.deliveries[0].id;

    // Wait for 2 attempts (WEBHOOK_MAX_ATTEMPTS=2, backoff=80ms)
    const failedDetail = await waitUntil(
      () =>
        request(app)
          .get(`/api/v1/deliveries/${failDelId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) => res.body.delivery.status === 'dlq'
    );
    expect(failedDetail.body.delivery.status).toBe('dlq');
    expect(failedDetail.body.attempts.length).toBe(2);

    const dlqList = await request(app)
      .get('/api/v1/dlq')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(dlqList.body.items.some((d: { id: string }) => d.id === failDelId)).toBe(true);

    // Restore 200 OK and replay from DLQ
    await request(app)
      .put('/api/v1/test-receiver/config')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .send({ token: receiverToken, responseStatus: 200, delayMs: 5, responseBody: '{"ok":true}' })
      .expect(200);

    await request(app)
      .post(`/api/v1/dlq/${failDelId}/replay`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    const replayedDetail = await waitUntil(
      () =>
        request(app)
          .get(`/api/v1/deliveries/${failDelId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Workspace-Id', wsId)
          .expect(200),
      (res) => res.body.delivery.status === 'succeeded'
    );
    expect(replayedDetail.body.delivery.status).toBe('succeeded');
    expect(replayedDetail.body.attempts.length).toBe(3);

    // 6. Verify real analytics match database counts
    const analytics = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);
    expect(analytics.body.overview.totalEvents).toBe(2);
    expect(analytics.body.overview.totalDeliveries).toBe(2);
    expect(analytics.body.overview.succeededDeliveries).toBe(2);
    expect(analytics.body.overview.totalAttempts).toBe(4);
    expect(analytics.body.overview.retryCount).toBe(2);

    // 7. Revoke API key and verify immediate rejection
    await request(app)
      .delete(`/api/v1/api-keys/${keyRes.body.apiKey.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ type: 'order.created', data: { ok: true } })
      .expect(401);

    // 8. Verify ZIP bundle export endpoint is disabled by default even for authenticated tenants
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    const prevEnableExport = process.env.ENABLE_SOURCE_EXPORT;
    const prevExportToken = process.env.SOURCE_EXPORT_TOKEN;
    process.env.ENABLE_SOURCE_EXPORT = 'true';
    process.env.SOURCE_EXPORT_TOKEN = 'dev-export-secret-token-1234';
    try {
      const zipRes = await request(app)
        .get('/api/v1/system/export-zip')
        .set('X-Source-Export-Token', 'dev-export-secret-token-1234')
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(zipRes.headers['content-type']).toContain('application/zip');
      expect(Buffer.isBuffer(zipRes.body)).toBe(true);
      expect(zipRes.body.length).toBeGreaterThan(10000);
      expect(zipRes.body.subarray(0, 2).toString('utf8')).toBe('PK');
    } finally {
      if (prevEnableExport === undefined) delete process.env.ENABLE_SOURCE_EXPORT;
      else process.env.ENABLE_SOURCE_EXPORT = prevEnableExport;
      if (prevExportToken === undefined) delete process.env.SOURCE_EXPORT_TOKEN;
      else process.env.SOURCE_EXPORT_TOKEN = prevExportToken;
    }
  });

  it('enforces RBAC roles, delivery cancellation, and auth rate limiting', async () => {
    const owner = await registerAndVerifyUser(app, {
      name: 'Owner',
      email: 'owner-rbac@example.com',
      password: 'Password123',
    });
    const wsId = owner.body.defaultWorkspace.id;

    const viewer = await registerAndVerifyUser(app, {
      name: 'Viewer',
      email: 'viewer-rbac@example.com',
      password: 'Password123',
    });

    // Invite viewer with Viewer role and accept invitation
    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${wsId}/invitations`)
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ email: 'viewer-rbac@example.com', role: 'Viewer' })
      .expect(201);
    expect(inviteRes.body.inviteToken).toBeTruthy();

    await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${viewer.body.accessToken}`)
      .send({ token: inviteRes.body.inviteToken })
      .expect(200);

    // Viewer can read endpoints (200) but cannot create/mutate endpoints or API keys (403)
    await request(app)
      .get('/api/v1/endpoints')
      .set('Authorization', `Bearer ${viewer.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(200);

    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${viewer.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ isBuiltInTestReceiver: true, description: 'Blocked viewer endpoint' })
      .expect(403);

    await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${viewer.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ name: 'Blocked Key', scopes: ['events:write'] })
      .expect(403);

    // Owner creates receiver with 500 response so delivery can be cancelled
    const ep = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ isBuiltInTestReceiver: true, description: 'Cancel test', subscribedEventTypes: ['*'] })
      .expect(201);

    await request(app)
      .put('/api/v1/test-receiver/config')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ token: ep.body.endpoint.testReceiverToken, responseStatus: 500, delayMs: 5, responseBody: 'err' })
      .expect(200);

    const manualEv = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ type: 'invoice.paid', data: { invoiceId: 'inv_1' } })
      .expect(201);

    const delId = manualEv.body.scheduling.deliveries[0].id;
    const cancelRes = await request(app)
      .post(`/api/v1/deliveries/${delId}/cancel`)
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId);
    expect([200, 400]).toContain(cancelRes.status);
    if (cancelRes.status === 200) {
      expect(cancelRes.body.delivery.status).toBe('cancelled');
    }

    // Verify rate limiter returns 429 even if attacker rotates X-Forwarded-For headers when trust proxy is off
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await request(app)
        .post('/api/v1/auth/forgot-password')
        .set('X-Forwarded-For', `198.51.100.${i + 1}`)
        .send({ email: 'nobody@example.com' });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);

    // Malformed query parameters return 400 cleanly instead of 500
    await request(app)
      .get('/api/v1/events?cursor=not-a-date')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(400);

    await request(app)
      .get('/api/v1/deliveries?limit=-5')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(400);

    await request(app)
      .get('/api/v1/analytics/overview?from=invalid-date')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(400);

    await request(app)
      .get('/api/v1/audit-logs?cursor=bad-ts')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(400);

    // Disabled endpoint rejects manual test trigger with 400
    await request(app)
      .patch(`/api/v1/endpoints/${ep.body.endpoint.id}`)
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .send({ status: 'disabled' })
      .expect(200);

    await request(app)
      .post(`/api/v1/endpoints/${ep.body.endpoint.id}/test`)
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', wsId)
      .expect(400);

    // Controlled test receiver returns 404 for unknown tokens
    await request(app)
      .post('/api/v1/test-receiver/tr_unknown_token_123')
      .send({ ping: true })
      .expect(404);

    // Cookie-authenticated logout enforces anti-CSRF header/origin check
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', ['hr_refresh_token=fake-cookie-token'])
      .expect(403);

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', ['hr_refresh_token=fake-cookie-token'])
      .set('X-Requested-With', 'Zenvoket')
      .expect(200);

    // ZIP export archive (when explicitly enabled in dev) excludes .env, private keys, and internal git/runtime stores
    const JSZip = (await import('jszip')).default;
    const prevEnableExport = process.env.ENABLE_SOURCE_EXPORT;
    const prevExportToken = process.env.SOURCE_EXPORT_TOKEN;
    process.env.ENABLE_SOURCE_EXPORT = 'true';
    process.env.SOURCE_EXPORT_TOKEN = 'dev-export-secret-token-5678';
    try {
      const exportRes = await request(app)
        .get('/api/v1/system/export-zip')
        .set('X-Source-Export-Token', 'dev-export-secret-token-5678')
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const archive = await JSZip.loadAsync(exportRes.body);
      const archiveNames = Object.keys(archive.files);
      expect(archiveNames.some((n) => /(^|\/)\.env($|\.)/.test(n) && !n.endsWith('.env.example'))).toBe(false);
      expect(archiveNames.some((n) => /(^|\/)\.Zenvoket/.test(n))).toBe(false);
      expect(archiveNames.some((n) => n.endsWith('package.json'))).toBe(true);
    } finally {
      if (prevEnableExport === undefined) delete process.env.ENABLE_SOURCE_EXPORT;
      else process.env.ENABLE_SOURCE_EXPORT = prevEnableExport;
      if (prevExportToken === undefined) delete process.env.SOURCE_EXPORT_TOKEN;
      else process.env.SOURCE_EXPORT_TOKEN = prevExportToken;
    }
  });

  it('enforces mandatory 6-digit OTP rules: no pre-verify user, hashed storage, 5-attempt lock, 60s resend cooldown, old OTP invalidation, reuse block, and 10m expiry cleanup', async () => {
    const baseNow = Date.now();
    vi.useFakeTimers({ now: baseNow, toFake: ['Date'] });

    const targetEmail = 'otp-security@example.com';
    const rawPassword = 'Password123';

    // 1. Initiate registration
    const initRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Sec Engineer', email: targetEmail, password: rawPassword })
      .expect(202);

    expect(initRes.body.verificationRequired).toBe(true);
    expect(initRes.body.accessToken).toBeUndefined();
    expect(initRes.body.refreshToken).toBeUndefined();
    expect(JSON.stringify(initRes.body)).not.toContain(rawPassword);

    // 2. Permanent user must NOT exist yet and login must fail
    expect(await store.findUserByEmail(targetEmail)).toBeNull();
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: targetEmail, password: rawPassword })
      .expect(401);

    // 3. Pending registration stores only hashed password & hashed OTP
    const firstOtp = extractOtpFromLatestEmail(targetEmail);
    const pending = await store.findPendingRegistrationByEmail(targetEmail);
    expect(pending).not.toBeNull();
    expect(pending!.passwordHash).not.toBe(rawPassword);
    expect(pending!.otpHash).not.toBe(firstOtp);
    expect(JSON.stringify(initRes.body)).not.toContain(firstOtp);

    const sentMail = getCapturedEmailsForTesting(targetEmail)[0];
    expect(sentMail.html).toContain('Zenvoket');
    expect(sentMail.html).toContain('10 minutes');
    expect(sentMail.html).toContain('Do not share this code');

    // 4. Duplicate pending registration for same email must be rejected
    const dupPendingRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Sec Engineer 2', email: targetEmail, password: rawPassword })
      .expect(409);
    expect(dupPendingRes.body.error).toBe('PendingVerificationExists');

    // 5. Resend cooldown (60 seconds) blocks immediate resend
    const earlyResend = await request(app)
      .post('/api/v1/auth/resend-otp')
      .send({ email: targetEmail })
      .expect(429);
    expect(earlyResend.body.error).toBe('CooldownActive');
    expect(earlyResend.body.retryAfterSeconds).toBeGreaterThan(0);

    // 6. Five incorrect OTP attempts lock verification even against valid OTP
    const wrongOtp = firstOtp === '000000' ? '999999' : '000000';
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const failRes = await request(app)
        .post('/api/v1/auth/verify-otp')
        .send({ email: targetEmail, otp: wrongOtp })
        .expect(400);
      expect(failRes.body.error).toBe('InvalidOtp');
      expect(failRes.body.remainingAttempts).toBe(5 - attempt);
    }

    const fifthFail = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: targetEmail, otp: wrongOtp })
      .expect(429);
    expect(fifthFail.body.error).toBe('MaxAttemptsExceeded');

    // Even valid OTP is blocked once 5 failed attempts were reached
    await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: targetEmail, otp: firstOtp })
      .expect(429);
    expect(await store.findUserByEmail(targetEmail)).toBeNull();

    // 7. Advance 61s -> resend succeeds, invalidates previous OTP, resets attempts
    vi.setSystemTime(baseNow + 61_000);
    await request(app)
      .post('/api/v1/auth/resend-otp')
      .send({ email: targetEmail })
      .expect(200);

    const secondOtp = extractOtpFromLatestEmail(targetEmail);
    if (secondOtp !== firstOtp) {
      await request(app)
        .post('/api/v1/auth/verify-otp')
        .send({ email: targetEmail, otp: firstOtp })
        .expect(400);
    }

    // 8. Valid new OTP atomically creates verified permanent user + session & removes pending record
    const verified = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: targetEmail, otp: secondOtp })
      .expect(201);

    expect(verified.body.user.emailVerified).toBe(true);
    expect(verified.body.accessToken).toBeTruthy();
    expect(verified.body.refreshToken).toBeTruthy();
    expect(await store.findPendingRegistrationByEmail(targetEmail)).toBeNull();
    const createdUser = await store.findUserByEmail(targetEmail);
    expect(createdUser?.emailVerified).toBe(true);

    // 9. Prevent OTP reuse and duplicate permanent registration
    await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: targetEmail, otp: secondOtp })
      .expect(409);

    await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Duplicate', email: targetEmail, password: rawPassword })
      .expect(409);

    // 10. Expired OTP (> 10 minutes) is rejected & pending record auto-cleaned so email can re-register
    const expiringEmail = 'expiring@example.com';
    await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Expiring User', email: expiringEmail, password: rawPassword })
      .expect(202);
    const expiredOtp = extractOtpFromLatestEmail(expiringEmail);

    vi.setSystemTime(baseNow + 61_000 + 10 * 60_000 + 1_000);
    const expiredVerify = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: expiringEmail, otp: expiredOtp })
      .expect(400);
    expect(['Expired', 'NotFound']).toContain(expiredVerify.body.error);
    expect(await store.findUserByEmail(expiringEmail)).toBeNull();
    expect(await store.findPendingRegistrationByEmail(expiringEmail)).toBeNull();

    // After expiration cleanup, user can re-register cleanly with same email
    await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Expiring User Retry', email: expiringEmail, password: rawPassword })
      .expect(202);
  });

  it('supports resending OTP after 10m expiry, concurrent verify-otp deduplication, and automatic workspace provisioning', async () => {
    const baseNow = Date.now();
    vi.useFakeTimers({ now: baseNow, toFake: ['Date'] });

    const resendExpiredEmail = 'resend-after-expiry@example.com';
    const rawPassword = 'Password123';

    // 1. Register -> immediately sends 6-digit OTP email
    await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Resend Expiry User', email: resendExpiredEmail, password: rawPassword })
      .expect(202);

    const firstCode = extractOtpFromLatestEmail(resendExpiredEmail);

    // 2. Duplicate register returns 409 PendingVerificationExists with metadata for UI recovery
    const conflictRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Resend Expiry User', email: resendExpiredEmail, password: rawPassword })
      .expect(409);
    expect(conflictRes.body.error).toBe('PendingVerificationExists');
    expect(conflictRes.body.email).toBe(resendExpiredEmail);
    expect(conflictRes.body.expiresAt).toBeTruthy();
    expect(conflictRes.body.resendAvailableAt).toBeTruthy();

    // 3. Advance time past 10-minute OTP expiry (without calling verify-otp yet)
    vi.setSystemTime(baseNow + 10 * 60_000 + 5_000);

    // Clicking "Resend verification code" after expiry still works and issues a brand-new OTP
    const resendRes = await request(app)
      .post('/api/v1/auth/resend-otp')
      .send({ email: resendExpiredEmail })
      .expect(200);
    expect(resendRes.body.ok).toBe(true);
    expect(Date.parse(resendRes.body.expiresAt)).toBeGreaterThan(Date.now());

    const freshCode = extractOtpFromLatestEmail(resendExpiredEmail);
    if (freshCode !== firstCode) {
      await request(app)
        .post('/api/v1/auth/verify-otp')
        .send({ email: resendExpiredEmail, otp: firstCode })
        .expect(400);
    }

    // 4. Concurrent duplicate verify-otp requests: exactly one succeeds (201), duplicate fails cleanly (409)
    const [v1, v2] = await Promise.all([
      request(app).post('/api/v1/auth/verify-otp').send({ email: resendExpiredEmail, otp: freshCode }),
      request(app).post('/api/v1/auth/verify-otp').send({ email: resendExpiredEmail, otp: freshCode }),
    ]);
    const statuses = [v1.status, v2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winner = v1.status === 201 ? v1 : v2;
    expect(winner.body.user.emailVerified).toBe(true);
    expect(winner.body.accessToken).toBeTruthy();
    expect(winner.body.defaultWorkspace.id).toBeTruthy();
    expect(winner.body.workspaces).toHaveLength(1);
    expect(winner.body.workspaces[0].role).toBe('Owner');

    // 5. Verified session can immediately load dashboard workspace data
    const wsListRes = await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${winner.body.accessToken as string}`)
      .expect(200);
    expect(wsListRes.body.items).toHaveLength(1);
    expect(wsListRes.body.items[0].id).toBe(winner.body.defaultWorkspace.id);
  });

  it('ingests events, handles idempotent 201/200/409 semantics, and propagates matched endpoint counts via ZenvoketClient', async () => {
    const authRes = await registerAndVerifyUser(app, {
      name: 'SDK Integrator',
      email: 'sdk-e2e@example.com',
      password: 'Password123',
    });
    const accessToken = authRes.body.accessToken as string;
    const workspaceId = authRes.body.defaultWorkspace.id as string;

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Workspace-Id', workspaceId)
      .send({ name: 'SDK Test Key', scopes: ['events:write'] })
      .expect(201);
    const apiKey = keyRes.body.rawKey as string;

    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Workspace-Id', workspaceId)
      .send({
        description: 'Order Receiver',
        subscribedEventTypes: ['order.*'],
        isBuiltInTestReceiver: true,
      })
      .expect(201);

    const http = await import('node:http');
    const httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = httpServer.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral port for E2E test');
      }
      const client = new ZenvoketClient({
        apiKey,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });

      const created = await client.events.ingest({
        type: 'order.created',
        idempotencyKey: 'sdk-e2e-order-1',
        data: { orderId: 'ord_e2e_1', amount: 1999, currency: 'USD' },
      });
      expect(created.statusCode).toBe(201);
      expect(created.deduplicated).toBe(false);
      expect(created.matchedEndpoints).toBe(1);
      expect(created.deliveries).toHaveLength(1);

      const replayed = await client.events.ingest({
        type: 'order.created',
        idempotencyKey: 'sdk-e2e-order-1',
        data: { orderId: 'ord_e2e_1', amount: 1999, currency: 'USD' },
      });
      expect(replayed.statusCode).toBe(200);
      expect(replayed.deduplicated).toBe(true);
      expect(replayed.eventId).toBe(created.eventId);

      const unauthorizedClient = new ZenvoketClient({
        apiKey: 'hr_live_invalid_test_key',
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
      await expect(
        unauthorizedClient.events.ingest({
          type: 'order.updated',
          data: { orderId: 'ord_e2e_1', amount: 2500 },
        })
      ).rejects.toMatchObject({
        name: 'ZenvoketApiError',
        status: 401,
      });
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
