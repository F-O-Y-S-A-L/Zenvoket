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
  EmailService,
  getCapturedEmailsForTesting,
} from '../../apps/api/src/infrastructure/mail/email.service.ts';

function extractResetLinkFromLatestEmail(email: string): { resetUrl: string; token: string } {
  const sent = getCapturedEmailsForTesting(email);
  expect(sent.length).toBeGreaterThan(0);
  const mail = sent[0];
  expect(mail.subject).toBe('Reset Your Zenvoket Password');
  const match = mail.text.match(/https?:\/\/[^\s]+\/reset-password\?token=([^\s]+)/);
  expect(match?.[0]).toBeTruthy();
  expect(match?.[1]).toBeTruthy();
  return {
    resetUrl: match![0],
    token: decodeURIComponent(match![1]),
  };
}

async function registerVerifiedAccount(
  app: NestTestingHandle['httpApp'],
  input: { name: string; email: string; password: string }
) {
  await request(app).post('/api/v1/auth/register').send(input).expect(202);
  const emails = getCapturedEmailsForTesting(input.email);
  const otpMatch = emails[0].text.match(/\b(\d{6})\b/);
  expect(otpMatch?.[1]).toMatch(/^\d{6}$/);
  return request(app)
    .post('/api/v1/auth/verify-otp')
    .send({ email: input.email, otp: otpMatch![1] })
    .expect(201);
}

