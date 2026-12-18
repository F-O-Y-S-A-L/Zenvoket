import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.Zenvoket_DISABLE_DISK_STORE = 'true';
process.env.WEBHOOK_MAX_ATTEMPTS = '3';

import {
  createNestTestingApp,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
import type { DatabaseService } from '../../apps/api/src/infrastructure/database/database.service.ts';
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil<T>(
  fn: () => Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 3000,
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

function extractOtpFromLatestEmail(email: string): string {
  const sent = getCapturedEmailsForTesting(email);
  expect(sent.length).toBeGreaterThan(0);
  const match = sent[0].text.match(/\b(\d{6})\b/);
  expect(match?.[1]).toMatch(/^\d{6}$/);
  return match![1];
}

interface VerifiedSession {
  userId: string;
  email: string;
  accessToken: string;
  refreshToken: string;
  defaultWorkspaceId: string;
}

async function registerAndVerifyUser(
  app: NestTestingHandle['httpApp'],
  input: { name: string; email: string; password: string }
): Promise<VerifiedSession> {
  await request(app).post('/api/v1/auth/register').send(input).expect(202);
  const otp = extractOtpFromLatestEmail(input.email);
  const verifyRes = await request(app)
    .post('/api/v1/auth/verify-otp')
    .send({ email: input.email, otp })
    .expect(201);

  return {
    userId: verifyRes.body.user.id as string,
    email: verifyRes.body.user.email as string,
    accessToken: verifyRes.body.accessToken as string,
    refreshToken: verifyRes.body.refreshToken as string,
    defaultWorkspaceId: verifyRes.body.defaultWorkspace.id as string,
  };
}

function assertAllPresenceCountsZero(
  report: Awaited<ReturnType<DatabaseService['inspectUserDataPresenceForTesting']>>
): void {
  for (const [collection, count] of Object.entries(report)) {
    expect(count, `Expected zero leftover records in ${collection}`).toBe(0);
  }
}

describe('Permanent Account Deletion System E2E', () => {
  let nest: NestTestingHandle;
  let app: NestTestingHandle['httpApp'];
  let store: NestTestingHandle['db'];
  let deliveryEngine: NestTestingHandle['deliveryEngine'];
  let accountDeletionService: NestTestingHandle['accountDeletionService'];

  beforeAll(async () => {
    nest = await createNestTestingApp();
    app = nest.httpApp;
    store = nest.db;
    deliveryEngine = nest.deliveryEngine;
    accountDeletionService = nest.accountDeletionService;
  });

  beforeEach(() => {
    accountDeletionService.resetForTesting();
    deliveryEngine.resetForTesting();
    nest.rateLimiter.resetForTesting();
    store.resetForTesting();
    clearCapturedEmailsForTesting();
  });

  afterEach(() => {
    accountDeletionService.resetForTesting();
    deliveryEngine.resetForTesting();
  });

  afterAll(async () => {
    await nest.close();
  });

  it('supports preflight inspection, DELETE /auth/account, and POST /auth/account/delete', async () => {
    const alice = await registerAndVerifyUser(app, {
      name: 'Alice Primary',
      email: 'alice-delete@example.com',
      password: 'Password123',
    });

    const extraWs = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'Alice Sandbox' })
      .expect(201);
    const extraWsId = extraWs.body.workspace.id as string;

    const preflightRes = await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .expect(200);

    expect(preflightRes.body.canDelete).toBe(true);
    expect(preflightRes.body.blockingOwnedSharedWorkspaces).toHaveLength(0);
    expect(preflightRes.body.sharedMemberWorkspacesToLeave).toHaveLength(0);
    expect(preflightRes.body.soloWorkspacesToDelete).toHaveLength(2);

    const delRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);

    expect(delRes.body.ok).toBe(true);
    expect(delRes.body.deleted).toBe(true);
    expect(delRes.body.deletedWorkspaceIds).toHaveLength(2);
    expect(delRes.body.deletedWorkspaceIds).toContain(alice.defaultWorkspaceId);
    expect(delRes.body.deletedWorkspaceIds).toContain(extraWsId);
    const setCookies = delRes.headers['set-cookie'];
    if (Array.isArray(setCookies)) {
      expect(setCookies.some((c) => c.startsWith('hr_refresh_token=;'))).toBe(true);
    }

    const bob = await registerAndVerifyUser(app, {
      name: 'Bob Fallback',
      email: 'bob-post-delete@example.com',
      password: 'Password123',
    });

    const postDelRes = await request(app)
      .post('/api/v1/auth/account/delete')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);

    expect(postDelRes.body.ok).toBe(true);
    expect(postDelRes.body.deleted).toBe(true);
  });

  it('rejects unauthenticated requests, API keys, bad passwords, bad confirmations, and CSRF cookie calls without deleting anything', async () => {
    const target = await registerAndVerifyUser(app, {
      name: 'Target User',
      email: 'target-auth@example.com',
      password: 'Password123',
    });

    const keyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .set('X-Workspace-Id', target.defaultWorkspaceId)
      .send({ name: 'Automation Key', scopes: ['events:write', 'events:read'] })
      .expect(201);
    const apiKey = keyRes.body.rawKey as string;

    // Unauthenticated
    await request(app).get('/api/v1/auth/account/deletion-preflight').expect(401);
    await request(app)
      .delete('/api/v1/auth/account')
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(401);

    // API key cannot delete account
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(401);

    // Wrong password -> 401
    const wrongPass = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .send({ password: 'WrongPassword999', confirmationText: 'DELETE' })
      .expect(401);
    expect(wrongPass.body.error).toBe('InvalidCredentials');

    // Wrong / lowercase / missing confirmation text -> 400
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'delete' })
      .expect(400);

    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .send({ password: 'Password123', confirmationText: '' })
      .expect(400);

    // Cookie present without CSRF header/origin -> 403
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .set('Cookie', ['hr_refresh_token=some-cookie-value'])
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(403);

    // Account still works normally
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${target.accessToken}`)
      .expect(200);
  });

  it('permanently erases every user-owned record across all 17 collections and isolates unrelated users', async () => {
    const bystander = await registerAndVerifyUser(app, {
      name: 'Bystander',
      email: 'bystander@example.com',
      password: 'Password123',
    });
    const bystanderKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .set('X-Workspace-Id', bystander.defaultWorkspaceId)
      .send({ name: 'Bystander Key', scopes: ['events:write', 'events:read'] })
      .expect(201);
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .set('X-Workspace-Id', bystander.defaultWorkspaceId)
      .send({ isBuiltInTestReceiver: true, description: 'Bystander Receiver', subscribedEventTypes: ['*'] })
      .expect(201);
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${bystanderKeyRes.body.rawKey as string}`)
      .send({ type: 'bystander.ping', data: { safe: true } })
      .expect(201);

    // Subject user with 2 solo workspaces + full data footprint
    const victim = await registerAndVerifyUser(app, {
      name: 'Complete Wipe User',
      email: 'complete-wipe@example.com',
      password: 'Password123',
    });

    const soloWs2Res = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .send({ name: 'Second Solo Workspace' })
      .expect(201);
    const soloWs2Id = soloWs2Res.body.workspace.id as string;
    const soloWorkspaceIds = [victim.defaultWorkspaceId, soloWs2Id];

    // API keys, endpoints, events, deliveries, attempts, test receiver captures, invitations, password reset & verification tokens
    const victimKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .set('X-Workspace-Id', victim.defaultWorkspaceId)
      .send({ name: 'Solo Key 1', scopes: ['events:write', 'events:read'] })
      .expect(201);
    const victimApiKey = victimKeyRes.body.rawKey as string;

    const epRes = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .set('X-Workspace-Id', victim.defaultWorkspaceId)
      .send({ isBuiltInTestReceiver: true, description: 'Solo Receiver', subscribedEventTypes: ['order.*'] })
      .expect(201);

    const evRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${victimApiKey}`)
      .send({ type: 'order.created', data: { id: 'o_1' } })
      .expect(201);
    const deliveryId = evRes.body.scheduling.deliveries[0].id as string;

    await waitUntil(
      () =>
        request(app)
          .get(`/api/v1/deliveries/${deliveryId}`)
          .set('Authorization', `Bearer ${victim.accessToken}`)
          .set('X-Workspace-Id', victim.defaultWorkspaceId)
          .expect(200),
      (res) => res.body.delivery.status === 'succeeded'
    );

    // Extra data in solo workspace 2 + invitations + auth tokens
    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .set('X-Workspace-Id', soloWs2Id)
      .send({ isBuiltInTestReceiver: true, description: 'Solo 2 Receiver' })
      .expect(201);

    await request(app)
      .post(`/api/v1/workspaces/${victim.defaultWorkspaceId}/invitations`)
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .set('X-Workspace-Id', victim.defaultWorkspaceId)
      .send({ email: 'invited-outsider@example.com', role: 'Developer' })
      .expect(201);

    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: victim.email })
      .expect(200);

    await store.createOneTimeToken(
      'email_verify',
      victim.userId,
      'hash_ev_123',
      new Date(Date.now() + 60_000).toISOString()
    );

    const beforePresence = await store.inspectUserDataPresenceForTesting(
      victim.userId,
      victim.email,
      soloWorkspaceIds
    );
    expect(beforePresence.users).toBe(1);
    expect(beforePresence.soloWorkspaces).toBe(2);
    expect(beforePresence.endpointsInSolo).toBe(2);
    expect(beforePresence.eventsInSolo).toBe(1);
    expect(beforePresence.deliveriesInSolo).toBe(1);
    expect(beforePresence.deliveryAttemptsInSolo).toBe(1);
    expect(beforePresence.testReceiverConfigsInSolo).toBe(2);
    expect(beforePresence.testReceiverCapturesInSolo).toBe(1);
    expect(beforePresence.passwordResetTokens).toBe(1);
    expect(beforePresence.emailVerificationTokens).toBe(1);
    expect(beforePresence.pendingRegistrations).toBe(0);
    expect(beforePresence.invitationsByUserEmailOrSolo).toBe(1);

    // Delete account
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);

    const afterPresence = await store.inspectUserDataPresenceForTesting(
      victim.userId,
      victim.email,
      soloWorkspaceIds
    );
    assertAllPresenceCountsZero(afterPresence);

    // Immediate revocation checks: old access token, refresh token, API key, login, and forgot-password
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .expect(401);

    await request(app)
      .get('/api/v1/workspaces')
      .set('Authorization', `Bearer ${victim.accessToken}`)
      .expect(401);

    await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: victim.refreshToken })
      .expect(401);

    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${victimApiKey}`)
      .send({ type: 'order.created', data: { afterDelete: true } })
      .expect(401);

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: victim.email, password: 'Password123' })
      .expect(401);

    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: victim.email })
      .expect(200);
    const postResetPresence = await store.inspectUserDataPresenceForTesting(
      victim.userId,
      victim.email,
      soloWorkspaceIds
    );
    expect(postResetPresence.passwordResetTokens).toBe(0);

    // Ephemeral test receiver token is no longer active
    await request(app)
      .post(`/api/v1/test-receiver/${epRes.body.endpoint.testReceiverToken as string}`)
      .send({ ping: true })
      .expect(404);

    // Deleted email can re-register cleanly as a brand-new account
    await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Fresh User', email: victim.email, password: 'Password123' })
      .expect(202);

    // Bystander user & workspace remain 100% intact
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .expect(200);

    const bystanderEps = await request(app)
      .get('/api/v1/endpoints')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .set('X-Workspace-Id', bystander.defaultWorkspaceId)
      .expect(200);
    expect(bystanderEps.body.items).toHaveLength(1);

    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${bystanderKeyRes.body.rawKey as string}`)
      .send({ type: 'bystander.after', data: { stillHealthy: true } })
      .expect(201);
  });

  it('blocks deletion of shared workspace owner until ownership is transferred, then leaves shared workspace intact and anonymizes audit logs', async () => {
    const owner = await registerAndVerifyUser(app, {
      name: 'Shared Owner',
      email: 'shared-owner@example.com',
      password: 'Password123',
    });
    const member = await registerAndVerifyUser(app, {
      name: 'Co-Admin Member',
      email: 'shared-member@example.com',
      password: 'Password123',
    });

    const sharedWsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Team Production' })
      .expect(201);
    const sharedWsId = sharedWsRes.body.workspace.id as string;

    // Invite member and accept
    const invRes = await request(app)
      .post(`/api/v1/workspaces/${sharedWsId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ email: member.email, role: 'Admin' })
      .expect(201);

    await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .send({ token: invRes.body.inviteToken as string })
      .expect(200);

    // Preflight blocks deletion
    const blockedPreflight = await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(blockedPreflight.body.canDelete).toBe(false);
    expect(blockedPreflight.body.blockingOwnedSharedWorkspaces).toHaveLength(1);
    expect(blockedPreflight.body.blockingOwnedSharedWorkspaces[0].workspaceId).toBe(sharedWsId);
    expect(blockedPreflight.body.blockingOwnedSharedWorkspaces[0].memberCount).toBe(2);

    // Attempting deletion returns 409 and preserves owner session
    const blockedDelete = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(409);
    expect(blockedDelete.body.error).toBe('OwnershipTransferRequired');
    expect(blockedDelete.body.blockingWorkspaces).toHaveLength(1);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    // Owner creates an API key and endpoint in shared workspace, member also creates an API key
    const ownerSharedKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ name: 'Owner Personal Shared Key', scopes: ['events:write', 'events:read'] })
      .expect(201);

    const memberSharedKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ name: 'Member Team Key', scopes: ['events:write', 'events:read'] })
      .expect(201);

    await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ isBuiltInTestReceiver: true, description: 'Shared Team Endpoint' })
      .expect(201);

    // Transfer ownership to member
    await request(app)
      .post(`/api/v1/workspaces/${sharedWsId}/transfer-ownership`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ newOwnerUserId: member.userId })
      .expect(200);

    // Preflight now permits deletion: solo default workspace deleted, shared workspace left cleanly
    const unblockedPreflight = await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(unblockedPreflight.body.canDelete).toBe(true);
    expect(unblockedPreflight.body.soloWorkspacesToDelete.map((w: { workspaceId: string }) => w.workspaceId)).toEqual([
      owner.defaultWorkspaceId,
    ]);
    expect(unblockedPreflight.body.sharedMemberWorkspacesToLeave.map((w: { workspaceId: string }) => w.workspaceId)).toEqual([
      sharedWsId,
    ]);

    const deleteRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);
    expect(deleteRes.body.deletedWorkspaceIds).toEqual([owner.defaultWorkspaceId]);
    expect(deleteRes.body.leftWorkspaceIds).toEqual([sharedWsId]);

    // Former owner's personal data & solo workspace are gone
    const ownerPresence = await store.inspectUserDataPresenceForTesting(
      owner.userId,
      owner.email,
      [owner.defaultWorkspaceId]
    );
    assertAllPresenceCountsZero(ownerPresence);

    // Shared workspace remains healthy for new owner
    const sharedEps = await request(app)
      .get('/api/v1/endpoints')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .expect(200);
    expect(sharedEps.body.items).toHaveLength(1);

    // Former owner's API key in the shared workspace MUST be preserved and transferred to the new workspace owner
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${ownerSharedKeyRes.body.rawKey as string}`)
      .send({ type: 'order.created', data: { preserved: true } })
      .expect(201);

    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${memberSharedKeyRes.body.rawKey as string}`)
      .send({ type: 'order.created', data: { ok: true } })
      .expect(201);

    const sharedKeys = await request(app)
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .expect(200);
    expect(sharedKeys.body.items).toHaveLength(2);
    const transferredKey = sharedKeys.body.items.find(
      (k: { name: string }) => k.name === 'Owner Personal Shared Key'
    );
    expect(transferredKey).toBeTruthy();
    expect(transferredKey.createdByUserId).toBe(member.userId);

    // Audit logs in shared workspace retain operational trace without former owner's PII
    const sharedLogsRes = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${member.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .expect(200);
    const anonymizedLogs = sharedLogsRes.body.items.filter(
      (l: { actorId: string }) => l.actorId === 'deleted_user' || l.actorId === 'system'
    );
    expect(anonymizedLogs.length).toBeGreaterThan(0);
    expect(
      sharedLogsRes.body.items.some(
        (l: { action: string }) => l.action === 'api_key.ownership_transferred_on_account_deletion'
      )
    ).toBe(true);
    for (const logItem of sharedLogsRes.body.items) {
      if (logItem.actorId === 'deleted_user' || logItem.action === 'api_key.ownership_transferred_on_account_deletion') {
        expect(JSON.stringify(logItem)).not.toContain(owner.email);
        expect(JSON.stringify(logItem)).not.toContain(owner.userId);
      }
    }
  });

  it('cancels pending, retrying, and in-flight webhook deliveries immediately without ghost retries or DLQ entries', async () => {
    const user = await registerAndVerifyUser(app, {
      name: 'Retry Cancel User',
      email: 'retry-cancel@example.com',
      password: 'Password123',
    });

    const epRes = await request(app)
      .post('/api/v1/endpoints')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .set('X-Workspace-Id', user.defaultWorkspaceId)
      .send({ isBuiltInTestReceiver: true, description: 'Slow Failing Receiver', subscribedEventTypes: ['*'] })
      .expect(201);
    const receiverToken = epRes.body.endpoint.testReceiverToken as string;

    // Slow failing receiver triggers attempt 1 -> schedules backoff retry timer + mid-flight delay
    await request(app)
      .put('/api/v1/test-receiver/config')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .set('X-Workspace-Id', user.defaultWorkspaceId)
      .send({ token: receiverToken, responseStatus: 500, delayMs: 25, responseBody: '{"err":true}' })
      .expect(200);

    const evRes = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .set('X-Workspace-Id', user.defaultWorkspaceId)
      .send({ type: 'billing.retry_me', data: { seq: 1 } })
      .expect(201);
    const deliveryId = evRes.body.scheduling.deliveries[0].id as string;

    // Wait until attempt 1 has failed and scheduled a pending retry timer
    await waitUntil(
      async () => {
        const d = await store.findDeliveryById(user.defaultWorkspaceId, deliveryId);
        return d?.status ?? null;
      },
      (status) => status === 'retrying'
    );

    const metricsBefore = await deliveryEngine.getQueueMetrics();
    expect(metricsBefore.pendingLocalTimers).toBeGreaterThanOrEqual(1);

    const delRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(200);
    expect(delRes.body.cancelledDeliveries).toBeGreaterThanOrEqual(1);

    const metricsAfter = await deliveryEngine.getQueueMetrics();
    expect(metricsAfter.pendingLocalTimers).toBe(0);

    // Wait past retry backoff window; no ghost deliveries, attempts, captures, or DLQ records may appear
    await sleep(250);
    const presence = await store.inspectUserDataPresenceForTesting(
      user.userId,
      user.email,
      [user.defaultWorkspaceId]
    );
    assertAllPresenceCountsZero(presence);
  });

  it('handles concurrent account deletion requests safely without server errors or leftover records', async () => {
    const directUser = await registerAndVerifyUser(app, {
      name: 'Direct Concurrent Deleter',
      email: 'direct-concurrent@example.com',
      password: 'Password123',
    });

    const [dRes1, dRes2] = await Promise.all([
      accountDeletionService.deleteAccount({
        userId: directUser.userId,
        password: 'Password123',
        confirmationText: 'DELETE',
      }),
      accountDeletionService.deleteAccount({
        userId: directUser.userId,
        password: 'Password123',
        confirmationText: 'DELETE',
      }),
    ]);

    expect(dRes1.deleted).toBe(true);
    expect(dRes2.deleted).toBe(true);
    expect(dRes1.idempotentReplay).toBe(false);
    expect(dRes2.idempotentReplay).toBe(true);

    const directPresence = await store.inspectUserDataPresenceForTesting(
      directUser.userId,
      directUser.email,
      [directUser.defaultWorkspaceId]
    );
    assertAllPresenceCountsZero(directPresence);

    const user = await registerAndVerifyUser(app, {
      name: 'Concurrent Deleter',
      email: 'concurrent@example.com',
      password: 'Password123',
    });

    const [res1, res2] = await Promise.all([
      request(app)
        .delete('/api/v1/auth/account')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ password: 'Password123', confirmationText: 'DELETE' }),
      request(app)
        .delete('/api/v1/auth/account')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ password: 'Password123', confirmationText: 'DELETE' }),
    ]);

    expect([200, 401]).toContain(res1.status);
    expect([200, 401]).toContain(res2.status);
    expect(res1.status === 200 || res2.status === 200).toBe(true);
    if (res1.status === 200 && res2.status === 200) {
      expect(res1.body.idempotentReplay || res2.body.idempotentReplay).toBe(true);
    }

    // Sequential follow-up with the now-revoked token must be rejected
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ password: 'Password123', confirmationText: 'DELETE' })
      .expect(401);

    const presence = await store.inspectUserDataPresenceForTesting(
      user.userId,
      user.email,
      [user.defaultWorkspaceId]
    );
    assertAllPresenceCountsZero(presence);
  });

  it('locks account immediately on mid-deletion failure and completes full cleanup via recovery without touching other users', async () => {
    const bystander = await registerAndVerifyUser(app, {
      name: 'Safe Bystander',
      email: 'safe-bystander@example.com',
      password: 'Password123',
    });

    const failingUser = await registerAndVerifyUser(app, {
      name: 'Crash Recovery User',
      email: 'recovery@example.com',
      password: 'Password123',
    });

    await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${failingUser.accessToken}`)
      .set('X-Workspace-Id', failingUser.defaultWorkspaceId)
      .send({ name: 'Recovery Test Key', scopes: ['events:write'] })
      .expect(201);

    await expect(
      accountDeletionService.deleteAccount({
        userId: failingUser.userId,
        password: 'Password123',
        confirmationText: 'DELETE',
        hooks: {
          onBeforeStep: async (step) => {
            if (step === 'purge_keys_invitations_memberships') {
              throw new Error('Simulated mid-deletion failure');
            }
          },
        },
      })
    ).rejects.toThrow('Simulated mid-deletion failure');

    // Access MUST already be permanently revoked even before recovery finishes
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${failingUser.accessToken}`)
      .expect(401);

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: failingUser.email, password: 'Password123' })
      .expect(401);

    await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${failingUser.accessToken}`)
      .expect(401);

    // Startup/retry recovery completes cleanup cleanly
    const recoveredCount = await accountDeletionService.recoverPendingDeletions();
    expect(recoveredCount).toBe(1);

    const presence = await store.inspectUserDataPresenceForTesting(
      failingUser.userId,
      failingUser.email,
      [failingUser.defaultWorkspaceId]
    );
    assertAllPresenceCountsZero(presence);

    // Bystander unaffected
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .expect(200);
  });
});
