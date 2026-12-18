import crypto from 'node:crypto';

export type ServiceRole = 'all' | 'api' | 'worker' | 'outbox';

export interface ZenvoketEnvConfig {
  nodeEnv: string;
  isProd: boolean;
  isServerless: boolean;
  port: number;
  serviceRole: ServiceRole;
  enableHttp: boolean;
  enableWorker: boolean;
  enableOutbox: boolean;
  workerHealthPort: number;
  outboxHealthPort: number;
  workerConcurrency: number;
  jobLeaseMs: number;
  workerPollMs: number;
  outboxPollMs: number;
  localAgentLeaseMs: number;
  maxOutboxAttempts: number;
  appUrl: string;
  publicUrl: string;
  frontendUrl: string;
  corsOrigins: string[];
  trustedOrigins: string[];
  trustProxy: string;
  mongodbUri: string;
  mongodbUriConfigured: boolean;
  mongodbDbName: string;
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
  enableSourceExport: boolean;
  sourceExportToken: string;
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

function parseBoolFlagStrict(
  raw: string | undefined,
  fallback: boolean,
  flagName: string
): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  throw new Error(`Invalid boolean value for ${flagName}: "${raw}"`);
}

function parseServiceRoleStrict(raw: string | undefined): ServiceRole | null {
  if (raw === undefined || raw.trim() === '') return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'api' || norm === 'worker' || norm === 'outbox' || norm === 'all') {
    return norm;
  }
  throw new Error(`Invalid PROCESS_ROLE "${raw}": must be one of api, worker, outbox, all`);
}

export function detectServerlessRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const vercelFlag = env.VERCEL?.trim().toLowerCase();
  const isVercel =
    vercelFlag === '1' ||
    vercelFlag === 'true' ||
    Boolean(env.VERCEL_ENV?.trim()) ||
    Boolean(env.VERCEL_REGION?.trim());
  const isLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME?.trim());
  return isVercel || isLambda;
}

export function resolveRuntimeRoleFlags(env: NodeJS.ProcessEnv = process.env): {
  isServerless: boolean;
  serviceRole: ServiceRole;
  enableHttp: boolean;
  enableWorker: boolean;
  enableOutbox: boolean;
} {
  const isServerless = detectServerlessRuntime(env);
  const explicitRole = parseServiceRoleStrict(env.PROCESS_ROLE || env.SERVICE_ROLE);
  const effectiveDefaultRole: ServiceRole = isServerless ? 'api' : 'all';
  const serviceRole = explicitRole ?? effectiveDefaultRole;

  const hasExplicitHttp = env.ENABLE_HTTP !== undefined && env.ENABLE_HTTP.trim() !== '';
  const hasExplicitWorker = env.ENABLE_WORKER !== undefined && env.ENABLE_WORKER.trim() !== '';
  const hasExplicitOutbox = env.ENABLE_OUTBOX !== undefined && env.ENABLE_OUTBOX.trim() !== '';

  const defaultHttp = serviceRole === 'all' || serviceRole === 'api';
  const defaultWorker = serviceRole === 'all' || serviceRole === 'worker';
  const defaultOutbox = serviceRole === 'all' || serviceRole === 'outbox';

  const enableHttp = parseBoolFlagStrict(env.ENABLE_HTTP, defaultHttp, 'ENABLE_HTTP');
  const enableWorker = parseBoolFlagStrict(env.ENABLE_WORKER, defaultWorker, 'ENABLE_WORKER');
  const enableOutbox = parseBoolFlagStrict(env.ENABLE_OUTBOX, defaultOutbox, 'ENABLE_OUTBOX');

  if (isServerless) {
    if (explicitRole && explicitRole !== 'api') {
      throw new Error(
        `Invalid serverless configuration: PROCESS_ROLE="${explicitRole}" is unsupported in serverless runtime`
      );
    }
    if ((hasExplicitWorker && enableWorker) || (hasExplicitOutbox && enableOutbox)) {
      throw new Error(
        'Invalid serverless configuration: ENABLE_WORKER and ENABLE_OUTBOX cannot be enabled in serverless API functions'
      );
    }
    if (hasExplicitHttp && !enableHttp) {
      throw new Error(
        'Invalid serverless configuration: ENABLE_HTTP cannot be disabled in serverless API functions'
      );
    }
  }

  if (explicitRole === 'api') {
    if (!enableHttp || enableWorker || enableOutbox) {
      throw new Error(
        'Contradictory runtime flags for PROCESS_ROLE=api: requires ENABLE_HTTP=true, ENABLE_WORKER=false, ENABLE_OUTBOX=false'
      );
    }
  } else if (explicitRole === 'worker') {
    if (enableHttp || !enableWorker || enableOutbox) {
      throw new Error(
        'Contradictory runtime flags for PROCESS_ROLE=worker: requires ENABLE_HTTP=false, ENABLE_WORKER=true, ENABLE_OUTBOX=false'
      );
    }
  } else if (explicitRole === 'outbox') {
    if (enableHttp || enableWorker || !enableOutbox) {
      throw new Error(
        'Contradictory runtime flags for PROCESS_ROLE=outbox: requires ENABLE_HTTP=false, ENABLE_WORKER=false, ENABLE_OUTBOX=true'
      );
    }
  }

  if (!enableHttp && !enableWorker && !enableOutbox) {
    throw new Error(
      'Invalid runtime configuration: at least one of ENABLE_HTTP, ENABLE_WORKER, or ENABLE_OUTBOX must be true'
    );
  }

  return {
    isServerless,
    serviceRole,
    enableHttp,
    enableWorker,
    enableOutbox,
  };
}