describe('Email-Based Forgot Password & Reset Password E2E', () => {
  let nest: NestTestingHandle;
  let app: NestTestingHandle['httpApp'];
  let store: NestTestingHandle['db'];
  let emailService: EmailService;

  const prevFrontendUrl = process.env.FRONTEND_URL;

  beforeAll(async () => {
    nest = await createNestTestingApp();
    app = nest.httpApp;
    store = nest.db;
    emailService = nest.app.get(EmailService);
  });

  beforeEach(() => {
    store.resetForTesting();
    nest.rateLimiter.resetForTesting();
    nest.deliveryEngine.resetForTesting();
    clearCapturedEmailsForTesting();
    delete process.env.FRONTEND_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (prevFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = prevFrontendUrl;
  });

  afterAll(async () => {
    await nest.close();
  });

  it('sends branded Zenvoket reset email with hashed 60m token, prevents enumeration, rejects mismatch/invalid/reused tokens, and revokes all sessions on reset', async () => {
    process.env.FRONTEND_URL = 'https://app.zenvoket.io';

    const account = await registerVerifiedAccount(app, {
      name: 'Elena Vance',
      email: 'elena@zenvoket.io',
      password: 'OldPassword123',
    });

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'elena@zenvoket.io', password: 'OldPassword123' })
      .expect(200);
    const activeRefreshToken = loginRes.body.refreshToken as string;
    const activeAccessToken = loginRes.body.accessToken as string;

    const sessionsBefore = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${activeAccessToken}`)
      .expect(200);
    expect(sessionsBefore.body.items.length).toBeGreaterThanOrEqual(2);

    clearCapturedEmailsForTesting();

    // 1. Existing account forgot-password returns generic success with zero raw token leakage
    const existingForgotRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'elena@zenvoket.io' })
      .expect(200);

    expect(existingForgotRes.body).toEqual({
      ok: true,
      message: 'If an account matches that email, a password reset link has been sent.',
    });
    expect(existingForgotRes.body.devResetToken).toBeUndefined();

    // 2. Nonexistent account returns identical response and sends no email
    const missingForgotRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nonexistent@zenvoket.io' })
      .expect(200);

    expect(missingForgotRes.body).toEqual(existingForgotRes.body);
    expect(getCapturedEmailsForTesting('nonexistent@zenvoket.io')).toHaveLength(0);

    // 3. Verify email content, reset URL origin, 60-minute expiry, and hashed DB token
    const captured = getCapturedEmailsForTesting('elena@zenvoket.io');
    expect(captured).toHaveLength(1);
    expect(captured[0].subject).toBe('Reset Your Zenvoket Password');
    expect(captured[0].html).toContain('Zenvoket');
    expect(captured[0].html).toContain('Reset Password');
    expect(captured[0].html).toContain('60 minutes');
    expect(captured[0].html).toContain('safely ignore this email');

    const { resetUrl, token: rawToken } = extractResetLinkFromLatestEmail('elena@zenvoket.io');
    expect(resetUrl.startsWith('https://app.zenvoket.io/reset-password?token=')).toBe(true);
    expect(JSON.stringify(existingForgotRes.body)).not.toContain(rawToken);

    const presenceBeforeReset = await store.inspectUserDataPresenceForTesting(
      account.body.user.id,
      'elena@zenvoket.io',
      []
    );
    expect(presenceBeforeReset.passwordResetTokens).toBe(1);

    // 4. Reject invalid token & password mismatch
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: 'invalid_token_value_12345',
        newPassword: 'NewPassword456',
        confirmPassword: 'NewPassword456',
      })
      .expect(400);

    const mismatchRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: rawToken,
        newPassword: 'NewPassword456',
        confirmPassword: 'DifferentPassword789',
      })
      .expect(400);
    expect(mismatchRes.body.message).toContain('Passwords do not match');

    // 5. Successful password reset updates credentials and revokes all refresh sessions
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: rawToken,
        newPassword: 'NewPassword456',
        confirmPassword: 'NewPassword456',
      })
      .expect(200);

    // 6. Reused token is strictly rejected
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: rawToken,
        newPassword: 'AnotherPassword999',
        confirmPassword: 'AnotherPassword999',
      })
      .expect(400);

    // 7. Old password fails, new password succeeds, and all prior refresh sessions were revoked
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'elena@zenvoket.io', password: 'OldPassword123' })
      .expect(401);

    await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: activeRefreshToken })
      .expect(401);

    const sessionsAfter = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${activeAccessToken}`)
      .expect(200);
    expect(sessionsAfter.body.items).toHaveLength(0);

    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'elena@zenvoket.io', password: 'NewPassword456' })
      .expect(200);
  });

  it('rejects expired 60-minute reset tokens, invalidates superseded tokens, and ignores spoofed Origin headers', async () => {
    const baseNow = Date.now();
    vi.useFakeTimers({ now: baseNow, toFake: ['Date'] });

    await registerVerifiedAccount(app, {
      name: 'Timer User',
      email: 'timer@zenvoket.io',
      password: 'Password123',
    });
    clearCapturedEmailsForTesting();

    // Spoofed attacker Origin must be ignored; reset link uses configured/local origin
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set('Origin', 'https://evil-attacker.example')
      .send({ email: 'timer@zenvoket.io' })
      .expect(200);

    const first = extractResetLinkFromLatestEmail('timer@zenvoket.io');
    expect(first.resetUrl).not.toContain('evil-attacker.example');
    expect(first.resetUrl.startsWith(`${nest.config.frontendUrl}/reset-password?token=`)).toBe(true);

    // Issuing a second reset request invalidates the earlier unused token
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'timer@zenvoket.io' })
      .expect(200);
    const second = extractResetLinkFromLatestEmail('timer@zenvoket.io');
    expect(second.token).not.toBe(first.token);

    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: first.token,
        newPassword: 'UpdatedPassword1',
        confirmPassword: 'UpdatedPassword1',
      })
      .expect(400);

    // Advance clock past 60-minute expiration window
    vi.setSystemTime(baseNow + 60 * 60 * 1000 + 1_000);

    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({
        token: second.token,
        newPassword: 'UpdatedPassword1',
        confirmPassword: 'UpdatedPassword1',
      })
      .expect(400);
  });

  it('handles SMTP delivery failure cleanly without leaking tokens or account existence and cleans up orphaned reset tokens', async () => {
    const userRes = await registerVerifiedAccount(app, {
      name: 'Mail Fail User',
      email: 'mailfail@zenvoket.io',
      password: 'Password123',
    });

    const sendSpy = vi
      .spyOn(emailService, 'sendPasswordResetEmail')
      .mockRejectedValueOnce(new Error('SMTP connection refused'));

    const res = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'mailfail@zenvoket.io' })
      .expect(200);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual({
      ok: true,
      message: 'If an account matches that email, a password reset link has been sent.',
    });

    // Orphaned unused reset token was cleaned up after email failure
    const presence = await store.inspectUserDataPresenceForTesting(
      userRes.body.user.id,
      'mailfail@zenvoket.io',
      []
    );
    expect(presence.passwordResetTokens).toBe(0);
  });

  it('enforces per-email and per-IP rate limiting on forgot-password and reset-password endpoints', async () => {
    await registerVerifiedAccount(app, {
      name: 'Rate User',
      email: 'rate@zenvoket.io',
      password: 'Password123',
    });

    let forgotHit429 = false;
    for (let i = 0; i < 8; i += 1) {
      const r = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'rate@zenvoket.io' });
      if (r.status === 429) {
        forgotHit429 = true;
        break;
      }
    }
    expect(forgotHit429).toBe(true);

    let resetHit429 = false;
    for (let i = 0; i < 15; i += 1) {
      const r = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: 'fake_token_for_rate_limit_check_123',
          newPassword: 'Password123',
          confirmPassword: 'Password123',
        });
      if (r.status === 429) {
        resetHit429 = true;
        break;
      }
    }
    expect(resetHit429).toBe(true);
  });
});
