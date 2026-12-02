import crypto from 'node:crypto';
import pino from 'pino';

function envSecretOrEphemeral(name: string): string {
  const val = process.env[name]?.trim();
  if (val && val.length >= 16) return val;
  return crypto.randomBytes(32).toString('hex');
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const val = raw?.trim();
  if (!val || val === 'false' || val === '0') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  appUrl: (process.env.APP_URL || process.env.PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  mongodbUri: process.env.MONGODB_URI?.trim() || '',
  mongodbDbName: process.env.MONGODB_DB_NAME?.trim() || 'hookrelay',
  redisUrl: process.env.REDIS_URL?.trim() || '',
  jwtAccessSecret: envSecretOrEphemeral('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: envSecretOrEphemeral('JWT_REFRESH_SECRET'),
  apiKeyPepper: envSecretOrEphemeral('API_KEY_PEPPER'),
  signingMasterKey: envSecretOrEphemeral('SIGNING_MASTER_KEY'),
  signingKeyVersion: process.env.SIGNING_KEY_VERSION?.trim() || 'v1',
  allowHttpWebhooks: process.env.ALLOW_HTTP_WEBHOOKS === 'true',
  defaultTimeoutMs: Number(process.env.WEBHOOK_DEFAULT_TIMEOUT_MS || 5000),
  maxAttempts: Number(process.env.WEBHOOK_MAX_ATTEMPTS || 5),
  maxPayloadBytes: Number(process.env.WEBHOOK_MAX_PAYLOAD_BYTES || 262144),
  retentionDays: Number(process.env.DATA_RETENTION_DAYS || 30),
  accessTokenTtlSeconds: 15 * 60,
  refreshTokenTtlSeconds: 7 * 24 * 60 * 60,
  smtpHost: process.env.SMTP_HOST?.trim() || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER?.trim() || '',
  smtpPass: process.env.SMTP_PASS?.trim() || '',
  emailFrom: process.env.EMAIL_FROM?.trim() || 'HookRelay <no-reply@hookrelay.dev>',
  otpExpiryMinutes: Number(process.env.OTP_EXPIRY_MINUTES || 10),
  otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  otpResendCooldownSeconds: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60),
  googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  githubClientId: process.env.GITHUB_CLIENT_ID?.trim() || '',
  githubClientSecret: process.env.GITHUB_CLIENT_SECRET?.trim() || '',
};

export const logger = pino({
  level: process.env.LOG_LEVEL || (config.isProd ? 'info' : 'info'),
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      '*.password',
      '*.passwordHash',
      '*.rawKey',
      '*.keyHash',
      '*.signingSecret',
      '*.tokenHash',
      '*.otp',
      '*.otpHash',
      '*.smtpPass',
      '*.clientSecret',
      '*.codeVerifier',
      '*.providerAccessToken',
    ],
    censor: '[REDACTED]',
  },
});