function normalizeExactOrigin(raw: string): string | null {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned || cleaned === '*' || cleaned.includes('*')) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseOriginList(raw: string | undefined, extraUrls: string[] = []): string[] {
  const set = new Set<string>();
  if (raw) {
    for (const entry of raw.split(',')) {
      const origin = normalizeExactOrigin(entry);
      if (origin) set.add(origin);
    }
  }
  for (const url of extraUrls) {
    const origin = normalizeExactOrigin(url);
    if (origin) set.add(origin);
  }
  return Array.from(set);
}

function parseCorsOrigins(raw: string | undefined, publicUrl: string): string[] {
  return parseOriginList(raw, publicUrl ? [publicUrl] : []);
}

export function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const val = raw?.trim();
  if (!val || val === 'false' || val === '0') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ZenvoketEnvConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const port = positiveInt(env.PORT, 4000);
  const { isServerless, serviceRole, enableHttp, enableWorker, enableOutbox } =
    resolveRuntimeRoleFlags(env);

  if (isProd) {
    if (!env.MONGODB_URI?.trim()) {
      throw new Error('Missing required production environment variable: MONGODB_URI');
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

  const smtpHost = env.SMTP_HOST?.trim() || '';
  const smtpUser = env.SMTP_USER?.trim() || '';
  const smtpPass = env.SMTP_PASS?.trim() || '';
  if (smtpHost && ((smtpUser && !smtpPass) || (!smtpUser && smtpPass))) {
    throw new Error('SMTP_USER and SMTP_PASS must both be configured when authenticating with SMTP');
  }

  const corsOrigins = parseCorsOrigins(env.CORS_ORIGINS, publicUrl);
  const trustedOrigins = parseOriginList(env.TRUSTED_ORIGINS, [
    ...corsOrigins,
    publicUrl,
    frontendUrl,
    ...(isProd ? [] : [`http://localhost:${port}`, `http://127.0.0.1:${port}`]),
  ]);

  const enableSourceExport = isProd
    ? false
    : parseBoolFlagStrict(env.ENABLE_SOURCE_EXPORT, false, 'ENABLE_SOURCE_EXPORT');
  const sourceExportToken = isProd ? '' : env.SOURCE_EXPORT_TOKEN?.trim() || '';

  return {
    nodeEnv,
    isProd,
    isServerless,
    port,
    serviceRole,
    enableHttp,
    enableWorker,
    enableOutbox,
    workerHealthPort: positiveInt(env.WORKER_HEALTH_PORT, 4001),
    outboxHealthPort: positiveInt(env.OUTBOX_HEALTH_PORT, 4002),
    workerConcurrency: positiveInt(env.WORKER_CONCURRENCY, 25),
    jobLeaseMs: positiveInt(env.JOB_LEASE_MS, 30_000),
    workerPollMs: positiveInt(env.WORKER_POLL_MS, 250),
    outboxPollMs: positiveInt(env.OUTBOX_POLL_MS, 350),
    localAgentLeaseMs: positiveInt(env.LOCAL_AGENT_LEASE_MS, 60_000),
    maxOutboxAttempts: positiveInt(env.OUTBOX_MAX_ATTEMPTS, 15),
    appUrl,
    publicUrl,
    frontendUrl,
    corsOrigins,
    trustedOrigins,
    trustProxy: env.TRUST_PROXY?.trim() || (isProd ? '1' : 'false'),
    mongodbUri: rawMongoUri || 'mongodb://localhost:27017/zenvoket?replicaSet=rs0',
    mongodbUriConfigured: Boolean(rawMongoUri),
    mongodbDbName: env.MONGODB_DB_NAME?.trim() || 'zenvoket',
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
    emailFrom: env.EMAIL_FROM?.trim() || 'Zenvoket <no-reply@zenvoket.dev>',
    otpExpiryMinutes: positiveInt(env.OTP_EXPIRY_MINUTES, 10),
    otpMaxAttempts: positiveInt(env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: positiveInt(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
    githubClientId: env.GITHUB_CLIENT_ID?.trim() || '',
    githubClientSecret: env.GITHUB_CLIENT_SECRET?.trim() || '',
    serveFrontend: env.SERVE_FRONTEND === 'true',
    disableDiskStore: env.Zenvoket_DISABLE_DISK_STORE === 'true',
    enableSwagger: env.ENABLE_SWAGGER === 'true',
    enableSourceExport,
    sourceExportToken,
  };
}

