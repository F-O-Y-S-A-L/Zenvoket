import { EventEmitter } from 'node:events';
import dns from 'node:dns/promises';
import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  CryptoService,
  verifyWebhookSignature,
} from '../../apps/api/src/common/crypto.service.ts';
import { AppConfigService } from '../../apps/api/src/config/app-config.service.ts';
import {
  isBlockedIp,
  sendPinnedWebhookRequest,
  SsrfBlockedError,
  validateWebhookUrlStatic,
} from '../../apps/api/src/common/ssrf.ts';
import {
  computeBackoffMs,
  redactHeaders,
} from '../../apps/api/src/infrastructure/queues/delivery-engine.service.ts';
import {
  constructEvent,
  WebhookVerificationError,
  ZenvoketApiError,
  ZenvoketClient,
} from '../../packages/sdk-node/src/index.ts';

const cryptoService = new CryptoService(new AppConfigService());

describe('Cryptography, Encryption & Official Verification SDK', () => {
  it('encrypts and decrypts signing secrets with AES-256-GCM and supports key versioning', () => {
    const raw = 'whsec_test_secret_1234567890';
    const encV1 = cryptoService.encryptSigningSecret(raw, 'v1');
    expect(encV1.ciphertext).not.toContain(raw);
    expect(encV1.keyVersion).toBe('v1');
    expect(cryptoService.decryptSigningSecret(encV1)).toBe(raw);

    const encV2 = cryptoService.encryptSigningSecret(raw, 'v2');
    expect(encV2.keyVersion).toBe('v2');
    expect(cryptoService.decryptSigningSecret(encV2)).toBe(raw);
  });

  it('never stores raw API keys in hashes and hashes consistently with server pepper', () => {
    const { rawKey, keyPrefix, keyHash } = cryptoService.generateApiKey();
    expect(rawKey.startsWith('hr_live_')).toBe(true);
    expect(keyPrefix).toBe(rawKey.slice(0, 15));
    expect(keyHash).not.toContain(rawKey);
    expect(cryptoService.hashApiKey(rawKey)).toBe(keyHash);
  });

  it('signs canonical webhook payload and verifies via @zenvoket/sdk-node including secret rotation & replay window', () => {
    const currentSecret = 'whsec_current_abc';
    const oldSecret = 'whsec_old_xyz';
    const eventId = 'evt_12345';
    const eventType = 'order.created';
    const rawBody = JSON.stringify({ id: eventId, type: eventType, createdAt: '2026-11-28T00:00:00Z', data: { amount: 1500 } });
    const ts = Math.floor(Date.now() / 1000);

    const sig = cryptoService.signWebhookPayload({
      secret: currentSecret,
      previousSecret: oldSecret,
      timestamp: ts,
      eventId,
      eventType,
      rawBody,
    });

    const headers = {
      'x-zenvoket-event-id': eventId,
      'x-zenvoket-event-type': eventType,
      'x-zenvoket-timestamp': String(ts),
      'x-zenvoket-signature': sig,
    };

    // Verifies with current secret
    const evt = constructEvent({ rawBody, headers, secrets: [currentSecret], toleranceSeconds: 300 });
    expect(evt.id).toBe(eventId);

    // Verifies with previous secret during rotation grace window
    const evtPrev = constructEvent({ rawBody, headers, secrets: [oldSecret], toleranceSeconds: 300 });
    expect(evtPrev.type).toBe(eventType);

    // Rejects tampered payload
    expect(() =>
      constructEvent({ rawBody: rawBody + ' ', headers, secrets: [currentSecret], toleranceSeconds: 300 })
    ).toThrow(WebhookVerificationError);

    // Rejects stale replay outside tolerance window
    expect(() =>
      constructEvent({
        rawBody,
        headers,
        secrets: [currentSecret],
        toleranceSeconds: 300,
        nowSeconds: ts + 600,
      })
    ).toThrow(WebhookVerificationError);

    // Server helper matches
    expect(
      verifyWebhookSignature({
        secrets: [currentSecret],
        signatureHeader: sig,
        timestampHeader: String(ts),
        eventId,
        eventType,
        rawBody,
      }).valid
    ).toBe(true);
  });
});

