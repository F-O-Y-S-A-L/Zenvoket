import fs from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.ZENVOKET_DISABLE_DISK_STORE = 'true';
process.env.WEBHOOK_MAX_ATTEMPTS = '2';

import {
  createNestTestingApp,
  type NestTestingHandle,
} from '../../apps/api/src/app.bootstrap.ts';
import { CryptoService } from '../../apps/api/src/common/crypto.service.ts';
import { Models } from '../../apps/api/src/infrastructure/database/schemas.ts';
import {
  clearCapturedEmailsForTesting,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';

interface OAuthHtmlPayload {
  type: string;
  ok: boolean;
  provider: 'google' | 'github';
  purpose?: 'login' | 'delete_reauth';
  exchangeCode?: string;
  error?: string;
}

function extractOAuthPayloadFromHtml(html: string): OAuthHtmlPayload {
  const match = html.match(/var payload = (\{[^\n]+\});/);
  expect(match?.[1]).toBeTruthy();
  const normalizedJson = match![1]
    .replace(/\\u003c/g, '<')
    .replace(/\\u003e/g, '>')
    .replace(/\\u0026/g, '&');
  return JSON.parse(normalizedJson) as OAuthHtmlPayload;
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
  return request(app).post('/api/v1/auth/verify-otp').send({ email: input.email, otp }).expect(201);
}

async function createOAuthOnlyUser(
  nest: NestTestingHandle,
  profile: { provider: 'google' | 'github'; providerUserId: string; email: string; name: string }
) {
  nest.oauthService.setAdapterForTesting({
    async exchangeCodeForProfile() {
      return {
        provider: profile.provider,
        providerUserId: profile.providerUserId,
        email: profile.email,
        name: profile.name,
        emailVerified: true,
      };
    },
  });

  const urlRes = await request(nest.httpApp)
    .get(`/api/v1/auth/oauth/${profile.provider}/url`)
    .expect(200);
  const state = new URL(urlRes.body.url as string).searchParams.get('state')!;
  const cbRes = await request(nest.httpApp)
    .get(`/api/v1/auth/oauth/${profile.provider}/callback`)
    .query({ code: 'oauth_signup_code', state })
    .expect(200);
  const payload = extractOAuthPayloadFromHtml(cbRes.text);
  expect(payload.ok).toBe(true);

  const exchangeRes = await request(nest.httpApp)
    .post('/api/v1/auth/oauth/exchange')
    .send({ exchangeCode: payload.exchangeCode })
    .expect(200);

  return {
    userId: exchangeRes.body.user.id as string,
    email: exchangeRes.body.user.email as string,
    accessToken: exchangeRes.body.accessToken as string,
    defaultWorkspaceId: exchangeRes.body.defaultWorkspace.id as string,
    user: exchangeRes.body.user as {
      hasPassword: boolean;
      oauthProviders: Array<{ provider: string }>;
    },
  };
}

describe('Phase 2 Security Hardening — E2E & Static Regression Verification', () => {
  let nest: NestTestingHandle;
  let app: NestTestingHandle['httpApp'];
  const savedEnv: Record<string, string | undefined> = {};

  function setEnv(key: string, val: string | undefined) {
    if (!(key in savedEnv)) {
      savedEnv[key] = process.env[key];
    }
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }

  function restoreAllEnv() {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const k of Object.keys(savedEnv)) {
      delete savedEnv[k];
    }
  }

  beforeAll(async () => {
    nest = await createNestTestingApp();
    app = nest.httpApp;
  });

  beforeEach(() => {
    nest.accountDeletionService.resetForTesting();
    nest.oauthService.resetForTesting();
    nest.deliveryEngine.resetForTesting();
    nest.rateLimiter.resetForTesting();
    nest.db.resetForTesting();
    clearCapturedEmailsForTesting();
    setEnv('GOOGLE_CLIENT_ID', 'test-google-client-id');
    setEnv('GOOGLE_CLIENT_SECRET', 'test-google-client-secret');
    setEnv('GITHUB_CLIENT_ID', 'test-github-client-id');
    setEnv('GITHUB_CLIENT_SECRET', 'test-github-client-secret');
    setEnv('TRUSTED_ORIGINS', 'https://app.zenvoket.test');
    setEnv('APP_URL', 'https://api.zenvoket.test');
    setEnv('FRONTEND_URL', 'https://app.zenvoket.test');
    setEnv('NODE_ENV', 'test');
    setEnv('ENABLE_SOURCE_EXPORT', undefined);
    setEnv('SOURCE_EXPORT_TOKEN', undefined);
  });

  afterEach(() => {
    restoreAllEnv();
    nest.accountDeletionService.resetForTesting();
    nest.oauthService.resetForTesting();
    nest.deliveryEngine.resetForTesting();
  });

  afterAll(async () => {
    await nest.close();
  });

  it('1A. OAuth-only account deletion enforces Email OTP verification (no OTP leak, 60s cooldown, 5-attempt lock, single-use)', async () => {
    const oauthUser = await createOAuthOnlyUser(nest, {
      provider: 'google',
      providerUserId: 'google-otp-del-1',
      email: 'oauth-otp-del@zenvoket.dev',
      name: 'OAuth OTP User',
    });

    expect(oauthUser.user.hasPassword).toBe(false);
    expect(oauthUser.user.oauthProviders.map((p) => p.provider)).toEqual(['google']);

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .expect(200);
    expect(meRes.body.user.hasPassword).toBe(false);
    expect(meRes.body.user.oauthProviders).toHaveLength(1);

    const preflightRes = await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .expect(200);
    expect(preflightRes.body.authMethods).toEqual({
      hasPassword: false,
      oauthProviders: ['google'],
      canUseEmailOtp: true,
    });

    // Rejects missing verification and fake password attempt
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .send({ confirmationText: 'DELETE' })
      .expect(400);

    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .send({ password: 'SomePassword123', confirmationText: 'DELETE' })
      .expect(401);

    // Request Email OTP
    const otpReqRes = await request(app)
      .post('/api/v1/auth/account/delete-otp')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .expect(200);
    expect(otpReqRes.body.ok).toBe(true);
    expect(otpReqRes.body.email).toBe(oauthUser.email);

    const sentEmails = getCapturedEmailsForTesting(oauthUser.email);
    expect(sentEmails.length).toBe(1);
    const otp = sentEmails[0].text.match(/\b(\d{6})\b/)?.[1];
    expect(otp).toMatch(/^\d{6}$/);
    expect(JSON.stringify(otpReqRes.body)).not.toContain(otp);

    // 60s resend cooldown enforced
    await request(app)
      .post('/api/v1/auth/account/delete-otp')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .expect(429);

    // Wrong OTP attempts increment until 5th locks out
    const wrongOtp = otp === '000000' ? '999999' : '000000';
    for (let i = 0; i < 4; i++) {
      await request(app)
        .delete('/api/v1/auth/account')
        .set('Authorization', `Bearer ${oauthUser.accessToken}`)
        .send({ otp: wrongOtp, confirmationText: 'DELETE' })
        .expect(401);
    }
    const lockedRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .send({ otp: wrongOtp, confirmationText: 'DELETE' })
      .expect(429);
    expect(lockedRes.body.error).toBe('MaxAttemptsExceeded');

    // Locked out challenge rejects even correct OTP
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${oauthUser.accessToken}`)
      .send({ otp, confirmationText: 'DELETE' })
      .expect(429);

    // Simulate a fresh challenge for valid OTP deletion (bypass cooldown in test state via direct db cleanup)
    const user2 = await createOAuthOnlyUser(nest, {
      provider: 'github',
      providerUserId: 'gh-otp-del-2',
      email: 'oauth-otp-del-2@zenvoket.dev',
      name: 'OAuth OTP User 2',
    });
    await request(app)
      .post('/api/v1/auth/account/delete-otp')
      .set('Authorization', `Bearer ${user2.accessToken}`)
      .expect(200);
    const otp2 = getCapturedEmailsForTesting(user2.email)[0].text.match(/\b(\d{6})\b/)![1];

    const delRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${user2.accessToken}`)
      .send({ otp: otp2, confirmationText: 'DELETE' })
      .expect(200);
    expect(delRes.body.deleted).toBe(true);

    // Token permanently revoked & cannot replay OTP
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${user2.accessToken}`)
      .expect(401);
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${user2.accessToken}`)
      .send({ otp: otp2, confirmationText: 'DELETE' })
      .expect(401);
  });

  it('1B. OAuth-only account deletion enforces OAuth Re-auth identity binding and single-use tokens', async () => {
    const userA = await createOAuthOnlyUser(nest, {
      provider: 'google',
      providerUserId: 'google-reauth-sub-A',
      email: 'reauth-a@zenvoket.dev',
      name: 'Reauth User A',
    });
    const userB = await createOAuthOnlyUser(nest, {
      provider: 'google',
      providerUserId: 'google-reauth-sub-B',
      email: 'reauth-b@zenvoket.dev',
      name: 'Reauth User B',
    });

    // Reject untrusted origin on delete-reauth URL endpoint
    const badOriginRes = await request(app)
      .post('/api/v1/auth/account/delete-reauth/google/url')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .query({ origin: 'https://evil.vercel.app' })
      .expect(400);
    expect(badOriginRes.body.error).toBe('UntrustedOrigin');

    // Mismatched OAuth identity (User B logs into User A's reauth challenge) -> 403 OAuthIdentityMismatch
    nest.oauthService.setAdapterForTesting({
      async exchangeCodeForProfile() {
        return {
          provider: 'google',
          providerUserId: 'google-reauth-sub-B',
          email: 'reauth-b@zenvoket.dev',
          name: 'Reauth User B',
          emailVerified: true,
        };
      },
    });
    const urlRes1 = await request(app)
      .post('/api/v1/auth/account/delete-reauth/google/url')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .query({ origin: 'https://app.zenvoket.test' })
      .expect(200);
    const state1 = new URL(urlRes1.body.url as string).searchParams.get('state')!;
    const mismatchCb = await request(app)
      .get('/api/v1/auth/oauth/google/callback')
      .query({ code: 'reauth_wrong_user', state: state1 })
      .expect(403);
    const mismatchPayload = extractOAuthPayloadFromHtml(mismatchCb.text);
    expect(mismatchPayload.ok).toBe(false);
    expect(mismatchPayload.error).toContain('linked to your profile');

    // Valid User A OAuth reauth
    nest.oauthService.setAdapterForTesting({
      async exchangeCodeForProfile() {
        return {
          provider: 'google',
          providerUserId: 'google-reauth-sub-A',
          email: 'reauth-a@zenvoket.dev',
          name: 'Reauth User A',
          emailVerified: true,
        };
      },
    });
    const urlRes2 = await request(app)
      .post('/api/v1/auth/account/delete-reauth/google/url')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .query({ origin: 'https://app.zenvoket.test' })
      .expect(200);
    const state2 = new URL(urlRes2.body.url as string).searchParams.get('state')!;
    const validCb = await request(app)
      .get('/api/v1/auth/oauth/google/callback')
      .query({ code: 'reauth_ok', state: state2 })
      .expect(200);
    expect(validCb.text).toContain('var targetOrigin = "https://app.zenvoket.test";');
    expect(validCb.text).toContain('window.opener.postMessage(payload, targetOrigin);');
    expect(validCb.text).not.toContain("postMessage(payload, '*')");
    expect(validCb.text).toContain('oauth_reauth_code=');

    const validPayload = extractOAuthPayloadFromHtml(validCb.text);
    expect(validPayload.ok).toBe(true);
    expect(validPayload.purpose).toBe('delete_reauth');

    // Purpose isolation: delete_reauth exchangeCode MUST NOT work on /auth/oauth/exchange!
    await request(app)
      .post('/api/v1/auth/oauth/exchange')
      .send({ exchangeCode: validPayload.exchangeCode })
      .expect(401);

    // Must NOT belong to User B (exchange consumes ticket only for matching userId? Wait: consume ticket is single-use, so let's issue a separate one for cross-user check)
    const urlResCross = await request(app)
      .post('/api/v1/auth/account/delete-reauth/google/url')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    const stateCross = new URL(urlResCross.body.url as string).searchParams.get('state')!;
    const cbCross = await request(app)
      .get('/api/v1/auth/oauth/google/callback')
      .query({ code: 'reauth_cross', state: stateCross })
      .expect(200);
    const crossCode = extractOAuthPayloadFromHtml(cbCross.text).exchangeCode!;

    // User B tries to exchange User A's reauth code -> 401
    await request(app)
      .post('/api/v1/auth/account/delete-reauth/exchange')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ exchangeCode: crossCode })
      .expect(401);

    // Issue fresh one for User A to actually complete deletion
    const urlRes3 = await request(app)
      .post('/api/v1/auth/account/delete-reauth/google/url')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    const state3 = new URL(urlRes3.body.url as string).searchParams.get('state')!;
    const cb3 = await request(app)
      .get('/api/v1/auth/oauth/google/callback')
      .query({ code: 'reauth_final', state: state3 })
      .expect(200);
    const reauthExchangeCode = extractOAuthPayloadFromHtml(cb3.text).exchangeCode!;

    const exchRes = await request(app)
      .post('/api/v1/auth/account/delete-reauth/exchange')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ exchangeCode: reauthExchangeCode })
      .expect(200);
    expect(exchRes.body.reauthToken).toBeTruthy();

    // User B cannot delete User B using User A's reauthToken
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ reauthToken: exchRes.body.reauthToken, confirmationText: 'DELETE' })
      .expect(401);

    // User A deletes account permanently with reauthToken
    const delRes = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ reauthToken: exchRes.body.reauthToken, confirmationText: 'DELETE' })
      .expect(200);
    expect(delRes.body.deleted).toBe(true);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(401);
  });

  it('1C. Does not prematurely consume OTP challenge when ownership transfer blocks deletion', async () => {
    const owner = await createOAuthOnlyUser(nest, {
      provider: 'google',
      providerUserId: 'google-blocked-owner',
      email: 'blocked-oauth@zenvoket.dev',
      name: 'Blocked OAuth Owner',
    });
    const dev = await registerAndVerifyUser(app, {
      name: 'Team Dev',
      email: 'team-dev-transfer@zenvoket.dev',
      password: 'Password123!',
    });

    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${owner.defaultWorkspaceId}/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .set('X-Workspace-Id', owner.defaultWorkspaceId)
      .send({ email: dev.body.user.email, role: 'Developer' })
      .expect(201);
    await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .send({ token: inviteRes.body.inviteToken })
      .expect(200);

    await request(app)
      .post('/api/v1/auth/account/delete-otp')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const otp = getCapturedEmailsForTesting(owner.email)[0].text.match(/\b(\d{6})\b/)![1];

    // Blocked by shared owned workspace -> 409 OwnershipTransferRequired
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ otp, confirmationText: 'DELETE' })
      .expect(409);

    // After transferring ownership, the SAME single-use OTP succeeds!
    await request(app)
      .post(`/api/v1/workspaces/${owner.defaultWorkspaceId}/transfer-ownership`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ newOwnerUserId: dev.body.user.id })
      .expect(200);

    const okDel = await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ otp, confirmationText: 'DELETE' })
      .expect(200);
    expect(okDel.body.deleted).toBe(true);
  });

  it('2. Protects shared workspace API keys and invitations during developer account deletion while removing solo keys', async () => {
    const owner = await registerAndVerifyUser(app, {
      name: 'Workspace Owner',
      email: 'shared-owner@zenvoket.dev',
      password: 'Password123!',
    });
    const dev = await registerAndVerifyUser(app, {
      name: 'Leaving Developer',
      email: 'leaving-dev@zenvoket.dev',
      password: 'Password123!',
    });

    const sharedWsRes = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .send({ name: 'Shared Prod Hub' })
      .expect(201);
    const sharedWsId = sharedWsRes.body.workspace.id as string;

    const invRes = await request(app)
      .post(`/api/v1/workspaces/${sharedWsId}/invitations`)
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ email: dev.body.user.email, role: 'Admin' })
      .expect(201);
    await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .send({ token: invRes.body.inviteToken })
      .expect(200);

    // Developer creates API key in shared workspace AND in their solo default workspace
    const sharedKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .send({ name: 'Production Checkout Key', scopes: ['events:write', 'events:read'] })
      .expect(201);
    const soloKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .set('X-Workspace-Id', dev.body.defaultWorkspace.id)
      .send({ name: 'Solo Key', scopes: ['events:write'] })
      .expect(201);

    // Preflight exposes affectedSharedWorkspaceApiKeys clearly
    const preflightRes = await request(app)
      .get('/api/v1/auth/account/deletion-preflight')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .expect(200);
    expect(preflightRes.body.canDelete).toBe(true);
    expect(preflightRes.body.affectedSharedWorkspaceApiKeys).toHaveLength(1);
    expect(preflightRes.body.affectedSharedWorkspaceApiKeys[0]).toMatchObject({
      workspaceId: sharedWsId,
      workspaceName: 'Shared Prod Hub',
      newOwnerUserId: owner.body.user.id,
    });
    expect(preflightRes.body.affectedSharedWorkspaceApiKeys[0].apiKeys).toHaveLength(1);
    expect(preflightRes.body.affectedSharedWorkspaceApiKeys[0].apiKeys[0].name).toBe(
      'Production Checkout Key'
    );

    // Developer deletes their account
    await request(app)
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${dev.body.accessToken}`)
      .send({ password: 'Password123!', confirmationText: 'DELETE' })
      .expect(200);

    // Solo key is revoked/deleted (401), shared workspace key SURVIVES (201)
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${soloKeyRes.body.rawKey as string}`)
      .send({ type: 'solo.ping', data: {} })
      .expect(401);

    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${sharedKeyRes.body.rawKey as string}`)
      .send({ type: 'checkout.completed', data: { amount: 99 } })
      .expect(201);

    // Workspace owner sees the preserved key reassigned to owner
    const keysRes = await request(app)
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${owner.body.accessToken}`)
      .set('X-Workspace-Id', sharedWsId)
      .expect(200);
    expect(keysRes.body.items).toHaveLength(1);
    expect(keysRes.body.items[0].createdByUserId).toBe(owner.body.user.id);

    // Zero leftover records for deleted developer
    const presence = await nest.db.inspectUserDataPresenceForTesting(
      dev.body.user.id,
      dev.body.user.email,
      [dev.body.defaultWorkspace.id]
    );
    for (const [k, count] of Object.entries(presence)) {
      expect(count, `Expected 0 in ${k}`).toBe(0);
    }
  });

  it('3. Enforces exact OAuth/CORS/reset origins, cookie CSRF nonce binding, and rejects wildcard subdomains', async () => {
    // Untrusted .vercel.app, .run.app, and arbitrary domain rejected
    for (const badOrigin of [
      'https://attacker.vercel.app',
      'https://evil-clone.run.app',
      'https://evil.example',
      'javascript:alert(1)',
    ]) {
      const r = await request(app)
        .get('/api/v1/auth/oauth/google/url')
        .query({ origin: badOrigin })
        .expect(400);
      expect(r.body.error).toBe('UntrustedOrigin');
    }

    // Password reset with untrusted Origin header falls back to configured FRONTEND_URL
    await registerAndVerifyUser(app, {
      name: 'Origin Test User',
      email: 'origin-reset@zenvoket.dev',
      password: 'Password123!',
    });
    clearCapturedEmailsForTesting();

    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set('Origin', 'https://attacker.vercel.app')
      .send({ email: 'origin-reset@zenvoket.dev' })
      .expect(200);

    const resetEmails = getCapturedEmailsForTesting('origin-reset@zenvoket.dev');
    expect(resetEmails.length).toBe(1);
    expect(resetEmails[0].html).toContain('https://app.zenvoket.test/reset-password');
    expect(resetEmails[0].html).not.toContain('attacker.vercel.app');

    // Cookie CSRF nonce binding: mismatched hr_oauth_nonce cookie rejects callback with 400 InvalidOAuthState
    const urlRes = await request(app)
      .get('/api/v1/auth/oauth/google/url')
      .query({ origin: 'https://app.zenvoket.test' })
      .expect(200);
    const state = new URL(urlRes.body.url as string).searchParams.get('state')!;
    const badNonceCb = await request(app)
      .get('/api/v1/auth/oauth/google/callback')
      .set('Cookie', ['hr_oauth_nonce=forged_nonce_value'])
      .query({ code: 'some_code', state })
      .expect(400);
    const noncePayload = extractOAuthPayloadFromHtml(badNonceCb.text);
    expect(noncePayload.ok).toBe(false);
    expect(noncePayload.error).toContain('browser session verification failed');
  });

  it('4. Locks down /api/v1/system/export-zip in dev and production regardless of tenant auth', async () => {
    const user = await registerAndVerifyUser(app, {
      name: 'Tenant User',
      email: 'export-tenant@zenvoket.dev',
      password: 'Password123!',
    });
    const apiKeyRes = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${user.body.accessToken}`)
      .set('X-Workspace-Id', user.body.defaultWorkspace.id)
      .send({ name: 'Tenant Export Key', scopes: ['events:write', 'events:read'] })
      .expect(201);

    // Non-prod without flag/token -> 403 even with tenant JWT or API key
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('Authorization', `Bearer ${user.body.accessToken}`)
      .expect(403);
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('Authorization', `Bearer ${apiKeyRes.body.rawKey as string}`)
      .expect(403);

    // Non-prod with short (<16 char) token -> 403
    setEnv('ENABLE_SOURCE_EXPORT', 'true');
    setEnv('SOURCE_EXPORT_TOKEN', 'short-token');
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('X-Source-Export-Token', 'short-token')
      .expect(403);

    // Non-prod with strong token & wrong header -> 403
    setEnv('SOURCE_EXPORT_TOKEN', 'strong-dev-export-token-9999');
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('Authorization', `Bearer ${user.body.accessToken}`)
      .set('X-Source-Export-Token', 'wrong-dev-export-token-9999')
      .expect(403);

    // Production: ALWAYS 404 even when ENABLE_SOURCE_EXPORT=true & valid X-Source-Export-Token & tenant JWT
    setEnv('NODE_ENV', 'production');
    await request(app)
      .get('/api/v1/system/export-zip')
      .set('Authorization', `Bearer ${user.body.accessToken}`)
      .set('X-Source-Export-Token', 'strong-dev-export-token-9999')
      .expect(404);
  });

  it('5. Static source verification: no postMessage wildcard and no .vercel.app/.run.app wildcard trust in codebase', () => {
    const repoRoot = path.resolve(process.cwd());
    const filesToCheck = [
      'apps/api/src/app.bootstrap.ts',
      'apps/api/src/modules/oauth/oauth.controller.ts',
      'apps/api/src/modules/oauth/oauth.service.ts',
      'apps/api/src/modules/auth/auth.service.ts',
      'apps/dashboard-react/src/App.tsx',
      'apps/dashboard-react/src/views/LandingAndAuth.tsx',
      'apps/dashboard-nuxt/pages/login.vue',
    ];

    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(content, `${rel} must not use postMessage(..., '*')`).not.toMatch(
        /postMessage\s*\([^)]*['"]\*['"]\s*\)/
      );
      expect(content, `${rel} must not trust wildcard .vercel.app`).not.toContain("endsWith('.vercel.app')");
      expect(content, `${rel} must not trust wildcard .run.app`).not.toContain("endsWith('.run.app')");
      expect(content, `${rel} must not contain export-zip UI link`).not.toContain('/api/v1/system/export-zip');
    }
  });
});

describe('Phase 2 Security Hardening — MongoDB Replica Set Persistence, Atomicity & Cross-Instance Sharing', () => {
  let replSet: MongoMemoryReplSet;
  let nestA: NestTestingHandle;
  let nestB: NestTestingHandle;
  let prevMongoUri: string | undefined;
  let prevTrustedOrigins: string | undefined;
  let prevGoogleId: string | undefined;
  let prevGoogleSecret: string | undefined;

  beforeAll(async () => {
    prevMongoUri = process.env.MONGODB_URI;
    prevTrustedOrigins = process.env.TRUSTED_ORIGINS;
    prevGoogleId = process.env.GOOGLE_CLIENT_ID;
    prevGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;

    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'zenvoket_phase2_rs' },
    });
    process.env.MONGODB_URI = replSet.getUri('zenvoket_phase2_test');
    process.env.MONGODB_DB_NAME = 'zenvoket_phase2_test';
    process.env.TRUSTED_ORIGINS = 'https://app.zenvoket.test';
    process.env.GOOGLE_CLIENT_ID = 'rs-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'rs-google-client-secret';

    nestA = await createNestTestingApp();
    nestB = await createNestTestingApp();
  }, 90_000);

  afterAll(async () => {
    await nestB?.close().catch(() => undefined);
    await nestA?.close().catch(() => undefined);
    await replSet?.stop().catch(() => undefined);

    if (prevMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = prevMongoUri;
    if (prevTrustedOrigins === undefined) delete process.env.TRUSTED_ORIGINS;
    else process.env.TRUSTED_ORIGINS = prevTrustedOrigins;
    if (prevGoogleId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevGoogleId;
    if (prevGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevGoogleSecret;
  }, 30_000);

  beforeEach(async () => {
    clearCapturedEmailsForTesting();
    nestA.oauthService.resetForTesting();
    nestB.oauthService.resetForTesting();
    await Promise.all([
      Models.User.deleteMany({}),
      Models.Workspace.deleteMany({}),
      Models.WorkspaceMembership.deleteMany({}),
      Models.RefreshToken.deleteMany({}),
      Models.AuditLog.deleteMany({}),
      Models.OAuthState.deleteMany({}),
      Models.OAuthExchangeTicket.deleteMany({}),
      Models.AccountDeletionChallenge.deleteMany({}),
      Models.RateLimitEntry.deleteMany({}),
    ]);
  });

  it('persists hashed OAuth states/tickets/challenges with MongoDB TTL indexes and supports cross-instance atomic consumption', async () => {
    // 1. Verify TTL indexes on all three Phase 2 collections
    const [stateIdx, ticketIdx, challengeIdx] = await Promise.all([
      Models.OAuthState.collection.indexes(),
      Models.OAuthExchangeTicket.collection.indexes(),
      Models.AccountDeletionChallenge.collection.indexes(),
    ]);
    expect(stateIdx.some((i) => i.key?.expiresAtDate === 1 && i.expireAfterSeconds === 0)).toBe(true);
    expect(ticketIdx.some((i) => i.key?.expiresAtDate === 1 && i.expireAfterSeconds === 0)).toBe(true);
    expect(challengeIdx.some((i) => i.key?.expiresAtDate === 1 && i.expireAfterSeconds === 0)).toBe(true);

    // 2. Instance A creates OAuth authorization URL
    const adapter = {
      async exchangeCodeForProfile() {
        return {
          provider: 'google' as const,
          providerUserId: 'rs-sub-1',
          email: 'replica-oauth@zenvoket.dev',
          name: 'Replica OAuth',
          emailVerified: true,
        };
      },
    };
    nestA.oauthService.setAdapterForTesting(adapter);
    nestB.oauthService.setAdapterForTesting(adapter);

    const urlRes = await request(nestA.httpApp)
      .get('/api/v1/auth/oauth/google/url')
      .query({ origin: 'https://app.zenvoket.test' })
      .expect(200);
    const rawState = new URL(urlRes.body.url as string).searchParams.get('state')!;

    // Raw state is NEVER stored unhashed in MongoDB
    const storedStates = await Models.OAuthState.find({}).lean();
    expect(storedStates).toHaveLength(1);
    expect(storedStates[0].stateHash).not.toBe(rawState);

    // 3. Concurrent callbacks across Instance A & Instance B with same state -> strictly ONE wins
    const [cbA, cbB] = await Promise.all([
      request(nestA.httpApp)
        .get('/api/v1/auth/oauth/google/callback')
        .query({ code: 'rs_code_1', state: rawState }),
      request(nestB.httpApp)
        .get('/api/v1/auth/oauth/google/callback')
        .query({ code: 'rs_code_1', state: rawState }),
    ]);

    const statuses = [cbA.status, cbB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    const winnerHtml = cbA.status === 200 ? cbA.text : cbB.text;
    const exchangeCode = extractOAuthPayloadFromHtml(winnerHtml).exchangeCode!;
    expect(exchangeCode).toBeTruthy();

    // State doc was atomically deleted on consume
    expect(await Models.OAuthState.countDocuments({})).toBe(0);

    // Raw exchangeCode is stored hashed in MongoDB
    const storedTickets = await Models.OAuthExchangeTicket.find({}).lean();
    expect(storedTickets).toHaveLength(1);
    expect(storedTickets[0].ticketHash).not.toBe(exchangeCode);

    // 4. Concurrent /oauth/exchange across Instance A & Instance B -> strictly ONE succeeds (200) and ONE gets 401
    const [exA, exB] = await Promise.all([
      request(nestA.httpApp).post('/api/v1/auth/oauth/exchange').send({ exchangeCode }),
      request(nestB.httpApp).post('/api/v1/auth/oauth/exchange').send({ exchangeCode }),
    ]);
    expect([exA.status, exB.status].sort((a, b) => a - b)).toEqual([200, 401]);
    expect(await Models.OAuthExchangeTicket.countDocuments({})).toBe(0);

    // 5. Expired state and expired ticket are rejected even if present in collection
    const cryptoSvc = nestA.app.get(CryptoService);
    await Models.OAuthState.create({
      id: 'oas_expired_test',
      stateHash: cryptoSvc.hashOpaqueToken('expired_raw_state'),
      provider: 'google',
      purpose: 'login',
      userId: null,
      redirectUri: 'https://app.zenvoket.test/api/v1/auth/oauth/google/callback',
      targetOrigin: 'https://app.zenvoket.test',
      codeVerifier: null,
      nonceHash: null,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAtDate: new Date(Date.now() - 60_000),
      createdAt: new Date().toISOString(),
    });
    await request(nestB.httpApp)
      .get('/api/v1/auth/oauth/google/callback')
      .query({ code: 'abc', state: 'expired_raw_state' })
      .expect(400);

    await Models.OAuthExchangeTicket.create({
      id: 'oat_expired_test',
      ticketHash: cryptoSvc.hashOpaqueToken('expired_raw_ticket'),
      purpose: 'login',
      provider: 'google',
      userId: 'usr_nonexistent',
      accessToken: 'tok',
      refreshToken: 'rt',
      isNewUser: false,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAtDate: new Date(Date.now() - 60_000),
      createdAt: new Date().toISOString(),
    });
    await request(nestB.httpApp)
      .post('/api/v1/auth/oauth/exchange')
      .send({ exchangeCode: 'expired_raw_ticket' })
      .expect(401);
  });
});
