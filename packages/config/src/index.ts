import crypto from 'node:crypto';

export interface zenvoketEnvConfig {
  nodeEnv: string;
  isProd: boolean;
  port: number;
  appUrl: string;
  publicUrl: string;
  frontendUrl: string;
  corsOrigins: string[];
  trustProxy: string;
  mongodbUri: string;
  mongodbUriConfigured: boolean;
  mongodbDbName: string;
  redisUrl: string;
  redisUrlConfigured: boolean;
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
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  emailFrom: string;
  otpExpiryMinutes: number;
  otpMaxAttempts: number;
  otpResendCooldownSeconds: number;
  googleClientId: string;
  googleClientSecret: string;
  githubClientId: string;
  githubClientSecret: string;
  serveFrontend: boolean;
  disableDiskStore: boolean;
  enableSwagger: boolean;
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

function parseCorsOrigins(raw: string | undefined, publicUrl: string): string[] {
  const set = new Set<string>();
  if (raw) {
    for (const entry of raw.split(',')) {
      const cleaned = entry.trim().replace(/\/+$/, '');
      if (cleaned) set.add(cleaned);
    }
  }
  if (publicUrl) {
    try {
      set.add(new URL(publicUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  return Array.from(set);
}

export function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const val = raw?.trim();
  if (!val || val === 'false' || val === '0') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): zenvoketEnvConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const port = positiveInt(env.PORT, 4000);

  if (isProd) {
    for (const key of ['MONGODB_URI', 'REDIS_URL']) {
      if (!env[key]?.trim()) throw new Error(`Missing required production environment variable: ${key}`);
    }
  }

  const rawPublic = (env.PUBLIC_URL || env.APP_URL || '').trim().replace(/\/+$/, '');
  const vercelUrl = env.VERCEL_URL?.trim()
    ? `https://${env.VERCEL_URL.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
    : '';
  const publicUrl = rawPublic || vercelUrl || (isProd ? '' : `http://localhost:${port}`);
  const appUrl = publicUrl;
  const rawFrontend = (env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
  const frontendUrl = rawFrontend || publicUrl;
  const rawMongoUri = env.MONGODB_URI?.trim() || '';
  const rawRedisUrl = env.REDIS_URL?.trim() || '';

  const smtpHost = env.SMTP_HOST?.trim() || '';
  const smtpUser = env.SMTP_USER?.trim() || '';
  const smtpPass = env.SMTP_PASS?.trim() || '';
  if (smtpHost && ((smtpUser && !smtpPass) || (!smtpUser && smtpPass))) {
    throw new Error('SMTP_USER and SMTP_PASS must both be configured when authenticating with SMTP');
  }

  return {
    nodeEnv,
    isProd,
    port,
    appUrl,
    publicUrl,
    frontendUrl,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS, publicUrl),
    trustProxy: env.TRUST_PROXY?.trim() || (isProd ? '1' : 'false'),
    mongodbUri: rawMongoUri || 'mongodb://localhost:27017/zenvoket?replicaSet=rs0',
    mongodbUriConfigured: Boolean(rawMongoUri),
    mongodbDbName: env.MONGODB_DB_NAME?.trim() || 'zenvoket',
    redisUrl: rawRedisUrl || 'redis://localhost:6379',
    redisUrlConfigured: Boolean(rawRedisUrl),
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
    accessTokenTtlSeconds: 15 * 60,
    refreshTokenTtlSeconds: 7 * 24 * 60 * 60,
    smtpHost,
    smtpPort: positiveInt(env.SMTP_PORT, 587),
    smtpSecure: env.SMTP_SECURE === 'true',
    smtpUser,
    smtpPass,
    emailFrom: env.EMAIL_FROM?.trim() || 'zenvoket <no-reply@zenvoket.dev>',
    otpExpiryMinutes: positiveInt(env.OTP_EXPIRY_MINUTES, 10),
    otpMaxAttempts: positiveInt(env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: positiveInt(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
    githubClientId: env.GITHUB_CLIENT_ID?.trim() || '',
    githubClientSecret: env.GITHUB_CLIENT_SECRET?.trim() || '',
    serveFrontend: env.SERVE_FRONTEND === 'true',
    disableDiskStore: env.zenvoket_DISABLE_DISK_STORE === 'true',
    enableSwagger: env.ENABLE_SWAGGER === 'true',
  };
}