describe('SSRF Protection & Header Redaction', () => {
  it('blocks localhost, IPv4 private/metadata ranges, IPv6 loopback/ULA/mapped-IPv4, credentials, and restricted ports', () => {
    const blockedUrls = [
      'https://localhost/webhook',
      'https://127.0.0.1/webhook',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/hook',
      'https://172.16.4.12/hook',
      'https://192.168.1.10/hook',
      'https://[::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[fc00::1]/hook',
      'https://[fe80::1]/hook',
      'https://user:pass@example.com/hook',
      'https://example.com:6379/hook',
      'https://example.com:27017/hook',
      'http://example.com/hook', // HTTP disallowed by default
      'ftp://example.com/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
    ];

    for (const url of blockedUrls) {
      expect(() => validateWebhookUrlStatic(url, { allowHttp: false })).toThrow(SsrfBlockedError);
    }

    expect(isBlockedIp('::ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('224.0.0.1')).toBe(true);
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(() => validateWebhookUrlStatic('https://webhooks.stripe.com/events')).not.toThrow();
  });

  it('rejects HTTP 3xx redirects during pinned outbound webhook delivery', async () => {
    const lookupSpy = vi
      .spyOn(dns, 'lookup')
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);
    const reqSpy = vi.spyOn(http, 'request').mockImplementation(((_opts: unknown, cb?: (res: http.IncomingMessage) => void) => {
      const fakeReq = new EventEmitter() as http.ClientRequest;
      fakeReq.write = () => true;
      fakeReq.end = () => {
        const fakeRes = new EventEmitter() as http.IncomingMessage;
        fakeRes.statusCode = 302;
        fakeRes.headers = { location: 'http://169.254.169.254/latest/meta-data/' };
        fakeRes.resume = () => fakeRes;
        if (cb) cb(fakeRes);
        return fakeReq;
      };
      return fakeReq;
    }) as never);

    try {
      await expect(
        sendPinnedWebhookRequest({
          url: 'http://webhooks.example.com/hook',
          body: '{"ping":true}',
          headers: { 'Content-Type': 'application/json' },
          timeoutMs: 2000,
          allowHttp: true,
        })
      ).rejects.toThrow(/redirect blocked by SSRF policy/i);
    } finally {
      lookupSpy.mockRestore();
      reqSpy.mockRestore();
    }
  });

  it('redacts sensitive authorization and cookie headers from attempt history', () => {
    const redacted = redactHeaders({
      Authorization: 'Bearer secret-jwt',
      Cookie: 'session=abc',
      'X-API-Key': 'hr_live_123',
      'Content-Type': 'application/json',
    });
    expect(redacted.Authorization).toBe('[REDACTED]');
    expect(redacted.Cookie).toBe('[REDACTED]');
    expect(redacted['X-API-Key']).toBe('[REDACTED]');
    expect(redacted['Content-Type']).toBe('application/json');
  });

  it('computes exponential backoff with bounded jitter', () => {
    const d1 = computeBackoffMs(1, 1000, 60000);
    const d3 = computeBackoffMs(3, 1000, 60000);
    expect(d1).toBeGreaterThanOrEqual(1000);
    expect(d3).toBeGreaterThanOrEqual(4000);
    expect(d3).toBeLessThanOrEqual(60000);
  });

  it('enforces shared IPv6 restricted ranges, config trust proxy parsing, and production secret rules', async () => {
    const { isRestrictedIpAddress, assertSafeDestinationUrl } = await import('../../packages/shared/src/index.ts');
    const { loadConfig, parseTrustProxySetting } = await import('../../packages/config/src/index.ts');

    expect(isRestrictedIpAddress('2001:db8::1')).toBe(true);
    expect(isRestrictedIpAddress('64:ff9b::1')).toBe(true);
    expect(isRestrictedIpAddress('100::1')).toBe(true);
    await expect(assertSafeDestinationUrl('https://[2001:db8::1]/hook', false)).rejects.toThrow();
    await expect(assertSafeDestinationUrl('https://93.184.216.34/hook', false)).resolves.toMatchObject({
      pinnedIp: '93.184.216.34',
      family: 4,
    });

    expect(parseTrustProxySetting(undefined)).toBe(false);
    expect(parseTrustProxySetting('0')).toBe(false);
    expect(parseTrustProxySetting('1')).toBe(1);
    expect(parseTrustProxySetting('true')).toBe(true);

    const devA = loadConfig({ NODE_ENV: 'development' });
    const devB = loadConfig({ NODE_ENV: 'development' });
    expect(devA.jwtAccessSecret.length).toBeGreaterThanOrEqual(32);
    expect(devA.jwtAccessSecret).toBe(devB.jwtAccessSecret);
    expect(devA.serviceRole).toBe('all');
    expect(devA.enableHttp).toBe(true);
    expect(devA.enableWorker).toBe(true);
    expect(devA.enableOutbox).toBe(true);

    const apiOnly = loadConfig({ NODE_ENV: 'development', PROCESS_ROLE: 'api' });
    expect(apiOnly.serviceRole).toBe('api');
    expect(apiOnly.enableHttp).toBe(true);
    expect(apiOnly.enableWorker).toBe(false);
    expect(apiOnly.enableOutbox).toBe(false);

    const workerOnly = loadConfig({ NODE_ENV: 'development', PROCESS_ROLE: 'worker' });
    expect(workerOnly.serviceRole).toBe('worker');
    expect(workerOnly.enableHttp).toBe(false);
    expect(workerOnly.enableWorker).toBe(true);
    expect(workerOnly.enableOutbox).toBe(false);

    const outboxOnly = loadConfig({ NODE_ENV: 'development', PROCESS_ROLE: 'outbox' });
    expect(outboxOnly.serviceRole).toBe('outbox');
    expect(outboxOnly.enableHttp).toBe(false);
    expect(outboxOnly.enableWorker).toBe(false);
    expect(outboxOnly.enableOutbox).toBe(true);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost:27017/zenvoket',
        JWT_ACCESS_SECRET: 'short',
      })
    ).toThrow(/at least 16 characters/i);
  });

  it('generates 6-digit numeric OTPs, hashes them with HMAC, and renders safe branded verification emails', async () => {
    const { renderRegistrationOtpEmail } = await import(
      '../../apps/api/src/infrastructure/mail/email.service.ts'
    );

    const codes = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const otp = cryptoService.generateNumericOtp(6);
      expect(otp).toMatch(/^\d{6}$/);
      codes.add(otp);
    }
    expect(codes.size).toBeGreaterThan(1);

    const sampleOtp = '042918';
    const otpHash = cryptoService.hashRegistrationOtp('Alice@Example.com', sampleOtp);
    expect(otpHash).not.toContain(sampleOtp);
    expect(otpHash).toHaveLength(64);
    expect(cryptoService.verifyRegistrationOtp('alice@example.com', sampleOtp, otpHash)).toBe(true);
    expect(cryptoService.verifyRegistrationOtp('alice@example.com', '042919', otpHash)).toBe(false);
    expect(cryptoService.verifyRegistrationOtp('bob@example.com', sampleOtp, otpHash)).toBe(false);

    const rendered = renderRegistrationOtpEmail({
      name: 'Alice <script>alert(1)</script>',
      otp: sampleOtp,
      expiryMinutes: 10,
    });
    expect(rendered.subject).toContain('Zenvoket');
    expect(rendered.html).toContain(sampleOtp);
    expect(rendered.html).toContain('Expires in 10 minutes');
    expect(rendered.html).toContain('Do not share this code');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.text).toContain(sampleOtp);
    expect(rendered.text).toContain('10 minutes');
  });

  it('renders Zenvoket password reset email safely, enforces SMTP credential pairing, and confirms no dev reset token UI exists', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { renderPasswordResetEmail } = await import(
      '../../apps/api/src/infrastructure/mail/email.service.ts'
    );
    const { loadConfig } = await import('../../packages/config/src/index.ts');

    const resetUrl = 'https://app.zenvoket.example/reset-password?token=tok_secure_1234567890';
    const rendered = renderPasswordResetEmail({
      name: 'Ada <img src=x onerror=alert(1)>',
      resetUrl,
      expiryMinutes: 60,
    });

    expect(rendered.subject).toBe('Reset Your Zenvoket Password');
    expect(rendered.html).toContain('Zenvoket');
    expect(rendered.html).toContain('Reset Password');
    expect(rendered.html).toContain(resetUrl);
    expect(rendered.html).toContain('60 minutes');
    expect(rendered.html).toContain('safely ignore this email');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.text).toContain(resetUrl);
    expect(rendered.text).toContain('60 minutes');
    expect(rendered.text).toContain('safely ignore this email');

    expect(() =>
      renderPasswordResetEmail({
        name: 'Ada',
        resetUrl: 'javascript:alert(1)',
        expiryMinutes: 60,
      })
    ).toThrow(/http or https/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        SMTP_HOST: 'smtp.gmail.com',
        SMTP_USER: 'mailer@zenvoket.example',
      })
    ).toThrow(/SMTP_USER and SMTP_PASS/i);

    const landingAuthSource = fs.readFileSync(
      path.resolve(process.cwd(), 'apps/dashboard-react/src/views/LandingAndAuth.tsx'),
      'utf8'
    );
    expect(landingAuthSource).not.toContain('Dev Mode Reset Token:');
    expect(landingAuthSource).not.toContain('setDevTokenNotice');
    expect(landingAuthSource).not.toContain('devResetToken');
    expect(landingAuthSource).toContain('auth-confirm-password');
    expect(landingAuthSource).toContain('Password strength');
  });

  it('validates FRONTEND_URL, APP_URL, and TRUSTED_ORIGINS, aligns Gmail EMAIL_FROM, and verifies SMTP sendMail results safely', async () => {
    const nodemailerMod = await import('nodemailer');
    const { EmailService } = await import(
      '../../apps/api/src/infrastructure/mail/email.service.ts'
    );
    const { loadConfig } = await import('../../packages/config/src/index.ts');

    // Malformed FRONTEND_URL, APP_URL, and wildcard TRUSTED_ORIGINS fail fast
    expect(() =>
      loadConfig({ NODE_ENV: 'development', FRONTEND_URL: 'app.zenvoket.io' })
    ).toThrow(/Invalid FRONTEND_URL/i);
    expect(() =>
      loadConfig({ NODE_ENV: 'development', APP_URL: 'ftp://api.zenvoket.io' })
    ).toThrow(/Invalid APP_URL/i);
    expect(() =>
      loadConfig({ NODE_ENV: 'development', TRUSTED_ORIGINS: 'https://*.zenvoket.io' })
    ).toThrow(/wildcard origins/i);

    // Gmail SMTP aligns omitted EMAIL_FROM to authenticated SMTP_USER
    const gmailCfg = loadConfig({
      NODE_ENV: 'development',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '587',
      SMTP_USER: 'mailer@gmail.com',
      SMTP_PASS: 'app-password-placeholder',
    });
    expect(gmailCfg.emailFrom).toBe('Zenvoket <mailer@gmail.com>');

    // Verify accepted/rejected handling and safe logging (never log resetUrl, token, or password)
    const loggedInfo: Array<Record<string, unknown>> = [];
    const loggedError: Array<Record<string, unknown>> = [];
    const loggedWarn: Array<Record<string, unknown>> = [];
    const sentPayloads: Array<Record<string, unknown>> = [];
    const secretToken = 'tok_super_secret_do_not_log_12345';
    const resetUrl = `https://app.zenvoket.io/reset-password?token=${secretToken}`;

    const mockSendMail = vi
      .fn()
      .mockImplementationOnce(async (payload: Record<string, unknown>) => {
        sentPayloads.push(payload);
        return {
          messageId: '<msg-accepted@zenvoket.io>',
          accepted: ['ada@example.com'],
          rejected: [],
          response: '250 2.0.0 OK',
        };
      })
      .mockImplementationOnce(async (payload: Record<string, unknown>) => {
        sentPayloads.push(payload);
        return {
          messageId: '<msg-rejected@zenvoket.io>',
          accepted: [],
          rejected: ['ada@example.com'],
          response: '550 5.1.1 User unknown',
        };
      });

    const createTransportSpy = vi
      .spyOn(nodemailerMod.default, 'createTransport')
      .mockReturnValue({ sendMail: mockSendMail } as never);

    try {
      const fakeConfig = {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'mailer@gmail.com',
        smtpPass: 'smtp-secret-never-log',
        emailFrom: 'Zenvoket <no-reply@zenvoket.dev>',
        isProd: true,
        otpExpiryMinutes: 10,
        logger: {
          info: (obj: Record<string, unknown>) => loggedInfo.push(obj),
          error: (obj: Record<string, unknown>) => loggedError.push(obj),
          warn: (obj: Record<string, unknown>) => loggedWarn.push(obj),
        },
      } as unknown as AppConfigService;

      const svc = new EmailService(fakeConfig);

      // Accepted case: aligns placeholder sender to Gmail account & logs safe metadata
      await svc.sendPasswordResetEmail({
        to: 'ada@example.com',
        name: 'Ada',
        resetUrl,
        expiryMinutes: 60,
      });

      expect(sentPayloads[0].from).toBe('Zenvoket <mailer@gmail.com>');
      expect(loggedWarn.length).toBe(1);
      expect(loggedInfo).toEqual([
        {
          stage: 'smtp_send',
          messageId: '<msg-accepted@zenvoket.io>',
          acceptedCount: 1,
          rejectedCount: 0,
          response: '250 2.0.0 OK',
        },
      ]);

      // Rejected case: throws and logs safe rejection details
      await expect(
        svc.sendPasswordResetEmail({
          to: 'ada@example.com',
          name: 'Ada',
          resetUrl,
          expiryMinutes: 60,
        })
      ).rejects.toThrow(/did not accept password reset recipient/i);

      expect(loggedError).toEqual([
        {
          stage: 'smtp_send',
          messageId: '<msg-rejected@zenvoket.io>',
          acceptedCount: 0,
          rejectedCount: 1,
          response: '550 5.1.1 User unknown',
        },
      ]);

      const allLogs = JSON.stringify({ loggedInfo, loggedError, loggedWarn });
      expect(allLogs).not.toContain(secretToken);
      expect(allLogs).not.toContain(resetUrl);
      expect(allLogs).not.toContain('smtp-secret-never-log');
    } finally {
      createTransportSpy.mockRestore();
    }
  });

  it('ZenvoketClient ingests events, parses nested scheduling metadata, handles idempotent 200 vs 201, and maps API errors/timeouts', async () => {
    const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
    const mockFetch = vi
      .fn()
      .mockImplementationOnce(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 201,
          headers: new Headers({ 'x-correlation-id': 'corr_201' }),
          text: async () =>
            JSON.stringify({
              eventId: 'evt_abc',
              deduplicated: false,
              event: {
                id: 'evt_abc',
                workspaceId: 'ws_1',
                type: 'order.created',
                payload: { orderId: 'ord_1' },
                status: 'queued',
                matchedEndpoints: 2,
                createdAt: '2026-12-18T00:00:00Z',
              },
              scheduling: {
                matchedEndpoints: 2,
                deliveries: [
                  { id: 'del_1', endpointId: 'ep_1', status: 'queued' },
                  { id: 'del_2', endpointId: 'ep_2', status: 'queued' },
                ],
              },
            }),
        };
      })
      .mockImplementationOnce(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-request-id': 'req_200' }),
          text: async () =>
            JSON.stringify({
              eventId: 'evt_abc',
              deduplicated: true,
              event: {
                id: 'evt_abc',
                workspaceId: 'ws_1',
                type: 'order.created',
                payload: { orderId: 'ord_1' },
                status: 'queued',
                matchedEndpoints: 2,
                createdAt: '2026-12-18T00:00:00Z',
              },
              scheduling: {
                matchedEndpoints: 2,
                deliveries: [],
              },
            }),
        };
      })
      .mockImplementationOnce(async () => ({
        ok: false,
        status: 429,
        headers: new Headers({ 'retry-after': '15', 'x-correlation-id': 'corr_rl' }),
        text: async () =>
          JSON.stringify({
            error: 'RateLimitExceeded',
            message: 'Rate limit exceeded',
            correlationId: 'corr_body_rl',
          }),
      }));

    const client = new ZenvoketClient({
      apiKey: 'hr_live_test_key',
      baseUrl: 'https://api.zenvoket.test/',
      workspaceId: 'ws_1',
      fetch: mockFetch as never,
    });

    const created = await client.events.ingest({
      type: 'order.created',
      idempotencyKey: 'idem_1',
      data: { orderId: 'ord_1' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.deduplicated).toBe(false);
    expect(created.eventId).toBe('evt_abc');
    expect(created.matchedEndpoints).toBe(2);
    expect(created.deliveries).toHaveLength(2);
    expect(created.correlationId).toBe('corr_201');
    expect(calls[0].url).toBe('https://api.zenvoket.test/api/v1/events');
    expect(calls[0].init?.headers?.Authorization).toBe('Bearer hr_live_test_key');
    expect(calls[0].init?.headers?.['X-Workspace-Id']).toBe('ws_1');
    expect(calls[0].init?.headers?.['Idempotency-Key']).toBe('idem_1');

    const replayed = await client.events.ingest(
      { type: 'order.created', data: { orderId: 'ord_1' } },
      { idempotencyKey: 'idem_1' }
    );
    expect(replayed.statusCode).toBe(200);
    expect(replayed.deduplicated).toBe(true);
    expect(replayed.matchedEndpoints).toBe(2);
    expect(replayed.correlationId).toBe('req_200');

    await expect(
      client.events.ingest({ type: 'order.updated', data: { orderId: 'ord_1' } })
    ).rejects.toMatchObject({
      name: 'ZenvoketApiError',
      status: 429,
      code: 'RateLimitExceeded',
      retryAfterSeconds: 15,
      correlationId: 'corr_body_rl',
    });

    // Validation & abort error mapping
    await expect(client.events.ingest({ type: '   ', data: {} })).rejects.toBeInstanceOf(ZenvoketApiError);

    const abortClient = new ZenvoketClient({
      apiKey: 'hr_live_test_key',
      timeoutMs: 15,
      fetch: (async (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as never,
    });
    await expect(
      abortClient.events.ingest({ type: 'order.deleted', data: { orderId: 'ord_1' } })
    ).rejects.toMatchObject({
      code: 'RequestTimeout',
      status: 0,
    });
  });
});
