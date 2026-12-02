import crypto from 'node:crypto';

export interface HookRelayEnvConfig {
  nodeEnv: string;
  port: number;
  appUrl: string;
  trustProxy: string;
  mongodbUri: string;
  mongodbDbName: string;
  redisUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  apiKeyPepper: string;
  signingMasterKey: string;
  signingKeyVersion: string;
  allowHttpWebhooks: boolean;
  defaultTimeoutMs: number;
  maxAttempts: number;
  maxPayloadBytes: number;
  retentionDays: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  emailFrom: string;
  otpExpiryMinutes: number;
  otpMaxAttempts: number;
  otpResendCooldownSeconds: number;
}

const devEphemeralSecrets = new Map<string, string>();

function resolveSecret(env: NodeJS.ProcessEnv, key: string, isProd: boolean): string {
  const val = env[key]?.trim();
  if (val) {
    if (isProd && val.length < 16) {
      throw new Error(`Production secret ${key} must be at least 16 characters`);
    }
    return val;
  }
  if (isProd) {
    throw new Error(`Missing required production environment variable: ${key}`);
  }
  let cached = devEphemeralSecrets.get(key);
  if (!cached) {
    cached = crypto.randomBytes(32).toString('hex');
    devEphemeralSecrets.set(key, cached);
  }
  return cached;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const val = raw?.trim();
  if (!val || val === 'false' || val === '0') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): HookRelayEnvConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  if (isProd) {
    for (const key of ['MONGODB_URI', 'REDIS_URL']) {
      if (!env[key]?.trim()) throw new Error(`Missing required production environment variable: ${key}`);
    }
  }

  return {
    nodeEnv,
    port: positiveInt(env.PORT, 4000),
    appUrl: env.APP_URL?.trim() || 'http://localhost:4000',
    trustProxy: env.TRUST_PROXY?.trim() || 'false',
    mongodbUri: env.MONGODB_URI?.trim() || 'mongodb://localhost:27017/hookrelay?replicaSet=rs0',
    mongodbDbName: env.MONGODB_DB_NAME?.trim() || 'hookrelay',
    redisUrl: env.REDIS_URL?.trim() || 'redis://localhost:6379',
    jwtAccessSecret: resolveSecret(env, 'JWT_ACCESS_SECRET', isProd),
    jwtRefreshSecret: resolveSecret(env, 'JWT_REFRESH_SECRET', isProd),
    apiKeyPepper: resolveSecret(env, 'API_KEY_PEPPER', isProd),
    signingMasterKey: resolveSecret(env, 'SIGNING_MASTER_KEY', isProd),
    signingKeyVersion: env.SIGNING_KEY_VERSION?.trim() || 'v1',
    allowHttpWebhooks: env.ALLOW_HTTP_WEBHOOKS === 'true',
    defaultTimeoutMs: positiveInt(env.WEBHOOK_DEFAULT_TIMEOUT_MS, 5000),
    maxAttempts: positiveInt(env.WEBHOOK_MAX_ATTEMPTS, 5),
    maxPayloadBytes: positiveInt(env.WEBHOOK_MAX_PAYLOAD_BYTES, 262144),
    retentionDays: positiveInt(env.DATA_RETENTION_DAYS, 30),
    smtpHost: env.SMTP_HOST?.trim() || '',
    smtpPort: positiveInt(env.SMTP_PORT, 587),
    smtpSecure: env.SMTP_SECURE === 'true',
    smtpUser: env.SMTP_USER?.trim() || '',
    smtpPass: env.SMTP_PASS?.trim() || '',
    emailFrom: env.EMAIL_FROM?.trim() || 'HookRelay <no-reply@hookrelay.dev>',
    otpExpiryMinutes: positiveInt(env.OTP_EXPIRY_MINUTES, 10),
    otpMaxAttempts: positiveInt(env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: positiveInt(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
  };
}
