var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __decorateClass = (decorators, target, key, kind) => {
  var result = kind > 1 ? void 0 : kind ? __getOwnPropDesc(target, key) : target;
  for (var i = decorators.length - 1, decorator; i >= 0; i--)
    if (decorator = decorators[i])
      result = (kind ? decorator(target, key, result) : decorator(result)) || result;
  if (kind && result) __defProp(target, key, result);
  return result;
};
var __decorateParam = (index, decorator) => (target, key) => decorator(target, key, index);
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// packages/config/src/index.ts
import crypto from "node:crypto";
function resolveSecret(env, key, isProd) {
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
    cached = crypto.randomBytes(32).toString("hex");
    devEphemeralSecrets.set(key, cached);
  }
  return cached;
}
function positiveInt(raw, fallback) {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
function parseBoolFlagStrict(raw, fallback, flagName) {
  if (raw === void 0 || raw.trim() === "") return fallback;
  const norm = raw.trim().toLowerCase();
  if (norm === "true" || norm === "1" || norm === "yes") return true;
  if (norm === "false" || norm === "0" || norm === "no") return false;
  throw new Error(`Invalid boolean value for ${flagName}: "${raw}"`);
}
function parseServiceRoleStrict(raw) {
  if (raw === void 0 || raw.trim() === "") return null;
  const norm = raw.trim().toLowerCase();
  if (norm === "api" || norm === "worker" || norm === "outbox" || norm === "all") {
    return norm;
  }
  throw new Error(`Invalid PROCESS_ROLE "${raw}": must be one of api, worker, outbox, all`);
}
function detectServerlessRuntime(env = process.env) {
  const vercelFlag = env.VERCEL?.trim().toLowerCase();
  const isVercel = vercelFlag === "1" || vercelFlag === "true" || Boolean(env.VERCEL_ENV?.trim()) || Boolean(env.VERCEL_REGION?.trim());
  const isLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME?.trim());
  return isVercel || isLambda;
}
function resolveRuntimeRoleFlags(env = process.env) {
  const isServerless = detectServerlessRuntime(env);
  const explicitRole = parseServiceRoleStrict(env.PROCESS_ROLE || env.SERVICE_ROLE);
  const effectiveDefaultRole = isServerless ? "api" : "all";
  const serviceRole = explicitRole ?? effectiveDefaultRole;
  const hasExplicitHttp = env.ENABLE_HTTP !== void 0 && env.ENABLE_HTTP.trim() !== "";
  const hasExplicitWorker = env.ENABLE_WORKER !== void 0 && env.ENABLE_WORKER.trim() !== "";
  const hasExplicitOutbox = env.ENABLE_OUTBOX !== void 0 && env.ENABLE_OUTBOX.trim() !== "";
  const defaultHttp = serviceRole === "all" || serviceRole === "api";
  const defaultWorker = serviceRole === "all" || serviceRole === "worker";
  const defaultOutbox = serviceRole === "all" || serviceRole === "outbox";
  const enableHttp = parseBoolFlagStrict(env.ENABLE_HTTP, defaultHttp, "ENABLE_HTTP");
  const enableWorker = parseBoolFlagStrict(env.ENABLE_WORKER, defaultWorker, "ENABLE_WORKER");
  const enableOutbox = parseBoolFlagStrict(env.ENABLE_OUTBOX, defaultOutbox, "ENABLE_OUTBOX");
  if (isServerless) {
    if (explicitRole && explicitRole !== "api") {
      throw new Error(
        `Invalid serverless configuration: PROCESS_ROLE="${explicitRole}" is unsupported in serverless runtime`
      );
    }
    if (hasExplicitWorker && enableWorker || hasExplicitOutbox && enableOutbox) {
      throw new Error(
        "Invalid serverless configuration: ENABLE_WORKER and ENABLE_OUTBOX cannot be enabled in serverless API functions"
      );
    }
    if (hasExplicitHttp && !enableHttp) {
      throw new Error(
        "Invalid serverless configuration: ENABLE_HTTP cannot be disabled in serverless API functions"
      );
    }
  }
  if (explicitRole === "api") {
    if (!enableHttp || enableWorker || enableOutbox) {
      throw new Error(
        "Contradictory runtime flags for PROCESS_ROLE=api: requires ENABLE_HTTP=true, ENABLE_WORKER=false, ENABLE_OUTBOX=false"
      );
    }
  } else if (explicitRole === "worker") {
    if (enableHttp || !enableWorker || enableOutbox) {
      throw new Error(
        "Contradictory runtime flags for PROCESS_ROLE=worker: requires ENABLE_HTTP=false, ENABLE_WORKER=true, ENABLE_OUTBOX=false"
      );
    }
  } else if (explicitRole === "outbox") {
    if (enableHttp || enableWorker || !enableOutbox) {
      throw new Error(
        "Contradictory runtime flags for PROCESS_ROLE=outbox: requires ENABLE_HTTP=false, ENABLE_WORKER=false, ENABLE_OUTBOX=true"
      );
    }
  }
  if (!enableHttp && !enableWorker && !enableOutbox) {
    throw new Error(
      "Invalid runtime configuration: at least one of ENABLE_HTTP, ENABLE_WORKER, or ENABLE_OUTBOX must be true"
    );
  }
  return {
    isServerless,
    serviceRole,
    enableHttp,
    enableWorker,
    enableOutbox
  };
}
function isGmailSmtpHost(host) {
  return /(^|\.)gmail\.com$|(^|\.)googlemail\.com$/i.test(host.trim());
}
function extractEmailAddress(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate)) {
    return null;
  }
  return candidate;
}
function validateOriginUrl(raw, label) {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned) {
    throw new Error(`${label} cannot be empty`);
  }
  if (cleaned === "*" || cleaned.includes("*")) {
    throw new Error(`Invalid ${label}: wildcard origins are not allowed`);
  }
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error(`Invalid ${label}: "${cleaned}" must be a valid http:// or https:// URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${label}: "${cleaned}" must use http:// or https:// protocol`);
  }
  if (!parsed.hostname) {
    throw new Error(`Invalid ${label}: "${cleaned}" must include a valid hostname`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Invalid ${label}: credentials are not allowed in origin URLs`);
  }
  return parsed.origin;
}
function normalizeExactOrigin(raw) {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned || cleaned === "*" || cleaned.includes("*")) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
function parseOriginList(raw, extraUrls = []) {
  const set = /* @__PURE__ */ new Set();
  if (raw) {
    for (const entry of raw.split(",")) {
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
function parseCorsOrigins(raw, publicUrl) {
  return parseOriginList(raw, publicUrl ? [publicUrl] : []);
}
function parseTrustProxySetting(raw) {
  const val = raw?.trim();
  if (!val || val === "false" || val === "0") return false;
  if (val === "true") return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}
function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";
  const port = positiveInt(env.PORT, 4e3);
  const { isServerless, serviceRole, enableHttp, enableWorker, enableOutbox } = resolveRuntimeRoleFlags(env);
  if (isProd) {
    if (!env.MONGODB_URI?.trim()) {
      throw new Error("Missing required production environment variable: MONGODB_URI");
    }
  }
  const rawAppUrl = (env.APP_URL || "").trim().replace(/\/+$/, "");
  const rawPublicUrl = (env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (rawAppUrl) validateOriginUrl(rawAppUrl, "APP_URL");
  if (rawPublicUrl) validateOriginUrl(rawPublicUrl, "PUBLIC_URL");
  const rawPublic = rawPublicUrl || rawAppUrl;
  const vercelUrl = env.VERCEL_URL?.trim() ? `https://${env.VERCEL_URL.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : "";
  if (vercelUrl) validateOriginUrl(vercelUrl, "VERCEL_URL");
  const publicUrl = rawPublic || vercelUrl || (isProd ? "" : `http://localhost:${port}`);
  const appUrl = publicUrl;
  const rawFrontend = (env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
  if (rawFrontend) validateOriginUrl(rawFrontend, "FRONTEND_URL");
  const frontendUrl = rawFrontend || publicUrl;
  const rawMongoUri = env.MONGODB_URI?.trim() || "";
  const rawTrustedOrigins = env.TRUSTED_ORIGINS?.trim() || "";
  if (rawTrustedOrigins) {
    for (const entry of rawTrustedOrigins.split(",")) {
      const trimmedEntry = entry.trim();
      if (trimmedEntry) {
        validateOriginUrl(trimmedEntry, "TRUSTED_ORIGINS");
      }
    }
  }
  const smtpHost = env.SMTP_HOST?.trim() || "";
  const smtpUser = env.SMTP_USER?.trim() || "";
  const smtpPass = env.SMTP_PASS?.trim() || "";
  if (smtpHost && (smtpUser && !smtpPass || !smtpUser && smtpPass)) {
    throw new Error("SMTP_USER and SMTP_PASS must both be configured when authenticating with SMTP");
  }
  const explicitEmailFrom = env.EMAIL_FROM?.trim() || "";
  const gmailUserAddress = isGmailSmtpHost(smtpHost) ? extractEmailAddress(smtpUser) : null;
  const emailFrom = explicitEmailFrom || (gmailUserAddress ? `Zenvoket <${gmailUserAddress}>` : "Zenvoket <no-reply@zenvoket.dev>");
  const corsOrigins = parseCorsOrigins(env.CORS_ORIGINS, publicUrl);
  const trustedOrigins = parseOriginList(env.TRUSTED_ORIGINS, [
    ...corsOrigins,
    publicUrl,
    frontendUrl,
    ...isProd ? [] : [`http://localhost:${port}`, `http://127.0.0.1:${port}`]
  ]);
  const enableSourceExport = isProd ? false : parseBoolFlagStrict(env.ENABLE_SOURCE_EXPORT, false, "ENABLE_SOURCE_EXPORT");
  const sourceExportToken = isProd ? "" : env.SOURCE_EXPORT_TOKEN?.trim() || "";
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
    jobLeaseMs: positiveInt(env.JOB_LEASE_MS, 3e4),
    workerPollMs: positiveInt(env.WORKER_POLL_MS, 250),
    outboxPollMs: positiveInt(env.OUTBOX_POLL_MS, 350),
    localAgentLeaseMs: positiveInt(env.LOCAL_AGENT_LEASE_MS, 6e4),
    maxOutboxAttempts: positiveInt(env.OUTBOX_MAX_ATTEMPTS, 15),
    appUrl,
    publicUrl,
    frontendUrl,
    corsOrigins,
    trustedOrigins,
    trustProxy: env.TRUST_PROXY?.trim() || (isProd ? "1" : "false"),
    mongodbUri: rawMongoUri || "mongodb://localhost:27017/zenvoket?replicaSet=rs0",
    mongodbUriConfigured: Boolean(rawMongoUri),
    mongodbDbName: env.MONGODB_DB_NAME?.trim() || "zenvoket",
    jwtAccessSecret: resolveSecret(env, "JWT_ACCESS_SECRET", isProd),
    jwtRefreshSecret: resolveSecret(env, "JWT_REFRESH_SECRET", isProd),
    apiKeyPepper: resolveSecret(env, "API_KEY_PEPPER", isProd),
    signingMasterKey: resolveSecret(env, "SIGNING_MASTER_KEY", isProd),
    signingKeyVersion: env.SIGNING_KEY_VERSION?.trim() || "v1",
    allowHttpWebhooks: env.ALLOW_HTTP_WEBHOOKS === "true",
    defaultTimeoutMs: positiveInt(env.WEBHOOK_DEFAULT_TIMEOUT_MS, 5e3),
    maxAttempts: positiveInt(env.WEBHOOK_MAX_ATTEMPTS, 5),
    maxPayloadBytes: positiveInt(env.WEBHOOK_MAX_PAYLOAD_BYTES, 262144),
    retentionDays: positiveInt(env.DATA_RETENTION_DAYS, 30),
    accessTokenTtlSeconds: 15 * 60,
    refreshTokenTtlSeconds: 7 * 24 * 60 * 60,
    smtpHost,
    smtpPort: positiveInt(env.SMTP_PORT, 587),
    smtpSecure: env.SMTP_SECURE === "true",
    smtpUser,
    smtpPass,
    emailFrom,
    otpExpiryMinutes: positiveInt(env.OTP_EXPIRY_MINUTES, 10),
    otpMaxAttempts: positiveInt(env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: positiveInt(env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || "",
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || "",
    githubClientId: env.GITHUB_CLIENT_ID?.trim() || "",
    githubClientSecret: env.GITHUB_CLIENT_SECRET?.trim() || "",
    serveFrontend: env.SERVE_FRONTEND === "true",
    disableDiskStore: env.ZENVOKET_DISABLE_DISK_STORE === "true",
    enableSwagger: env.ENABLE_SWAGGER === "true",
    enableSourceExport,
    sourceExportToken
  };
}
var devEphemeralSecrets;
var init_src = __esm({
  "packages/config/src/index.ts"() {
    "use strict";
    devEphemeralSecrets = /* @__PURE__ */ new Map();
  }
});

// apps/api/src/config/app-config.service.ts
import { Injectable } from "@nestjs/common";
import { pino } from "pino";
var AppConfigService;
var init_app_config_service = __esm({
  "apps/api/src/config/app-config.service.ts"() {
    "use strict";
    init_src();
    AppConfigService = class {
      cfg;
      roleFlags;
      logger;
      constructor() {
        this.cfg = loadConfig(process.env);
        this.roleFlags = resolveRuntimeRoleFlags(process.env);
        this.logger = pino({
          level: process.env.LOG_LEVEL || "info",
          redact: {
            paths: [
              "req.headers.authorization",
              "req.headers.cookie",
              'req.headers["x-api-key"]',
              "*.password",
              "*.passwordHash",
              "*.rawKey",
              "*.keyHash",
              "*.signingSecret",
              "*.tokenHash",
              "*.resetToken",
              "*.resetUrl",
              "*.newPassword",
              "*.confirmPassword",
              "*.otp",
              "*.otpHash",
              "*.smtpPass",
              "*.clientSecret",
              "*.codeVerifier",
              "*.providerAccessToken"
            ],
            censor: "[REDACTED]"
          }
        });
      }
      get env() {
        return this.cfg;
      }
      get nodeEnv() {
        return this.cfg.nodeEnv;
      }
      get isProd() {
        return (process.env.NODE_ENV || this.cfg.nodeEnv) === "production";
      }
      get isServerless() {
        return this.roleFlags.isServerless;
      }
      get port() {
        return this.cfg.port;
      }
      get appUrl() {
        const dyn = (process.env.APP_URL || process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
        if (dyn) return dyn;
        if (this.cfg.publicUrl) return this.cfg.publicUrl;
        return this.isProd ? "" : `http://localhost:${this.cfg.port}`;
      }
      get publicUrl() {
        return this.appUrl;
      }
      get frontendUrl() {
        const dyn = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
        if (dyn) return dyn;
        if (this.cfg.frontendUrl) return this.cfg.frontendUrl;
        return this.isProd ? "" : this.appUrl;
      }
      get corsOrigins() {
        return parseOriginList(process.env.CORS_ORIGINS, [
          ...this.cfg.corsOrigins,
          this.publicUrl,
          this.frontendUrl
        ]);
      }
      get trustedOrigins() {
        const extras = [
          ...this.cfg.trustedOrigins,
          ...this.corsOrigins,
          this.appUrl,
          this.frontendUrl
        ];
        if (!this.isProd) {
          extras.push(`http://localhost:${this.port}`, `http://127.0.0.1:${this.port}`);
        }
        const merged = [
          process.env.TRUSTED_ORIGINS || "",
          process.env.CORS_ORIGINS || ""
        ].filter(Boolean).join(",");
        return parseOriginList(merged, extras);
      }
      get trustProxy() {
        return parseTrustProxySetting(process.env.TRUST_PROXY ?? this.cfg.trustProxy);
      }
      get serviceRole() {
        return this.roleFlags.serviceRole;
      }
      get enableHttp() {
        return this.roleFlags.enableHttp;
      }
      get enableWorker() {
        return this.roleFlags.enableWorker;
      }
      get enableOutbox() {
        return this.roleFlags.enableOutbox;
      }
      get workerHealthPort() {
        return this.cfg.workerHealthPort;
      }
      get outboxHealthPort() {
        return this.cfg.outboxHealthPort;
      }
      get workerConcurrency() {
        return this.cfg.workerConcurrency;
      }
      get jobLeaseMs() {
        return this.cfg.jobLeaseMs;
      }
      get workerPollMs() {
        return this.cfg.workerPollMs;
      }
      get outboxPollMs() {
        return this.cfg.outboxPollMs;
      }
      get localAgentLeaseMs() {
        return this.cfg.localAgentLeaseMs;
      }
      get maxOutboxAttempts() {
        return this.cfg.maxOutboxAttempts;
      }
      get mongodbUri() {
        return process.env.MONGODB_URI?.trim() || (this.cfg.mongodbUriConfigured ? this.cfg.mongodbUri : "");
      }
      get mongodbUriConfigured() {
        return Boolean(this.mongodbUri);
      }
      get mongodbDbName() {
        return process.env.MONGODB_DB_NAME?.trim() || this.cfg.mongodbDbName;
      }
      get jwtAccessSecret() {
        return this.cfg.jwtAccessSecret;
      }
      get jwtRefreshSecret() {
        return this.cfg.jwtRefreshSecret;
      }
      get apiKeyPepper() {
        return this.cfg.apiKeyPepper;
      }
      get signingMasterKey() {
        return this.cfg.signingMasterKey;
      }
      get signingKeyVersion() {
        return this.cfg.signingKeyVersion;
      }
      get allowHttpWebhooks() {
        return this.cfg.allowHttpWebhooks;
      }
      get defaultTimeoutMs() {
        return this.cfg.defaultTimeoutMs;
      }
      get maxAttempts() {
        return this.cfg.maxAttempts;
      }
      get maxPayloadBytes() {
        return this.cfg.maxPayloadBytes;
      }
      get retentionDays() {
        return this.cfg.retentionDays;
      }
      get accessTokenTtlSeconds() {
        return this.cfg.accessTokenTtlSeconds;
      }
      get refreshTokenTtlSeconds() {
        return this.cfg.refreshTokenTtlSeconds;
      }
      get smtpHost() {
        return this.cfg.smtpHost;
      }
      get smtpPort() {
        return this.cfg.smtpPort;
      }
      get smtpSecure() {
        return this.cfg.smtpSecure;
      }
      get smtpUser() {
        return this.cfg.smtpUser;
      }
      get smtpPass() {
        return this.cfg.smtpPass;
      }
      get emailFrom() {
        return this.cfg.emailFrom;
      }
      get otpExpiryMinutes() {
        return this.cfg.otpExpiryMinutes;
      }
      get otpMaxAttempts() {
        return this.cfg.otpMaxAttempts;
      }
      get otpResendCooldownSeconds() {
        return this.cfg.otpResendCooldownSeconds;
      }
      get googleClientId() {
        return (process.env.GOOGLE_CLIENT_ID ?? this.cfg.googleClientId).trim();
      }
      get googleClientSecret() {
        return (process.env.GOOGLE_CLIENT_SECRET ?? this.cfg.googleClientSecret).trim();
      }
      get githubClientId() {
        return (process.env.GITHUB_CLIENT_ID ?? this.cfg.githubClientId).trim();
      }
      get githubClientSecret() {
        return (process.env.GITHUB_CLIENT_SECRET ?? this.cfg.githubClientSecret).trim();
      }
      get serveFrontend() {
        return process.env.SERVE_FRONTEND === "true" || this.cfg.serveFrontend;
      }
      get disableDiskStore() {
        return process.env.HOOKRELAY_DISABLE_DISK_STORE === "true" || this.cfg.disableDiskStore;
      }
      get enableSwagger() {
        return process.env.ENABLE_SWAGGER === "true" || this.cfg.enableSwagger;
      }
      get enableSourceExport() {
        if (this.isProd) return false;
        const raw = process.env.ENABLE_SOURCE_EXPORT?.trim().toLowerCase();
        if (raw === "true" || raw === "1") return true;
        if (raw === "false" || raw === "0") return false;
        return this.cfg.enableSourceExport;
      }
      get sourceExportToken() {
        if (this.isProd) return "";
        return (process.env.SOURCE_EXPORT_TOKEN ?? this.cfg.sourceExportToken).trim();
      }
    };
    AppConfigService = __decorateClass([
      Injectable()
    ], AppConfigService);
  }
});

// apps/api/src/common/errors.ts
var ConflictError, NotFoundError, PendingRegistrationExistsError, OtpVerificationError, QueryValidationError, SsrfBlockedError, AccountDeletionValidationError, InvalidReauthenticationError, OwnershipTransferRequiredError, AccountDeletionNotFoundError, OAuthError, ApiDomainError;
var init_errors = __esm({
  "apps/api/src/common/errors.ts"() {
    "use strict";
    ConflictError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "ConflictError";
      }
    };
    NotFoundError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "NotFoundError";
      }
    };
    PendingRegistrationExistsError = class extends ConflictError {
      email;
      expiresAt;
      resendAvailableAt;
      constructor(params) {
        super(
          params.message || "A verification code has already been sent to this email. Please verify your code or resend after the cooldown."
        );
        this.name = "PendingRegistrationExistsError";
        this.email = params.email;
        this.expiresAt = params.expiresAt;
        this.resendAvailableAt = params.resendAvailableAt;
      }
    };
    OtpVerificationError = class extends Error {
      code;
      statusCode;
      remainingAttempts;
      retryAfterSeconds;
      constructor(code, statusCode, message, extra) {
        super(message);
        this.name = "OtpVerificationError";
        this.code = code;
        this.statusCode = statusCode;
        this.remainingAttempts = extra?.remainingAttempts;
        this.retryAfterSeconds = extra?.retryAfterSeconds;
      }
    };
    QueryValidationError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "QueryValidationError";
      }
    };
    SsrfBlockedError = class extends Error {
      constructor(message) {
        super(message);
        this.name = "SsrfBlockedError";
      }
    };
    AccountDeletionValidationError = class extends Error {
      statusCode = 400;
      code = "ValidationError";
      constructor(message) {
        super(message);
        this.name = "AccountDeletionValidationError";
      }
    };
    InvalidReauthenticationError = class extends Error {
      statusCode = 401;
      code = "InvalidCredentials";
      constructor(message = "Current password is incorrect") {
        super(message);
        this.name = "InvalidReauthenticationError";
      }
    };
    OwnershipTransferRequiredError = class extends Error {
      statusCode = 409;
      code = "OwnershipTransferRequired";
      blockingWorkspaces;
      constructor(blockingWorkspaces) {
        const names = blockingWorkspaces.map((w) => w.workspaceName).join(", ");
        super(
          `Transfer ownership or remove other members from shared workspace(s) before deleting your account: ${names}`
        );
        this.name = "OwnershipTransferRequiredError";
        this.blockingWorkspaces = blockingWorkspaces;
      }
    };
    AccountDeletionNotFoundError = class extends Error {
      statusCode = 404;
      code = "AccountNotFound";
      constructor(message = "User account not found") {
        super(message);
        this.name = "AccountDeletionNotFoundError";
      }
    };
    OAuthError = class extends Error {
      statusCode;
      code;
      targetOrigin;
      constructor(statusCode, code, message, targetOrigin) {
        super(message);
        this.name = "OAuthError";
        this.statusCode = statusCode;
        this.code = code;
        this.targetOrigin = targetOrigin;
      }
    };
    ApiDomainError = class extends Error {
      statusCode;
      code;
      details;
      constructor(statusCode, code, message, details) {
        super(message);
        this.name = "ApiDomainError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
      }
    };
  }
});

// apps/api/src/infrastructure/database/schemas.ts
import mongoose, { Schema } from "mongoose";
var encryptedSecretSchema, oauthIdentitySchema, userSchema, refreshTokenSchema, verificationTokenSchema, pendingRegistrationSchema, oauthStateSchema, oauthExchangeTicketSchema, accountDeletionChallengeSchema, workspaceSchema, workspaceMembershipSchema, workspaceInvitationSchema, apiKeySchema, endpointSchema, eventSchema, deliverySchema, deliveryAttemptSchema, outboxRecordSchema, auditLogSchema, testReceiverConfigSchema, testReceiverCaptureSchema, alertRuleSchema, notificationSchema, notificationPreferenceSchema, alertDedupeSchema, deliveryJobSchema, rateLimitEntrySchema, realtimeEventSchema, changeStreamCursorSchema, workspaceUsageCounterSchema, Models;
var init_schemas = __esm({
  "apps/api/src/infrastructure/database/schemas.ts"() {
    "use strict";
    encryptedSecretSchema = new Schema(
      {
        ciphertext: { type: String, required: true },
        iv: { type: String, required: true },
        authTag: { type: String, required: true },
        keyVersion: { type: String, required: true }
      },
      { _id: false }
    );
    oauthIdentitySchema = new Schema(
      {
        provider: { type: String, enum: ["google", "github"], required: true },
        providerUserId: { type: String, required: true },
        linkedAt: { type: String, required: true }
      },
      { _id: false }
    );
    userSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        name: { type: String, required: true, trim: true },
        passwordHash: { type: String, required: true },
        emailVerified: { type: Boolean, default: false },
        emailVerifiedAt: { type: String, default: null },
        oauthProviders: { type: [oauthIdentitySchema], default: [] },
        deletionStatus: { type: String, enum: ["active", "deleting"], default: "active" },
        deletionStartedAt: { type: String, default: null }
      },
      { timestamps: true }
    );
    userSchema.index({ "oauthProviders.provider": 1, "oauthProviders.providerUserId": 1 });
    refreshTokenSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        userId: { type: String, required: true, index: true },
        familyId: { type: String, required: true, index: true },
        tokenHash: { type: String, required: true, unique: true },
        userAgent: { type: String, default: "" },
        ipAddress: { type: String, default: "" },
        expiresAt: { type: String, required: true },
        revokedAt: { type: String, default: null },
        replacedByTokenId: { type: String, default: null },
        expiresAtDate: { type: Date, expires: 0 }
      },
      { timestamps: true }
    );
    verificationTokenSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        userId: { type: String, required: true, index: true },
        tokenHash: { type: String, required: true, unique: true },
        expiresAt: { type: String, required: true },
        usedAt: { type: String, default: null },
        expiresAtDate: { type: Date, expires: 0 }
      },
      { timestamps: true }
    );
    pendingRegistrationSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        name: { type: String, required: true, trim: true },
        passwordHash: { type: String, required: true },
        otpHash: { type: String, required: true },
        otpExpiresAt: { type: String, required: true },
        attempts: { type: Number, default: 0 },
        maxAttempts: { type: Number, default: 5 },
        resendAvailableAt: { type: String, required: true },
        otpIssuedAt: { type: String, required: true },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    oauthStateSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        stateHash: { type: String, required: true, unique: true },
        provider: { type: String, enum: ["google", "github"], required: true },
        purpose: { type: String, enum: ["login", "delete_reauth"], required: true, default: "login" },
        userId: { type: String, default: null },
        redirectUri: { type: String, required: true },
        targetOrigin: { type: String, required: true },
        codeVerifier: { type: String, default: null },
        nonceHash: { type: String, default: null },
        expiresAt: { type: String, required: true },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    oauthExchangeTicketSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        ticketHash: { type: String, required: true, unique: true },
        purpose: { type: String, enum: ["login", "delete_reauth"], required: true, default: "login" },
        provider: { type: String, enum: ["google", "github"], required: true },
        userId: { type: String, required: true, index: true },
        accessToken: { type: String, default: null },
        refreshToken: { type: String, default: null },
        isNewUser: { type: Boolean, default: false },
        expiresAt: { type: String, required: true },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    accountDeletionChallengeSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        userId: { type: String, required: true, index: true },
        kind: { type: String, enum: ["email_otp", "oauth_reauth"], required: true },
        provider: { type: String, enum: ["google", "github"], default: null },
        secretHash: { type: String, required: true },
        attempts: { type: Number, default: 0 },
        maxAttempts: { type: Number, default: 5 },
        resendAvailableAt: { type: String, default: null },
        expiresAt: { type: String, required: true },
        usedAt: { type: String, default: null },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    accountDeletionChallengeSchema.index({ userId: 1, kind: 1, createdAt: -1 });
    workspaceSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        name: { type: String, required: true, trim: true },
        slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
        ownerId: { type: String, required: true, index: true },
        dlqRetentionDays: { type: Number, default: 30 },
        quotas: {
          maxEndpoints: { type: Number, default: 25 },
          maxEventsPerMonth: { type: Number, default: 1e5 },
          maxDeliveriesPerMonth: { type: Number, default: 5e5 },
          maxPayloadBytes: { type: Number, default: 262144 },
          maxMembers: { type: Number, default: 25 },
          maxConcurrentDeliveries: { type: Number, default: 20 }
        }
      },
      { timestamps: true }
    );
    workspaceMembershipSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        userId: { type: String, required: true },
        role: { type: String, enum: ["Owner", "Admin", "Developer", "Viewer"], required: true }
      },
      { timestamps: true }
    );
    workspaceMembershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
    workspaceMembershipSchema.index({ userId: 1 });
    workspaceInvitationSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        email: { type: String, required: true, lowercase: true, trim: true },
        role: { type: String, enum: ["Owner", "Admin", "Developer", "Viewer"], required: true },
        invitedByUserId: { type: String, required: true },
        tokenHash: { type: String, required: true, unique: true },
        status: { type: String, enum: ["pending", "accepted", "revoked", "expired"], default: "pending" },
        expiresAt: { type: String, required: true }
      },
      { timestamps: true }
    );
    workspaceInvitationSchema.index({ workspaceId: 1, email: 1, status: 1 });
    apiKeySchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        name: { type: String, required: true },
        keyPrefix: { type: String, required: true },
        keyHash: { type: String, required: true, unique: true },
        scopes: { type: [String], default: [] },
        createdByUserId: { type: String, required: true },
        expiresAt: { type: String, default: null },
        revokedAt: { type: String, default: null },
        lastUsedAt: { type: String, default: null }
      },
      { timestamps: true }
    );
    apiKeySchema.index({ workspaceId: 1, createdAt: -1 });
    endpointSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        url: { type: String, required: true },
        description: { type: String, default: "" },
        status: { type: String, enum: ["enabled", "disabled"], default: "enabled" },
        deliveryMode: {
          type: String,
          enum: ["production", "local_tunnel", "local_agent", "test_receiver"],
          default: "production"
        },
        subscribedEventTypes: { type: [String], default: ["*"] },
        metadata: { type: Schema.Types.Mixed, default: {} },
        rateLimitPerMinute: { type: Number, default: 120 },
        timeoutMs: { type: Number, default: 5e3 },
        maxConcurrency: { type: Number, default: 5 },
        encryptedSecret: { type: encryptedSecretSchema, required: true },
        previousEncryptedSecret: { type: encryptedSecretSchema, default: null },
        secretRotatedAt: { type: String, default: null },
        isBuiltInTestReceiver: { type: Boolean, default: false },
        testReceiverToken: { type: String, default: null },
        localAgentTokenHash: { type: String, default: null },
        localAgentTokenPrefix: { type: String, default: null },
        localAgentLastSeenAt: { type: String, default: null },
        lastSuccessfulDeliveryAt: { type: String, default: null },
        lastFailedDeliveryAt: { type: String, default: null },
        circuitBreaker: {
          state: { type: String, enum: ["closed", "open", "half-open"], default: "closed" },
          consecutiveFailures: { type: Number, default: 0 },
          openedAt: { type: String, default: null },
          nextAttemptAt: { type: String, default: null }
        }
      },
      { timestamps: true }
    );
    endpointSchema.index({ workspaceId: 1, status: 1 });
    endpointSchema.index({ workspaceId: 1, createdAt: -1 });
    endpointSchema.index({ localAgentTokenHash: 1 }, { sparse: true });
    eventSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        type: { type: String, required: true },
        data: { type: Schema.Types.Mixed, required: true },
        metadata: { type: Schema.Types.Mixed, default: {} },
        idempotencyKey: { type: String, default: null },
        payloadSizeBytes: { type: Number, required: true },
        status: { type: String, enum: ["accepted", "processing", "delivered", "partial_failure", "failed"], default: "accepted" }
      },
      { timestamps: true }
    );
    eventSchema.index(
      { workspaceId: 1, idempotencyKey: 1 },
      { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
    );
    eventSchema.index({ workspaceId: 1, type: 1, createdAt: -1 });
    eventSchema.index({ workspaceId: 1, createdAt: -1 });
    deliverySchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        eventId: { type: String, required: true },
        endpointId: { type: String, required: true },
        eventType: { type: String, required: true },
        status: {
          type: String,
          enum: ["queued", "processing", "retrying", "succeeded", "failed", "dlq", "cancelled"],
          default: "queued"
        },
        attemptCount: { type: Number, default: 0 },
        maxAttempts: { type: Number, default: 5 },
        jobGeneration: { type: Number, default: 0 },
        nextAttemptAt: { type: String, default: null },
        lastAttemptAt: { type: String, default: null },
        completedAt: { type: String, default: null },
        lastHttpStatus: { type: Number, default: null },
        lastError: { type: String, default: null },
        dlqReason: { type: String, default: null },
        dlqEnteredAt: { type: String, default: null },
        dlqRecoveryStatus: {
          type: String,
          enum: ["none", "in_dlq", "replaying", "recovered", "re_failed"],
          default: "none"
        },
        dlqReplayCount: { type: Number, default: 0 },
        lastDlqReplayedAt: { type: String, default: null },
        dlqRecoveredAt: { type: String, default: null },
        leaseOwner: { type: String, default: null },
        leaseToken: { type: String, default: null },
        leaseExpiresAt: { type: String, default: null }
      },
      { timestamps: true }
    );
    deliverySchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
    deliverySchema.index({ workspaceId: 1, status: 1, dlqEnteredAt: 1 });
    deliverySchema.index({ workspaceId: 1, dlqRecoveryStatus: 1, updatedAt: -1 });
    deliverySchema.index({ workspaceId: 1, endpointId: 1, createdAt: -1 });
    deliverySchema.index({ workspaceId: 1, eventId: 1 });
    deliverySchema.index({ status: 1, leaseExpiresAt: 1 });
    deliveryAttemptSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        deliveryId: { type: String, required: true },
        eventId: { type: String, required: true },
        endpointId: { type: String, required: true },
        attemptNumber: { type: Number, required: true },
        requestTimestamp: { type: String, required: true },
        responseTimestamp: { type: String, required: true },
        httpStatus: { type: Number, default: null },
        responseBodyPreview: { type: String, default: null },
        responseHeadersPreview: { type: Schema.Types.Mixed, default: null },
        durationMs: { type: Number, required: true },
        errorMessage: { type: String, default: null },
        success: { type: Boolean, required: true },
        willRetry: { type: Boolean, required: true },
        nextRetryAt: { type: String, default: null }
      },
      { timestamps: true }
    );
    deliveryAttemptSchema.index({ deliveryId: 1, attemptNumber: 1 }, { unique: true });
    deliveryAttemptSchema.index({ workspaceId: 1, deliveryId: 1, attemptNumber: 1 });
    deliveryAttemptSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
    outboxRecordSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        eventId: { type: String, required: true },
        deliveryId: { type: String, required: true },
        topic: { type: String, default: "webhook.delivery" },
        payload: { type: Schema.Types.Mixed, required: true },
        status: { type: String, enum: ["pending", "claimed", "published", "failed"], default: "pending" },
        lockOwner: { type: String, default: null },
        lockedAt: { type: String, default: null },
        attempts: { type: Number, default: 0 },
        publishedAt: { type: String, default: null },
        lastError: { type: String, default: null }
      },
      { timestamps: true }
    );
    outboxRecordSchema.index({ status: 1, lockedAt: 1, createdAt: 1 });
    outboxRecordSchema.index({ workspaceId: 1, deliveryId: 1 });
    auditLogSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        actorId: { type: String, required: true },
        actorType: { type: String, enum: ["user", "api_key", "system"], required: true },
        actorLabel: { type: String, required: true },
        action: { type: String, required: true },
        resourceType: { type: String, required: true },
        resourceId: { type: String, required: true },
        correlationId: { type: String, required: true },
        metadata: { type: Schema.Types.Mixed, default: {} }
      },
      { timestamps: true }
    );
    auditLogSchema.index({ workspaceId: 1, createdAt: -1 });
    auditLogSchema.index({ workspaceId: 1, action: 1, createdAt: -1 });
    testReceiverConfigSchema = new Schema(
      {
        token: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        endpointId: { type: String, required: true },
        responseStatus: { type: Number, default: 200 },
        delayMs: { type: Number, default: 0 },
        responseBody: { type: String, default: '{"ok":true}' }
      },
      { timestamps: true }
    );
    testReceiverCaptureSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        token: { type: String, required: true, index: true },
        workspaceId: { type: String, required: true },
        endpointId: { type: String, required: true },
        headers: { type: Schema.Types.Mixed, default: {} },
        body: { type: String, default: "" },
        signatureValid: { type: Boolean, required: true },
        signatureError: { type: String, default: null },
        simulatedStatus: { type: Number, required: true },
        receivedAt: { type: String, required: true }
      },
      { timestamps: true }
    );
    testReceiverCaptureSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
    alertRuleSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        name: { type: String, required: true, trim: true },
        ruleType: {
          type: String,
          enum: ["delivery_failed", "retry_exhausted", "endpoint_failing", "endpoint_recovered"],
          required: true
        },
        enabled: { type: Boolean, default: true },
        endpointId: { type: String, default: null },
        consecutiveFailuresThreshold: { type: Number, default: 3 },
        failureRateThresholdPercent: { type: Number, default: null },
        windowMinutes: { type: Number, default: 15 },
        cooldownMinutes: { type: Number, default: 15 },
        channels: {
          inApp: { type: Boolean, default: true },
          email: { type: Boolean, default: true }
        },
        lastTriggeredAt: { type: String, default: null },
        createdByUserId: { type: String, required: true }
      },
      { timestamps: true }
    );
    alertRuleSchema.index({ workspaceId: 1, ruleType: 1, enabled: 1 });
    notificationSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        userId: { type: String, required: true },
        ruleId: { type: String, default: null },
        category: {
          type: String,
          enum: ["delivery_failed", "retry_exhausted", "endpoint_failing", "endpoint_recovered"],
          required: true
        },
        severity: { type: String, enum: ["info", "warning", "critical"], required: true },
        title: { type: String, required: true },
        message: { type: String, required: true },
        dedupeKey: { type: String, required: true },
        endpointId: { type: String, default: null },
        deliveryId: { type: String, default: null },
        eventId: { type: String, default: null },
        metadata: { type: Schema.Types.Mixed, default: {} },
        readAt: { type: String, default: null },
        emailSent: { type: Boolean, default: false }
      },
      { timestamps: true }
    );
    notificationSchema.index({ workspaceId: 1, userId: 1, createdAt: -1 });
    notificationSchema.index({ workspaceId: 1, userId: 1, readAt: 1 });
    notificationPreferenceSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        userId: { type: String, required: true },
        inAppEnabled: { type: Boolean, default: true },
        emailEnabled: { type: Boolean, default: true },
        notifyOnDeliveryFailed: { type: Boolean, default: true },
        notifyOnRetryExhausted: { type: Boolean, default: true },
        notifyOnEndpointFailing: { type: Boolean, default: true },
        notifyOnEndpointRecovered: { type: Boolean, default: true }
      },
      { timestamps: true }
    );
    notificationPreferenceSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
    alertDedupeSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        dedupeKey: { type: String, required: true },
        category: {
          type: String,
          enum: ["delivery_failed", "retry_exhausted", "endpoint_failing", "endpoint_recovered"],
          required: true
        },
        expiresAt: { type: String, required: true },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    alertDedupeSchema.index({ workspaceId: 1, dedupeKey: 1 }, { unique: true });
    deliveryJobSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        jobKey: { type: String, required: true, unique: true },
        deliveryId: { type: String, required: true },
        workspaceId: { type: String, required: true },
        eventId: { type: String, required: true },
        endpointId: { type: String, required: true },
        jobGeneration: { type: Number, default: 0 },
        status: {
          type: String,
          enum: ["pending", "processing", "completed", "cancelled", "dead"],
          default: "pending"
        },
        availableAt: { type: Date, required: true, default: Date.now },
        lockOwner: { type: String, default: null },
        lockedAt: { type: Date, default: null },
        leaseExpiresAt: { type: Date, default: null },
        attemptToken: { type: String, default: null },
        attempts: { type: Number, default: 0 },
        maxAttempts: { type: Number, default: 5 },
        lastError: { type: String, default: null },
        completedAt: { type: Date, default: null }
      },
      { timestamps: true }
    );
    deliveryJobSchema.index({ status: 1, availableAt: 1, createdAt: 1 });
    deliveryJobSchema.index({ status: 1, leaseExpiresAt: 1 });
    deliveryJobSchema.index({ workspaceId: 1, status: 1 });
    deliveryJobSchema.index({ endpointId: 1, status: 1 });
    deliveryJobSchema.index({ deliveryId: 1, status: 1 });
    deliveryJobSchema.index({ completedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
    rateLimitEntrySchema = new Schema(
      {
        key: { type: String, required: true, unique: true },
        count: { type: Number, default: 0 },
        expiresAtDate: { type: Date, required: true, expires: 0 }
      },
      { timestamps: true }
    );
    realtimeEventSchema = new Schema(
      {
        id: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true },
        kind: { type: String, required: true },
        originInstanceId: { type: String, required: true },
        payload: { type: Schema.Types.Mixed, required: true },
        createdAtDate: { type: Date, default: Date.now, expires: 120 }
      },
      { timestamps: true }
    );
    realtimeEventSchema.index({ createdAtDate: 1, _id: 1 });
    realtimeEventSchema.index({ workspaceId: 1, createdAtDate: 1 });
    changeStreamCursorSchema = new Schema(
      {
        streamKey: { type: String, required: true, unique: true },
        resumeToken: { type: Schema.Types.Mixed, required: true },
        updatedAtIso: { type: String, required: true }
      },
      { timestamps: true }
    );
    workspaceUsageCounterSchema = new Schema(
      {
        key: { type: String, required: true, unique: true },
        workspaceId: { type: String, required: true, index: true },
        monthKey: { type: String, required: true },
        eventsCount: { type: Number, default: 0 },
        deliveriesCount: { type: Number, default: 0 }
      },
      { timestamps: true }
    );
    Models = {
      User: mongoose.models.User || mongoose.model("User", userSchema),
      RefreshToken: mongoose.models.RefreshToken || mongoose.model("RefreshToken", refreshTokenSchema),
      EmailVerificationToken: mongoose.models.EmailVerificationToken || mongoose.model("EmailVerificationToken", verificationTokenSchema),
      PasswordResetToken: mongoose.models.PasswordResetToken || mongoose.model("PasswordResetToken", verificationTokenSchema),
      PendingRegistration: mongoose.models.PendingRegistration || mongoose.model("PendingRegistration", pendingRegistrationSchema),
      OAuthState: mongoose.models.OAuthState || mongoose.model("OAuthState", oauthStateSchema),
      OAuthExchangeTicket: mongoose.models.OAuthExchangeTicket || mongoose.model("OAuthExchangeTicket", oauthExchangeTicketSchema),
      AccountDeletionChallenge: mongoose.models.AccountDeletionChallenge || mongoose.model("AccountDeletionChallenge", accountDeletionChallengeSchema),
      Workspace: mongoose.models.Workspace || mongoose.model("Workspace", workspaceSchema),
      WorkspaceMembership: mongoose.models.WorkspaceMembership || mongoose.model("WorkspaceMembership", workspaceMembershipSchema),
      WorkspaceInvitation: mongoose.models.WorkspaceInvitation || mongoose.model("WorkspaceInvitation", workspaceInvitationSchema),
      ApiKey: mongoose.models.ApiKey || mongoose.model("ApiKey", apiKeySchema),
      Endpoint: mongoose.models.Endpoint || mongoose.model("Endpoint", endpointSchema),
      Event: mongoose.models.Event || mongoose.model("Event", eventSchema),
      Delivery: mongoose.models.Delivery || mongoose.model("Delivery", deliverySchema),
      DeliveryAttempt: mongoose.models.DeliveryAttempt || mongoose.model("DeliveryAttempt", deliveryAttemptSchema),
      OutboxRecord: mongoose.models.OutboxRecord || mongoose.model("OutboxRecord", outboxRecordSchema),
      DeliveryJob: mongoose.models.DeliveryJob || mongoose.model("DeliveryJob", deliveryJobSchema),
      RateLimitEntry: mongoose.models.RateLimitEntry || mongoose.model("RateLimitEntry", rateLimitEntrySchema),
      RealtimeEvent: mongoose.models.RealtimeEvent || mongoose.model("RealtimeEvent", realtimeEventSchema),
      ChangeStreamCursor: mongoose.models.ChangeStreamCursor || mongoose.model("ChangeStreamCursor", changeStreamCursorSchema),
      WorkspaceUsageCounter: mongoose.models.WorkspaceUsageCounter || mongoose.model("WorkspaceUsageCounter", workspaceUsageCounterSchema),
      AuditLog: mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema),
      TestReceiverConfig: mongoose.models.TestReceiverConfig || mongoose.model("TestReceiverConfig", testReceiverConfigSchema),
      TestReceiverCapture: mongoose.models.TestReceiverCapture || mongoose.model("TestReceiverCapture", testReceiverCaptureSchema),
      AlertRule: mongoose.models.AlertRule || mongoose.model("AlertRule", alertRuleSchema),
      Notification: mongoose.models.Notification || mongoose.model("Notification", notificationSchema),
      NotificationPreference: mongoose.models.NotificationPreference || mongoose.model("NotificationPreference", notificationPreferenceSchema),
      AlertDedupe: mongoose.models.AlertDedupe || mongoose.model("AlertDedupe", alertDedupeSchema)
    };
  }
});

// apps/api/src/infrastructure/database/database.service.ts
import crypto3 from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Inject as Inject3, Injectable as Injectable3 } from "@nestjs/common";
import mongoose2 from "mongoose";
function matchesEventType(subscriptions, eventType) {
  for (const pattern of subscriptions) {
    if (pattern === "*" || pattern === eventType) return true;
    if (pattern.endsWith(".*")) {
      const prefix = pattern.slice(0, -1);
      if (eventType.startsWith(prefix)) return true;
    }
  }
  return false;
}
function emptySnapshot() {
  return {
    users: [],
    pendingRegistrations: [],
    refreshTokens: [],
    emailVerificationTokens: [],
    passwordResetTokens: [],
    oauthStates: [],
    oauthExchangeTickets: [],
    accountDeletionChallenges: [],
    workspaces: [],
    memberships: [],
    invitations: [],
    apiKeys: [],
    endpoints: [],
    events: [],
    deliveries: [],
    deliveryAttempts: [],
    outboxRecords: [],
    deliveryJobs: [],
    auditLogs: [],
    testReceiverConfigs: [],
    testReceiverCaptures: [],
    alertRules: [],
    notifications: [],
    notificationPreferences: [],
    alertDedupes: [],
    workspaceUsageCounters: [],
    changeStreamCursors: []
  };
}
function stripMongoFields(doc) {
  if (!doc) return doc;
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  delete obj._id;
  delete obj.__v;
  if (obj.createdAt instanceof Date) obj.createdAt = obj.createdAt.toISOString();
  if (obj.updatedAt instanceof Date) obj.updatedAt = obj.updatedAt.toISOString();
  if (obj.availableAt instanceof Date) obj.availableAt = obj.availableAt.toISOString();
  if (obj.lockedAt instanceof Date) obj.lockedAt = obj.lockedAt.toISOString();
  if (obj.leaseExpiresAt instanceof Date) obj.leaseExpiresAt = obj.leaseExpiresAt.toISOString();
  if (obj.completedAt instanceof Date) obj.completedAt = obj.completedAt.toISOString();
  return obj;
}
var DatabaseService;
var init_database_service = __esm({
  "apps/api/src/infrastructure/database/database.service.ts"() {
    "use strict";
    init_errors();
    init_app_config_service();
    init_schemas();
    DatabaseService = class {
      constructor(config) {
        this.config = config;
      }
      config;
      acquiredMongoLease = false;
      useMongo = false;
      mongoReplicaSet = false;
      initialized = false;
      snapshot = emptySnapshot();
      txMutex = Promise.resolve();
      revokedUserIds = /* @__PURE__ */ new Set();
      persistPath = path.resolve(process.cwd(), ".zenvoket-dev-store.json");
      persistTimer = null;
      pendingCleanupTimer = null;
      get persistEnabled() {
        return !this.config.disableDiskStore;
      }
      async onModuleInit() {
        await this.init();
      }
      async onApplicationShutdown() {
        await this.close();
      }
      async init() {
        if (this.initialized) return;
        this.initialized = true;
        const shouldRunBackgroundTimers = !this.config.isServerless && (this.config.enableWorker || this.config.enableOutbox);
        const startCleanupTimer = () => {
          if (!shouldRunBackgroundTimers) return;
          if (this.pendingCleanupTimer) clearInterval(this.pendingCleanupTimer);
          this.pendingCleanupTimer = setInterval(() => {
            void this.purgeExpiredPendingRegistrations().catch(() => void 0);
          }, 6e4);
          this.pendingCleanupTimer.unref();
        };
        if (this.config.mongodbUri) {
          try {
            await mongoose2.connect(this.config.mongodbUri, {
              dbName: this.config.mongodbDbName,
              maxPoolSize: 20,
              serverSelectionTimeoutMS: 5e3
            });
            const admin = mongoose2.connection.db?.admin();
            const hello = admin ? await admin.command({ hello: 1 }) : null;
            this.mongoReplicaSet = Boolean(hello?.setName);
            if (!this.mongoReplicaSet) {
              if (this.config.isProd) {
                await mongoose2.disconnect().catch(() => void 0);
                throw new Error(
                  "Production requires MongoDB to run as a Replica Set for multi-document transactions and Change Streams"
                );
              }
              this.config.logger.warn(
                "Connected to MongoDB, but replica set was not detected. Multi-document transactions require a replica set."
              );
            } else {
              this.config.logger.info({ setName: hello?.setName }, "Connected to MongoDB replica set");
            }
            this.useMongo = true;
            if (!this.acquiredMongoLease) {
              this.acquiredMongoLease = true;
              DatabaseService.activeMongoInstances += 1;
            }
            await Promise.all(
              Object.entries(Models).map(
                ([name, m]) => m.syncIndexes().catch((err) => {
                  this.config.logger.warn(
                    { model: name, err: err.message },
                    "MongoDB index synchronization warning"
                  );
                })
              )
            );
            if (shouldRunBackgroundTimers) {
              await this.purgeExpiredPendingRegistrations().catch(() => void 0);
              startCleanupTimer();
            }
            return;
          } catch (err) {
            if (this.config.isProd) {
              throw err;
            }
            this.config.logger.warn(
              { err: err.message },
              "MongoDB connection failed; activating local ACID fallback"
            );
          }
        } else if (this.config.isProd) {
          throw new Error("MONGODB_URI is required in production");
        }
        if (this.persistEnabled && fs.existsSync(this.persistPath)) {
          try {
            const raw = fs.readFileSync(this.persistPath, "utf8");
            const parsed = JSON.parse(raw);
            this.snapshot = { ...emptySnapshot(), ...parsed };
          } catch (err) {
            this.config.logger.warn(
              { err: err.message },
              "Failed to load dev store snapshot; starting clean"
            );
          }
        }
        if (shouldRunBackgroundTimers) {
          await this.purgeExpiredPendingRegistrations().catch(() => void 0);
          startCleanupTimer();
        }
        this.config.logger.info("Zenvoket store initialized in local ACID transactional fallback mode");
      }
      async close() {
        if (this.pendingCleanupTimer) {
          clearInterval(this.pendingCleanupTimer);
          this.pendingCleanupTimer = null;
        }
        if (this.persistTimer) {
          clearTimeout(this.persistTimer);
          this.persistTimer = null;
        }
        this.flushSync();
        if (this.acquiredMongoLease) {
          this.acquiredMongoLease = false;
          DatabaseService.activeMongoInstances = Math.max(0, DatabaseService.activeMongoInstances - 1);
        }
        if (this.useMongo && DatabaseService.activeMongoInstances === 0 && mongoose2.connection.readyState !== 0) {
          await mongoose2.disconnect();
        }
        this.useMongo = false;
        this.initialized = false;
      }
      resetForTesting() {
        this.snapshot = emptySnapshot();
        this.revokedUserIds.clear();
      }
      isUserRevokedOrDeleting(userId) {
        return this.revokedUserIds.has(userId);
      }
      getRuntimeInfo() {
        return {
          mode: this.useMongo ? "mongodb" : "local-acid-fallback",
          replicaSetTransactions: this.useMongo ? this.mongoReplicaSet : true
        };
      }
      isHealthy() {
        if (this.useMongo) {
          return mongoose2.connection.readyState === 1;
        }
        return true;
      }
      isUsingMongo() {
        return this.useMongo && mongoose2.connection.readyState === 1;
      }
      isReplicaSet() {
        return this.useMongo && this.mongoReplicaSet;
      }
      schedulePersist() {
        if (this.useMongo || !this.persistEnabled) return;
        if (this.persistTimer) return;
        this.persistTimer = setTimeout(() => {
          this.persistTimer = null;
          this.flushSync();
        }, 150);
      }
      flushSync() {
        if (this.useMongo || !this.persistEnabled) return;
        try {
          fs.writeFileSync(this.persistPath, JSON.stringify(this.snapshot), "utf8");
        } catch {
        }
      }
      async runSerialized(fn) {
        let release;
        const prev = this.txMutex;
        this.txMutex = new Promise((res) => {
          release = res;
        });
        await prev;
        const backup = structuredClone(this.snapshot);
        try {
          const result = await fn();
          this.schedulePersist();
          return result;
        } catch (err) {
          this.snapshot = backup;
          throw err;
        } finally {
          release();
        }
      }
      // ---------------- USERS, PENDING REGISTRATIONS & AUTH ----------------
      async purgeExpiredPendingRegistrations(nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
        if (this.useMongo) {
          const res = await Models.PendingRegistration.deleteMany({ otpExpiresAt: { $lte: nowIso } });
          return res.deletedCount || 0;
        }
        return this.runSerialized(async () => {
          const before = this.snapshot.pendingRegistrations.length;
          this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter(
            (p) => p.otpExpiresAt > nowIso
          );
          this.snapshot.oauthStates = this.snapshot.oauthStates.filter((s) => s.expiresAt > nowIso);
          this.snapshot.oauthExchangeTickets = this.snapshot.oauthExchangeTickets.filter(
            (t) => t.expiresAt > nowIso
          );
          this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
            (c) => c.expiresAt > nowIso
          );
          return before - this.snapshot.pendingRegistrations.length;
        });
      }
      async createPendingRegistration(params) {
        const email = params.email.toLowerCase().trim();
        const now = (/* @__PURE__ */ new Date()).toISOString();
        await this.purgeExpiredPendingRegistrations(now);
        const doc = {
          id: `preg_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          email,
          name: params.name.trim(),
          passwordHash: params.passwordHash,
          otpHash: params.otpHash,
          otpExpiresAt: params.otpExpiresAt,
          attempts: 0,
          maxAttempts: params.maxAttempts,
          resendAvailableAt: params.resendAvailableAt,
          otpIssuedAt: now,
          createdAt: now,
          updatedAt: now
        };
        if (this.useMongo) {
          const existingUser = await Models.User.findOne({ email }).lean();
          if (existingUser) throw new ConflictError("An account with this email already exists");
          const existingPending = await Models.PendingRegistration.findOne({ email }).lean();
          if (existingPending) {
            throw new PendingRegistrationExistsError({
              email,
              expiresAt: existingPending.otpExpiresAt,
              resendAvailableAt: existingPending.resendAvailableAt
            });
          }
          try {
            const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1e3);
            await Models.PendingRegistration.create({ ...doc, expiresAtDate: retentionExpiresAt });
            return doc;
          } catch (err) {
            if (err?.code === 11e3) {
              const racedPending = await Models.PendingRegistration.findOne({ email }).lean();
              if (racedPending && racedPending.otpExpiresAt > now) {
                throw new PendingRegistrationExistsError({
                  email,
                  expiresAt: racedPending.otpExpiresAt,
                  resendAvailableAt: racedPending.resendAvailableAt
                });
              }
              if (racedPending && racedPending.otpExpiresAt <= now) {
                await Models.PendingRegistration.deleteOne({ id: racedPending.id });
                const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1e3);
                await Models.PendingRegistration.create({ ...doc, expiresAtDate: retentionExpiresAt });
                return doc;
              }
              throw new ConflictError("An account with this email already exists");
            }
            throw err;
          }
        }
        return this.runSerialized(async () => {
          if (this.snapshot.users.some((u) => u.email === email)) {
            throw new ConflictError("An account with this email already exists");
          }
          const existingIdx = this.snapshot.pendingRegistrations.findIndex((p) => p.email === email);
          if (existingIdx !== -1) {
            const existingPending = this.snapshot.pendingRegistrations[existingIdx];
            if (existingPending.otpExpiresAt > now) {
              throw new PendingRegistrationExistsError({
                email,
                expiresAt: existingPending.otpExpiresAt,
                resendAvailableAt: existingPending.resendAvailableAt
              });
            }
            this.snapshot.pendingRegistrations.splice(existingIdx, 1);
          }
          this.snapshot.pendingRegistrations.push(doc);
          return structuredClone(doc);
        });
      }
      async deletePendingRegistrationByEmail(email) {
        const norm = email.toLowerCase().trim();
        if (this.useMongo) {
          await Models.PendingRegistration.deleteOne({ email: norm });
          return;
        }
        await this.runSerialized(async () => {
          this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter((p) => p.email !== norm);
        });
      }
      async findPendingRegistrationByEmail(email) {
        const norm = email.toLowerCase().trim();
        if (this.useMongo) {
          const found2 = await Models.PendingRegistration.findOne({ email: norm }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.pendingRegistrations.find((p) => p.email === norm);
        return found ? structuredClone(found) : null;
      }
      async resendPendingRegistrationOtp(params) {
        const email = params.email.toLowerCase().trim();
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const retentionCutoff = new Date(Date.now() - 24 * 60 * 60 * 1e3).toISOString();
        await this.purgeExpiredPendingRegistrations(retentionCutoff);
        if (this.useMongo) {
          const existingUser = await Models.User.findOne({ email }).lean();
          if (existingUser) {
            throw new ConflictError("An account with this email is already verified");
          }
          const pending = await Models.PendingRegistration.findOne({ email }).lean();
          if (!pending) {
            throw new OtpVerificationError(
              "NotFound",
              404,
              "No active pending registration found for this email. Please register again."
            );
          }
          if (pending.resendAvailableAt > now) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((Date.parse(pending.resendAvailableAt) - Date.now()) / 1e3)
            );
            throw new OtpVerificationError(
              "CooldownActive",
              429,
              `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
              { retryAfterSeconds }
            );
          }
          const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1e3);
          const updated = await Models.PendingRegistration.findOneAndUpdate(
            { id: pending.id, resendAvailableAt: { $lte: now } },
            {
              $set: {
                otpHash: params.newOtpHash,
                otpExpiresAt: params.otpExpiresAt,
                expiresAtDate: retentionExpiresAt,
                attempts: 0,
                resendAvailableAt: params.resendAvailableAt,
                otpIssuedAt: now,
                updatedAt: now
              }
            },
            { new: true }
          ).lean();
          if (!updated) {
            throw new OtpVerificationError(
              "CooldownActive",
              429,
              "Please wait before requesting another verification code.",
              { retryAfterSeconds: this.config.otpResendCooldownSeconds }
            );
          }
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          if (this.snapshot.users.some((u) => u.email === email)) {
            throw new ConflictError("An account with this email is already verified");
          }
          const pending = this.snapshot.pendingRegistrations.find((p) => p.email === email);
          if (!pending) {
            throw new OtpVerificationError(
              "NotFound",
              404,
              "No active pending registration found for this email. Please register again."
            );
          }
          if (pending.resendAvailableAt > now) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((Date.parse(pending.resendAvailableAt) - Date.now()) / 1e3)
            );
            throw new OtpVerificationError(
              "CooldownActive",
              429,
              `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
              { retryAfterSeconds }
            );
          }
          pending.otpHash = params.newOtpHash;
          pending.otpExpiresAt = params.otpExpiresAt;
          pending.attempts = 0;
          pending.resendAvailableAt = params.resendAvailableAt;
          pending.otpIssuedAt = now;
          pending.updatedAt = now;
          return structuredClone(pending);
        });
      }
      async verifyAndPromotePendingRegistration(params) {
        const email = params.email.toLowerCase().trim();
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const buildPromotedDocs = (pending) => {
          const user = {
            id: `usr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            email: pending.email,
            name: pending.name,
            passwordHash: pending.passwordHash,
            emailVerified: true,
            emailVerifiedAt: now,
            createdAt: now,
            updatedAt: now
          };
          const baseSlug = pending.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";
          const workspace = {
            id: `ws_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            name: `${pending.name}'s Workspace`,
            slug: `${baseSlug}-${crypto3.randomBytes(2).toString("hex")}`,
            ownerId: user.id,
            quotas: {
              maxEndpoints: 25,
              maxEventsPerMonth: 1e5,
              maxDeliveriesPerMonth: 5e5,
              maxPayloadBytes: this.config.maxPayloadBytes,
              maxMembers: 25,
              maxConcurrentDeliveries: 20
            },
            createdAt: now,
            updatedAt: now
          };
          const membership = {
            id: `mem_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId: workspace.id,
            userId: user.id,
            role: "Owner",
            createdAt: now,
            updatedAt: now
          };
          return { user, workspace, membership };
        };
        const unwrapOutcome = (outcome2) => {
          if (outcome2.ok) {
            return { user: outcome2.user, workspace: outcome2.workspace, membership: outcome2.membership };
          }
          if (outcome2.kind === "conflict") {
            throw new ConflictError(outcome2.message);
          }
          throw new OtpVerificationError(outcome2.kind, outcome2.statusCode, outcome2.message, {
            remainingAttempts: outcome2.remainingAttempts
          });
        };
        if (this.useMongo) {
          const executeMongoPromote = async (session2) => {
            const userQuery = Models.User.findOne({ email });
            if (session2) userQuery.session(session2);
            const existingUser = await userQuery.lean();
            if (existingUser) {
              return {
                ok: false,
                kind: "conflict",
                statusCode: 409,
                message: "An account with this email already exists"
              };
            }
            const pendingQuery = Models.PendingRegistration.findOne({ email });
            if (session2) pendingQuery.session(session2);
            const pending = await pendingQuery.lean();
            if (!pending) {
              return {
                ok: false,
                kind: "NotFound",
                statusCode: 400,
                message: "Verification code has expired or no pending registration exists. Please register again."
              };
            }
            if (pending.otpExpiresAt <= now) {
              const delQ = Models.PendingRegistration.deleteOne({ id: pending.id });
              if (session2) delQ.session(session2);
              await delQ;
              return {
                ok: false,
                kind: "Expired",
                statusCode: 400,
                message: "Verification code has expired. Please register again."
              };
            }
            if (pending.attempts >= pending.maxAttempts) {
              return {
                ok: false,
                kind: "MaxAttemptsExceeded",
                statusCode: 429,
                message: "Maximum verification attempts exceeded. Please request a new verification code.",
                remainingAttempts: 0
              };
            }
            if (!params.verifyOtp(pending.otpHash)) {
              const updQ = Models.PendingRegistration.findOneAndUpdate(
                { id: pending.id, attempts: { $lt: pending.maxAttempts } },
                { $inc: { attempts: 1 }, $set: { updatedAt: now } },
                { new: true }
              );
              if (session2) updQ.session(session2);
              const updated = await updQ.lean();
              const currentAttempts = updated ? updated.attempts : pending.maxAttempts;
              const remainingAttempts = Math.max(0, pending.maxAttempts - currentAttempts);
              if (currentAttempts >= pending.maxAttempts) {
                return {
                  ok: false,
                  kind: "MaxAttemptsExceeded",
                  statusCode: 429,
                  message: "Maximum verification attempts exceeded. Please request a new verification code.",
                  remainingAttempts: 0
                };
              }
              return {
                ok: false,
                kind: "InvalidOtp",
                statusCode: 400,
                message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
                remainingAttempts
              };
            }
            const consumeQ = Models.PendingRegistration.findOneAndDelete({
              id: pending.id,
              otpHash: pending.otpHash,
              otpExpiresAt: { $gt: now },
              attempts: { $lt: pending.maxAttempts }
            });
            if (session2) consumeQ.session(session2);
            const consumed = await consumeQ.lean();
            if (!consumed) {
              return {
                ok: false,
                kind: "InvalidOtp",
                statusCode: 400,
                message: "Verification code is invalid, expired, or already used."
              };
            }
            const docs = buildPromotedDocs({
              email: pending.email,
              name: pending.name,
              passwordHash: pending.passwordHash
            });
            const defaultRules = this.buildDefaultAlertRules(docs.workspace.id, docs.user.id, now);
            if (session2) {
              await Models.User.create([docs.user], { session: session2 });
              await Models.Workspace.create([docs.workspace], { session: session2 });
              await Models.WorkspaceMembership.create([docs.membership], { session: session2 });
              await Models.AlertRule.insertMany(defaultRules, { session: session2 });
            } else {
              await Models.User.create(docs.user);
              await Models.Workspace.create(docs.workspace);
              await Models.WorkspaceMembership.create(docs.membership);
              await Models.AlertRule.insertMany(defaultRules);
            }
            return { ok: true, ...docs };
          };
          const session = this.mongoReplicaSet ? await mongoose2.startSession() : null;
          try {
            if (session) {
              let outcome3;
              await session.withTransaction(async () => {
                outcome3 = await executeMongoPromote(session);
              });
              return unwrapOutcome(outcome3);
            }
            const outcome2 = await executeMongoPromote(null);
            return unwrapOutcome(outcome2);
          } finally {
            if (session) await session.endSession();
          }
        }
        const outcome = await this.runSerialized(async () => {
          if (this.snapshot.users.some((u) => u.email === email)) {
            return {
              ok: false,
              kind: "conflict",
              statusCode: 409,
              message: "An account with this email already exists"
            };
          }
          const idx = this.snapshot.pendingRegistrations.findIndex((p) => p.email === email);
          if (idx === -1) {
            return {
              ok: false,
              kind: "NotFound",
              statusCode: 400,
              message: "Verification code has expired or no pending registration exists. Please register again."
            };
          }
          const pending = this.snapshot.pendingRegistrations[idx];
          if (pending.otpExpiresAt <= now) {
            this.snapshot.pendingRegistrations.splice(idx, 1);
            return {
              ok: false,
              kind: "Expired",
              statusCode: 400,
              message: "Verification code has expired. Please register again."
            };
          }
          if (pending.attempts >= pending.maxAttempts) {
            return {
              ok: false,
              kind: "MaxAttemptsExceeded",
              statusCode: 429,
              message: "Maximum verification attempts exceeded. Please request a new verification code.",
              remainingAttempts: 0
            };
          }
          if (!params.verifyOtp(pending.otpHash)) {
            pending.attempts += 1;
            pending.updatedAt = now;
            const remainingAttempts = Math.max(0, pending.maxAttempts - pending.attempts);
            if (pending.attempts >= pending.maxAttempts) {
              return {
                ok: false,
                kind: "MaxAttemptsExceeded",
                statusCode: 429,
                message: "Maximum verification attempts exceeded. Please request a new verification code.",
                remainingAttempts: 0
              };
            }
            return {
              ok: false,
              kind: "InvalidOtp",
              statusCode: 400,
              message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
              remainingAttempts
            };
          }
          this.snapshot.pendingRegistrations.splice(idx, 1);
          const docs = buildPromotedDocs(pending);
          this.snapshot.users.push(docs.user);
          this.snapshot.workspaces.push(docs.workspace);
          this.snapshot.memberships.push(docs.membership);
          this.snapshot.alertRules.push(...this.buildDefaultAlertRules(docs.workspace.id, docs.user.id, now));
          return {
            ok: true,
            user: structuredClone(docs.user),
            workspace: structuredClone(docs.workspace),
            membership: structuredClone(docs.membership)
          };
        });
        return unwrapOutcome(outcome);
      }
      async createUser(input) {
        const email = input.email.toLowerCase().trim();
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const doc = {
          ...input,
          email,
          id: `usr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          createdAt: now,
          updatedAt: now
        };
        if (this.useMongo) {
          const existing = await Models.User.findOne({ email }).lean();
          if (existing) throw new ConflictError("An account with this email already exists");
          const created = await Models.User.create(doc);
          return stripMongoFields(created);
        }
        return this.runSerialized(async () => {
          if (this.snapshot.users.some((u) => u.email === email)) {
            throw new ConflictError("An account with this email already exists");
          }
          this.snapshot.users.push(doc);
          return structuredClone(doc);
        });
      }
      async findOrCreateOAuthUser(params) {
        if (!params.emailVerified) {
          throw new OtpVerificationError(
            "InvalidOtp",
            400,
            "Your OAuth provider account must have a verified email address."
          );
        }
        const email = params.email.toLowerCase().trim();
        const providerUserId = params.providerUserId.trim();
        const displayName = params.name.trim() || email.split("@")[0] || "Zenvoket User";
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const buildDefaultWorkspaceAndMembership = (userId, ownerName) => {
          const baseSlug = ownerName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";
          const workspace = {
            id: `ws_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            name: `${ownerName}'s Workspace`,
            slug: `${baseSlug}-${crypto3.randomBytes(2).toString("hex")}`,
            ownerId: userId,
            quotas: {
              maxEndpoints: 25,
              maxEventsPerMonth: 1e5,
              maxDeliveriesPerMonth: 5e5,
              maxPayloadBytes: this.config.maxPayloadBytes,
              maxMembers: 25,
              maxConcurrentDeliveries: 20
            },
            createdAt: now,
            updatedAt: now
          };
          const membership = {
            id: `mem_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId: workspace.id,
            userId,
            role: "Owner",
            createdAt: now,
            updatedAt: now
          };
          return { workspace, membership };
        };
        const mergeOAuthIdentity = (existing) => {
          const list = Array.isArray(existing) ? [...existing] : [];
          if (!list.some((i) => i.provider === params.provider && i.providerUserId === providerUserId)) {
            list.push({ provider: params.provider, providerUserId, linkedAt: now });
          }
          return list;
        };
        if (this.useMongo) {
          const byProvider = await Models.User.findOne({
            oauthProviders: { $elemMatch: { provider: params.provider, providerUserId } }
          }).lean();
          const byEmail = byProvider ? null : await Models.User.findOne({ email }).lean();
          const existingRaw = byProvider || byEmail;
          if (existingRaw) {
            const existing = stripMongoFields(existingRaw);
            if (existing.deletionStatus === "deleting" || this.isUserRevokedOrDeleting(existing.id)) {
              throw new ConflictError("This account is pending deletion and cannot sign in.");
            }
            if (!byProvider && !existing.emailVerified) {
              throw new ConflictError("An unverified account with this email already exists.");
            }
            const updatedProviders = mergeOAuthIdentity(existing.oauthProviders);
            const updatedRaw = await Models.User.findOneAndUpdate(
              { id: existing.id },
              {
                $set: {
                  oauthProviders: updatedProviders,
                  emailVerified: true,
                  emailVerifiedAt: existing.emailVerifiedAt || now,
                  updatedAt: now
                }
              },
              { new: true }
            ).lean();
            await Models.PendingRegistration.deleteMany({ email });
            const user2 = stripMongoFields(updatedRaw || existingRaw);
            let workspaces = await this.listWorkspacesForUser(user2.id);
            if (workspaces.length === 0) {
              const { workspace: workspace2, membership: membership2 } = buildDefaultWorkspaceAndMembership(user2.id, user2.name);
              await Models.Workspace.create(workspace2);
              await Models.WorkspaceMembership.create(membership2);
              await Models.AlertRule.insertMany(this.buildDefaultAlertRules(workspace2.id, user2.id, now));
              workspaces = [{ ...workspace2, role: "Owner" }];
            }
            return { user: user2, workspace: workspaces[0], workspaces, isNewUser: false };
          }
          const user = {
            id: `usr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            email,
            name: displayName,
            passwordHash: `!oauth!${crypto3.randomBytes(32).toString("hex")}`,
            emailVerified: true,
            emailVerifiedAt: now,
            oauthProviders: [{ provider: params.provider, providerUserId, linkedAt: now }],
            deletionStatus: "active",
            deletionStartedAt: null,
            createdAt: now,
            updatedAt: now
          };
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(user.id, displayName);
          const defaultRules = this.buildDefaultAlertRules(workspace.id, user.id, now);
          const session = this.mongoReplicaSet ? await mongoose2.startSession() : null;
          try {
            if (session) {
              await session.withTransaction(async () => {
                await Models.PendingRegistration.deleteMany({ email }, { session });
                await Models.User.create([user], { session });
                await Models.Workspace.create([workspace], { session });
                await Models.WorkspaceMembership.create([membership], { session });
                await Models.AlertRule.insertMany(defaultRules, { session });
              });
            } else {
              await Models.PendingRegistration.deleteMany({ email });
              await Models.User.create(user);
              await Models.Workspace.create(workspace);
              await Models.WorkspaceMembership.create(membership);
              await Models.AlertRule.insertMany(defaultRules);
            }
          } finally {
            if (session) await session.endSession();
          }
          return {
            user,
            workspace,
            workspaces: [{ ...workspace, role: "Owner" }],
            isNewUser: true
          };
        }
        return this.runSerialized(async () => {
          const existing = this.snapshot.users.find(
            (u) => u.oauthProviders?.some((p) => p.provider === params.provider && p.providerUserId === providerUserId)
          ) || this.snapshot.users.find((u) => u.email === email);
          this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter((p) => p.email !== email);
          if (existing) {
            if (existing.deletionStatus === "deleting" || this.isUserRevokedOrDeleting(existing.id)) {
              throw new ConflictError("This account is pending deletion and cannot sign in.");
            }
            const matchedByProvider = existing.oauthProviders?.some(
              (p) => p.provider === params.provider && p.providerUserId === providerUserId
            );
            if (!matchedByProvider && !existing.emailVerified) {
              throw new ConflictError("An unverified account with this email already exists.");
            }
            existing.oauthProviders = mergeOAuthIdentity(existing.oauthProviders);
            existing.emailVerified = true;
            existing.emailVerifiedAt = existing.emailVerifiedAt || now;
            existing.updatedAt = now;
            const memberships = this.snapshot.memberships.filter((m) => m.userId === existing.id);
            const workspaces = memberships.map((m) => {
              const ws = this.snapshot.workspaces.find((w) => w.id === m.workspaceId);
              return ws ? { ...structuredClone(ws), role: m.role } : null;
            }).filter((x) => Boolean(x));
            if (workspaces.length === 0) {
              const { workspace: workspace2, membership: membership2 } = buildDefaultWorkspaceAndMembership(existing.id, existing.name);
              this.snapshot.workspaces.push(workspace2);
              this.snapshot.memberships.push(membership2);
              this.snapshot.alertRules.push(...this.buildDefaultAlertRules(workspace2.id, existing.id, now));
              workspaces.push({ ...structuredClone(workspace2), role: "Owner" });
            }
            return {
              user: structuredClone(existing),
              workspace: workspaces[0],
              workspaces,
              isNewUser: false
            };
          }
          const user = {
            id: `usr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            email,
            name: displayName,
            passwordHash: `!oauth!${crypto3.randomBytes(32).toString("hex")}`,
            emailVerified: true,
            emailVerifiedAt: now,
            oauthProviders: [{ provider: params.provider, providerUserId, linkedAt: now }],
            deletionStatus: "active",
            deletionStartedAt: null,
            createdAt: now,
            updatedAt: now
          };
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(user.id, displayName);
          this.snapshot.users.push(user);
          this.snapshot.workspaces.push(workspace);
          this.snapshot.memberships.push(membership);
          this.snapshot.alertRules.push(...this.buildDefaultAlertRules(workspace.id, user.id, now));
          return {
            user: structuredClone(user),
            workspace: structuredClone(workspace),
            workspaces: [{ ...structuredClone(workspace), role: "Owner" }],
            isNewUser: true
          };
        });
      }
      async findUserByEmail(email) {
        const norm = email.toLowerCase().trim();
        if (this.useMongo) {
          const found2 = await Models.User.findOne({ email: norm }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.users.find((u) => u.email === norm);
        return found ? structuredClone(found) : null;
      }
      async findUserById(userId) {
        if (this.useMongo) {
          const found2 = await Models.User.findOne({ id: userId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.users.find((u) => u.id === userId);
        return found ? structuredClone(found) : null;
      }
      async updateUser(userId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.User.findOneAndUpdate(
            { id: userId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          if (!updated) throw new NotFoundError("User not found");
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          const user = this.snapshot.users.find((u) => u.id === userId);
          if (!user) throw new NotFoundError("User not found");
          Object.assign(user, patch, { updatedAt: now });
          return structuredClone(user);
        });
      }
      async createRefreshToken(doc) {
        const full = { ...doc, createdAt: (/* @__PURE__ */ new Date()).toISOString() };
        if (this.useMongo) {
          await Models.RefreshToken.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
          return full;
        }
        return this.runSerialized(async () => {
          this.snapshot.refreshTokens.push(full);
          return structuredClone(full);
        });
      }
      async findRefreshTokenByHash(tokenHash) {
        if (this.useMongo) {
          const found2 = await Models.RefreshToken.findOne({ tokenHash }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.refreshTokens.find((t) => t.tokenHash === tokenHash);
        return found ? structuredClone(found) : null;
      }
      async rotateRefreshToken(params) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const fullNew = { ...params.newToken, createdAt: now };
        if (this.useMongo) {
          await Models.RefreshToken.updateOne(
            { id: params.oldTokenId },
            { $set: { revokedAt: now, replacedByTokenId: fullNew.id } }
          );
          await Models.RefreshToken.create({ ...fullNew, expiresAtDate: new Date(fullNew.expiresAt) });
          return fullNew;
        }
        return this.runSerialized(async () => {
          const old = this.snapshot.refreshTokens.find((t) => t.id === params.oldTokenId);
          if (old) {
            old.revokedAt = now;
            old.replacedByTokenId = fullNew.id;
          }
          this.snapshot.refreshTokens.push(fullNew);
          return structuredClone(fullNew);
        });
      }
      async revokeRefreshTokenFamily(familyId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Models.RefreshToken.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: now } });
          return;
        }
        await this.runSerialized(async () => {
          for (const tok of this.snapshot.refreshTokens) {
            if (tok.familyId === familyId && !tok.revokedAt) tok.revokedAt = now;
          }
        });
      }
      async revokeAllUserRefreshTokens(userId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Models.RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now } });
          return;
        }
        await this.runSerialized(async () => {
          for (const tok of this.snapshot.refreshTokens) {
            if (tok.userId === userId && !tok.revokedAt) tok.revokedAt = now;
          }
        });
      }
      async listUserActiveSessions(userId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const rows = await Models.RefreshToken.find({
            userId,
            revokedAt: null,
            expiresAt: { $gt: now }
          }).sort({ createdAt: -1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.refreshTokens.filter((t) => t.userId === userId && !t.revokedAt && t.expiresAt > now).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((t) => structuredClone(t));
      }
      async revokeSessionById(userId, sessionId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const res = await Models.RefreshToken.updateOne(
            { id: sessionId, userId, revokedAt: null },
            { $set: { revokedAt: now } }
          );
          return res.modifiedCount > 0;
        }
        return this.runSerialized(async () => {
          const found = this.snapshot.refreshTokens.find(
            (t) => t.id === sessionId && t.userId === userId && !t.revokedAt
          );
          if (!found) return false;
          found.revokedAt = now;
          return true;
        });
      }
      async createOneTimeToken(kind, userId, tokenHash, expiresAt) {
        const doc = {
          id: `tok_${crypto3.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          userId,
          tokenHash,
          expiresAt,
          usedAt: null,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          const Model = kind === "email_verify" ? Models.EmailVerificationToken : Models.PasswordResetToken;
          await Model.create({ ...doc, expiresAtDate: new Date(expiresAt) });
          return doc;
        }
        return this.runSerialized(async () => {
          const arr = kind === "email_verify" ? this.snapshot.emailVerificationTokens : this.snapshot.passwordResetTokens;
          arr.push(doc);
          return structuredClone(doc);
        });
      }
      async consumeOneTimeToken(kind, tokenHash) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const Model = kind === "email_verify" ? Models.EmailVerificationToken : Models.PasswordResetToken;
          const updated = await Model.findOneAndUpdate(
            { tokenHash, usedAt: null, expiresAt: { $gt: now } },
            { $set: { usedAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const arr = kind === "email_verify" ? this.snapshot.emailVerificationTokens : this.snapshot.passwordResetTokens;
          const found = arr.find((t) => t.tokenHash === tokenHash && !t.usedAt && t.expiresAt > now);
          if (!found) return null;
          found.usedAt = now;
          return structuredClone(found);
        });
      }
      async invalidateUnusedOneTimeTokens(kind, userId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const Model = kind === "email_verify" ? Models.EmailVerificationToken : Models.PasswordResetToken;
          await Model.updateMany({ userId, usedAt: null }, { $set: { usedAt: now } });
          return;
        }
        await this.runSerialized(async () => {
          const arr = kind === "email_verify" ? this.snapshot.emailVerificationTokens : this.snapshot.passwordResetTokens;
          for (const tok of arr) {
            if (tok.userId === userId && !tok.usedAt) {
              tok.usedAt = now;
            }
          }
        });
      }
      async deleteOneTimeTokenById(kind, id) {
        if (this.useMongo) {
          const Model = kind === "email_verify" ? Models.EmailVerificationToken : Models.PasswordResetToken;
          await Model.deleteOne({ id });
          return;
        }
        await this.runSerialized(async () => {
          if (kind === "email_verify") {
            this.snapshot.emailVerificationTokens = this.snapshot.emailVerificationTokens.filter(
              (t) => t.id !== id
            );
          } else {
            this.snapshot.passwordResetTokens = this.snapshot.passwordResetTokens.filter(
              (t) => t.id !== id
            );
          }
        });
      }
      // ---------------- OAUTH PERSISTENT STATE & TICKETS ----------------
      async createOAuthState(doc) {
        const full = {
          ...doc,
          id: `ost_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.OAuthState.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
          return full;
        }
        return this.runSerialized(async () => {
          const nowIso = (/* @__PURE__ */ new Date()).toISOString();
          this.snapshot.oauthStates = this.snapshot.oauthStates.filter((s) => s.expiresAt > nowIso);
          this.snapshot.oauthStates.push(full);
          return structuredClone(full);
        });
      }
      async consumeOAuthState(stateHash, provider) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const deleted = await Models.OAuthState.findOneAndDelete({
            stateHash
          }).lean();
          if (!deleted) return null;
          const doc = stripMongoFields(deleted);
          if (doc.provider !== provider || doc.expiresAt <= nowIso) {
            return null;
          }
          return doc;
        }
        return this.runSerialized(async () => {
          const idx = this.snapshot.oauthStates.findIndex((s) => s.stateHash === stateHash);
          if (idx === -1) return null;
          const [found] = this.snapshot.oauthStates.splice(idx, 1);
          if (found.provider !== provider || found.expiresAt <= nowIso) return null;
          return structuredClone(found);
        });
      }
      async createOAuthExchangeTicket(doc) {
        const full = {
          ...doc,
          id: `oxt_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.OAuthExchangeTicket.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
          return full;
        }
        return this.runSerialized(async () => {
          const nowIso = (/* @__PURE__ */ new Date()).toISOString();
          this.snapshot.oauthExchangeTickets = this.snapshot.oauthExchangeTickets.filter(
            (t) => t.expiresAt > nowIso
          );
          this.snapshot.oauthExchangeTickets.push(full);
          return structuredClone(full);
        });
      }
      async consumeOAuthExchangeTicket(ticketHash, expectedPurpose) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const deleted = await Models.OAuthExchangeTicket.findOneAndDelete({
            ticketHash,
            purpose: expectedPurpose,
            expiresAt: { $gt: nowIso }
          }).lean();
          return deleted ? stripMongoFields(deleted) : null;
        }
        return this.runSerialized(async () => {
          const idx = this.snapshot.oauthExchangeTickets.findIndex(
            (t) => t.ticketHash === ticketHash && t.purpose === expectedPurpose
          );
          if (idx === -1) return null;
          const [found] = this.snapshot.oauthExchangeTickets.splice(idx, 1);
          if (found.expiresAt <= nowIso) return null;
          return structuredClone(found);
        });
      }
      // ---------------- ACCOUNT DELETION CHALLENGES ----------------
      async createAccountDeletionEmailOtpChallenge(params) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const doc = {
          id: `adc_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          userId: params.userId,
          kind: "email_otp",
          provider: null,
          secretHash: params.secretHash,
          attempts: 0,
          maxAttempts: params.maxAttempts,
          resendAvailableAt: params.resendAvailableAt,
          expiresAt: params.expiresAt,
          usedAt: null,
          createdAt: nowIso
        };
        if (this.useMongo) {
          const active = await Models.AccountDeletionChallenge.findOne({
            userId: params.userId,
            kind: "email_otp",
            usedAt: null,
            expiresAt: { $gt: nowIso }
          }).sort({ createdAt: -1 }).lean();
          if (active?.resendAvailableAt && active.resendAvailableAt > nowIso) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((Date.parse(active.resendAvailableAt) - nowMs) / 1e3)
            );
            throw new OtpVerificationError(
              "CooldownActive",
              429,
              `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"} before requesting another code.`,
              { retryAfterSeconds }
            );
          }
          await Models.AccountDeletionChallenge.deleteMany({
            userId: params.userId,
            kind: "email_otp",
            usedAt: null
          });
          await Models.AccountDeletionChallenge.create({
            ...doc,
            expiresAtDate: new Date(params.expiresAt)
          });
          return doc;
        }
        return this.runSerialized(async () => {
          const active = this.snapshot.accountDeletionChallenges.filter(
            (c) => c.userId === params.userId && c.kind === "email_otp" && !c.usedAt && c.expiresAt > nowIso
          ).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          if (active?.resendAvailableAt && active.resendAvailableAt > nowIso) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((Date.parse(active.resendAvailableAt) - nowMs) / 1e3)
            );
            throw new OtpVerificationError(
              "CooldownActive",
              429,
              `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"} before requesting another code.`,
              { retryAfterSeconds }
            );
          }
          this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
            (c) => !(c.userId === params.userId && c.kind === "email_otp" && !c.usedAt)
          );
          this.snapshot.accountDeletionChallenges.push(doc);
          return structuredClone(doc);
        });
      }
      async createAccountDeletionOAuthReauthChallenge(params) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const doc = {
          id: `adc_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          userId: params.userId,
          kind: "oauth_reauth",
          provider: params.provider,
          secretHash: params.secretHash,
          attempts: 0,
          maxAttempts: 1,
          resendAvailableAt: null,
          expiresAt: params.expiresAt,
          usedAt: null,
          createdAt: nowIso
        };
        if (this.useMongo) {
          await Models.AccountDeletionChallenge.deleteMany({
            userId: params.userId,
            kind: "oauth_reauth",
            usedAt: null
          });
          await Models.AccountDeletionChallenge.create({
            ...doc,
            expiresAtDate: new Date(params.expiresAt)
          });
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
            (c) => !(c.userId === params.userId && c.kind === "oauth_reauth" && !c.usedAt)
          );
          this.snapshot.accountDeletionChallenges.push(doc);
          return structuredClone(doc);
        });
      }
      async deleteAccountDeletionChallengeById(id) {
        if (this.useMongo) {
          await Models.AccountDeletionChallenge.deleteOne({ id });
          return;
        }
        await this.runSerialized(async () => {
          this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
            (c) => c.id !== id
          );
        });
      }
      async verifyAccountDeletionEmailOtpChallenge(params) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const challenge = await Models.AccountDeletionChallenge.findOne({
            userId: params.userId,
            kind: "email_otp",
            usedAt: null
          }).sort({ createdAt: -1 }).lean();
          if (!challenge) {
            throw new OtpVerificationError(
              "NotFound",
              401,
              "No active account deletion verification code found. Request a new code."
            );
          }
          if (challenge.expiresAt <= nowIso) {
            throw new OtpVerificationError(
              "Expired",
              401,
              "Verification code has expired. Please request a new code."
            );
          }
          if (challenge.attempts >= challenge.maxAttempts) {
            throw new OtpVerificationError(
              "MaxAttemptsExceeded",
              429,
              "Maximum verification attempts exceeded. Please request a new code.",
              { remainingAttempts: 0 }
            );
          }
          if (!params.verifySecret(challenge.secretHash)) {
            const updated = await Models.AccountDeletionChallenge.findOneAndUpdate(
              { id: challenge.id, attempts: { $lt: challenge.maxAttempts }, usedAt: null },
              { $inc: { attempts: 1 } },
              { new: true }
            ).lean();
            const attempts = updated ? updated.attempts : challenge.maxAttempts;
            const remainingAttempts = Math.max(0, challenge.maxAttempts - attempts);
            if (attempts >= challenge.maxAttempts) {
              throw new OtpVerificationError(
                "MaxAttemptsExceeded",
                429,
                "Maximum verification attempts exceeded. Please request a new code.",
                { remainingAttempts: 0 }
              );
            }
            throw new OtpVerificationError(
              "InvalidOtp",
              401,
              `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
              { remainingAttempts }
            );
          }
          return stripMongoFields(challenge);
        }
        const outcome = await this.runSerialized(async () => {
          const challenge = this.snapshot.accountDeletionChallenges.filter((c) => c.userId === params.userId && c.kind === "email_otp" && !c.usedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          if (!challenge) {
            return {
              ok: false,
              error: new OtpVerificationError(
                "NotFound",
                401,
                "No active account deletion verification code found. Request a new code."
              )
            };
          }
          if (challenge.expiresAt <= nowIso) {
            return {
              ok: false,
              error: new OtpVerificationError(
                "Expired",
                401,
                "Verification code has expired. Please request a new code."
              )
            };
          }
          if (challenge.attempts >= challenge.maxAttempts) {
            return {
              ok: false,
              error: new OtpVerificationError(
                "MaxAttemptsExceeded",
                429,
                "Maximum verification attempts exceeded. Please request a new code.",
                { remainingAttempts: 0 }
              )
            };
          }
          if (!params.verifySecret(challenge.secretHash)) {
            challenge.attempts += 1;
            const remainingAttempts = Math.max(0, challenge.maxAttempts - challenge.attempts);
            if (challenge.attempts >= challenge.maxAttempts) {
              return {
                ok: false,
                error: new OtpVerificationError(
                  "MaxAttemptsExceeded",
                  429,
                  "Maximum verification attempts exceeded. Please request a new code.",
                  { remainingAttempts: 0 }
                )
              };
            }
            return {
              ok: false,
              error: new OtpVerificationError(
                "InvalidOtp",
                401,
                `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
                { remainingAttempts }
              )
            };
          }
          return { ok: true, challenge: structuredClone(challenge) };
        });
        if (!outcome.ok) {
          throw outcome.error;
        }
        return outcome.challenge;
      }
      async findValidAccountDeletionOAuthReauthChallenge(params) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const found2 = await Models.AccountDeletionChallenge.findOne({
            userId: params.userId,
            kind: "oauth_reauth",
            secretHash: params.secretHash,
            usedAt: null,
            expiresAt: { $gt: nowIso }
          }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.accountDeletionChallenges.find(
          (c) => c.userId === params.userId && c.kind === "oauth_reauth" && c.secretHash === params.secretHash && !c.usedAt && c.expiresAt > nowIso
        );
        return found ? structuredClone(found) : null;
      }
      async consumeAccountDeletionChallengeById(challengeId, userId) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.AccountDeletionChallenge.findOneAndUpdate(
            {
              id: challengeId,
              userId,
              usedAt: null,
              expiresAt: { $gt: nowIso }
            },
            { $set: { usedAt: nowIso } },
            { new: true }
          ).lean();
          return Boolean(updated);
        }
        return this.runSerialized(async () => {
          const found = this.snapshot.accountDeletionChallenges.find(
            (c) => c.id === challengeId && c.userId === userId && !c.usedAt && c.expiresAt > nowIso
          );
          if (!found) return false;
          found.usedAt = nowIso;
          return true;
        });
      }
      // ---------------- WORKSPACES & RBAC ----------------
      async createWorkspaceWithOwner(params) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const workspace = {
          id: `ws_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          name: params.name.trim(),
          slug: params.slug.toLowerCase().trim(),
          ownerId: params.ownerId,
          dlqRetentionDays: 30,
          quotas: {
            maxEndpoints: 25,
            maxEventsPerMonth: 1e5,
            maxDeliveriesPerMonth: 5e5,
            maxPayloadBytes: this.config.maxPayloadBytes,
            maxMembers: 25,
            maxConcurrentDeliveries: 20
          },
          createdAt: now,
          updatedAt: now
        };
        const membership = {
          id: `mem_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          workspaceId: workspace.id,
          userId: params.ownerId,
          role: "Owner",
          createdAt: now,
          updatedAt: now
        };
        if (this.useMongo) {
          const existing = await Models.Workspace.findOne({ slug: workspace.slug }).lean();
          if (existing) throw new ConflictError("Workspace slug already exists");
          await Models.Workspace.create(workspace);
          await Models.WorkspaceMembership.create(membership);
          await this.seedDefaultAlertRules(workspace.id, params.ownerId);
          return { workspace, membership };
        }
        return this.runSerialized(async () => {
          if (this.snapshot.workspaces.some((w) => w.slug === workspace.slug)) {
            throw new ConflictError("Workspace slug already exists");
          }
          this.snapshot.workspaces.push(workspace);
          this.snapshot.memberships.push(membership);
          const defaults = this.buildDefaultAlertRules(workspace.id, params.ownerId, now);
          this.snapshot.alertRules.push(...defaults);
          return { workspace: structuredClone(workspace), membership: structuredClone(membership) };
        });
      }
      async listWorkspacesForUser(userId) {
        if (this.useMongo) {
          const memberships2 = await Models.WorkspaceMembership.find({ userId }).lean();
          const wsIds = memberships2.map((m) => m.workspaceId);
          const workspaces = await Models.Workspace.find({ id: { $in: wsIds } }).lean();
          const roleMap = new Map(memberships2.map((m) => [m.workspaceId, m.role]));
          return workspaces.map((w) => ({
            ...stripMongoFields(w),
            role: roleMap.get(w.id)
          }));
        }
        const memberships = this.snapshot.memberships.filter((m) => m.userId === userId);
        return memberships.map((m) => {
          const ws = this.snapshot.workspaces.find((w) => w.id === m.workspaceId);
          if (!ws) return null;
          return { ...structuredClone(ws), role: m.role };
        }).filter((x) => Boolean(x));
      }
      async getWorkspaceMembership(workspaceId, userId) {
        if (this.useMongo) {
          const found2 = await Models.WorkspaceMembership.findOne({ workspaceId, userId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.memberships.find((m) => m.workspaceId === workspaceId && m.userId === userId);
        return found ? structuredClone(found) : null;
      }
      async getWorkspaceById(workspaceId) {
        if (this.useMongo) {
          const found2 = await Models.Workspace.findOne({ id: workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.workspaces.find((w) => w.id === workspaceId);
        return found ? structuredClone(found) : null;
      }
      async updateWorkspace(workspaceId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.Workspace.findOneAndUpdate(
            { id: workspaceId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          if (!updated) throw new NotFoundError("Workspace not found");
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
          if (!ws) throw new NotFoundError("Workspace not found");
          if (patch.name) ws.name = patch.name.trim();
          if (patch.dlqRetentionDays !== void 0) ws.dlqRetentionDays = patch.dlqRetentionDays;
          if (patch.quotas) ws.quotas = { ...ws.quotas, ...patch.quotas };
          ws.updatedAt = now;
          return structuredClone(ws);
        });
      }
      async deleteWorkspace(workspaceId) {
        if (this.useMongo) {
          await Promise.all([
            Models.Workspace.deleteOne({ id: workspaceId }),
            Models.WorkspaceMembership.deleteMany({ workspaceId }),
            Models.WorkspaceInvitation.deleteMany({ workspaceId }),
            Models.ApiKey.deleteMany({ workspaceId }),
            Models.Endpoint.deleteMany({ workspaceId }),
            Models.Event.deleteMany({ workspaceId }),
            Models.Delivery.deleteMany({ workspaceId }),
            Models.DeliveryAttempt.deleteMany({ workspaceId }),
            Models.DeliveryJob.deleteMany({ workspaceId }),
            Models.OutboxRecord.deleteMany({ workspaceId }),
            Models.AuditLog.deleteMany({ workspaceId }),
            Models.TestReceiverConfig.deleteMany({ workspaceId }),
            Models.TestReceiverCapture.deleteMany({ workspaceId }),
            Models.AlertRule.deleteMany({ workspaceId }),
            Models.Notification.deleteMany({ workspaceId }),
            Models.NotificationPreference.deleteMany({ workspaceId }),
            Models.AlertDedupe.deleteMany({ workspaceId })
          ]);
          return;
        }
        await this.runSerialized(async () => {
          this.snapshot.workspaces = this.snapshot.workspaces.filter((w) => w.id !== workspaceId);
          this.snapshot.memberships = this.snapshot.memberships.filter((m) => m.workspaceId !== workspaceId);
          this.snapshot.invitations = this.snapshot.invitations.filter((i) => i.workspaceId !== workspaceId);
          this.snapshot.apiKeys = this.snapshot.apiKeys.filter((k) => k.workspaceId !== workspaceId);
          this.snapshot.endpoints = this.snapshot.endpoints.filter((e) => e.workspaceId !== workspaceId);
          this.snapshot.events = this.snapshot.events.filter((e) => e.workspaceId !== workspaceId);
          this.snapshot.deliveries = this.snapshot.deliveries.filter((d) => d.workspaceId !== workspaceId);
          this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
            (a) => a.workspaceId !== workspaceId
          );
          this.snapshot.deliveryJobs = this.snapshot.deliveryJobs.filter((j) => j.workspaceId !== workspaceId);
          this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter((o) => o.workspaceId !== workspaceId);
          this.snapshot.auditLogs = this.snapshot.auditLogs.filter((l) => l.workspaceId !== workspaceId);
          this.snapshot.testReceiverConfigs = this.snapshot.testReceiverConfigs.filter(
            (c) => c.workspaceId !== workspaceId
          );
          this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.filter(
            (c) => c.workspaceId !== workspaceId
          );
          this.snapshot.alertRules = this.snapshot.alertRules.filter((r) => r.workspaceId !== workspaceId);
          this.snapshot.notifications = this.snapshot.notifications.filter(
            (n) => n.workspaceId !== workspaceId
          );
          this.snapshot.notificationPreferences = this.snapshot.notificationPreferences.filter(
            (p) => p.workspaceId !== workspaceId
          );
          this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter(
            (d) => d.workspaceId !== workspaceId
          );
        });
      }
      async listWorkspaceMembers(workspaceId) {
        if (this.useMongo) {
          const memberships = await Models.WorkspaceMembership.find({ workspaceId }).lean();
          const userIds = memberships.map((m) => m.userId);
          const users = await Models.User.find({ id: { $in: userIds } }).lean();
          const userMap = new Map(users.map((u) => [u.id, u]));
          return memberships.map((m) => {
            const u = userMap.get(m.userId);
            if (!u) return null;
            return {
              ...stripMongoFields(m),
              user: { id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified }
            };
          }).filter(
            (x) => Boolean(x)
          );
        }
        return this.snapshot.memberships.filter((m) => m.workspaceId === workspaceId).map((m) => {
          const u = this.snapshot.users.find((usr) => usr.id === m.userId);
          if (!u) return null;
          return {
            ...structuredClone(m),
            user: { id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified }
          };
        }).filter(
          (x) => Boolean(x)
        );
      }
      async createInvitation(input) {
        const doc = {
          ...input,
          email: input.email.toLowerCase().trim(),
          id: `inv_${crypto3.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          status: "pending",
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.WorkspaceInvitation.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.invitations.push(doc);
          return structuredClone(doc);
        });
      }
      async listWorkspaceInvitations(workspaceId) {
        if (this.useMongo) {
          const rows = await Models.WorkspaceInvitation.find({ workspaceId }).sort({ createdAt: -1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.invitations.filter((i) => i.workspaceId === workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => structuredClone(i));
      }
      async acceptInvitation(tokenHash, userId, userEmail) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const inv = await Models.WorkspaceInvitation.findOne({
            tokenHash,
            status: "pending",
            expiresAt: { $gt: now }
          }).lean();
          if (!inv) throw new NotFoundError("Invitation is invalid or expired");
          if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
            throw new ConflictError("Invitation email does not match your account email");
          }
          const existing = await Models.WorkspaceMembership.findOne({
            workspaceId: inv.workspaceId,
            userId
          }).lean();
          if (existing) throw new ConflictError("User is already a member of this workspace");
          const mem = {
            id: `mem_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId: inv.workspaceId,
            userId,
            role: inv.role,
            createdAt: now,
            updatedAt: now
          };
          await Models.WorkspaceMembership.create(mem);
          await Models.WorkspaceInvitation.updateOne({ id: inv.id }, { $set: { status: "accepted" } });
          return {
            invitation: { ...stripMongoFields(inv), status: "accepted" },
            membership: mem
          };
        }
        return this.runSerialized(async () => {
          const inv = this.snapshot.invitations.find(
            (i) => i.tokenHash === tokenHash && i.status === "pending" && i.expiresAt > now
          );
          if (!inv) throw new NotFoundError("Invitation is invalid or expired");
          if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
            throw new ConflictError("Invitation email does not match your account email");
          }
          if (this.snapshot.memberships.some((m) => m.workspaceId === inv.workspaceId && m.userId === userId)) {
            throw new ConflictError("User is already a member of this workspace");
          }
          const mem = {
            id: `mem_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId: inv.workspaceId,
            userId,
            role: inv.role,
            createdAt: now,
            updatedAt: now
          };
          inv.status = "accepted";
          this.snapshot.memberships.push(mem);
          return { invitation: structuredClone(inv), membership: structuredClone(mem) };
        });
      }
      async updateMemberRole(workspaceId, targetUserId, role) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.WorkspaceMembership.findOneAndUpdate(
            { workspaceId, userId: targetUserId },
            { $set: { role, updatedAt: now } },
            { new: true }
          ).lean();
          if (!updated) throw new NotFoundError("Member not found");
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          const mem = this.snapshot.memberships.find(
            (m) => m.workspaceId === workspaceId && m.userId === targetUserId
          );
          if (!mem) throw new NotFoundError("Member not found");
          mem.role = role;
          mem.updatedAt = now;
          return structuredClone(mem);
        });
      }
      async removeMember(workspaceId, targetUserId) {
        if (this.useMongo) {
          const res = await Models.WorkspaceMembership.deleteOne({ workspaceId, userId: targetUserId });
          if (res.deletedCount === 0) throw new NotFoundError("Member not found");
          return;
        }
        await this.runSerialized(async () => {
          const before = this.snapshot.memberships.length;
          this.snapshot.memberships = this.snapshot.memberships.filter(
            (m) => !(m.workspaceId === workspaceId && m.userId === targetUserId)
          );
          if (this.snapshot.memberships.length === before) throw new NotFoundError("Member not found");
        });
      }
      async transferOwnership(workspaceId, currentOwnerId, newOwnerId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const target = await Models.WorkspaceMembership.findOne({ workspaceId, userId: newOwnerId }).lean();
          if (!target) throw new NotFoundError("Target user is not a member of this workspace");
          await Promise.all([
            Models.Workspace.updateOne({ id: workspaceId }, { $set: { ownerId: newOwnerId, updatedAt: now } }),
            Models.WorkspaceMembership.updateOne(
              { workspaceId, userId: newOwnerId },
              { $set: { role: "Owner", updatedAt: now } }
            ),
            Models.WorkspaceMembership.updateOne(
              { workspaceId, userId: currentOwnerId },
              { $set: { role: "Admin", updatedAt: now } }
            )
          ]);
          return;
        }
        await this.runSerialized(async () => {
          const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
          const target = this.snapshot.memberships.find(
            (m) => m.workspaceId === workspaceId && m.userId === newOwnerId
          );
          const curr = this.snapshot.memberships.find(
            (m) => m.workspaceId === workspaceId && m.userId === currentOwnerId
          );
          if (!ws || !target || !curr) throw new NotFoundError("Ownership transfer target not found");
          ws.ownerId = newOwnerId;
          ws.updatedAt = now;
          target.role = "Owner";
          target.updatedAt = now;
          curr.role = "Admin";
          curr.updatedAt = now;
        });
      }
      // ---------------- API KEYS ----------------
      async createApiKey(input) {
        const doc = {
          ...input,
          id: `key_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          revokedAt: null,
          lastUsedAt: null,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.ApiKey.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.apiKeys.push(doc);
          return structuredClone(doc);
        });
      }
      async listApiKeys(workspaceId) {
        if (this.useMongo) {
          const rows = await Models.ApiKey.find({ workspaceId }).sort({ createdAt: -1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.apiKeys.filter((k) => k.workspaceId === workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((k) => structuredClone(k));
      }
      async findApiKeyByHash(keyHash) {
        if (this.useMongo) {
          const found2 = await Models.ApiKey.findOne({ keyHash }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.apiKeys.find((k) => k.keyHash === keyHash);
        return found ? structuredClone(found) : null;
      }
      async findApiKeyById(workspaceId, keyId) {
        if (this.useMongo) {
          const found2 = await Models.ApiKey.findOne({ id: keyId, workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.apiKeys.find((k) => k.id === keyId && k.workspaceId === workspaceId);
        return found ? structuredClone(found) : null;
      }
      async touchApiKeyLastUsed(keyId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Models.ApiKey.updateOne({ id: keyId }, { $set: { lastUsedAt: now } });
          return;
        }
        const found = this.snapshot.apiKeys.find((k) => k.id === keyId);
        if (found) {
          found.lastUsedAt = now;
          this.schedulePersist();
        }
      }
      async revokeApiKey(workspaceId, keyId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.ApiKey.findOneAndUpdate(
            { id: keyId, workspaceId, revokedAt: null },
            { $set: { revokedAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const found = this.snapshot.apiKeys.find(
            (k) => k.id === keyId && k.workspaceId === workspaceId && !k.revokedAt
          );
          if (!found) return null;
          found.revokedAt = now;
          return structuredClone(found);
        });
      }
      // ---------------- ENDPOINTS ----------------
      async countEndpoints(workspaceId) {
        if (this.useMongo) {
          return Models.Endpoint.countDocuments({ workspaceId });
        }
        return this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId).length;
      }
      async createEndpoint(input) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const doc = {
          ...input,
          id: `ep_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          circuitBreaker: { state: "closed", consecutiveFailures: 0, openedAt: null, nextAttemptAt: null },
          createdAt: now,
          updatedAt: now
        };
        if (this.useMongo) {
          await Models.Endpoint.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.endpoints.push(doc);
          return structuredClone(doc);
        });
      }
      async listEndpoints(workspaceId) {
        if (this.useMongo) {
          const rows = await Models.Endpoint.find({ workspaceId }).sort({ createdAt: -1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((e) => structuredClone(e));
      }
      async findEndpointById(workspaceId, endpointId) {
        if (this.useMongo) {
          const found2 = await Models.Endpoint.findOne({ id: endpointId, workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.endpoints.find((e) => e.id === endpointId && e.workspaceId === workspaceId);
        return found ? structuredClone(found) : null;
      }
      async updateEndpoint(workspaceId, endpointId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.Endpoint.findOneAndUpdate(
            { id: endpointId, workspaceId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          if (!updated) throw new NotFoundError("Endpoint not found");
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          const ep = this.snapshot.endpoints.find((e) => e.id === endpointId && e.workspaceId === workspaceId);
          if (!ep) throw new NotFoundError("Endpoint not found");
          Object.assign(ep, patch, { updatedAt: now });
          return structuredClone(ep);
        });
      }
      async findEndpointByLocalAgentTokenHash(tokenHash) {
        if (this.useMongo) {
          const found2 = await Models.Endpoint.findOne({
            localAgentTokenHash: tokenHash,
            deliveryMode: "local_agent"
          }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.endpoints.find(
          (e) => e.localAgentTokenHash === tokenHash && e.deliveryMode === "local_agent"
        );
        return found ? structuredClone(found) : null;
      }
      async claimNextLocalAgentDeliveries(endpointId, workspaceId, limit = 5) {
        const nowMs = Date.now();
        const now = new Date(nowMs).toISOString();
        const leaseExpiresAt = new Date(nowMs + this.config.localAgentLeaseMs).toISOString();
        const maxItems = Math.min(Math.max(limit, 1), 20);
        if (this.useMongo) {
          const claimed = [];
          for (let i = 0; i < maxItems; i++) {
            const leaseToken = crypto3.randomBytes(12).toString("hex");
            const leaseOwner = `local-agent:${leaseToken}`;
            const doc = await Models.Delivery.findOneAndUpdate(
              {
                workspaceId,
                endpointId,
                $or: [
                  { status: "queued" },
                  { status: "retrying", nextAttemptAt: { $lte: now } },
                  {
                    status: "processing",
                    leaseOwner: { $regex: /^local-agent/ },
                    leaseExpiresAt: { $lt: now }
                  }
                ]
              },
              {
                $set: {
                  status: "processing",
                  lastAttemptAt: now,
                  leaseOwner,
                  leaseToken,
                  leaseExpiresAt,
                  updatedAt: now
                },
                $inc: { attemptCount: 1 }
              },
              { sort: { createdAt: 1 }, new: true }
            ).lean();
            if (!doc) break;
            const cleanDoc = stripMongoFields(doc);
            await this.cancelDeliveryJobsForDelivery(cleanDoc.id).catch(() => void 0);
            claimed.push(cleanDoc);
          }
          return claimed;
        }
        return this.runSerialized(async () => {
          const candidates = this.snapshot.deliveries.filter(
            (d) => d.workspaceId === workspaceId && d.endpointId === endpointId && (d.status === "queued" || d.status === "retrying" && (!d.nextAttemptAt || d.nextAttemptAt <= now) || d.status === "processing" && Boolean(d.leaseOwner?.startsWith("local-agent")) && Boolean(d.leaseExpiresAt && d.leaseExpiresAt < now))
          ).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, maxItems);
          for (const del of candidates) {
            const leaseToken = crypto3.randomBytes(12).toString("hex");
            del.status = "processing";
            del.attemptCount += 1;
            del.lastAttemptAt = now;
            del.leaseOwner = `local-agent:${leaseToken}`;
            del.leaseToken = leaseToken;
            del.leaseExpiresAt = leaseExpiresAt;
            del.updatedAt = now;
            for (const job of this.snapshot.deliveryJobs) {
              if (job.deliveryId === del.id && (job.status === "pending" || job.status === "processing")) {
                job.status = "cancelled";
                job.completedAt = now;
                job.leaseExpiresAt = null;
                job.lastError = "Claimed by local agent";
                job.updatedAt = now;
              }
            }
          }
          return structuredClone(candidates);
        });
      }
      async completeLocalAgentDeliveryUpdate(workspaceId, endpointId, deliveryId, patch, fencing) {
        const now = fencing?.nowIso || (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const filter = {
            id: deliveryId,
            workspaceId,
            endpointId,
            status: "processing",
            leaseOwner: { $regex: /^local-agent/ },
            leaseExpiresAt: { $gte: now }
          };
          if (typeof fencing?.attemptNumber === "number") {
            filter.attemptCount = fencing.attemptNumber;
          }
          if (fencing?.leaseToken) {
            filter.leaseToken = fencing.leaseToken;
          }
          const updated = await Models.Delivery.findOneAndUpdate(
            filter,
            {
              $set: {
                ...patch,
                leaseOwner: null,
                leaseToken: null,
                leaseExpiresAt: null,
                updatedAt: now
              }
            },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const del = this.snapshot.deliveries.find(
            (d) => d.id === deliveryId && d.workspaceId === workspaceId && d.endpointId === endpointId && d.status === "processing" && Boolean(d.leaseOwner?.startsWith("local-agent")) && (!d.leaseExpiresAt || d.leaseExpiresAt >= now) && (typeof fencing?.attemptNumber !== "number" || d.attemptCount === fencing.attemptNumber) && (!fencing?.leaseToken || d.leaseToken === fencing.leaseToken)
          );
          if (!del) return null;
          Object.assign(del, patch, {
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            updatedAt: now
          });
          return structuredClone(del);
        });
      }
      async completeLocalAgentAckAtomic(params) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const attemptDoc = {
          ...params.attemptInput,
          id: `att_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          createdAt: now
        };
        if (this.useMongo) {
          const runTx = async (session) => {
            const filter = {
              id: params.deliveryId,
              workspaceId: params.workspaceId,
              endpointId: params.endpointId,
              status: "processing",
              attemptCount: params.expectedAttemptNumber,
              leaseOwner: { $regex: /^local-agent/ },
              leaseExpiresAt: { $gte: now }
            };
            if (params.expectedLeaseToken) {
              filter.leaseToken = params.expectedLeaseToken;
            }
            const delQ = Models.Delivery.findOneAndUpdate(
              filter,
              {
                $set: {
                  ...params.deliveryPatch,
                  leaseOwner: null,
                  leaseToken: null,
                  leaseExpiresAt: null,
                  updatedAt: now
                }
              },
              { new: true }
            );
            if (session) delQ.session(session);
            const updatedDel = await delQ.lean();
            if (!updatedDel) {
              return { ok: false, reason: "Local agent lease lost, expired, or stale attemptNumber" };
            }
            if (session) {
              await Models.DeliveryAttempt.create([attemptDoc], { session });
            } else {
              await Models.DeliveryAttempt.create(attemptDoc);
            }
            const epQ = Models.Endpoint.findOneAndUpdate(
              { id: params.endpointId, workspaceId: params.workspaceId },
              { $set: { ...params.endpointPatch, updatedAt: now } },
              { new: true }
            );
            if (session) epQ.session(session);
            const updatedEp = await epQ.lean();
            if (!updatedEp) {
              return { ok: false, reason: "Endpoint not found" };
            }
            return {
              ok: true,
              delivery: stripMongoFields(updatedDel),
              attempt: attemptDoc,
              endpoint: stripMongoFields(updatedEp)
            };
          };
          if (this.mongoReplicaSet) {
            const session = await mongoose2.startSession();
            try {
              let outcome;
              await session.withTransaction(async () => {
                outcome = await runTx(session);
                if (!outcome.ok) {
                  throw new ConflictError(outcome.reason);
                }
              });
              return outcome;
            } catch (err) {
              if (err instanceof ConflictError) {
                return { ok: false, reason: err.message };
              }
              if (err?.code === 11e3) {
                return { ok: false, reason: "Duplicate delivery attempt rejected" };
              }
              throw err;
            } finally {
              await session.endSession();
            }
          }
          try {
            return await runTx(null);
          } catch (err) {
            if (err?.code === 11e3) {
              return { ok: false, reason: "Duplicate delivery attempt rejected" };
            }
            throw err;
          }
        }
        return this.runSerialized(async () => {
          const del = this.snapshot.deliveries.find(
            (d) => d.id === params.deliveryId && d.workspaceId === params.workspaceId && d.endpointId === params.endpointId && d.status === "processing" && d.attemptCount === params.expectedAttemptNumber && Boolean(d.leaseOwner?.startsWith("local-agent")) && (!d.leaseExpiresAt || d.leaseExpiresAt >= now) && (!params.expectedLeaseToken || d.leaseToken === params.expectedLeaseToken)
          );
          if (!del) {
            return { ok: false, reason: "Local agent lease lost, expired, or stale attemptNumber" };
          }
          const dup = this.snapshot.deliveryAttempts.some(
            (a) => a.deliveryId === params.deliveryId && a.attemptNumber === params.attemptInput.attemptNumber
          );
          if (dup) {
            return { ok: false, reason: "Duplicate delivery attempt rejected" };
          }
          const ep = this.snapshot.endpoints.find(
            (e) => e.id === params.endpointId && e.workspaceId === params.workspaceId
          );
          if (!ep) {
            return { ok: false, reason: "Endpoint not found" };
          }
          Object.assign(del, params.deliveryPatch, {
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            updatedAt: now
          });
          this.snapshot.deliveryAttempts.push(attemptDoc);
          Object.assign(ep, params.endpointPatch, { updatedAt: now });
          return {
            ok: true,
            delivery: structuredClone(del),
            attempt: structuredClone(attemptDoc),
            endpoint: structuredClone(ep)
          };
        });
      }
      async findExpiredLocalAgentProcessingDeliveries(nowIso = (/* @__PURE__ */ new Date()).toISOString(), endpointId) {
        if (this.useMongo) {
          const filter = {
            status: "processing",
            leaseOwner: { $regex: /^local-agent/ },
            leaseExpiresAt: { $lt: nowIso }
          };
          if (endpointId) filter.endpointId = endpointId;
          const rows = await Models.Delivery.find(filter).limit(50).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.deliveries.filter(
          (d) => d.status === "processing" && Boolean(d.leaseOwner?.startsWith("local-agent")) && Boolean(d.leaseExpiresAt && d.leaseExpiresAt < nowIso) && (!endpointId || d.endpointId === endpointId)
        ).slice(0, 50).map((d) => structuredClone(d));
      }
      async recoverExpiredLocalAgentDelivery(delivery, reason = "Local development agent lease expired before acknowledgment") {
        const nowDate = /* @__PURE__ */ new Date();
        const now = nowDate.toISOString();
        const canRetry = delivery.attemptCount < delivery.maxAttempts;
        const nextPatch = canRetry ? {
          status: "retrying",
          nextAttemptAt: now,
          lastError: reason,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null
        } : {
          status: "dlq",
          completedAt: now,
          nextAttemptAt: null,
          lastError: reason,
          dlqReason: reason,
          dlqEnteredAt: now,
          dlqRecoveryStatus: (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === "replaying" ? "re_failed" : "in_dlq",
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null
        };
        let recovered = null;
        if (this.useMongo) {
          const filter = {
            id: delivery.id,
            status: "processing",
            leaseOwner: { $regex: /^local-agent/ },
            leaseExpiresAt: { $lt: now }
          };
          if (delivery.leaseToken) {
            filter.leaseToken = delivery.leaseToken;
          }
          const updateOp = {
            $set: { ...nextPatch, updatedAt: now }
          };
          if (canRetry) {
            updateOp.$inc = { jobGeneration: 1 };
          }
          const updated = await Models.Delivery.findOneAndUpdate(filter, updateOp, {
            new: true
          }).lean();
          recovered = updated ? stripMongoFields(updated) : null;
        } else {
          recovered = await this.runSerialized(async () => {
            const target = this.snapshot.deliveries.find(
              (d) => d.id === delivery.id && d.status === "processing" && Boolean(d.leaseOwner?.startsWith("local-agent")) && Boolean(d.leaseExpiresAt && d.leaseExpiresAt < now) && (!delivery.leaseToken || d.leaseToken === delivery.leaseToken)
            );
            if (!target) return null;
            if (canRetry) {
              target.jobGeneration = (target.jobGeneration ?? 0) + 1;
            }
            Object.assign(target, nextPatch, { updatedAt: now });
            return structuredClone(target);
          });
        }
        if (recovered && canRetry) {
          await this.cancelDeliveryJobsForDelivery(recovered.id).catch(() => void 0);
          await this.enqueueDeliveryJobIdempotent({
            deliveryId: recovered.id,
            workspaceId: recovered.workspaceId,
            eventId: recovered.eventId,
            endpointId: recovered.endpointId,
            maxAttempts: recovered.maxAttempts,
            generation: recovered.jobGeneration ?? 0,
            availableAt: nowDate
          }).catch(() => void 0);
        }
        return recovered;
      }
      async deleteEndpoint(workspaceId, endpointId) {
        if (this.useMongo) {
          const res = await Models.Endpoint.deleteOne({ id: endpointId, workspaceId });
          if (res.deletedCount === 0) throw new NotFoundError("Endpoint not found");
          return;
        }
        await this.runSerialized(async () => {
          const before = this.snapshot.endpoints.length;
          this.snapshot.endpoints = this.snapshot.endpoints.filter(
            (e) => !(e.id === endpointId && e.workspaceId === workspaceId)
          );
          if (this.snapshot.endpoints.length === before) throw new NotFoundError("Endpoint not found");
        });
      }
      // ---------------- EVENTS + TRANSACTIONAL OUTBOX ----------------
      async ingestEventAtomic(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const now = nowDate.toISOString();
        const monthKey = now.slice(0, 7);
        const monthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1));
        const counterKey = `${params.workspaceId}:${monthKey}`;
        if (this.useMongo) {
          const counterExists = await Models.WorkspaceUsageCounter.exists({ key: counterKey });
          if (!counterExists) {
            const [seedEvents, seedDeliveries] = await Promise.all([
              Models.Event.countDocuments({
                workspaceId: params.workspaceId,
                createdAt: { $gte: monthStart }
              }),
              Models.Delivery.countDocuments({
                workspaceId: params.workspaceId,
                createdAt: { $gte: monthStart }
              })
            ]);
            const initDoc = {
              key: counterKey,
              workspaceId: params.workspaceId,
              monthKey,
              eventsCount: seedEvents,
              deliveriesCount: seedDeliveries
            };
            try {
              await Models.WorkspaceUsageCounter.updateOne(
                { key: counterKey },
                { $setOnInsert: initDoc },
                { upsert: true }
              );
            } catch (upsertErr) {
              if (upsertErr?.code !== 11e3) {
                throw upsertErr;
              }
            }
          }
          const executeMongoIngest = async (session2) => {
            if (params.idempotencyKey) {
              const q = Models.Event.findOne({
                workspaceId: params.workspaceId,
                idempotencyKey: params.idempotencyKey
              });
              if (session2) q.session(session2);
              const existing = await q.lean();
              if (existing) {
                const dq = Models.Delivery.find({
                  workspaceId: params.workspaceId,
                  eventId: existing.id
                });
                if (session2) dq.session(session2);
                const existingDeliveries = await dq.lean();
                return {
                  event: stripMongoFields(existing),
                  deliveries: existingDeliveries.map((d) => stripMongoFields(d)),
                  outboxCount: 0,
                  deduplicated: true
                };
              }
            }
            const wq = Models.Workspace.findOne({ id: params.workspaceId });
            if (session2) wq.session(session2);
            const ws = await wq.lean();
            if (!ws) {
              throw new NotFoundError("Workspace not found");
            }
            if (params.payloadSizeBytes > ws.quotas.maxPayloadBytes) {
              throw new ApiDomainError(
                413,
                "PayloadTooLarge",
                `Payload size ${params.payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`
              );
            }
            const eq = Models.Endpoint.find({
              workspaceId: params.workspaceId,
              status: "enabled"
            });
            if (session2) eq.session(session2);
            const allEndpoints = await eq.lean();
            const eligible = allEndpoints.filter(
              (ep) => matchesEventType(ep.subscribedEventTypes, params.type)
            );
            const deliveriesDelta = eligible.length;
            const quotaFilter = {
              key: counterKey,
              eventsCount: { $lt: ws.quotas.maxEventsPerMonth }
            };
            if (deliveriesDelta > 0) {
              quotaFilter.deliveriesCount = {
                $lte: ws.quotas.maxDeliveriesPerMonth - deliveriesDelta
              };
            }
            const incQ = Models.WorkspaceUsageCounter.findOneAndUpdate(
              quotaFilter,
              { $inc: { eventsCount: 1, deliveriesCount: deliveriesDelta } },
              { new: true }
            );
            if (session2) incQ.session(session2);
            const incremented = await incQ.lean();
            if (!incremented) {
              const latestQ = Models.WorkspaceUsageCounter.findOne({ key: counterKey });
              if (session2) latestQ.session(session2);
              const latest = await latestQ.lean();
              if (latest && latest.eventsCount >= ws.quotas.maxEventsPerMonth) {
                throw new ApiDomainError(429, "QuotaExceeded", "Monthly workspace event quota exceeded");
              }
              throw new ApiDomainError(429, "QuotaExceeded", "Monthly workspace delivery quota exceeded");
            }
            const eventDoc = {
              id: `evt_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
              workspaceId: params.workspaceId,
              type: params.type,
              data: params.data,
              metadata: params.metadata,
              idempotencyKey: params.idempotencyKey || null,
              payloadSizeBytes: params.payloadSizeBytes,
              status: eligible.length > 0 ? "processing" : "delivered",
              createdAt: now
            };
            const deliveryDocs = eligible.map((ep) => ({
              id: `del_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
              workspaceId: params.workspaceId,
              eventId: eventDoc.id,
              endpointId: ep.id,
              eventType: params.type,
              status: "queued",
              attemptCount: 0,
              maxAttempts: params.maxAttempts,
              jobGeneration: 0,
              nextAttemptAt: now,
              lastAttemptAt: null,
              completedAt: null,
              lastHttpStatus: null,
              lastError: null,
              dlqReason: null,
              dlqEnteredAt: null,
              dlqRecoveryStatus: "none",
              dlqReplayCount: 0,
              lastDlqReplayedAt: null,
              dlqRecoveredAt: null,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              createdAt: now,
              updatedAt: now
            }));
            const outboxDocs = deliveryDocs.map((del) => ({
              id: `out_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
              workspaceId: params.workspaceId,
              eventId: eventDoc.id,
              deliveryId: del.id,
              topic: "webhook.delivery",
              payload: {
                deliveryId: del.id,
                workspaceId: params.workspaceId,
                eventId: eventDoc.id,
                endpointId: del.endpointId,
                jobGeneration: 0
              },
              status: "pending",
              lockOwner: null,
              lockedAt: null,
              attempts: 0,
              publishedAt: null,
              lastError: null,
              createdAt: now
            }));
            if (session2) {
              await Models.Event.create([eventDoc], { session: session2 });
              if (deliveryDocs.length > 0) {
                await Models.Delivery.insertMany(deliveryDocs, { session: session2 });
                await Models.OutboxRecord.insertMany(outboxDocs, { session: session2 });
              }
            } else {
              await Models.Event.create(eventDoc);
              if (deliveryDocs.length > 0) {
                await Models.Delivery.insertMany(deliveryDocs);
                await Models.OutboxRecord.insertMany(outboxDocs);
              }
            }
            return {
              event: eventDoc,
              deliveries: deliveryDocs,
              outboxCount: outboxDocs.length,
              deduplicated: false
            };
          };
          const session = this.mongoReplicaSet ? await mongoose2.startSession() : null;
          try {
            if (session) {
              let result = null;
              await session.withTransaction(async () => {
                result = await executeMongoIngest(session);
              });
              return result;
            }
            return await executeMongoIngest(null);
          } catch (err) {
            if (err?.code === 11e3 && params.idempotencyKey) {
              const existing = await Models.Event.findOne({
                workspaceId: params.workspaceId,
                idempotencyKey: params.idempotencyKey
              }).lean();
              if (existing) {
                const existingDeliveries = await Models.Delivery.find({
                  workspaceId: params.workspaceId,
                  eventId: existing.id
                }).lean();
                return {
                  event: stripMongoFields(existing),
                  deliveries: existingDeliveries.map((d) => stripMongoFields(d)),
                  outboxCount: 0,
                  deduplicated: true
                };
              }
            }
            throw err;
          } finally {
            if (session) await session.endSession();
          }
        }
        return this.runSerialized(async () => {
          if (params.idempotencyKey) {
            const existing = this.snapshot.events.find(
              (e) => e.workspaceId === params.workspaceId && e.idempotencyKey === params.idempotencyKey
            );
            if (existing) {
              const existingDeliveries = this.snapshot.deliveries.filter(
                (d) => d.workspaceId === params.workspaceId && d.eventId === existing.id
              );
              return {
                event: structuredClone(existing),
                deliveries: structuredClone(existingDeliveries),
                outboxCount: 0,
                deduplicated: true
              };
            }
          }
          const ws = this.snapshot.workspaces.find((w) => w.id === params.workspaceId);
          if (!ws) {
            throw new NotFoundError("Workspace not found");
          }
          if (params.payloadSizeBytes > ws.quotas.maxPayloadBytes) {
            throw new ApiDomainError(
              413,
              "PayloadTooLarge",
              `Payload size ${params.payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`
            );
          }
          const eligible = this.snapshot.endpoints.filter(
            (ep) => ep.workspaceId === params.workspaceId && ep.status === "enabled" && matchesEventType(ep.subscribedEventTypes, params.type)
          );
          const deliveriesDelta = eligible.length;
          let counter = this.snapshot.workspaceUsageCounters.find((c) => c.key === counterKey);
          if (!counter) {
            const monthStartIso = monthStart.toISOString();
            counter = {
              key: counterKey,
              workspaceId: params.workspaceId,
              monthKey,
              eventsCount: this.snapshot.events.filter(
                (e) => e.workspaceId === params.workspaceId && e.createdAt >= monthStartIso
              ).length,
              deliveriesCount: this.snapshot.deliveries.filter(
                (d) => d.workspaceId === params.workspaceId && d.createdAt >= monthStartIso
              ).length
            };
            this.snapshot.workspaceUsageCounters.push(counter);
          }
          if (counter.eventsCount >= ws.quotas.maxEventsPerMonth) {
            throw new ApiDomainError(429, "QuotaExceeded", "Monthly workspace event quota exceeded");
          }
          if (deliveriesDelta > 0 && counter.deliveriesCount + deliveriesDelta > ws.quotas.maxDeliveriesPerMonth) {
            throw new ApiDomainError(429, "QuotaExceeded", "Monthly workspace delivery quota exceeded");
          }
          counter.eventsCount += 1;
          counter.deliveriesCount += deliveriesDelta;
          const eventDoc = {
            id: `evt_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
            workspaceId: params.workspaceId,
            type: params.type,
            data: params.data,
            metadata: params.metadata,
            idempotencyKey: params.idempotencyKey || null,
            payloadSizeBytes: params.payloadSizeBytes,
            status: eligible.length > 0 ? "processing" : "delivered",
            createdAt: now
          };
          const deliveryDocs = eligible.map((ep) => ({
            id: `del_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
            workspaceId: params.workspaceId,
            eventId: eventDoc.id,
            endpointId: ep.id,
            eventType: params.type,
            status: "queued",
            attemptCount: 0,
            maxAttempts: params.maxAttempts,
            jobGeneration: 0,
            nextAttemptAt: now,
            lastAttemptAt: null,
            completedAt: null,
            lastHttpStatus: null,
            lastError: null,
            dlqReason: null,
            dlqEnteredAt: null,
            dlqRecoveryStatus: "none",
            dlqReplayCount: 0,
            lastDlqReplayedAt: null,
            dlqRecoveredAt: null,
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            createdAt: now,
            updatedAt: now
          }));
          const outboxDocs = deliveryDocs.map((del) => ({
            id: `out_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
            workspaceId: params.workspaceId,
            eventId: eventDoc.id,
            deliveryId: del.id,
            topic: "webhook.delivery",
            payload: {
              deliveryId: del.id,
              workspaceId: params.workspaceId,
              eventId: eventDoc.id,
              endpointId: del.endpointId,
              jobGeneration: 0
            },
            status: "pending",
            lockOwner: null,
            lockedAt: null,
            attempts: 0,
            publishedAt: null,
            lastError: null,
            createdAt: now
          }));
          this.snapshot.events.push(eventDoc);
          this.snapshot.deliveries.push(...deliveryDocs);
          this.snapshot.outboxRecords.push(...outboxDocs);
          return {
            event: structuredClone(eventDoc),
            deliveries: structuredClone(deliveryDocs),
            outboxCount: outboxDocs.length,
            deduplicated: false
          };
        });
      }
      async listEvents(params) {
        const limit = Math.min(Math.max(params.limit || 25, 1), 100);
        if (this.useMongo) {
          const query = { workspaceId: params.workspaceId };
          if (params.type) query.type = params.type;
          if (params.status) query.status = params.status;
          if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
          if (params.search) {
            const escaped = params.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            query.$or = [
              { id: { $regex: escaped, $options: "i" } },
              { type: { $regex: escaped, $options: "i" } },
              { idempotencyKey: { $regex: escaped, $options: "i" } }
            ];
          }
          const rows = await Models.Event.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
          const hasMore2 = rows.length > limit;
          const items2 = rows.slice(0, limit).map((r) => stripMongoFields(r));
          return { items: items2, nextCursor: hasMore2 ? items2[items2.length - 1].createdAt : null };
        }
        let list = this.snapshot.events.filter((e) => e.workspaceId === params.workspaceId);
        if (params.type) list = list.filter((e) => e.type === params.type);
        if (params.status) list = list.filter((e) => e.status === params.status);
        if (params.search) {
          const q = params.search.toLowerCase();
          list = list.filter(
            (e) => e.id.toLowerCase().includes(q) || e.type.toLowerCase().includes(q) || (e.idempotencyKey || "").toLowerCase().includes(q) || JSON.stringify(e.data).toLowerCase().includes(q)
          );
        }
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (params.cursor) {
          list = list.filter((e) => e.createdAt < params.cursor);
        }
        const hasMore = list.length > limit;
        const items = list.slice(0, limit).map((e) => structuredClone(e));
        return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
      }
      async findEventById(workspaceId, eventId) {
        if (this.useMongo) {
          const found2 = await Models.Event.findOne({ id: eventId, workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.events.find((e) => e.id === eventId && e.workspaceId === workspaceId);
        return found ? structuredClone(found) : null;
      }
      async updateEventStatus(workspaceId, eventId) {
        const deliveries = await this.listDeliveries({ workspaceId, eventId, limit: 200 });
        if (deliveries.items.length === 0) return null;
        const statuses = deliveries.items.map((d) => d.status);
        let next = "processing";
        if (statuses.every((s) => s === "succeeded" || s === "cancelled")) next = "delivered";
        else if (statuses.every((s) => s === "failed" || s === "dlq")) next = "failed";
        else if (statuses.some((s) => s === "succeeded") && statuses.some((s) => s === "failed" || s === "dlq") && !statuses.some((s) => s === "queued" || s === "processing" || s === "retrying")) {
          next = "partial_failure";
        }
        if (this.useMongo) {
          const updated = await Models.Event.findOneAndUpdate(
            { id: eventId, workspaceId },
            { $set: { status: next } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        const evt = this.snapshot.events.find((e) => e.id === eventId && e.workspaceId === workspaceId);
        if (evt) {
          evt.status = next;
          this.schedulePersist();
          return structuredClone(evt);
        }
        return null;
      }
      // ---------------- DELIVERIES & ATTEMPTS ----------------
      async listDeliveries(params) {
        const limit = Math.min(Math.max(params.limit || 25, 1), 200);
        if (this.useMongo) {
          const query = { workspaceId: params.workspaceId };
          if (params.endpointId) query.endpointId = params.endpointId;
          if (params.eventId) query.eventId = params.eventId;
          if (params.status) query.status = params.status;
          if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
          const rows = await Models.Delivery.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
          const hasMore2 = rows.length > limit;
          const items2 = rows.slice(0, limit).map((r) => stripMongoFields(r));
          return { items: items2, nextCursor: hasMore2 ? items2[items2.length - 1].createdAt : null };
        }
        let list = this.snapshot.deliveries.filter((d) => d.workspaceId === params.workspaceId);
        if (params.endpointId) list = list.filter((d) => d.endpointId === params.endpointId);
        if (params.eventId) list = list.filter((d) => d.eventId === params.eventId);
        if (params.status) list = list.filter((d) => d.status === params.status);
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (params.cursor) list = list.filter((d) => d.createdAt < params.cursor);
        const hasMore = list.length > limit;
        const items = list.slice(0, limit).map((d) => structuredClone(d));
        return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
      }
      async findDeliveryById(workspaceId, deliveryId) {
        if (this.useMongo) {
          const found2 = await Models.Delivery.findOne({ id: deliveryId, workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.deliveries.find(
          (d) => d.id === deliveryId && d.workspaceId === workspaceId
        );
        return found ? structuredClone(found) : null;
      }
      async findDeliveryByIdInternal(deliveryId) {
        if (this.useMongo) {
          const found2 = await Models.Delivery.findOne({ id: deliveryId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.deliveries.find((d) => d.id === deliveryId);
        return found ? structuredClone(found) : null;
      }
      async updateDelivery(deliveryId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.Delivery.findOneAndUpdate(
            { id: deliveryId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const del = this.snapshot.deliveries.find((d) => d.id === deliveryId);
          if (!del) return null;
          Object.assign(del, patch, { updatedAt: now });
          return structuredClone(del);
        });
      }
      async verifyDeliveryJobLeaseActive(jobId, lockOwner, attemptToken) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const found = await Models.DeliveryJob.exists({
            id: jobId,
            status: "processing",
            lockOwner,
            attemptToken,
            leaseExpiresAt: { $gte: nowDate }
          });
          return Boolean(found);
        }
        const job = this.snapshot.deliveryJobs.find(
          (j) => j.id === jobId && j.status === "processing" && j.lockOwner === lockOwner && j.attemptToken === attemptToken && Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
        );
        return Boolean(job);
      }
      async claimDeliveryForWorkerAttempt(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        const leaseExpiresAt = new Date(nowDate.getTime() + params.leaseMs).toISOString();
        if (this.useMongo) {
          const runClaim = async (session) => {
            const jobQ = Models.DeliveryJob.findOne({
              id: params.jobId,
              status: "processing",
              lockOwner: params.lockOwner,
              attemptToken: params.attemptToken,
              leaseExpiresAt: { $gte: nowDate }
            });
            if (session) jobQ.session(session);
            const activeJob = await jobQ.lean();
            if (!activeJob) {
              return { claimed: false, reason: "Worker job lease lost or expired" };
            }
            const existingQ = Models.Delivery.findOne({
              id: params.deliveryId,
              workspaceId: params.workspaceId
            });
            if (session) existingQ.session(session);
            const existingRaw = await existingQ.lean();
            if (!existingRaw) {
              return { claimed: false, reason: "Delivery not found" };
            }
            const existing = stripMongoFields(existingRaw);
            if (existing.status === "succeeded" || existing.status === "cancelled" || existing.status === "dlq") {
              return {
                claimed: false,
                reason: `Delivery already ${existing.status}`,
                deliveryStatus: existing.status
              };
            }
            if ((existing.jobGeneration ?? 0) !== params.jobGeneration) {
              return {
                claimed: false,
                reason: "Stale jobGeneration detected",
                deliveryStatus: existing.status
              };
            }
            const updatedQ = Models.Delivery.findOneAndUpdate(
              {
                id: params.deliveryId,
                workspaceId: params.workspaceId,
                status: { $in: ["queued", "retrying", "processing"] },
                jobGeneration: params.jobGeneration,
                $nor: [
                  {
                    leaseOwner: { $regex: /^local-agent/ },
                    leaseExpiresAt: { $gte: nowIso }
                  }
                ]
              },
              {
                $set: {
                  status: "processing",
                  lastAttemptAt: params.requestTimestamp,
                  leaseOwner: params.lockOwner,
                  leaseToken: params.attemptToken,
                  leaseExpiresAt,
                  updatedAt: nowIso
                },
                $inc: { attemptCount: 1 }
              },
              { new: true }
            );
            if (session) updatedQ.session(session);
            const updatedRaw = await updatedQ.lean();
            if (!updatedRaw) {
              return { claimed: false, reason: "Delivery could not be claimed by worker" };
            }
            const updated = stripMongoFields(updatedRaw);
            return { claimed: true, delivery: updated, attemptNumber: updated.attemptCount };
          };
          if (this.mongoReplicaSet) {
            const session = await mongoose2.startSession();
            try {
              let outcome;
              await session.withTransaction(async () => {
                outcome = await runClaim(session);
              });
              return outcome;
            } finally {
              await session.endSession();
            }
          }
          return runClaim(null);
        }
        return this.runSerialized(async () => {
          const activeJob = this.snapshot.deliveryJobs.find(
            (j) => j.id === params.jobId && j.status === "processing" && j.lockOwner === params.lockOwner && j.attemptToken === params.attemptToken && Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
          );
          if (!activeJob) {
            return { claimed: false, reason: "Worker job lease lost or expired" };
          }
          const del = this.snapshot.deliveries.find(
            (d) => d.id === params.deliveryId && d.workspaceId === params.workspaceId
          );
          if (!del) return { claimed: false, reason: "Delivery not found" };
          if (del.status === "succeeded" || del.status === "cancelled" || del.status === "dlq") {
            return {
              claimed: false,
              reason: `Delivery already ${del.status}`,
              deliveryStatus: del.status
            };
          }
          if ((del.jobGeneration ?? 0) !== params.jobGeneration) {
            return {
              claimed: false,
              reason: "Stale jobGeneration detected",
              deliveryStatus: del.status
            };
          }
          if (del.leaseOwner?.startsWith("local-agent") && del.leaseExpiresAt && del.leaseExpiresAt >= nowIso) {
            return { claimed: false, reason: "Active local agent lease holds delivery" };
          }
          del.status = "processing";
          del.attemptCount += 1;
          del.lastAttemptAt = params.requestTimestamp;
          del.leaseOwner = params.lockOwner;
          del.leaseToken = params.attemptToken;
          del.leaseExpiresAt = leaseExpiresAt;
          del.updatedAt = nowIso;
          return {
            claimed: true,
            delivery: structuredClone(del),
            attemptNumber: del.attemptCount
          };
        });
      }
      async completeWorkerAttemptFenced(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        const attemptDoc = {
          ...params.attemptInput,
          id: `att_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          createdAt: nowIso
        };
        if (this.useMongo) {
          const runCommit = async (session) => {
            const jobQ = Models.DeliveryJob.findOne({
              id: params.jobId,
              status: "processing",
              lockOwner: params.lockOwner,
              attemptToken: params.attemptToken,
              leaseExpiresAt: { $gte: nowDate }
            });
            if (session) jobQ.session(session);
            const activeJob = await jobQ.lean();
            if (!activeJob) {
              return { committed: false, reason: "Worker job lease lost or expired" };
            }
            const delQ = Models.Delivery.findOneAndUpdate(
              {
                id: params.deliveryId,
                workspaceId: params.workspaceId,
                status: "processing",
                leaseOwner: params.lockOwner,
                leaseToken: params.attemptToken,
                jobGeneration: params.jobGeneration
              },
              {
                $set: {
                  ...params.deliveryPatch,
                  leaseOwner: null,
                  leaseToken: null,
                  leaseExpiresAt: null,
                  updatedAt: nowIso
                }
              },
              { new: true }
            );
            if (session) delQ.session(session);
            const updatedDelRaw = await delQ.lean();
            if (!updatedDelRaw) {
              return {
                committed: false,
                reason: "Delivery fencing check failed (lease owner, token, or generation mismatch)"
              };
            }
            if (session) {
              await Models.DeliveryAttempt.create([attemptDoc], { session });
            } else {
              await Models.DeliveryAttempt.create(attemptDoc);
            }
            let updatedEp = null;
            if (params.endpointPatch) {
              const epQ = Models.Endpoint.findOneAndUpdate(
                { id: params.endpointId, workspaceId: params.workspaceId },
                { $set: { ...params.endpointPatch, updatedAt: nowIso } },
                { new: true }
              );
              if (session) epQ.session(session);
              const epRaw = await epQ.lean();
              updatedEp = epRaw ? stripMongoFields(epRaw) : null;
            }
            return {
              committed: true,
              delivery: stripMongoFields(updatedDelRaw),
              attempt: attemptDoc,
              endpoint: updatedEp
            };
          };
          if (this.mongoReplicaSet) {
            const session = await mongoose2.startSession();
            try {
              let outcome;
              await session.withTransaction(async () => {
                outcome = await runCommit(session);
                if (!outcome.committed) {
                  throw new ConflictError(outcome.reason);
                }
              });
              return outcome;
            } catch (err) {
              if (err instanceof ConflictError) {
                return { committed: false, reason: err.message };
              }
              if (err?.code === 11e3) {
                return { committed: false, reason: "Duplicate DeliveryAttempt rejected" };
              }
              throw err;
            } finally {
              await session.endSession();
            }
          }
          try {
            return await runCommit(null);
          } catch (err) {
            if (err?.code === 11e3) {
              return { committed: false, reason: "Duplicate DeliveryAttempt rejected" };
            }
            throw err;
          }
        }
        return this.runSerialized(async () => {
          const activeJob = this.snapshot.deliveryJobs.find(
            (j) => j.id === params.jobId && j.status === "processing" && j.lockOwner === params.lockOwner && j.attemptToken === params.attemptToken && Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
          );
          if (!activeJob) {
            return { committed: false, reason: "Worker job lease lost or expired" };
          }
          const del = this.snapshot.deliveries.find(
            (d) => d.id === params.deliveryId && d.workspaceId === params.workspaceId && d.status === "processing" && d.leaseOwner === params.lockOwner && d.leaseToken === params.attemptToken && (d.jobGeneration ?? 0) === params.jobGeneration
          );
          if (!del) {
            return { committed: false, reason: "Delivery fencing check failed" };
          }
          const dup = this.snapshot.deliveryAttempts.some(
            (a) => a.deliveryId === params.deliveryId && a.attemptNumber === attemptDoc.attemptNumber
          );
          if (dup) {
            return { committed: false, reason: "Duplicate DeliveryAttempt rejected" };
          }
          Object.assign(del, params.deliveryPatch, {
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            updatedAt: nowIso
          });
          this.snapshot.deliveryAttempts.push(attemptDoc);
          let updatedEp = null;
          if (params.endpointPatch) {
            const ep = this.snapshot.endpoints.find(
              (e) => e.id === params.endpointId && e.workspaceId === params.workspaceId
            );
            if (ep) {
              Object.assign(ep, params.endpointPatch, { updatedAt: nowIso });
              updatedEp = structuredClone(ep);
            }
          }
          return {
            committed: true,
            delivery: structuredClone(del),
            attempt: structuredClone(attemptDoc),
            endpoint: updatedEp
          };
        });
      }
      async fencedCancelDeliveryByWorker(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const leaseOk = await this.verifyDeliveryJobLeaseActive(
            params.jobId,
            params.lockOwner,
            params.attemptToken
          );
          if (!leaseOk) return null;
          const updated = await Models.Delivery.findOneAndUpdate(
            {
              id: params.deliveryId,
              workspaceId: params.workspaceId,
              jobGeneration: params.jobGeneration,
              status: { $in: ["queued", "retrying", "processing"] }
            },
            {
              $set: {
                status: "cancelled",
                completedAt: nowIso,
                lastError: params.lastError,
                leaseOwner: null,
                leaseToken: null,
                leaseExpiresAt: null,
                updatedAt: nowIso
              }
            },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const ok = await this.verifyDeliveryJobLeaseActive(
            params.jobId,
            params.lockOwner,
            params.attemptToken
          );
          if (!ok) return null;
          const del = this.snapshot.deliveries.find(
            (d) => d.id === params.deliveryId && d.workspaceId === params.workspaceId && (d.jobGeneration ?? 0) === params.jobGeneration && (d.status === "queued" || d.status === "retrying" || d.status === "processing")
          );
          if (!del) return null;
          del.status = "cancelled";
          del.completedAt = nowIso;
          del.lastError = params.lastError;
          del.leaseOwner = null;
          del.leaseToken = null;
          del.leaseExpiresAt = null;
          del.updatedAt = nowIso;
          return structuredClone(del);
        });
      }
      async fencedTransitionCircuitBreakerHalfOpen(params) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const leaseOk = await this.verifyDeliveryJobLeaseActive(
          params.jobId,
          params.lockOwner,
          params.attemptToken
        );
        if (!leaseOk) return null;
        if (this.useMongo) {
          const updated = await Models.Endpoint.findOneAndUpdate(
            { id: params.endpointId, workspaceId: params.workspaceId, "circuitBreaker.state": "open" },
            { $set: { circuitBreaker: params.circuitBreaker, updatedAt: nowIso } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const ep = this.snapshot.endpoints.find(
            (e) => e.id === params.endpointId && e.workspaceId === params.workspaceId && e.circuitBreaker.state === "open"
          );
          if (!ep) return null;
          ep.circuitBreaker = params.circuitBreaker;
          ep.updatedAt = nowIso;
          return structuredClone(ep);
        });
      }
      async createDeliveryAttempt(input) {
        const doc = {
          ...input,
          id: `att_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.DeliveryAttempt.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          const dup = this.snapshot.deliveryAttempts.some(
            (a) => a.deliveryId === doc.deliveryId && a.attemptNumber === doc.attemptNumber
          );
          if (dup) {
            const err = new Error("Duplicate DeliveryAttempt");
            err.code = 11e3;
            throw err;
          }
          this.snapshot.deliveryAttempts.push(doc);
          return structuredClone(doc);
        });
      }
      async listDeliveryAttempts(workspaceId, deliveryId) {
        if (this.useMongo) {
          const rows = await Models.DeliveryAttempt.find({ workspaceId, deliveryId }).sort({ attemptNumber: 1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.deliveryAttempts.filter((a) => a.workspaceId === workspaceId && a.deliveryId === deliveryId).sort((a, b) => a.attemptNumber - b.attemptNumber).map((a) => structuredClone(a));
      }
      async enqueueOutboxForReplay(delivery, options) {
        const claimed = await this.claimDeliveryForManualRetryOrReplay(
          delivery.workspaceId,
          delivery.id,
          options
        );
        if (claimed.state === "not_found") {
          throw new NotFoundError("Delivery not found");
        }
        if (claimed.state === "conflict") {
          throw new ConflictError(
            `Delivery is currently "${claimed.currentStatus}" and cannot be re-dispatched concurrently`
          );
        }
        return claimed.outbox;
      }
      async claimDeliveryForManualRetryOrReplay(workspaceId, deliveryId, options) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const allowedSet = new Set(
          options?.allowedStatuses ?? ["succeeded", "failed", "cancelled", "retrying", "dlq"]
        );
        const buildOutbox = (del) => ({
          id: `out_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          workspaceId: del.workspaceId,
          eventId: del.eventId,
          deliveryId: del.id,
          topic: "webhook.delivery",
          payload: {
            deliveryId: del.id,
            workspaceId: del.workspaceId,
            eventId: del.eventId,
            endpointId: del.endpointId,
            jobGeneration: del.jobGeneration ?? 0
          },
          status: "pending",
          lockOwner: null,
          lockedAt: null,
          attempts: 0,
          publishedAt: null,
          lastError: null,
          createdAt: now
        });
        if (this.useMongo) {
          const runMongoClaim = async (session) => {
            const existQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
            if (session) existQ.session(session);
            const existingRaw = await existQ.lean();
            if (!existingRaw) return { state: "not_found" };
            const existing = stripMongoFields(existingRaw);
            if (!allowedSet.has(existing.status)) {
              return { state: "conflict", currentStatus: existing.status };
            }
            const currentGen = existing.jobGeneration ?? 0;
            const nextSet = {
              status: "queued",
              nextAttemptAt: now,
              completedAt: null,
              dlqReason: null,
              dlqEnteredAt: null,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              updatedAt: now
            };
            if (options?.additionalAttempts && options.additionalAttempts > 0) {
              nextSet.maxAttempts = (existing.attemptCount || 0) + options.additionalAttempts;
            }
            const claimQ = Models.Delivery.findOneAndUpdate(
              {
                id: deliveryId,
                workspaceId,
                status: { $in: Array.from(allowedSet) },
                $or: [{ jobGeneration: currentGen }, { jobGeneration: { $exists: false } }]
              },
              {
                $set: nextSet,
                $inc: { jobGeneration: 1 }
              },
              { new: true }
            );
            if (session) claimQ.session(session);
            const claimedRaw = await claimQ.lean();
            if (!claimedRaw) {
              const latestQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
              if (session) latestQ.session(session);
              const latestRaw = await latestQ.lean();
              const latest = latestRaw ? stripMongoFields(latestRaw) : null;
              return { state: "conflict", currentStatus: latest?.status || existing.status };
            }
            const delivery = stripMongoFields(claimedRaw);
            const outbox = buildOutbox(delivery);
            const opt = session ? { session } : void 0;
            await Models.DeliveryJob.updateMany(
              { deliveryId: delivery.id, status: { $in: ["pending", "processing", "dead"] } },
              {
                $set: {
                  status: "cancelled",
                  completedAt: new Date(now),
                  lockOwner: null,
                  attemptToken: null,
                  leaseExpiresAt: null
                }
              },
              opt
            );
            await Models.OutboxRecord.create([outbox], opt);
            return { state: "claimed", delivery, outbox };
          };
          if (this.mongoReplicaSet) {
            const session = await mongoose2.startSession();
            try {
              let outcome;
              await session.withTransaction(async () => {
                outcome = await runMongoClaim(session);
              });
              return outcome;
            } finally {
              await session.endSession();
            }
          }
          return runMongoClaim(null);
        }
        return this.runSerialized(async () => {
          const target = this.snapshot.deliveries.find(
            (d) => d.id === deliveryId && d.workspaceId === workspaceId
          );
          if (!target) return { state: "not_found" };
          if (!allowedSet.has(target.status)) {
            return { state: "conflict", currentStatus: target.status };
          }
          target.jobGeneration = (target.jobGeneration ?? 0) + 1;
          target.status = "queued";
          target.nextAttemptAt = now;
          target.completedAt = null;
          target.dlqReason = null;
          target.dlqEnteredAt = null;
          target.leaseOwner = null;
          target.leaseToken = null;
          target.leaseExpiresAt = null;
          if (options?.additionalAttempts && options.additionalAttempts > 0) {
            target.maxAttempts = (target.attemptCount || 0) + options.additionalAttempts;
          }
          target.updatedAt = now;
          for (const job of this.snapshot.deliveryJobs) {
            if (job.deliveryId === deliveryId && (job.status === "pending" || job.status === "processing" || job.status === "dead")) {
              job.status = "cancelled";
              job.completedAt = now;
              job.lockOwner = null;
              job.attemptToken = null;
              job.leaseExpiresAt = null;
            }
          }
          const outbox = buildOutbox(target);
          this.snapshot.outboxRecords.push(outbox);
          return {
            state: "claimed",
            delivery: structuredClone(target),
            outbox: structuredClone(outbox)
          };
        });
      }
      async claimDlqDeliveryForReplay(workspaceId, deliveryId, additionalAttempts) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const buildOutbox = (del) => ({
          id: `out_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          workspaceId: del.workspaceId,
          eventId: del.eventId,
          deliveryId: del.id,
          topic: "webhook.delivery",
          payload: {
            deliveryId: del.id,
            workspaceId: del.workspaceId,
            eventId: del.eventId,
            endpointId: del.endpointId,
            jobGeneration: del.jobGeneration ?? 0
          },
          status: "pending",
          lockOwner: null,
          lockedAt: null,
          attempts: 0,
          publishedAt: null,
          lastError: null,
          createdAt: now
        });
        if (this.useMongo) {
          const runMongoClaim = async (session) => {
            const existQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
            if (session) existQ.session(session);
            const existingRaw = await existQ.lean();
            if (!existingRaw) return { state: "not_found" };
            const existing = stripMongoFields(existingRaw);
            const nextMaxAttempts = (existing.attemptCount || 0) + additionalAttempts;
            const claimQ = Models.Delivery.findOneAndUpdate(
              { id: deliveryId, workspaceId, status: "dlq" },
              {
                $set: {
                  status: "queued",
                  maxAttempts: nextMaxAttempts,
                  nextAttemptAt: now,
                  completedAt: null,
                  dlqRecoveryStatus: "replaying",
                  lastDlqReplayedAt: now,
                  leaseOwner: null,
                  leaseToken: null,
                  leaseExpiresAt: null,
                  updatedAt: now
                },
                $inc: {
                  dlqReplayCount: 1,
                  jobGeneration: 1
                }
              },
              { new: true }
            );
            if (session) claimQ.session(session);
            const claimed = await claimQ.lean();
            if (!claimed) {
              const latestQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
              if (session) latestQ.session(session);
              const latestRaw = await latestQ.lean();
              const latest = latestRaw ? stripMongoFields(latestRaw) : null;
              return {
                state: "conflict",
                currentStatus: latest?.status || existing.status
              };
            }
            const delivery = stripMongoFields(claimed);
            const outbox = buildOutbox(delivery);
            const opt = session ? { session } : void 0;
            await Models.DeliveryJob.updateMany(
              { deliveryId: delivery.id, status: { $in: ["pending", "processing", "dead"] } },
              {
                $set: {
                  status: "cancelled",
                  completedAt: new Date(now),
                  lockOwner: null,
                  attemptToken: null,
                  leaseExpiresAt: null
                }
              },
              opt
            );
            await Models.OutboxRecord.create([outbox], opt);
            return { state: "claimed", delivery, outbox };
          };
          if (this.mongoReplicaSet) {
            const session = await mongoose2.startSession();
            try {
              let outcome;
              await session.withTransaction(async () => {
                outcome = await runMongoClaim(session);
              });
              return outcome;
            } finally {
              await session.endSession();
            }
          }
          return runMongoClaim(null);
        }
        return this.runSerialized(async () => {
          const target = this.snapshot.deliveries.find(
            (d) => d.id === deliveryId && d.workspaceId === workspaceId
          );
          if (!target) return { state: "not_found" };
          if (target.status !== "dlq") {
            return { state: "conflict", currentStatus: target.status };
          }
          target.status = "queued";
          target.maxAttempts = (target.attemptCount || 0) + additionalAttempts;
          target.nextAttemptAt = now;
          target.completedAt = null;
          target.dlqRecoveryStatus = "replaying";
          target.dlqReplayCount = (target.dlqReplayCount || 0) + 1;
          target.jobGeneration = (target.jobGeneration ?? 0) + 1;
          target.lastDlqReplayedAt = now;
          target.leaseOwner = null;
          target.leaseToken = null;
          target.leaseExpiresAt = null;
          target.updatedAt = now;
          for (const job of this.snapshot.deliveryJobs) {
            if (job.deliveryId === deliveryId && (job.status === "pending" || job.status === "processing" || job.status === "dead")) {
              job.status = "cancelled";
              job.completedAt = now;
              job.lockOwner = null;
              job.attemptToken = null;
              job.leaseExpiresAt = null;
            }
          }
          const outbox = buildOutbox(target);
          this.snapshot.outboxRecords.push(outbox);
          return {
            state: "claimed",
            delivery: structuredClone(target),
            outbox: structuredClone(outbox)
          };
        });
      }
      async listDlqDeliveries(params) {
        const limit = Math.min(Math.max(params.limit || 50, 1), 200);
        const recoveryFilter = params.recoveryStatus || "in_dlq";
        const ws = await this.getWorkspaceById(params.workspaceId);
        const retentionDays = ws?.dlqRetentionDays ?? 30;
        if (this.useMongo) {
          const allDlqRelatedRows = await Models.Delivery.find({
            workspaceId: params.workspaceId,
            $or: [
              { status: "dlq" },
              { dlqReplayCount: { $gt: 0 } },
              { dlqRecoveryStatus: { $in: ["in_dlq", "replaying", "recovered", "re_failed"] } }
            ]
          }).sort({ createdAt: -1 }).lean();
          const allDocs2 = allDlqRelatedRows.map((r) => stripMongoFields(r));
          return this.filterAndSummarizeDlqDocs(allDocs2, {
            ...params,
            recoveryFilter,
            limit,
            retentionDays
          });
        }
        const allDocs = this.snapshot.deliveries.filter(
          (d) => d.workspaceId === params.workspaceId && (d.status === "dlq" || (d.dlqReplayCount || 0) > 0 || d.dlqRecoveryStatus && d.dlqRecoveryStatus !== "none")
        ).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((d) => structuredClone(d));
        return this.filterAndSummarizeDlqDocs(allDocs, {
          ...params,
          recoveryFilter,
          limit,
          retentionDays
        });
      }
      filterAndSummarizeDlqDocs(allDocs, opts) {
        const summary = {
          inDlqCount: allDocs.filter((d) => d.status === "dlq").length,
          replayingCount: allDocs.filter(
            (d) => d.dlqRecoveryStatus === "replaying" && d.status !== "dlq" && d.status !== "succeeded"
          ).length,
          recoveredCount: allDocs.filter((d) => d.dlqRecoveryStatus === "recovered").length,
          reFailedCount: allDocs.filter((d) => d.status === "dlq" && d.dlqRecoveryStatus === "re_failed").length,
          retentionDays: opts.retentionDays
        };
        let filtered = allDocs.filter((d) => {
          if (opts.recoveryFilter === "in_dlq") return d.status === "dlq";
          if (opts.recoveryFilter === "replaying") {
            return d.dlqRecoveryStatus === "replaying" && d.status !== "dlq" && d.status !== "succeeded";
          }
          if (opts.recoveryFilter === "recovered") return d.dlqRecoveryStatus === "recovered";
          if (opts.recoveryFilter === "re_failed") {
            return d.status === "dlq" && d.dlqRecoveryStatus === "re_failed";
          }
          return true;
        });
        if (opts.endpointId) filtered = filtered.filter((d) => d.endpointId === opts.endpointId);
        if (opts.eventId) filtered = filtered.filter((d) => d.eventId === opts.eventId);
        if (opts.eventType) {
          const et = opts.eventType.toLowerCase();
          filtered = filtered.filter((d) => d.eventType.toLowerCase().includes(et));
        }
        if (opts.fromIso) {
          filtered = filtered.filter((d) => (d.dlqEnteredAt || d.createdAt) >= opts.fromIso);
        }
        if (opts.toIso) {
          filtered = filtered.filter((d) => (d.dlqEnteredAt || d.createdAt) <= opts.toIso);
        }
        if (opts.search?.trim()) {
          const q = opts.search.trim().toLowerCase();
          filtered = filtered.filter(
            (d) => d.id.toLowerCase().includes(q) || d.eventId.toLowerCase().includes(q) || d.eventType.toLowerCase().includes(q) || (d.dlqReason || "").toLowerCase().includes(q) || (d.lastError || "").toLowerCase().includes(q)
          );
        }
        if (opts.cursor) {
          filtered = filtered.filter((d) => d.createdAt < opts.cursor);
        }
        const hasMore = filtered.length > opts.limit;
        const items = filtered.slice(0, opts.limit);
        return {
          items,
          nextCursor: hasMore ? items[items.length - 1].createdAt : null,
          summary
        };
      }
      async cleanupExpiredDlq(workspaceId, retentionDaysOverride) {
        const ws = await this.getWorkspaceById(workspaceId);
        const retentionDays = Math.min(365, Math.max(1, retentionDaysOverride ?? ws?.dlqRetentionDays ?? 30));
        const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1e3).toISOString();
        if (this.useMongo) {
          const expired = await Models.Delivery.find({
            workspaceId,
            status: "dlq",
            $or: [
              { dlqEnteredAt: { $lte: cutoffIso } },
              { dlqEnteredAt: null, updatedAt: { $lte: new Date(cutoffIso) } }
            ]
          }).select({ id: 1 }).lean();
          const ids = expired.map((d) => String(d.id));
          if (ids.length === 0) {
            return { deletedCount: 0, deletedDeliveryIds: [], retentionDays, cutoffIso };
          }
          await Promise.all([
            Models.Delivery.deleteMany({ workspaceId, status: "dlq", id: { $in: ids } }),
            Models.DeliveryAttempt.deleteMany({ workspaceId, deliveryId: { $in: ids } }),
            Models.OutboxRecord.deleteMany({ workspaceId, deliveryId: { $in: ids } })
          ]);
          return {
            deletedCount: ids.length,
            deletedDeliveryIds: ids,
            retentionDays,
            cutoffIso
          };
        }
        return this.runSerialized(async () => {
          const expiredIds = /* @__PURE__ */ new Set();
          for (const del of this.snapshot.deliveries) {
            if (del.workspaceId !== workspaceId || del.status !== "dlq") continue;
            const ts = del.dlqEnteredAt || del.updatedAt || del.createdAt;
            if (ts <= cutoffIso) {
              expiredIds.add(del.id);
            }
          }
          if (expiredIds.size === 0) {
            return { deletedCount: 0, deletedDeliveryIds: [], retentionDays, cutoffIso };
          }
          this.snapshot.deliveries = this.snapshot.deliveries.filter(
            (d) => !(d.workspaceId === workspaceId && expiredIds.has(d.id))
          );
          this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
            (a) => !(a.workspaceId === workspaceId && expiredIds.has(a.deliveryId))
          );
          this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter(
            (o) => !(o.workspaceId === workspaceId && expiredIds.has(o.deliveryId))
          );
          return {
            deletedCount: expiredIds.size,
            deletedDeliveryIds: Array.from(expiredIds),
            retentionDays,
            cutoffIso
          };
        });
      }
      async cleanupAllWorkspacesExpiredDlq() {
        let total = 0;
        const workspaces = this.useMongo ? (await Models.Workspace.find({}).select({ id: 1, dlqRetentionDays: 1 }).lean()).map(
          (w) => stripMongoFields(w)
        ) : this.snapshot.workspaces.map((w) => structuredClone(w));
        for (const ws of workspaces) {
          const res = await this.cleanupExpiredDlq(ws.id, ws.dlqRetentionDays ?? 30);
          total += res.deletedCount;
        }
        return total;
      }
      // ---------------- OUTBOX DISPATCHER HELPERS ----------------
      async claimPendingOutboxBatch(lockOwner, limit = 25) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const staleBefore = new Date(Date.now() - 3e4).toISOString();
        const maxAttempts = this.config.maxOutboxAttempts;
        if (this.useMongo) {
          const claimed = [];
          for (let i = 0; i < limit; i++) {
            const doc = await Models.OutboxRecord.findOneAndUpdate(
              {
                attempts: { $lt: maxAttempts },
                $or: [
                  { status: "pending" },
                  { status: "claimed", lockedAt: { $lt: staleBefore } }
                ]
              },
              {
                $set: { status: "claimed", lockOwner, lockedAt: now },
                $inc: { attempts: 1 }
              },
              { sort: { createdAt: 1 }, new: true }
            ).lean();
            if (!doc) break;
            claimed.push(stripMongoFields(doc));
          }
          return claimed;
        }
        return this.runSerialized(async () => {
          const candidates = this.snapshot.outboxRecords.filter(
            (r) => r.attempts < maxAttempts && (r.status === "pending" || r.status === "claimed" && (r.lockedAt || "") < staleBefore)
          ).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit);
          for (const rec of candidates) {
            rec.status = "claimed";
            rec.lockOwner = lockOwner;
            rec.lockedAt = now;
            rec.attempts += 1;
          }
          return structuredClone(candidates);
        });
      }
      async markOutboxPublished(outboxId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Models.OutboxRecord.updateOne(
            { id: outboxId },
            { $set: { status: "published", publishedAt: now, lockOwner: null } }
          );
          return;
        }
        await this.runSerialized(async () => {
          const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
          if (rec) {
            rec.status = "published";
            rec.publishedAt = now;
            rec.lockOwner = null;
          }
        });
      }
      async markOutboxFailed(outboxId, errorMsg, currentAttempts) {
        const maxAttempts = this.config.maxOutboxAttempts;
        if (this.useMongo) {
          const rec = typeof currentAttempts === "number" ? { attempts: currentAttempts } : await Models.OutboxRecord.findOne({ id: outboxId }, { attempts: 1 }).lean();
          const exhausted = (rec?.attempts ?? 0) >= maxAttempts;
          await Models.OutboxRecord.updateOne(
            { id: outboxId },
            {
              $set: {
                status: exhausted ? "failed" : "pending",
                lockOwner: null,
                lockedAt: null,
                lastError: errorMsg
              }
            }
          );
          return;
        }
        await this.runSerialized(async () => {
          const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
          if (rec) {
            rec.status = rec.attempts >= maxAttempts ? "failed" : "pending";
            rec.lockOwner = null;
            rec.lockedAt = null;
            rec.lastError = errorMsg;
          }
        });
      }
      async findOrphanedQueuedDeliveries(olderThanMs = 15e3) {
        const cutoffDate = new Date(Date.now() - olderThanMs);
        const cutoff = cutoffDate.toISOString();
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const queued = await Models.Delivery.find({
            $or: [
              { status: "queued", updatedAt: { $lt: cutoffDate } },
              { status: "retrying", nextAttemptAt: { $lte: nowIso }, updatedAt: { $lt: cutoffDate } }
            ]
          }).limit(50).lean();
          const result = [];
          for (const d of queued) {
            const [pendingOutbox, activeJob] = await Promise.all([
              Models.OutboxRecord.findOne({
                deliveryId: d.id,
                status: { $in: ["pending", "claimed"] }
              }).lean(),
              Models.DeliveryJob.findOne({
                deliveryId: d.id,
                status: { $in: ["pending", "processing"] }
              }).lean()
            ]);
            if (!pendingOutbox && !activeJob) {
              result.push(stripMongoFields(d));
            }
          }
          return result;
        }
        return this.snapshot.deliveries.filter((d) => {
          const isOrphanCandidate = d.status === "queued" && d.updatedAt < cutoff || d.status === "retrying" && (!d.nextAttemptAt || d.nextAttemptAt <= nowIso) && d.updatedAt < cutoff;
          if (!isOrphanCandidate) return false;
          const hasOutbox = this.snapshot.outboxRecords.some(
            (o) => o.deliveryId === d.id && (o.status === "pending" || o.status === "claimed")
          );
          const hasJob = this.snapshot.deliveryJobs.some(
            (j) => j.deliveryId === d.id && (j.status === "pending" || j.status === "processing")
          );
          return !hasOutbox && !hasJob;
        }).slice(0, 50).map((d) => structuredClone(d));
      }
      async countOutboxBacklog() {
        const staleBefore = new Date(Date.now() - 3e4).toISOString();
        if (this.useMongo) {
          const [pending, claimed, stuck] = await Promise.all([
            Models.OutboxRecord.countDocuments({ status: "pending" }),
            Models.OutboxRecord.countDocuments({ status: "claimed" }),
            Models.OutboxRecord.countDocuments({ status: "claimed", lockedAt: { $lt: staleBefore } })
          ]);
          return { pending, claimed, stuck };
        }
        return {
          pending: this.snapshot.outboxRecords.filter((o) => o.status === "pending").length,
          claimed: this.snapshot.outboxRecords.filter((o) => o.status === "claimed").length,
          stuck: this.snapshot.outboxRecords.filter(
            (o) => o.status === "claimed" && (o.lockedAt || "") < staleBefore
          ).length
        };
      }
      // ---------------- DURABLE MONGODB DELIVERY JOB QUEUE ----------------
      async bumpDeliveryGenerationForReconcile(deliveryId, expectedGeneration) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.Delivery.findOneAndUpdate(
            {
              id: deliveryId,
              status: { $in: ["queued", "retrying"] },
              $or: [{ jobGeneration: expectedGeneration }, { jobGeneration: { $exists: false } }]
            },
            { $inc: { jobGeneration: 1 }, $set: { updatedAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const del = this.snapshot.deliveries.find(
            (d) => d.id === deliveryId && (d.status === "queued" || d.status === "retrying") && (d.jobGeneration ?? 0) === expectedGeneration
          );
          if (!del) return null;
          del.jobGeneration = (del.jobGeneration ?? 0) + 1;
          del.updatedAt = now;
          return structuredClone(del);
        });
      }
      async hasDeliveryJobForKey(jobKey) {
        if (this.useMongo) {
          return Boolean(await Models.DeliveryJob.exists({ jobKey }));
        }
        return this.snapshot.deliveryJobs.some((j) => j.jobKey === jobKey);
      }
      async enqueueDeliveryJobIdempotent(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        const availableAtDate = params.availableAt ?? nowDate;
        const jobKey = `${params.deliveryId}_gen_${params.generation}`;
        const id = `job_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`;
        if (this.useMongo) {
          const existing = await Models.DeliveryJob.findOne({ jobKey }).lean();
          if (existing) {
            return { job: stripMongoFields(existing), inserted: false };
          }
          try {
            const created = await Models.DeliveryJob.create({
              id,
              jobKey,
              deliveryId: params.deliveryId,
              workspaceId: params.workspaceId,
              eventId: params.eventId,
              endpointId: params.endpointId,
              jobGeneration: params.generation,
              status: "pending",
              availableAt: availableAtDate,
              lockOwner: null,
              lockedAt: null,
              leaseExpiresAt: null,
              attemptToken: null,
              attempts: 0,
              maxAttempts: params.maxAttempts,
              lastError: null,
              completedAt: null
            });
            return { job: stripMongoFields(created), inserted: true };
          } catch (err) {
            if (err?.code === 11e3) {
              const raced = await Models.DeliveryJob.findOne({ jobKey }).lean();
              if (raced) {
                return { job: stripMongoFields(raced), inserted: false };
              }
            }
            throw err;
          }
        }
        return this.runSerialized(async () => {
          const existing = this.snapshot.deliveryJobs.find((j) => j.jobKey === jobKey);
          if (existing) {
            return { job: structuredClone(existing), inserted: false };
          }
          const doc = {
            id,
            jobKey,
            deliveryId: params.deliveryId,
            workspaceId: params.workspaceId,
            eventId: params.eventId,
            endpointId: params.endpointId,
            jobGeneration: params.generation,
            status: "pending",
            availableAt: availableAtDate.toISOString(),
            lockOwner: null,
            lockedAt: null,
            leaseExpiresAt: null,
            attemptToken: null,
            attempts: 0,
            maxAttempts: params.maxAttempts,
            lastError: null,
            completedAt: null,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          this.snapshot.deliveryJobs.push(doc);
          return { job: structuredClone(doc), inserted: true };
        });
      }
      async claimNextDeliveryJob(params) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        const leaseDate = new Date(nowDate.getTime() + params.leaseMs);
        const leaseIso = leaseDate.toISOString();
        const attemptToken = crypto3.randomBytes(12).toString("hex");
        if (this.useMongo) {
          const doc = await Models.DeliveryJob.findOneAndUpdate(
            {
              $or: [
                { status: "pending", availableAt: { $lte: nowDate } },
                { status: "processing", leaseExpiresAt: { $lt: nowDate } }
              ]
            },
            {
              $set: {
                status: "processing",
                lockOwner: params.lockOwner,
                lockedAt: nowDate,
                leaseExpiresAt: leaseDate,
                attemptToken
              },
              $inc: { attempts: 1 }
            },
            {
              sort: { availableAt: 1, createdAt: 1 },
              new: true
            }
          ).lean();
          return doc ? stripMongoFields(doc) : null;
        }
        return this.runSerialized(async () => {
          const candidates = this.snapshot.deliveryJobs.filter(
            (j) => j.status === "pending" && j.availableAt <= nowIso || j.status === "processing" && Boolean(j.leaseExpiresAt && j.leaseExpiresAt < nowIso)
          ).sort((a, b) => a.availableAt.localeCompare(b.availableAt) || a.createdAt.localeCompare(b.createdAt));
          const target = candidates[0];
          if (!target) return null;
          target.status = "processing";
          target.lockOwner = params.lockOwner;
          target.lockedAt = nowIso;
          target.leaseExpiresAt = leaseIso;
          target.attemptToken = attemptToken;
          target.attempts += 1;
          target.updatedAt = nowIso;
          return structuredClone(target);
        });
      }
      async renewDeliveryJobLease(jobId, lockOwner, attemptToken, leaseMs) {
        const nowDate = /* @__PURE__ */ new Date();
        const leaseDate = new Date(nowDate.getTime() + leaseMs);
        const nowIso = nowDate.toISOString();
        const leaseIso = leaseDate.toISOString();
        if (this.useMongo) {
          const updatedJob = await Models.DeliveryJob.findOneAndUpdate(
            {
              id: jobId,
              status: "processing",
              lockOwner,
              attemptToken,
              leaseExpiresAt: { $gte: nowDate }
            },
            { $set: { leaseExpiresAt: leaseDate } },
            { new: true }
          ).lean();
          if (!updatedJob) return false;
          if (updatedJob.deliveryId) {
            await Models.Delivery.updateOne(
              {
                id: updatedJob.deliveryId,
                status: "processing",
                leaseOwner: lockOwner,
                leaseToken: attemptToken
              },
              { $set: { leaseExpiresAt: leaseIso, updatedAt: nowIso } }
            ).catch(() => void 0);
          }
          return true;
        }
        return this.runSerialized(async () => {
          const target = this.snapshot.deliveryJobs.find(
            (j) => j.id === jobId && j.status === "processing" && j.lockOwner === lockOwner && j.attemptToken === attemptToken && Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
          );
          if (!target) return false;
          target.leaseExpiresAt = leaseIso;
          target.updatedAt = nowIso;
          const del = this.snapshot.deliveries.find(
            (d) => d.id === target.deliveryId && d.status === "processing" && d.leaseOwner === lockOwner && d.leaseToken === attemptToken
          );
          if (del) {
            del.leaseExpiresAt = leaseIso;
            del.updatedAt = nowIso;
          }
          return true;
        });
      }
      async completeDeliveryJob(jobId, lockOwner, attemptToken, finalStatus, lastError = null) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const res = await Models.DeliveryJob.updateOne(
            { id: jobId, status: "processing", lockOwner, attemptToken },
            {
              $set: {
                status: finalStatus,
                completedAt: nowDate,
                leaseExpiresAt: null,
                lastError
              }
            }
          );
          return (res.modifiedCount || 0) > 0;
        }
        return this.runSerialized(async () => {
          const target = this.snapshot.deliveryJobs.find(
            (j) => j.id === jobId && j.status === "processing" && j.lockOwner === lockOwner && j.attemptToken === attemptToken
          );
          if (!target) return false;
          target.status = finalStatus;
          target.completedAt = nowIso;
          target.leaseExpiresAt = null;
          target.lastError = lastError;
          target.updatedAt = nowIso;
          return true;
        });
      }
      async rescheduleDeliveryJob(jobId, lockOwner, attemptToken, availableAt, lastError = null) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const res = await Models.DeliveryJob.updateOne(
            { id: jobId, status: "processing", lockOwner, attemptToken },
            {
              $set: {
                status: "pending",
                availableAt,
                lockOwner: null,
                lockedAt: null,
                leaseExpiresAt: null,
                attemptToken: null,
                lastError
              }
            }
          );
          return (res.modifiedCount || 0) > 0;
        }
        return this.runSerialized(async () => {
          const target = this.snapshot.deliveryJobs.find(
            (j) => j.id === jobId && j.status === "processing" && j.lockOwner === lockOwner && j.attemptToken === attemptToken
          );
          if (!target) return false;
          target.status = "pending";
          target.availableAt = availableAt.toISOString();
          target.lockOwner = null;
          target.lockedAt = null;
          target.leaseExpiresAt = null;
          target.attemptToken = null;
          target.lastError = lastError;
          target.updatedAt = nowIso;
          return true;
        });
      }
      async cancelDeliveryJobsForWorkspaces(workspaceIds) {
        if (workspaceIds.length === 0) return 0;
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const res = await Models.DeliveryJob.updateMany(
            { workspaceId: { $in: workspaceIds }, status: { $in: ["pending", "processing"] } },
            {
              $set: {
                status: "cancelled",
                completedAt: nowDate,
                leaseExpiresAt: null,
                lastError: "Workspace deleted"
              }
            }
          );
          return res.modifiedCount || 0;
        }
        return this.runSerialized(async () => {
          const wsSet = new Set(workspaceIds);
          let count = 0;
          for (const job of this.snapshot.deliveryJobs) {
            if (wsSet.has(job.workspaceId) && (job.status === "pending" || job.status === "processing")) {
              job.status = "cancelled";
              job.completedAt = nowIso;
              job.leaseExpiresAt = null;
              job.lastError = "Workspace deleted";
              job.updatedAt = nowIso;
              count++;
            }
          }
          return count;
        });
      }
      async cancelDeliveryJobsForDelivery(deliveryId) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const res = await Models.DeliveryJob.updateMany(
            { deliveryId, status: { $in: ["pending", "processing"] } },
            {
              $set: {
                status: "cancelled",
                completedAt: nowDate,
                leaseExpiresAt: null,
                lastError: "Delivery cancelled"
              }
            }
          );
          return res.modifiedCount || 0;
        }
        return this.runSerialized(async () => {
          let count = 0;
          for (const job of this.snapshot.deliveryJobs) {
            if (job.deliveryId === deliveryId && (job.status === "pending" || job.status === "processing")) {
              job.status = "cancelled";
              job.completedAt = nowIso;
              job.leaseExpiresAt = null;
              job.lastError = "Delivery cancelled";
              job.updatedAt = nowIso;
              count++;
            }
          }
          return count;
        });
      }
      async countActiveProcessingJobs(workspaceId, endpointId, excludeJobId) {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const activeFilter = {
            status: "processing",
            leaseExpiresAt: { $gte: nowDate },
            ...excludeJobId ? { id: { $ne: excludeJobId } } : {}
          };
          const [global, workspace, endpoint] = await Promise.all([
            Models.DeliveryJob.countDocuments(activeFilter),
            Models.DeliveryJob.countDocuments({ ...activeFilter, workspaceId }),
            Models.DeliveryJob.countDocuments({ ...activeFilter, endpointId })
          ]);
          return { global, workspace, endpoint };
        }
        const active = this.snapshot.deliveryJobs.filter(
          (j) => j.status === "processing" && Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso) && (!excludeJobId || j.id !== excludeJobId)
        );
        return {
          global: active.length,
          workspace: active.filter((j) => j.workspaceId === workspaceId).length,
          endpoint: active.filter((j) => j.endpointId === endpointId).length
        };
      }
      async getDeliveryJobMetrics() {
        const nowDate = /* @__PURE__ */ new Date();
        const nowIso = nowDate.toISOString();
        if (this.useMongo) {
          const [pending, delayed, processing, completed, dead, expiredLeases] = await Promise.all([
            Models.DeliveryJob.countDocuments({ status: "pending", availableAt: { $lte: nowDate } }),
            Models.DeliveryJob.countDocuments({ status: "pending", availableAt: { $gt: nowDate } }),
            Models.DeliveryJob.countDocuments({ status: "processing" }),
            Models.DeliveryJob.countDocuments({ status: "completed" }),
            Models.DeliveryJob.countDocuments({ status: "dead" }),
            Models.DeliveryJob.countDocuments({ status: "processing", leaseExpiresAt: { $lt: nowDate } })
          ]);
          return { pending, delayed, processing, completed, dead, expiredLeases };
        }
        return {
          pending: this.snapshot.deliveryJobs.filter((j) => j.status === "pending" && j.availableAt <= nowIso).length,
          delayed: this.snapshot.deliveryJobs.filter((j) => j.status === "pending" && j.availableAt > nowIso).length,
          processing: this.snapshot.deliveryJobs.filter((j) => j.status === "processing").length,
          completed: this.snapshot.deliveryJobs.filter((j) => j.status === "completed").length,
          dead: this.snapshot.deliveryJobs.filter((j) => j.status === "dead").length,
          expiredLeases: this.snapshot.deliveryJobs.filter(
            (j) => j.status === "processing" && Boolean(j.leaseExpiresAt && j.leaseExpiresAt < nowIso)
          ).length
        };
      }
      // ---------------- AUDIT LOGS ----------------
      async appendAuditLog(input) {
        const doc = {
          ...input,
          id: `aud_${crypto3.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (this.useMongo) {
          await Models.AuditLog.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.auditLogs.push(doc);
          return structuredClone(doc);
        });
      }
      async listAuditLogs(params) {
        const limit = Math.min(Math.max(params.limit || 30, 1), 100);
        if (this.useMongo) {
          const query = { workspaceId: params.workspaceId };
          if (params.action) query.action = params.action;
          if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
          const rows = await Models.AuditLog.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
          const hasMore2 = rows.length > limit;
          const items2 = rows.slice(0, limit).map((r) => stripMongoFields(r));
          return { items: items2, nextCursor: hasMore2 ? items2[items2.length - 1].createdAt : null };
        }
        let list = this.snapshot.auditLogs.filter((l) => l.workspaceId === params.workspaceId);
        if (params.action) list = list.filter((l) => l.action === params.action);
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (params.cursor) list = list.filter((l) => l.createdAt < params.cursor);
        const hasMore = list.length > limit;
        const items = list.slice(0, limit).map((l) => structuredClone(l));
        return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
      }
      // ---------------- ANALYTICS ----------------
      async getWorkspaceAnalytics(params) {
        const fromIso = params.fromIso || new Date(Date.now() - 7 * 24 * 60 * 60 * 1e3).toISOString();
        const toIso = params.toIso || (/* @__PURE__ */ new Date()).toISOString();
        let events;
        let deliveries;
        let attempts;
        let endpoints;
        if (this.useMongo) {
          const fromDate = new Date(fromIso);
          const toDate = new Date(toIso);
          const eventQuery = {
            workspaceId: params.workspaceId,
            createdAt: { $gte: fromDate, $lte: toDate }
          };
          if (params.eventType) eventQuery.type = params.eventType;
          const delQuery = {
            workspaceId: params.workspaceId,
            createdAt: { $gte: fromDate, $lte: toDate }
          };
          if (params.endpointId) delQuery.endpointId = params.endpointId;
          if (params.eventType) delQuery.eventType = params.eventType;
          const attQuery = {
            workspaceId: params.workspaceId,
            createdAt: { $gte: fromDate, $lte: toDate }
          };
          if (params.endpointId) attQuery.endpointId = params.endpointId;
          const [evRows, delRows, attRows, epRows] = await Promise.all([
            Models.Event.find(eventQuery).lean(),
            Models.Delivery.find(delQuery).lean(),
            Models.DeliveryAttempt.find(attQuery).lean(),
            Models.Endpoint.find({ workspaceId: params.workspaceId }).lean()
          ]);
          events = evRows.map((r) => stripMongoFields(r));
          deliveries = delRows.map((r) => stripMongoFields(r));
          attempts = attRows.map((r) => stripMongoFields(r));
          endpoints = epRows.map((r) => stripMongoFields(r));
        } else {
          events = this.snapshot.events.filter(
            (e) => e.workspaceId === params.workspaceId && e.createdAt >= fromIso && e.createdAt <= toIso && (!params.eventType || e.type === params.eventType)
          );
          deliveries = this.snapshot.deliveries.filter(
            (d) => d.workspaceId === params.workspaceId && d.createdAt >= fromIso && d.createdAt <= toIso && (!params.endpointId || d.endpointId === params.endpointId) && (!params.eventType || d.eventType === params.eventType)
          );
          attempts = this.snapshot.deliveryAttempts.filter(
            (a) => a.workspaceId === params.workspaceId && a.createdAt >= fromIso && a.createdAt <= toIso && (!params.endpointId || a.endpointId === params.endpointId)
          );
          endpoints = this.snapshot.endpoints.filter((ep) => ep.workspaceId === params.workspaceId);
        }
        if (params.eventType) {
          const deliveryIdSet = new Set(deliveries.map((d) => d.id));
          attempts = attempts.filter((a) => deliveryIdSet.has(a.deliveryId));
        }
        const calcPercentile = (sortedValues, percentile) => {
          if (sortedValues.length === 0) return 0;
          const idx = Math.min(
            sortedValues.length - 1,
            Math.max(0, Math.ceil(percentile / 100 * sortedValues.length) - 1)
          );
          return sortedValues[idx];
        };
        const totalEvents = events.length;
        const totalDeliveries = deliveries.length;
        const succeededDeliveries = deliveries.filter((d) => d.status === "succeeded").length;
        const dlqDeliveries = deliveries.filter((d) => d.status === "dlq").length;
        const cancelledDeliveries = deliveries.filter((d) => d.status === "cancelled").length;
        const failedDeliveries = deliveries.filter((d) => d.status === "failed" || d.status === "dlq").length;
        const pendingDeliveries = deliveries.filter(
          (d) => d.status === "queued" || d.status === "processing" || d.status === "retrying"
        ).length;
        const terminalCount = succeededDeliveries + failedDeliveries;
        const successRatePercent = terminalCount === 0 ? 100 : Number((succeededDeliveries / terminalCount * 100).toFixed(2));
        const failureRatePercent = terminalCount === 0 ? 0 : Number((failedDeliveries / terminalCount * 100).toFixed(2));
        const firstAttempts = attempts.filter((a) => a.attemptNumber === 1);
        const firstAttemptSucceeded = firstAttempts.filter((a) => a.success).length;
        const firstAttemptSuccessRatePercent = firstAttempts.length === 0 ? 100 : Number((firstAttemptSucceeded / firstAttempts.length * 100).toFixed(2));
        const durations = attempts.map((a) => a.durationMs).sort((a, b) => a - b);
        const avgLatencyMs = durations.length === 0 ? 0 : Math.round(durations.reduce((acc, v) => acc + v, 0) / durations.length);
        const p50LatencyMs = calcPercentile(durations, 50);
        const p95LatencyMs = calcPercentile(durations, 95);
        const p99LatencyMs = calcPercentile(durations, 99);
        const retryCount = attempts.filter((a) => a.attemptNumber > 1).length;
        const spanHours = Math.max(1, (Date.parse(toIso) - Date.parse(fromIso)) / 36e5);
        const bucketKeyFor = (iso) => spanHours > 72 ? iso.slice(0, 10) : iso.slice(0, 13) + ":00";
        const buckets = /* @__PURE__ */ new Map();
        const ensureBucket = (key) => {
          if (!buckets.has(key)) {
            buckets.set(key, {
              bucket: key,
              events: 0,
              succeeded: 0,
              failed: 0,
              retrying: 0,
              latencySum: 0,
              latencyCount: 0
            });
          }
          return buckets.get(key);
        };
        for (const ev of events) {
          ensureBucket(bucketKeyFor(ev.createdAt)).events += 1;
        }
        for (const del of deliveries) {
          const b = ensureBucket(bucketKeyFor(del.createdAt));
          if (del.status === "succeeded") b.succeeded += 1;
          else if (del.status === "failed" || del.status === "dlq") b.failed += 1;
          else if (del.status === "retrying") b.retrying += 1;
        }
        for (const att of attempts) {
          const b = ensureBucket(bucketKeyFor(att.createdAt));
          b.latencySum += att.durationMs;
          b.latencyCount += 1;
        }
        const series = Array.from(buckets.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)).map((b) => ({
          bucket: b.bucket,
          events: b.events,
          succeeded: b.succeeded,
          failed: b.failed,
          retrying: b.retrying,
          avgLatencyMs: b.latencyCount === 0 ? 0 : Math.round(b.latencySum / b.latencyCount)
        }));
        const endpointHealth = endpoints.filter((ep) => !params.endpointId || ep.id === params.endpointId).map((ep) => {
          const epDeliveries = deliveries.filter((d) => d.endpointId === ep.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          const epAttempts = attempts.filter((a) => a.endpointId === ep.id);
          const epFirstAttempts = epAttempts.filter((a) => a.attemptNumber === 1);
          const succ = epDeliveries.filter((d) => d.status === "succeeded").length;
          const dlq = epDeliveries.filter((d) => d.status === "dlq").length;
          const fail = epDeliveries.filter((d) => d.status === "failed" || d.status === "dlq").length;
          const term = succ + fail;
          const epDurations = epAttempts.map((a) => a.durationMs).sort((a, b) => a - b);
          const avg = epDurations.length === 0 ? 0 : Math.round(epDurations.reduce((acc, v) => acc + v, 0) / epDurations.length);
          const p95 = calcPercentile(epDurations, 95);
          const epFirstSuccRate = epFirstAttempts.length === 0 ? 100 : Number(
            (epFirstAttempts.filter((a) => a.success).length / epFirstAttempts.length * 100).toFixed(1)
          );
          return {
            endpointId: ep.id,
            url: ep.url,
            status: ep.status,
            circuitState: ep.circuitBreaker.state,
            consecutiveFailures: ep.circuitBreaker.consecutiveFailures,
            total: epDeliveries.length,
            succeeded: succ,
            failed: fail,
            dlqCount: dlq,
            successRatePercent: term === 0 ? 100 : Number((succ / term * 100).toFixed(1)),
            firstAttemptSuccessRatePercent: epFirstSuccRate,
            avgLatencyMs: avg,
            p95LatencyMs: p95,
            lastSuccessfulDeliveryAt: ep.lastSuccessfulDeliveryAt || null,
            lastFailedDeliveryAt: ep.lastFailedDeliveryAt || null,
            recentHistory: epDeliveries.slice(-12).map((d) => ({
              deliveryId: d.id,
              status: d.status,
              httpStatus: d.lastHttpStatus ?? null,
              timestamp: d.completedAt || d.lastAttemptAt || d.createdAt
            }))
          };
        });
        return {
          overview: {
            totalEvents,
            totalDeliveries,
            succeededDeliveries,
            failedDeliveries,
            dlqDeliveries,
            cancelledDeliveries,
            pendingDeliveries,
            successRatePercent,
            failureRatePercent,
            firstAttemptSuccessRatePercent,
            avgLatencyMs,
            p50LatencyMs,
            p95LatencyMs,
            p99LatencyMs,
            totalAttempts: attempts.length,
            retryCount
          },
          series,
          endpointHealth
        };
      }
      async getChangeStreamResumeToken(streamKey) {
        if (this.useMongo) {
          const found2 = await Models.ChangeStreamCursor.findOne({ streamKey }).lean();
          return found2?.resumeToken ?? null;
        }
        const found = this.snapshot.changeStreamCursors.find((c) => c.streamKey === streamKey);
        return found ? structuredClone(found.resumeToken) : null;
      }
      async saveChangeStreamResumeToken(streamKey, resumeToken) {
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Models.ChangeStreamCursor.updateOne(
            { streamKey },
            { $set: { resumeToken, updatedAtIso: nowIso } },
            { upsert: true }
          );
          return;
        }
        await this.runSerialized(async () => {
          const existing = this.snapshot.changeStreamCursors.find((c) => c.streamKey === streamKey);
          if (existing) {
            existing.resumeToken = resumeToken;
            existing.updatedAtIso = nowIso;
          } else {
            this.snapshot.changeStreamCursors.push({ streamKey, resumeToken, updatedAtIso: nowIso });
          }
        });
      }
      async clearChangeStreamResumeToken(streamKey) {
        if (this.useMongo) {
          await Models.ChangeStreamCursor.deleteOne({ streamKey });
          return;
        }
        await this.runSerialized(async () => {
          this.snapshot.changeStreamCursors = this.snapshot.changeStreamCursors.filter(
            (c) => c.streamKey !== streamKey
          );
        });
      }
      async getWorkspaceUsageThisMonth(workspaceId) {
        const nowDate = /* @__PURE__ */ new Date();
        const monthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1));
        const startIso = monthStart.toISOString();
        const monthKey = startIso.slice(0, 7);
        const counterKey = `${workspaceId}:${monthKey}`;
        if (this.useMongo) {
          const [endpoints, members, eventsThisMonth, deliveriesThisMonth, activeProcessing, counter2] = await Promise.all([
            Models.Endpoint.countDocuments({ workspaceId }),
            Models.WorkspaceMembership.countDocuments({ workspaceId }),
            Models.Event.countDocuments({ workspaceId, createdAt: { $gte: monthStart } }),
            Models.Delivery.countDocuments({ workspaceId, createdAt: { $gte: monthStart } }),
            Models.Delivery.countDocuments({ workspaceId, status: "processing" }),
            Models.WorkspaceUsageCounter.findOne({ key: counterKey }).lean()
          ]);
          return {
            endpoints,
            members,
            eventsThisMonth: Math.max(eventsThisMonth, counter2?.eventsCount ?? 0),
            deliveriesThisMonth: Math.max(deliveriesThisMonth, counter2?.deliveriesCount ?? 0),
            activeProcessing
          };
        }
        const counter = this.snapshot.workspaceUsageCounters.find((c) => c.key === counterKey);
        return {
          endpoints: this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId).length,
          members: this.snapshot.memberships.filter((m) => m.workspaceId === workspaceId).length,
          eventsThisMonth: Math.max(
            this.snapshot.events.filter(
              (e) => e.workspaceId === workspaceId && e.createdAt >= startIso
            ).length,
            counter?.eventsCount ?? 0
          ),
          deliveriesThisMonth: Math.max(
            this.snapshot.deliveries.filter(
              (d) => d.workspaceId === workspaceId && d.createdAt >= startIso
            ).length,
            counter?.deliveriesCount ?? 0
          ),
          activeProcessing: this.snapshot.deliveries.filter(
            (d) => d.workspaceId === workspaceId && d.status === "processing"
          ).length
        };
      }
      // ---------------- TEST RECEIVER ----------------
      async upsertTestReceiverConfig(cfg) {
        if (this.useMongo) {
          await Models.TestReceiverConfig.findOneAndUpdate(
            { token: cfg.token },
            { $set: cfg },
            { upsert: true, new: true }
          );
          return cfg;
        }
        return this.runSerialized(async () => {
          const existing = this.snapshot.testReceiverConfigs.find((c) => c.token === cfg.token);
          if (existing) Object.assign(existing, cfg);
          else this.snapshot.testReceiverConfigs.push(cfg);
          return structuredClone(cfg);
        });
      }
      async getTestReceiverConfig(token) {
        if (this.useMongo) {
          const found2 = await Models.TestReceiverConfig.findOne({ token }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.testReceiverConfigs.find((c) => c.token === token);
        return found ? structuredClone(found) : null;
      }
      async addTestReceiverCapture(capture) {
        const doc = {
          ...capture,
          id: `cap_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`
        };
        if (this.useMongo) {
          await Models.TestReceiverCapture.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.testReceiverCaptures.unshift(doc);
          if (this.snapshot.testReceiverCaptures.length > 200) {
            this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.slice(0, 200);
          }
          return structuredClone(doc);
        });
      }
      async listTestReceiverCaptures(workspaceId, token) {
        if (this.useMongo) {
          const query = { workspaceId };
          if (token) query.token = token;
          const rows = await Models.TestReceiverCapture.find(query).sort({ receivedAt: -1 }).limit(50).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.testReceiverCaptures.filter((c) => c.workspaceId === workspaceId && (!token || c.token === token)).slice(0, 50).map((c) => structuredClone(c));
      }
      // ---------------- ALERTS & NOTIFICATIONS ----------------
      buildDefaultAlertRules(workspaceId, createdByUserId, now = (/* @__PURE__ */ new Date()).toISOString()) {
        return [
          {
            id: `alr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId,
            name: "Retry Exhaustion (Moved to DLQ)",
            ruleType: "retry_exhausted",
            enabled: true,
            endpointId: null,
            consecutiveFailuresThreshold: 1,
            failureRateThresholdPercent: null,
            windowMinutes: 15,
            cooldownMinutes: 0,
            channels: { inApp: true, email: true },
            lastTriggeredAt: null,
            createdByUserId,
            createdAt: now,
            updatedAt: now
          },
          {
            id: `alr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId,
            name: "Delivery Failure Alert",
            ruleType: "delivery_failed",
            enabled: true,
            endpointId: null,
            consecutiveFailuresThreshold: 1,
            failureRateThresholdPercent: null,
            windowMinutes: 15,
            cooldownMinutes: 5,
            channels: { inApp: true, email: true },
            lastTriggeredAt: null,
            createdByUserId,
            createdAt: now,
            updatedAt: now
          },
          {
            id: `alr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId,
            name: "Endpoint Degraded / Failing",
            ruleType: "endpoint_failing",
            enabled: true,
            endpointId: null,
            consecutiveFailuresThreshold: 3,
            failureRateThresholdPercent: null,
            windowMinutes: 15,
            cooldownMinutes: 15,
            channels: { inApp: true, email: true },
            lastTriggeredAt: null,
            createdByUserId,
            createdAt: now,
            updatedAt: now
          },
          {
            id: `alr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId,
            name: "Endpoint Recovered",
            ruleType: "endpoint_recovered",
            enabled: true,
            endpointId: null,
            consecutiveFailuresThreshold: 1,
            failureRateThresholdPercent: null,
            windowMinutes: 15,
            cooldownMinutes: 5,
            channels: { inApp: true, email: true },
            lastTriggeredAt: null,
            createdByUserId,
            createdAt: now,
            updatedAt: now
          }
        ];
      }
      async seedDefaultAlertRules(workspaceId, createdByUserId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const rules = this.buildDefaultAlertRules(workspaceId, createdByUserId, now);
        if (this.useMongo) {
          const count = await Models.AlertRule.countDocuments({ workspaceId });
          if (count > 0) {
            const existing = await Models.AlertRule.find({ workspaceId }).sort({ createdAt: 1 }).lean();
            return existing.map((r) => stripMongoFields(r));
          }
          await Models.AlertRule.insertMany(rules);
          return rules;
        }
        return this.runSerialized(async () => {
          const existing = this.snapshot.alertRules.filter((r) => r.workspaceId === workspaceId);
          if (existing.length > 0) return structuredClone(existing);
          this.snapshot.alertRules.push(...rules);
          return structuredClone(rules);
        });
      }
      async listAlertRules(workspaceId) {
        if (this.useMongo) {
          const rows = await Models.AlertRule.find({ workspaceId }).sort({ createdAt: 1 }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.alertRules.filter((r) => r.workspaceId === workspaceId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => structuredClone(r));
      }
      async findAlertRuleById(workspaceId, ruleId) {
        if (this.useMongo) {
          const found2 = await Models.AlertRule.findOne({ id: ruleId, workspaceId }).lean();
          return found2 ? stripMongoFields(found2) : null;
        }
        const found = this.snapshot.alertRules.find((r) => r.id === ruleId && r.workspaceId === workspaceId);
        return found ? structuredClone(found) : null;
      }
      async createAlertRule(input) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const doc = {
          ...input,
          id: `alr_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          lastTriggeredAt: null,
          createdAt: now,
          updatedAt: now
        };
        if (this.useMongo) {
          await Models.AlertRule.create(doc);
          return doc;
        }
        return this.runSerialized(async () => {
          this.snapshot.alertRules.push(doc);
          return structuredClone(doc);
        });
      }
      async updateAlertRule(workspaceId, ruleId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.AlertRule.findOneAndUpdate(
            { id: ruleId, workspaceId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const rule = this.snapshot.alertRules.find((r) => r.id === ruleId && r.workspaceId === workspaceId);
          if (!rule) return null;
          Object.assign(rule, patch, { updatedAt: now });
          return structuredClone(rule);
        });
      }
      async deleteAlertRule(workspaceId, ruleId) {
        if (this.useMongo) {
          const res = await Models.AlertRule.deleteOne({ id: ruleId, workspaceId });
          return (res.deletedCount || 0) > 0;
        }
        return this.runSerialized(async () => {
          const before = this.snapshot.alertRules.length;
          this.snapshot.alertRules = this.snapshot.alertRules.filter(
            (r) => !(r.id === ruleId && r.workspaceId === workspaceId)
          );
          return this.snapshot.alertRules.length < before;
        });
      }
      async tryAcquireAlertDedupe(params) {
        const now = /* @__PURE__ */ new Date();
        const nowIso = now.toISOString();
        const ttlMs = Math.max(1, params.ttlMinutes) * 6e4;
        const expiresAtDate = new Date(now.getTime() + ttlMs);
        const expiresAt = expiresAtDate.toISOString();
        if (this.useMongo) {
          await Models.AlertDedupe.deleteMany({
            workspaceId: params.workspaceId,
            dedupeKey: params.dedupeKey,
            expiresAt: { $lte: nowIso }
          });
          try {
            await Models.AlertDedupe.create({
              id: `ded_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
              workspaceId: params.workspaceId,
              dedupeKey: params.dedupeKey,
              category: params.category,
              expiresAt,
              expiresAtDate
            });
            return true;
          } catch (err) {
            if (err?.code === 11e3) {
              return false;
            }
            throw err;
          }
        }
        return this.runSerialized(async () => {
          this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter((d) => d.expiresAt > nowIso);
          const exists = this.snapshot.alertDedupes.some(
            (d) => d.workspaceId === params.workspaceId && d.dedupeKey === params.dedupeKey
          );
          if (exists) return false;
          this.snapshot.alertDedupes.push({
            id: `ded_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            workspaceId: params.workspaceId,
            dedupeKey: params.dedupeKey,
            category: params.category,
            expiresAt,
            createdAt: nowIso
          });
          return true;
        });
      }
      async countRecentEndpointDeliveryOutcomes(workspaceId, endpointId, sinceIso) {
        if (this.useMongo) {
          const rows2 = await Models.DeliveryAttempt.find({
            workspaceId,
            endpointId,
            createdAt: { $gte: new Date(sinceIso) }
          }).select({ success: 1 }).lean();
          const succeeded2 = rows2.filter((r) => Boolean(r.success)).length;
          return { total: rows2.length, failed: rows2.length - succeeded2, succeeded: succeeded2 };
        }
        const rows = this.snapshot.deliveryAttempts.filter(
          (a) => a.workspaceId === workspaceId && a.endpointId === endpointId && a.createdAt >= sinceIso
        );
        const succeeded = rows.filter((r) => r.success).length;
        return { total: rows.length, failed: rows.length - succeeded, succeeded };
      }
      async createNotifications(inputs) {
        if (inputs.length === 0) return [];
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const docs = inputs.map((item) => ({
          ...item,
          id: `ntf_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          createdAt: now
        }));
        if (this.useMongo) {
          await Models.Notification.insertMany(docs);
          return docs;
        }
        return this.runSerialized(async () => {
          this.snapshot.notifications.unshift(...docs);
          if (this.snapshot.notifications.length > 5e3) {
            this.snapshot.notifications = this.snapshot.notifications.slice(0, 5e3);
          }
          return structuredClone(docs);
        });
      }
      async listNotifications(params) {
        const limit = Math.min(Math.max(params.limit || 30, 1), 100);
        if (this.useMongo) {
          const baseFilter = {
            workspaceId: params.workspaceId,
            userId: params.userId
          };
          const query = { ...baseFilter };
          if (params.unreadOnly) query.readAt = null;
          if (params.category) query.category = params.category;
          if (params.severity) query.severity = params.severity;
          if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
          const [rows, unreadCount2] = await Promise.all([
            Models.Notification.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean(),
            Models.Notification.countDocuments({ ...baseFilter, readAt: null })
          ]);
          const hasMore2 = rows.length > limit;
          const items2 = rows.slice(0, limit).map((r) => stripMongoFields(r));
          return {
            items: items2,
            nextCursor: hasMore2 ? items2[items2.length - 1].createdAt : null,
            unreadCount: unreadCount2
          };
        }
        const userAll = this.snapshot.notifications.filter(
          (n) => n.workspaceId === params.workspaceId && n.userId === params.userId
        );
        const unreadCount = userAll.filter((n) => !n.readAt).length;
        let list = userAll;
        if (params.unreadOnly) list = list.filter((n) => !n.readAt);
        if (params.category) list = list.filter((n) => n.category === params.category);
        if (params.severity) list = list.filter((n) => n.severity === params.severity);
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (params.cursor) list = list.filter((n) => n.createdAt < params.cursor);
        const hasMore = list.length > limit;
        const items = list.slice(0, limit).map((n) => structuredClone(n));
        return {
          items,
          nextCursor: hasMore ? items[items.length - 1].createdAt : null,
          unreadCount
        };
      }
      async countUnreadNotifications(workspaceId, userId) {
        if (this.useMongo) {
          return Models.Notification.countDocuments({ workspaceId, userId, readAt: null });
        }
        return this.snapshot.notifications.filter(
          (n) => n.workspaceId === workspaceId && n.userId === userId && !n.readAt
        ).length;
      }
      async markNotificationRead(workspaceId, userId, notificationId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const updated = await Models.Notification.findOneAndUpdate(
            { id: notificationId, workspaceId, userId },
            { $set: { readAt: now } },
            { new: true }
          ).lean();
          return updated ? stripMongoFields(updated) : null;
        }
        return this.runSerialized(async () => {
          const item = this.snapshot.notifications.find(
            (n) => n.id === notificationId && n.workspaceId === workspaceId && n.userId === userId
          );
          if (!item) return null;
          if (!item.readAt) item.readAt = now;
          return structuredClone(item);
        });
      }
      async markAllNotificationsRead(workspaceId, userId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const res = await Models.Notification.updateMany(
            { workspaceId, userId, readAt: null },
            { $set: { readAt: now } }
          );
          return res.modifiedCount || 0;
        }
        return this.runSerialized(async () => {
          let count = 0;
          for (const n of this.snapshot.notifications) {
            if (n.workspaceId === workspaceId && n.userId === userId && !n.readAt) {
              n.readAt = now;
              count++;
            }
          }
          return count;
        });
      }
      async getNotificationPreferences(workspaceId, userId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const defaultDoc = () => ({
          id: `npref_${crypto3.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          workspaceId,
          userId,
          inAppEnabled: true,
          emailEnabled: true,
          notifyOnDeliveryFailed: true,
          notifyOnRetryExhausted: true,
          notifyOnEndpointFailing: true,
          notifyOnEndpointRecovered: true,
          createdAt: now,
          updatedAt: now
        });
        if (this.useMongo) {
          const existing2 = await Models.NotificationPreference.findOne({ workspaceId, userId }).lean();
          return existing2 ? stripMongoFields(existing2) : defaultDoc();
        }
        const existing = this.snapshot.notificationPreferences.find(
          (p) => p.workspaceId === workspaceId && p.userId === userId
        );
        return existing ? structuredClone(existing) : defaultDoc();
      }
      async upsertNotificationPreferences(workspaceId, userId, patch) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          const existing = await Models.NotificationPreference.findOne({ workspaceId, userId }).lean();
          if (!existing) {
            const doc = {
              id: `npref_${crypto3.randomUUID().replace(/-/g, "").slice(0, 14)}`,
              workspaceId,
              userId,
              inAppEnabled: patch.inAppEnabled ?? true,
              emailEnabled: patch.emailEnabled ?? true,
              notifyOnDeliveryFailed: patch.notifyOnDeliveryFailed ?? true,
              notifyOnRetryExhausted: patch.notifyOnRetryExhausted ?? true,
              notifyOnEndpointFailing: patch.notifyOnEndpointFailing ?? true,
              notifyOnEndpointRecovered: patch.notifyOnEndpointRecovered ?? true,
              createdAt: now,
              updatedAt: now
            };
            await Models.NotificationPreference.create(doc);
            return doc;
          }
          const updated = await Models.NotificationPreference.findOneAndUpdate(
            { workspaceId, userId },
            { $set: { ...patch, updatedAt: now } },
            { new: true }
          ).lean();
          return stripMongoFields(updated);
        }
        return this.runSerialized(async () => {
          const existing = this.snapshot.notificationPreferences.find(
            (p) => p.workspaceId === workspaceId && p.userId === userId
          );
          if (existing) {
            Object.assign(existing, patch, { updatedAt: now });
            return structuredClone(existing);
          }
          const doc = {
            id: `npref_${crypto3.randomUUID().replace(/-/g, "").slice(0, 14)}`,
            workspaceId,
            userId,
            inAppEnabled: patch.inAppEnabled ?? true,
            emailEnabled: patch.emailEnabled ?? true,
            notifyOnDeliveryFailed: patch.notifyOnDeliveryFailed ?? true,
            notifyOnRetryExhausted: patch.notifyOnRetryExhausted ?? true,
            notifyOnEndpointFailing: patch.notifyOnEndpointFailing ?? true,
            notifyOnEndpointRecovered: patch.notifyOnEndpointRecovered ?? true,
            createdAt: now,
            updatedAt: now
          };
          this.snapshot.notificationPreferences.push(doc);
          return structuredClone(doc);
        });
      }
      // ---------------- PERMANENT ACCOUNT DELETION ----------------
      async markUserDeletingImmediate(userId) {
        this.revokedUserIds.add(userId);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        if (this.useMongo) {
          await Promise.all([
            Models.User.updateOne(
              { id: userId },
              { $set: { deletionStatus: "deleting", deletionStartedAt: now, updatedAt: now } }
            ),
            Models.RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now } })
          ]);
          return;
        }
        await this.runSerialized(async () => {
          const user = this.snapshot.users.find((u) => u.id === userId);
          if (user) {
            user.deletionStatus = "deleting";
            user.deletionStartedAt = now;
            user.updatedAt = now;
          }
          for (const tok of this.snapshot.refreshTokens) {
            if (tok.userId === userId && !tok.revokedAt) {
              tok.revokedAt = now;
            }
          }
        });
      }
      async findUsersPendingDeletion() {
        if (this.useMongo) {
          const rows = await Models.User.find({ deletionStatus: "deleting" }).lean();
          return rows.map((r) => stripMongoFields(r));
        }
        return this.snapshot.users.filter((u) => u.deletionStatus === "deleting").map((u) => structuredClone(u));
      }
      async listActiveDeliveryIdsForWorkspaces(workspaceIds) {
        if (workspaceIds.length === 0) return [];
        const activeStatuses = ["queued", "processing", "retrying"];
        if (this.useMongo) {
          const rows = await Models.Delivery.find(
            { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
            { id: 1 }
          ).lean();
          return rows.map((r) => String(r.id));
        }
        const wsSet = new Set(workspaceIds);
        return this.snapshot.deliveries.filter((d) => wsSet.has(d.workspaceId) && activeStatuses.includes(d.status)).map((d) => d.id);
      }
      async cancelDeliveriesForWorkspaces(workspaceIds) {
        if (workspaceIds.length === 0) return 0;
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const activeStatuses = ["queued", "processing", "retrying"];
        if (this.useMongo) {
          const res = await Models.Delivery.updateMany(
            { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
            {
              $set: {
                status: "cancelled",
                completedAt: now,
                nextAttemptAt: null,
                lastError: "Workspace deleted",
                updatedAt: now
              }
            }
          );
          return res.modifiedCount || 0;
        }
        return this.runSerialized(async () => {
          const wsSet = new Set(workspaceIds);
          let count = 0;
          for (const del of this.snapshot.deliveries) {
            if (wsSet.has(del.workspaceId) && activeStatuses.includes(del.status)) {
              del.status = "cancelled";
              del.completedAt = now;
              del.nextAttemptAt = null;
              del.lastError = "Workspace deleted";
              del.updatedAt = now;
              count++;
            }
          }
          return count;
        });
      }
      async getAccountDeletionPreflight(userId) {
        const user = await this.findUserById(userId);
        let memberships = [];
        let ownedWorkspaces = [];
        if (this.useMongo) {
          const [memRows, ownedRows] = await Promise.all([
            Models.WorkspaceMembership.find({ userId }).lean(),
            Models.Workspace.find({ ownerId: userId }).lean()
          ]);
          memberships = memRows.map((m) => stripMongoFields(m));
          ownedWorkspaces = ownedRows.map((w) => stripMongoFields(w));
        } else {
          memberships = this.snapshot.memberships.filter((m) => m.userId === userId).map((m) => structuredClone(m));
          ownedWorkspaces = this.snapshot.workspaces.filter((w) => w.ownerId === userId).map((w) => structuredClone(w));
        }
        const wsIdSet = /* @__PURE__ */ new Set([
          ...memberships.map((m) => m.workspaceId),
          ...ownedWorkspaces.map((w) => w.id)
        ]);
        const blockingOwnedSharedWorkspaces = [];
        const soloWorkspacesToDelete = [];
        const sharedMemberWorkspacesToLeave = [];
        const affectedSharedWorkspaceApiKeys = [];
        for (const wsId of wsIdSet) {
          const ws = await this.getWorkspaceById(wsId);
          if (!ws) continue;
          const members = await this.listWorkspaceMembers(wsId);
          const userMem = memberships.find((m) => m.workspaceId === wsId);
          const isOwner = ws.ownerId === userId || userMem?.role === "Owner";
          if (isOwner) {
            const otherMembers = members.filter((m) => m.userId !== userId);
            if (otherMembers.length > 0) {
              blockingOwnedSharedWorkspaces.push({
                workspaceId: ws.id,
                workspaceName: ws.name,
                workspaceSlug: ws.slug,
                memberCount: members.length,
                eligibleTransferTargets: otherMembers.map((m) => ({
                  userId: m.user.id,
                  name: m.user.name,
                  email: m.user.email,
                  role: m.role
                }))
              });
            } else {
              soloWorkspacesToDelete.push({
                workspaceId: ws.id,
                workspaceName: ws.name,
                workspaceSlug: ws.slug
              });
            }
          } else {
            sharedMemberWorkspacesToLeave.push({
              workspaceId: ws.id,
              workspaceName: ws.name,
              workspaceSlug: ws.slug,
              role: userMem?.role
            });
            const wsKeys = await this.listApiKeys(ws.id);
            const createdByDeletingUser = wsKeys.filter((k) => k.createdByUserId === userId);
            if (createdByDeletingUser.length > 0) {
              const ownerMember = members.find((m) => m.user.id === ws.ownerId);
              const ownerUser = ownerMember?.user || await this.findUserById(ws.ownerId);
              affectedSharedWorkspaceApiKeys.push({
                workspaceId: ws.id,
                workspaceName: ws.name,
                workspaceSlug: ws.slug,
                newOwnerUserId: ws.ownerId,
                newOwnerName: ownerUser?.name || "Workspace Owner",
                apiKeys: createdByDeletingUser.map((k) => ({
                  id: k.id,
                  name: k.name,
                  keyPrefix: k.keyPrefix,
                  revokedAt: k.revokedAt || null
                }))
              });
            }
          }
        }
        const hasPassword = Boolean(user && user.passwordHash && !user.passwordHash.startsWith("!"));
        const oauthProviders = (user?.oauthProviders || []).map((p) => p.provider);
        const canUseEmailOtp = Boolean(user?.email && user.emailVerified);
        return {
          canDelete: blockingOwnedSharedWorkspaces.length === 0,
          blockingOwnedSharedWorkspaces,
          soloWorkspacesToDelete,
          sharedMemberWorkspacesToLeave,
          affectedSharedWorkspaceApiKeys,
          authMethods: {
            hasPassword,
            oauthProviders,
            canUseEmailOtp
          }
        };
      }
      sanitizeAuditMetadataForDeletedUser(metadata, userId, userEmail) {
        const cleaned = {};
        const lowerEmail = userEmail.toLowerCase();
        for (const [k, v] of Object.entries(metadata || {})) {
          const keyLower = k.toLowerCase();
          if (keyLower.includes("email") || keyLower === "name" || keyLower === "username") {
            continue;
          }
          if (typeof v === "string" && (v.toLowerCase() === lowerEmail || v === userId)) {
            cleaned[k] = "[deleted]";
            continue;
          }
          cleaned[k] = v;
        }
        return cleaned;
      }
      async executeAccountDeletionCleanup(params) {
        const { userId, soloWorkspaceIds, sharedMemberWorkspaceIds, hooks } = params;
        const normEmail = params.userEmail.toLowerCase().trim();
        const soloWsSet = new Set(soloWorkspaceIds);
        const sharedWsSet = new Set(sharedMemberWorkspaceIds);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        this.revokedUserIds.add(userId);
        if (this.useMongo) {
          const runMongoSteps = async (session) => {
            const opt = session ? { session } : void 0;
            if (hooks?.onBeforeStep) await hooks.onBeforeStep("revoke_auth_and_tokens");
            await Models.User.updateOne(
              { id: userId },
              { $set: { deletionStatus: "deleting", deletionStartedAt: now, updatedAt: now } },
              opt
            );
            await Promise.all([
              Models.RefreshToken.deleteMany({ userId }, opt),
              Models.EmailVerificationToken.deleteMany({ userId }, opt),
              Models.PasswordResetToken.deleteMany({ userId }, opt),
              Models.PendingRegistration.deleteMany({ email: normEmail }, opt),
              Models.AccountDeletionChallenge.deleteMany({ userId }, opt)
            ]);
            if (hooks?.onBeforeStep) await hooks.onBeforeStep("purge_solo_workspace_delivery_pipeline");
            if (soloWorkspaceIds.length > 0) {
              await Promise.all([
                Models.OutboxRecord.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.DeliveryJob.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.DeliveryAttempt.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.Delivery.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.Event.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.Endpoint.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.TestReceiverCapture.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.TestReceiverConfig.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.AlertRule.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
                Models.AlertDedupe.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt)
              ]);
            }
            if (hooks?.onBeforeStep) await hooks.onBeforeStep("purge_keys_invitations_memberships");
            const sharedKeysQuery = Models.ApiKey.find(
              soloWorkspaceIds.length > 0 ? { createdByUserId: userId, workspaceId: { $nin: soloWorkspaceIds } } : { createdByUserId: userId }
            );
            if (session) sharedKeysQuery.session(session);
            const sharedKeysToTransfer = await sharedKeysQuery.lean();
            const sharedInvitesQuery = Models.WorkspaceInvitation.find(
              soloWorkspaceIds.length > 0 ? { invitedByUserId: userId, email: { $ne: normEmail }, workspaceId: { $nin: soloWorkspaceIds } } : { invitedByUserId: userId, email: { $ne: normEmail } }
            );
            if (session) sharedInvitesQuery.session(session);
            const sharedInvitesToTransfer = await sharedInvitesQuery.lean();
            const transferWorkspaceIds = Array.from(
              /* @__PURE__ */ new Set([
                ...sharedKeysToTransfer.map((k) => k.workspaceId),
                ...sharedInvitesToTransfer.map((i) => i.workspaceId)
              ])
            );
            const workspaceOwnerMap = /* @__PURE__ */ new Map();
            if (transferWorkspaceIds.length > 0) {
              const wsQuery = Models.Workspace.find({ id: { $in: transferWorkspaceIds } });
              if (session) wsQuery.session(session);
              const wsRows = await wsQuery.lean();
              for (const wsRow of wsRows) {
                if (wsRow.ownerId && wsRow.ownerId !== userId) {
                  workspaceOwnerMap.set(wsRow.id, wsRow.ownerId);
                }
              }
            }
            for (const sharedKey of sharedKeysToTransfer) {
              const targetOwnerId = workspaceOwnerMap.get(sharedKey.workspaceId);
              if (!targetOwnerId) continue;
              await Models.ApiKey.updateOne(
                { id: sharedKey.id },
                { $set: { createdByUserId: targetOwnerId } },
                opt
              );
              const transferAuditLog = {
                id: `aud_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
                workspaceId: sharedKey.workspaceId,
                actorId: "system",
                actorType: "system",
                actorLabel: "System",
                action: "api_key.ownership_transferred_on_account_deletion",
                resourceType: "api_key",
                resourceId: sharedKey.id,
                correlationId: `del_${crypto3.randomUUID().slice(0, 8)}`,
                metadata: {
                  keyPrefix: sharedKey.keyPrefix,
                  newOwnerUserId: targetOwnerId,
                  reason: "creator_account_deleted"
                },
                createdAt: now
              };
              if (session) {
                await Models.AuditLog.create([transferAuditLog], { session });
              } else {
                await Models.AuditLog.create(transferAuditLog);
              }
            }
            for (const sharedInvite of sharedInvitesToTransfer) {
              const targetOwnerId = workspaceOwnerMap.get(sharedInvite.workspaceId);
              if (!targetOwnerId) continue;
              await Models.WorkspaceInvitation.updateOne(
                { id: sharedInvite.id },
                { $set: { invitedByUserId: targetOwnerId } },
                opt
              );
            }
            await Promise.all([
              ...soloWorkspaceIds.length > 0 ? [Models.ApiKey.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt)] : [],
              Models.WorkspaceInvitation.deleteMany(
                soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { email: normEmail }] } : { email: normEmail },
                opt
              ),
              Models.WorkspaceMembership.deleteMany(
                soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId },
                opt
              ),
              Models.Notification.deleteMany(
                soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId },
                opt
              ),
              Models.NotificationPreference.deleteMany(
                soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId },
                opt
              )
            ]);
            if (hooks?.onBeforeStep) await hooks.onBeforeStep("sanitize_and_purge_audit_logs");
            if (soloWorkspaceIds.length > 0) {
              await Models.AuditLog.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt);
            }
            if (sharedMemberWorkspaceIds.length > 0) {
              const sharedActorLogsQuery = Models.AuditLog.find({
                workspaceId: { $in: sharedMemberWorkspaceIds },
                actorId: userId
              });
              if (session) sharedActorLogsQuery.session(session);
              const sharedActorLogs = await sharedActorLogsQuery.lean();
              for (const logRow of sharedActorLogs) {
                const sanitizedMeta = this.sanitizeAuditMetadataForDeletedUser(
                  logRow.metadata || {},
                  userId,
                  normEmail
                );
                await Models.AuditLog.updateOne(
                  { id: logRow.id },
                  {
                    $set: {
                      actorId: "deleted_user",
                      actorLabel: "[deleted user]",
                      metadata: sanitizedMeta
                    }
                  },
                  opt
                );
              }
            }
            if (hooks?.onBeforeStep) await hooks.onBeforeStep("delete_solo_workspaces_and_user");
            if (soloWorkspaceIds.length > 0) {
              await Models.Workspace.deleteMany({ id: { $in: soloWorkspaceIds } }, opt);
            }
            await Models.User.deleteOne({ id: userId }, opt);
          };
          if (this.mongoReplicaSet && !hooks) {
            const session = await mongoose2.startSession();
            try {
              await session.withTransaction(async () => {
                await runMongoSteps(session);
              });
            } finally {
              await session.endSession();
            }
            return;
          }
          await runMongoSteps(null);
          return;
        }
        const executeLocalStep1 = () => {
          const user = this.snapshot.users.find((u) => u.id === userId);
          if (user) {
            user.deletionStatus = "deleting";
            user.deletionStartedAt = now;
            user.updatedAt = now;
          }
          this.snapshot.refreshTokens = this.snapshot.refreshTokens.filter((t) => t.userId !== userId);
          this.snapshot.emailVerificationTokens = this.snapshot.emailVerificationTokens.filter(
            (t) => t.userId !== userId
          );
          this.snapshot.passwordResetTokens = this.snapshot.passwordResetTokens.filter(
            (t) => t.userId !== userId
          );
          this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter(
            (p) => p.email !== normEmail
          );
          this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
            (c) => c.userId !== userId
          );
        };
        const executeLocalStep2 = () => {
          if (soloWsSet.size === 0) return;
          this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter((o) => !soloWsSet.has(o.workspaceId));
          this.snapshot.deliveryJobs = this.snapshot.deliveryJobs.filter((j) => !soloWsSet.has(j.workspaceId));
          this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
            (a) => !soloWsSet.has(a.workspaceId)
          );
          this.snapshot.deliveries = this.snapshot.deliveries.filter((d) => !soloWsSet.has(d.workspaceId));
          this.snapshot.events = this.snapshot.events.filter((e) => !soloWsSet.has(e.workspaceId));
          this.snapshot.endpoints = this.snapshot.endpoints.filter((e) => !soloWsSet.has(e.workspaceId));
          this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.filter(
            (c) => !soloWsSet.has(c.workspaceId)
          );
          this.snapshot.testReceiverConfigs = this.snapshot.testReceiverConfigs.filter(
            (c) => !soloWsSet.has(c.workspaceId)
          );
          this.snapshot.alertRules = this.snapshot.alertRules.filter(
            (r) => !soloWsSet.has(r.workspaceId)
          );
          this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter(
            (d) => !soloWsSet.has(d.workspaceId)
          );
        };
        const executeLocalStep3 = () => {
          this.snapshot.apiKeys = this.snapshot.apiKeys.filter((k) => !soloWsSet.has(k.workspaceId));
          for (const sharedKey of this.snapshot.apiKeys) {
            if (sharedKey.createdByUserId === userId) {
              const ws = this.snapshot.workspaces.find((w) => w.id === sharedKey.workspaceId);
              if (ws && ws.ownerId && ws.ownerId !== userId) {
                sharedKey.createdByUserId = ws.ownerId;
                this.snapshot.auditLogs.push({
                  id: `aud_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`,
                  workspaceId: sharedKey.workspaceId,
                  actorId: "system",
                  actorType: "system",
                  actorLabel: "System",
                  action: "api_key.ownership_transferred_on_account_deletion",
                  resourceType: "api_key",
                  resourceId: sharedKey.id,
                  correlationId: `del_${crypto3.randomUUID().slice(0, 8)}`,
                  metadata: {
                    keyPrefix: sharedKey.keyPrefix,
                    newOwnerUserId: ws.ownerId,
                    reason: "creator_account_deleted"
                  },
                  createdAt: now
                });
              }
            }
          }
          this.snapshot.invitations = this.snapshot.invitations.filter(
            (i) => !soloWsSet.has(i.workspaceId) && i.email.toLowerCase() !== normEmail
          );
          for (const sharedInvite of this.snapshot.invitations) {
            if (sharedInvite.invitedByUserId === userId) {
              const ws = this.snapshot.workspaces.find((w) => w.id === sharedInvite.workspaceId);
              if (ws && ws.ownerId && ws.ownerId !== userId) {
                sharedInvite.invitedByUserId = ws.ownerId;
              }
            }
          }
          this.snapshot.memberships = this.snapshot.memberships.filter(
            (m) => !soloWsSet.has(m.workspaceId) && m.userId !== userId
          );
          this.snapshot.notifications = this.snapshot.notifications.filter(
            (n) => !soloWsSet.has(n.workspaceId) && n.userId !== userId
          );
          this.snapshot.notificationPreferences = this.snapshot.notificationPreferences.filter(
            (p) => !soloWsSet.has(p.workspaceId) && p.userId !== userId
          );
        };
        const executeLocalStep4 = () => {
          this.snapshot.auditLogs = this.snapshot.auditLogs.filter((l) => !soloWsSet.has(l.workspaceId));
          if (sharedWsSet.size > 0) {
            for (const logEntry of this.snapshot.auditLogs) {
              if (sharedWsSet.has(logEntry.workspaceId) && logEntry.actorId === userId) {
                logEntry.actorId = "deleted_user";
                logEntry.actorLabel = "[deleted user]";
                logEntry.metadata = this.sanitizeAuditMetadataForDeletedUser(
                  logEntry.metadata || {},
                  userId,
                  normEmail
                );
              }
            }
          }
        };
        const executeLocalStep5 = () => {
          this.snapshot.workspaces = this.snapshot.workspaces.filter((w) => !soloWsSet.has(w.id));
          this.snapshot.users = this.snapshot.users.filter((u) => u.id !== userId);
        };
        if (hooks?.onBeforeStep) {
          await hooks.onBeforeStep("revoke_auth_and_tokens");
          await this.runSerialized(async () => executeLocalStep1());
          await hooks.onBeforeStep("purge_solo_workspace_delivery_pipeline");
          await this.runSerialized(async () => executeLocalStep2());
          await hooks.onBeforeStep("purge_keys_invitations_memberships");
          await this.runSerialized(async () => executeLocalStep3());
          await hooks.onBeforeStep("sanitize_and_purge_audit_logs");
          await this.runSerialized(async () => executeLocalStep4());
          await hooks.onBeforeStep("delete_solo_workspaces_and_user");
          await this.runSerialized(async () => executeLocalStep5());
          return;
        }
        await this.runSerialized(async () => {
          executeLocalStep1();
          executeLocalStep2();
          executeLocalStep3();
          executeLocalStep4();
          executeLocalStep5();
        });
      }
      async inspectUserDataPresenceForTesting(userId, userEmail, soloWorkspaceIds) {
        const normEmail = userEmail.toLowerCase().trim();
        const soloWsSet = new Set(soloWorkspaceIds);
        if (this.useMongo) {
          const [
            users,
            pendingRegistrations,
            refreshTokens,
            emailVerificationTokens,
            passwordResetTokens,
            apiKeysByUserOrSolo,
            membershipsByUserOrSolo,
            invitationsByUserEmailOrSolo,
            soloWorkspaces,
            endpointsInSolo,
            eventsInSolo,
            deliveriesInSolo,
            deliveryAttemptsInSolo,
            outboxInSolo,
            auditLogsInSolo,
            testReceiverConfigsInSolo,
            testReceiverCapturesInSolo,
            notificationsByUserOrSolo,
            alertRulesInSolo,
            notificationPreferencesByUserOrSolo
          ] = await Promise.all([
            Models.User.countDocuments({ id: userId }),
            Models.PendingRegistration.countDocuments({ email: normEmail }),
            Models.RefreshToken.countDocuments({ userId }),
            Models.EmailVerificationToken.countDocuments({ userId }),
            Models.PasswordResetToken.countDocuments({ userId }),
            Models.ApiKey.countDocuments(
              soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { createdByUserId: userId }] } : { createdByUserId: userId }
            ),
            Models.WorkspaceMembership.countDocuments(
              soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId }
            ),
            Models.WorkspaceInvitation.countDocuments(
              soloWorkspaceIds.length > 0 ? {
                $or: [
                  { workspaceId: { $in: soloWorkspaceIds } },
                  { email: normEmail },
                  { invitedByUserId: userId }
                ]
              } : { $or: [{ email: normEmail }, { invitedByUserId: userId }] }
            ),
            soloWorkspaceIds.length > 0 ? Models.Workspace.countDocuments({ id: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.Endpoint.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.Event.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.Delivery.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.DeliveryAttempt.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.OutboxRecord.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.AuditLog.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.TestReceiverConfig.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            soloWorkspaceIds.length > 0 ? Models.TestReceiverCapture.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            Models.Notification.countDocuments(
              soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId }
            ),
            soloWorkspaceIds.length > 0 ? Models.AlertRule.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
            Models.NotificationPreference.countDocuments(
              soloWorkspaceIds.length > 0 ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] } : { userId }
            )
          ]);
          return {
            users,
            pendingRegistrations,
            refreshTokens,
            emailVerificationTokens,
            passwordResetTokens,
            apiKeysByUserOrSolo,
            membershipsByUserOrSolo,
            invitationsByUserEmailOrSolo,
            soloWorkspaces,
            endpointsInSolo,
            eventsInSolo,
            deliveriesInSolo,
            deliveryAttemptsInSolo,
            outboxInSolo,
            auditLogsInSolo,
            testReceiverConfigsInSolo,
            testReceiverCapturesInSolo,
            notificationsByUserOrSolo,
            alertRulesInSolo,
            notificationPreferencesByUserOrSolo
          };
        }
        return {
          users: this.snapshot.users.filter((u) => u.id === userId).length,
          pendingRegistrations: this.snapshot.pendingRegistrations.filter((p) => p.email === normEmail).length,
          refreshTokens: this.snapshot.refreshTokens.filter((t) => t.userId === userId).length,
          emailVerificationTokens: this.snapshot.emailVerificationTokens.filter((t) => t.userId === userId).length,
          passwordResetTokens: this.snapshot.passwordResetTokens.filter((t) => t.userId === userId).length,
          apiKeysByUserOrSolo: this.snapshot.apiKeys.filter(
            (k) => soloWsSet.has(k.workspaceId) || k.createdByUserId === userId
          ).length,
          membershipsByUserOrSolo: this.snapshot.memberships.filter(
            (m) => soloWsSet.has(m.workspaceId) || m.userId === userId
          ).length,
          invitationsByUserEmailOrSolo: this.snapshot.invitations.filter(
            (i) => soloWsSet.has(i.workspaceId) || i.email.toLowerCase() === normEmail || i.invitedByUserId === userId
          ).length,
          soloWorkspaces: this.snapshot.workspaces.filter((w) => soloWsSet.has(w.id)).length,
          endpointsInSolo: this.snapshot.endpoints.filter((e) => soloWsSet.has(e.workspaceId)).length,
          eventsInSolo: this.snapshot.events.filter((e) => soloWsSet.has(e.workspaceId)).length,
          deliveriesInSolo: this.snapshot.deliveries.filter((d) => soloWsSet.has(d.workspaceId)).length,
          deliveryAttemptsInSolo: this.snapshot.deliveryAttempts.filter((a) => soloWsSet.has(a.workspaceId)).length,
          outboxInSolo: this.snapshot.outboxRecords.filter((o) => soloWsSet.has(o.workspaceId)).length,
          auditLogsInSolo: this.snapshot.auditLogs.filter((l) => soloWsSet.has(l.workspaceId)).length,
          testReceiverConfigsInSolo: this.snapshot.testReceiverConfigs.filter((c) => soloWsSet.has(c.workspaceId)).length,
          testReceiverCapturesInSolo: this.snapshot.testReceiverCaptures.filter((c) => soloWsSet.has(c.workspaceId)).length,
          notificationsByUserOrSolo: this.snapshot.notifications.filter(
            (n) => soloWsSet.has(n.workspaceId) || n.userId === userId
          ).length,
          alertRulesInSolo: this.snapshot.alertRules.filter((r) => soloWsSet.has(r.workspaceId)).length,
          notificationPreferencesByUserOrSolo: this.snapshot.notificationPreferences.filter(
            (p) => soloWsSet.has(p.workspaceId) || p.userId === userId
          ).length
        };
      }
    };
    __publicField(DatabaseService, "activeMongoInstances", 0);
    DatabaseService = __decorateClass([
      Injectable3(),
      __decorateParam(0, Inject3(AppConfigService))
    ], DatabaseService);
  }
});

// apps/api/src/common/realtime-bus.service.ts
import crypto4 from "node:crypto";
import { EventEmitter } from "node:events";
import { Inject as Inject5, Injectable as Injectable5, Optional } from "@nestjs/common";
function isInvalidResumeTokenError(err) {
  if (!err || typeof err !== "object") return false;
  const code = err.code;
  const codeName = String(err.codeName || "");
  const msg = String(err.message || "");
  if (code === 260 || code === 280 || code === 286 || code === 40573) return true;
  if (codeName === "ChangeStreamHistoryLost" || codeName === "InvalidResumeToken") return true;
  return /resume token|ChangeStreamHistoryLost|oplog|not found in oplog|cannot resume/i.test(msg);
}
var RealtimeBusService;
var init_realtime_bus_service = __esm({
  "apps/api/src/common/realtime-bus.service.ts"() {
    "use strict";
    init_app_config_service();
    init_database_service();
    init_schemas();
    RealtimeBusService = class {
      constructor(config, db) {
        this.config = config;
        this.db = db;
        this.emitter.setMaxListeners(500);
      }
      config;
      db;
      emitter = new EventEmitter();
      instanceId = `rt_${crypto4.randomBytes(6).toString("hex")}`;
      seenIds = /* @__PURE__ */ new Set();
      seenOrder = [];
      activeSubscribers = 0;
      changeStream = null;
      pollTimer = null;
      reconnectTimer = null;
      reconnectAttempt = 0;
      startingStream = false;
      pollingInFlight = false;
      lastCursorDate = /* @__PURE__ */ new Date();
      lastCursorId = null;
      resumeToken = null;
      stopped = false;
      get streamKey() {
        return `realtime_events:${this.config?.serviceRole || "all"}`;
      }
      onModuleInit() {
        this.stopped = false;
      }
      async onModuleDestroy() {
        await this.close();
      }
      async close() {
        this.stopped = true;
        await this.stopMongoWatcher();
      }
      rememberEventId(id) {
        if (this.seenIds.has(id)) return false;
        this.seenIds.add(id);
        this.seenOrder.push(id);
        if (this.seenOrder.length > 5e3) {
          const oldest = this.seenOrder.shift();
          if (oldest) this.seenIds.delete(oldest);
        }
        return true;
      }
      advanceKeysetCursor(createdAtDate, rawId) {
        if (!createdAtDate) return;
        const ts = createdAtDate instanceof Date ? createdAtDate : new Date(createdAtDate);
        if (Number.isNaN(ts.getTime())) return;
        const prevMs = this.lastCursorDate.getTime();
        const nextMs = ts.getTime();
        if (nextMs > prevMs) {
          this.lastCursorDate = ts;
          this.lastCursorId = rawId ?? null;
        } else if (nextMs === prevMs && rawId !== void 0 && rawId !== null) {
          if (this.lastCursorId === null || String(rawId).localeCompare(String(this.lastCursorId)) > 0) {
            this.lastCursorId = rawId;
          }
        }
      }
      emitLocal(message) {
        this.emitter.emit(`ws:${message.workspaceId}`, message);
      }
      publish(message) {
        this.emitLocal(message);
        if (this.db?.isUsingMongo()) {
          const eventId = `rte_${crypto4.randomUUID().replace(/-/g, "").slice(0, 18)}`;
          this.rememberEventId(eventId);
          void Models.RealtimeEvent.create({
            id: eventId,
            workspaceId: message.workspaceId,
            kind: message.kind,
            originInstanceId: this.instanceId,
            payload: message,
            createdAtDate: /* @__PURE__ */ new Date()
          }).catch((err) => {
            this.config?.logger.debug(
              { err: err.message },
              "Failed to persist cross-process realtime event"
            );
          });
        }
      }
      subscribeWorkspace(workspaceId, listener) {
        const channel = `ws:${workspaceId}`;
        this.emitter.on(channel, listener);
        this.activeSubscribers += 1;
        if (this.activeSubscribers === 1) {
          this.ensureMongoWatcher();
        }
        return () => {
          this.emitter.off(channel, listener);
          this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
          if (this.activeSubscribers === 0) {
            void this.stopMongoWatcher();
          }
        };
      }
      ensureMongoWatcher() {
        if (this.stopped || this.activeSubscribers <= 0 || !this.db?.isUsingMongo() || this.config?.isServerless) {
          return;
        }
        if (this.db.isReplicaSet()) {
          if (!this.changeStream && !this.startingStream) {
            void this.openChangeStreamWithResume();
          }
          return;
        }
        this.startPollingFallback();
      }
      async openChangeStreamWithResume() {
        if (this.stopped || this.activeSubscribers <= 0 || !this.db?.isUsingMongo() || !this.db.isReplicaSet() || this.config?.isServerless || this.changeStream || this.startingStream) {
          return;
        }
        this.startingStream = true;
        try {
          if (!this.resumeToken) {
            this.resumeToken = await this.db.getChangeStreamResumeToken(this.streamKey).catch(() => null);
          }
          if (this.stopped || this.activeSubscribers <= 0) return;
          const options = { fullDocument: "updateLookup" };
          if (this.resumeToken) {
            options.resumeAfter = this.resumeToken;
          }
          const stream = Models.RealtimeEvent.watch(
            [{ $match: { operationType: "insert" } }],
            options
          );
          const handleDisconnectOrError = (err, reason) => {
            if (this.changeStream === stream) {
              this.changeStream = null;
            }
            void stream.close().catch(() => void 0);
            const invalidToken = isInvalidResumeTokenError(err);
            if (invalidToken) {
              this.resumeToken = null;
              void this.db?.clearChangeStreamResumeToken(this.streamKey).catch(() => void 0);
              this.config?.logger.warn(
                { err: err?.message, reason },
                "Realtime Change Stream resume token invalidated; cleared token and catching up via poll"
              );
              void this.pollMongoEvents();
            } else if (!this.stopped && this.activeSubscribers > 0) {
              this.config?.logger.warn(
                { err: err?.message, reason },
                "Realtime MongoDB change stream interrupted; activating polling fallback and scheduling reconnect"
              );
            }
            if (!this.stopped && this.activeSubscribers > 0) {
              this.startPollingFallback();
              this.scheduleChangeStreamReconnect(invalidToken);
            }
          };
          stream.on("change", (change) => {
            this.reconnectAttempt = 0;
            const changeObj = change;
            if (changeObj._id) {
              this.resumeToken = changeObj._id;
              void this.db?.saveChangeStreamResumeToken(this.streamKey, changeObj._id).catch(() => void 0);
            }
            const fullDoc = changeObj.fullDocument;
            if (!fullDoc || !fullDoc.id || !fullDoc.payload) return;
            this.advanceKeysetCursor(fullDoc.createdAtDate, fullDoc._id);
            if (fullDoc.originInstanceId === this.instanceId) return;
            if (!this.rememberEventId(fullDoc.id)) return;
            this.emitLocal(fullDoc.payload);
          });
          stream.on("invalidate", () => {
            handleDisconnectOrError(new Error("ChangeStream invalidated"), "invalidate");
          });
          stream.on("error", (err) => {
            handleDisconnectOrError(err, "error");
          });
          stream.on("close", () => {
            if (!this.stopped && this.activeSubscribers > 0 && this.changeStream === stream) {
              handleDisconnectOrError(new Error("ChangeStream closed unexpectedly"), "close");
            }
          });
          this.changeStream = stream;
          await this.pollMongoEvents();
          if (this.changeStream === stream && !this.stopped && this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
          }
        } catch (err) {
          if (isInvalidResumeTokenError(err)) {
            this.resumeToken = null;
            await this.db?.clearChangeStreamResumeToken(this.streamKey).catch(() => void 0);
          }
          this.config?.logger.warn(
            { err: err.message },
            "Unable to open MongoDB change stream; using polling fallback and retrying"
          );
          this.startPollingFallback();
          this.scheduleChangeStreamReconnect(isInvalidResumeTokenError(err));
        } finally {
          this.startingStream = false;
        }
      }
      scheduleChangeStreamReconnect(immediate = false) {
        if (this.stopped || this.activeSubscribers <= 0 || !this.db?.isUsingMongo() || !this.db.isReplicaSet() || this.config?.isServerless || this.reconnectTimer || this.changeStream) {
          return;
        }
        const baseMs = process.env.NODE_ENV === "test" ? 60 : 500;
        const maxMs = process.env.NODE_ENV === "test" ? 1e3 : 3e4;
        const delayMs = immediate ? 25 : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.reconnectAttempt, 7)));
        this.reconnectAttempt += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          void this.openChangeStreamWithResume();
        }, delayMs);
        this.reconnectTimer.unref();
      }
      startPollingFallback() {
        if (this.pollTimer || this.stopped || this.activeSubscribers <= 0 || !this.db?.isUsingMongo() || this.config?.isServerless) {
          return;
        }
        this.pollTimer = setInterval(() => {
          void this.pollMongoEvents();
        }, 300);
        this.pollTimer.unref();
      }
      async pollMongoEvents() {
        if (this.stopped || this.activeSubscribers <= 0 || !this.db?.isUsingMongo() || this.pollingInFlight) {
          return 0;
        }
        this.pollingInFlight = true;
        let emitted = 0;
        try {
          while (!this.stopped && this.activeSubscribers > 0) {
            const keysetFilter = this.lastCursorId !== null && this.lastCursorId !== void 0 ? {
              $or: [
                { createdAtDate: { $gt: this.lastCursorDate } },
                { createdAtDate: this.lastCursorDate, _id: { $gt: this.lastCursorId } }
              ]
            } : { createdAtDate: { $gte: this.lastCursorDate } };
            const rows = await Models.RealtimeEvent.find({
              ...keysetFilter,
              originInstanceId: { $ne: this.instanceId }
            }).sort({ createdAtDate: 1, _id: 1 }).limit(100).lean();
            if (rows.length === 0) break;
            for (const row of rows) {
              this.advanceKeysetCursor(row.createdAtDate, row._id);
              if (!row.id || !row.payload) continue;
              if (!this.rememberEventId(row.id)) continue;
              this.emitLocal(row.payload);
              emitted += 1;
            }
            if (rows.length < 100) break;
          }
          return emitted;
        } catch {
          return emitted;
        } finally {
          this.pollingInFlight = false;
        }
      }
      getWatcherStateForTesting() {
        return {
          hasChangeStream: Boolean(this.changeStream),
          hasPollTimer: Boolean(this.pollTimer),
          hasReconnectTimer: Boolean(this.reconnectTimer),
          reconnectAttempt: this.reconnectAttempt,
          hasResumeToken: Boolean(this.resumeToken),
          lastCursorIso: this.lastCursorDate.toISOString()
        };
      }
      async stopMongoWatcher() {
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = null;
        }
        if (this.changeStream) {
          const stream = this.changeStream;
          this.changeStream = null;
          await stream.close().catch(() => void 0);
        }
      }
    };
    RealtimeBusService = __decorateClass([
      Injectable5(),
      __decorateParam(0, Optional()),
      __decorateParam(0, Inject5(AppConfigService)),
      __decorateParam(1, Optional()),
      __decorateParam(1, Inject5(DatabaseService))
    ], RealtimeBusService);
  }
});

// apps/api/api/index.ts
import "reflect-metadata";
import { NestFactory as NestFactory2 } from "@nestjs/core";

// apps/api/src/app.bootstrap.ts
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import express from "express";

// apps/api/src/app.module.ts
import { Module as Module19 } from "@nestjs/common";

// apps/api/src/common/common.module.ts
import { Global, Module } from "@nestjs/common";

// apps/api/src/common/crypto.service.ts
init_app_config_service();
import crypto2 from "node:crypto";
import { Inject, Injectable as Injectable2 } from "@nestjs/common";
import argon2 from "argon2";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
function constantTimeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto2.timingSafeEqual(bufA, bufB);
}
function verifyWebhookSignature(params) {
  const tolerance = params.toleranceSeconds ?? 300;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1e3);
  const ts = Number(params.timestampHeader);
  if (!Number.isFinite(ts) || ts <= 0) {
    return { valid: false, reason: "Invalid timestamp header" };
  }
  if (Math.abs(now - ts) > tolerance) {
    return { valid: false, reason: "Timestamp outside replay tolerance window" };
  }
  const parts = Object.fromEntries(
    params.signatureHeader.split(",").map((segment) => {
      const idx = segment.indexOf("=");
      return idx > 0 ? [segment.slice(0, idx).trim(), segment.slice(idx + 1).trim()] : [segment, ""];
    })
  );
  const headerTs = Number(parts.t);
  if (headerTs !== ts) {
    return { valid: false, reason: "Signature timestamp mismatch" };
  }
  const candidates = [parts.v1, parts.v1_prev].filter(Boolean);
  if (candidates.length === 0) {
    return { valid: false, reason: "Missing v1 signature" };
  }
  const canonical = `${ts}.${params.eventId}.${params.eventType}.${params.rawBody}`;
  for (const secret of params.secrets) {
    const expected = crypto2.createHmac("sha256", secret).update(canonical).digest("hex");
    const expectedBuf = Buffer.from(expected, "hex");
    for (const cand of candidates) {
      if (!/^[0-9a-fA-F]+$/.test(cand) || cand.length !== expected.length) continue;
      const candBuf = Buffer.from(cand, "hex");
      if (candBuf.length === expectedBuf.length && crypto2.timingSafeEqual(expectedBuf, candBuf)) {
        return { valid: true };
      }
    }
  }
  return { valid: false, reason: "HMAC signature mismatch" };
}
var CryptoService = class {
  constructor(config) {
    this.config = config;
  }
  config;
  async hashPassword(password) {
    return bcrypt.hash(password, 10);
  }
  async verifyPassword(password, hash) {
    if (!hash || hash.startsWith("!")) {
      return false;
    }
    if (hash.startsWith("$argon2")) {
      try {
        return await argon2.verify(hash, password);
      } catch {
        return false;
      }
    }
    return bcrypt.compare(password, hash);
  }
  hashOpaqueToken(raw) {
    return crypto2.createHash("sha256").update(raw).digest("hex");
  }
  hashApiKey(rawKey) {
    return crypto2.createHmac("sha256", this.config.apiKeyPepper).update(rawKey).digest("hex");
  }
  generateApiKey() {
    const randomPart = crypto2.randomBytes(24).toString("base64url");
    const rawKey = `hr_live_${randomPart}`;
    const keyPrefix = rawKey.slice(0, 15);
    const keyHash = this.hashApiKey(rawKey);
    return { rawKey, keyPrefix, keyHash };
  }
  generateSigningSecret() {
    return `whsec_${crypto2.randomBytes(24).toString("base64url")}`;
  }
  generateSecureToken(bytes = 32) {
    return crypto2.randomBytes(bytes).toString("base64url");
  }
  generateNumericOtp(digits = 6) {
    const max = 10 ** digits;
    return crypto2.randomInt(0, max).toString().padStart(digits, "0");
  }
  hashRegistrationOtp(email, otp) {
    const normalizedEmail = email.toLowerCase().trim();
    const normalizedOtp = otp.trim();
    return crypto2.createHmac("sha256", this.config.apiKeyPepper).update(`zenvoket:reg_otp:v1:${normalizedEmail}:${normalizedOtp}`).digest("hex");
  }
  verifyRegistrationOtp(email, otp, expectedHash) {
    const candidateHash = this.hashRegistrationOtp(email, otp);
    return constantTimeEqual(candidateHash, expectedHash);
  }
  hashAccountDeletionOtp(userId, otp) {
    const normalizedOtp = otp.trim();
    return crypto2.createHmac("sha256", this.config.apiKeyPepper).update(`zenvoket:delete_account_otp:v1:${userId}:${normalizedOtp}`).digest("hex");
  }
  verifyAccountDeletionOtp(userId, otp, expectedHash) {
    const candidateHash = this.hashAccountDeletionOtp(userId, otp);
    return constantTimeEqual(candidateHash, expectedHash);
  }
  deriveEncryptionKey(keyVersion) {
    return crypto2.createHmac("sha256", this.config.signingMasterKey).update(`zenvoket-enc-${keyVersion}`).digest();
  }
  encryptSigningSecret(plaintext, keyVersion = this.config.signingKeyVersion) {
    const key = this.deriveEncryptionKey(keyVersion);
    const iv = crypto2.randomBytes(12);
    const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertext: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64"),
      keyVersion
    };
  }
  decryptSigningSecret(encrypted) {
    const key = this.deriveEncryptionKey(encrypted.keyVersion);
    const iv = Buffer.from(encrypted.iv, "base64");
    const authTag = Buffer.from(encrypted.authTag, "base64");
    const ciphertext = Buffer.from(encrypted.ciphertext, "base64");
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  }
  signWebhookPayload(params) {
    const canonical = `${params.timestamp}.${params.eventId}.${params.eventType}.${params.rawBody}`;
    const primarySig = crypto2.createHmac("sha256", params.secret).update(canonical).digest("hex");
    if (params.previousSecret) {
      const prevSig = crypto2.createHmac("sha256", params.previousSecret).update(canonical).digest("hex");
      return `t=${params.timestamp},v1=${primarySig},v1_prev=${prevSig}`;
    }
    return `t=${params.timestamp},v1=${primarySig}`;
  }
  verifyWebhookSignature(params) {
    return verifyWebhookSignature(params);
  }
  signAccessToken(userId, email) {
    const payload = {
      sub: userId,
      email,
      jti: crypto2.randomUUID(),
      type: "access"
    };
    return jwt.sign(payload, this.config.jwtAccessSecret, {
      expiresIn: this.config.accessTokenTtlSeconds
    });
  }
  verifyAccessToken(token) {
    const decoded = jwt.verify(token, this.config.jwtAccessSecret);
    if (decoded.type !== "access") {
      throw new Error("Invalid token type");
    }
    return decoded;
  }
  signRefreshToken(userId, familyId, tokenId) {
    const payload = {
      sub: userId,
      familyId,
      tokenId,
      type: "refresh"
    };
    return jwt.sign(payload, this.config.jwtRefreshSecret, {
      expiresIn: this.config.refreshTokenTtlSeconds
    });
  }
  verifyRefreshToken(token) {
    const decoded = jwt.verify(token, this.config.jwtRefreshSecret);
    if (decoded.type !== "refresh") {
      throw new Error("Invalid refresh token type");
    }
    return decoded;
  }
};
CryptoService = __decorateClass([
  Injectable2(),
  __decorateParam(0, Inject(AppConfigService))
], CryptoService);

// apps/api/src/common/filters/all-exceptions.filter.ts
init_app_config_service();
init_errors();
import {
  Catch,
  HttpException,
  Inject as Inject2
} from "@nestjs/common";
var AllExceptionsFilter = class {
  constructor(config) {
    this.config = config;
  }
  config;
  catch(err, host) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest();
    const res = ctx.getResponse();
    if (res.headersSent) return;
    const correlationId = req.correlationId;
    if (err instanceof HttpException) {
      const status = err.getStatus();
      const body = err.getResponse();
      if (typeof body === "object" && body !== null) {
        res.status(status).json({ ...body, correlationId });
      } else {
        res.status(status).json({ error: "HttpException", message: String(body), correlationId });
      }
      return;
    }
    if (err instanceof QueryValidationError) {
      res.status(400).json({ error: "ValidationError", message: err.message, correlationId });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(400).json({ error: "SsrfBlockedError", message: err.message, correlationId });
      return;
    }
    if (err instanceof PendingRegistrationExistsError) {
      res.status(409).json({
        error: "PendingVerificationExists",
        message: err.message,
        email: err.email,
        expiresAt: err.expiresAt,
        resendAvailableAt: err.resendAvailableAt,
        correlationId
      });
      return;
    }
    if (err instanceof OtpVerificationError) {
      if (err.retryAfterSeconds !== void 0) {
        res.setHeader("Retry-After", String(err.retryAfterSeconds));
      }
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        remainingAttempts: err.remainingAttempts,
        retryAfterSeconds: err.retryAfterSeconds,
        correlationId
      });
      return;
    }
    if (err instanceof AccountDeletionValidationError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof InvalidReauthenticationError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof OwnershipTransferRequiredError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        blockingWorkspaces: err.blockingWorkspaces,
        correlationId
      });
      return;
    }
    if (err instanceof OAuthError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof AccountDeletionNotFoundError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message, correlationId });
      return;
    }
    if (err instanceof ApiDomainError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        ...err.details || {},
        correlationId
      });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({ error: "ConflictError", message: err.message, correlationId });
      return;
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: "NotFoundError", message: err.message, correlationId });
      return;
    }
    const message = err instanceof Error ? err.message : "Internal Server Error";
    this.config.logger.error({ err: message, correlationId }, "Unhandled API error");
    res.status(500).json({
      error: "InternalServerError",
      message: this.config.isProd ? "An unexpected error occurred" : message,
      correlationId
    });
  }
};
AllExceptionsFilter = __decorateClass([
  Catch(),
  __decorateParam(0, Inject2(AppConfigService))
], AllExceptionsFilter);

// apps/api/src/common/guards/auth.guards.ts
import {
  Injectable as Injectable4,
  Inject as Inject4
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

// apps/api/src/common/decorators/auth.decorators.ts
import { createParamDecorator, SetMetadata } from "@nestjs/common";
var WORKSPACE_ROLE_KEY = "zenvoket_min_workspace_role";
var WORKSPACE_USE_PARAM_ID_KEY = "zenvoket_workspace_use_param_id";
function MinWorkspaceRole(role, options) {
  return (target, propertyKey, descriptor) => {
    SetMetadata(WORKSPACE_ROLE_KEY, role)(target, propertyKey, descriptor);
    if (options?.useParamId) {
      SetMetadata(WORKSPACE_USE_PARAM_ID_KEY, true)(target, propertyKey, descriptor);
    }
  };
}
var CurrentAuth = createParamDecorator((_data, ctx) => {
  const req = ctx.switchToHttp().getRequest();
  return req.auth;
});
var CurrentWorkspaceAccess = createParamDecorator(
  (_data, ctx) => {
    const req = ctx.switchToHttp().getRequest();
    return req.workspaceAccess;
  }
);

// apps/api/src/common/types.ts
var ROLE_WEIGHT = {
  Viewer: 1,
  Developer: 2,
  Admin: 3,
  Owner: 4
};

// apps/api/src/common/guards/auth.guards.ts
init_database_service();
var UserAuthGuard = class {
  constructor(cryptoService, db) {
    this.cryptoService = cryptoService;
    this.db = db;
  }
  cryptoService;
  db;
  async canActivate(context) {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest();
    const res = httpCtx.getResponse();
    const authHeader = req.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Unauthorized", message: "Bearer access token required" });
      return false;
    }
    const token = authHeader.slice(7).trim();
    if (token.startsWith("hr_live_")) {
      res.status(401).json({ error: "Unauthorized", message: "User JWT required for this route" });
      return false;
    }
    try {
      const payload = this.cryptoService.verifyAccessToken(token);
      if (this.db.isUserRevokedOrDeleting(payload.sub)) {
        res.status(401).json({ error: "Unauthorized", message: "User account has been deleted" });
        return false;
      }
      const user = await this.db.findUserById(payload.sub);
      if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user.id)) {
        res.status(401).json({ error: "Unauthorized", message: "User account not found" });
        return false;
      }
      req.auth = {
        kind: "user",
        user,
        correlationId: req.correlationId || ""
      };
      return true;
    } catch {
      res.status(401).json({ error: "Unauthorized", message: "Invalid or expired access token" });
      return false;
    }
  }
};
UserAuthGuard = __decorateClass([
  Injectable4(),
  __decorateParam(0, Inject4(CryptoService)),
  __decorateParam(1, Inject4(DatabaseService))
], UserAuthGuard);
var EventIngestorAuthGuard = class {
  constructor(cryptoService, db, userAuthGuard) {
    this.cryptoService = cryptoService;
    this.db = db;
    this.userAuthGuard = userAuthGuard;
  }
  cryptoService;
  db;
  userAuthGuard;
  async canActivate(context) {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest();
    const res = httpCtx.getResponse();
    const xApiKey = req.get("x-api-key");
    const authHeader = req.get("authorization");
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const candidateKey = xApiKey || (bearer.startsWith("hr_live_") ? bearer : "");
    if (candidateKey) {
      const keyHash = this.cryptoService.hashApiKey(candidateKey);
      const keyDoc = await this.db.findApiKeyByHash(keyHash);
      if (!keyDoc || keyDoc.revokedAt) {
        res.status(401).json({ error: "Unauthorized", message: "Invalid or revoked API key" });
        return false;
      }
      if (keyDoc.expiresAt && keyDoc.expiresAt <= (/* @__PURE__ */ new Date()).toISOString()) {
        res.status(401).json({ error: "Unauthorized", message: "API key has expired" });
        return false;
      }
      if (!keyDoc.scopes.includes("*") && !keyDoc.scopes.includes("events:write")) {
        res.status(403).json({ error: "Forbidden", message: "API key lacks events:write scope" });
        return false;
      }
      void this.db.touchApiKeyLastUsed(keyDoc.id);
      req.auth = {
        kind: "api_key",
        apiKey: {
          id: keyDoc.id,
          workspaceId: keyDoc.workspaceId,
          name: keyDoc.name,
          scopes: keyDoc.scopes
        },
        correlationId: req.correlationId || ""
      };
      return true;
    }
    return this.userAuthGuard.canActivate(context);
  }
};
EventIngestorAuthGuard = __decorateClass([
  Injectable4(),
  __decorateParam(0, Inject4(CryptoService)),
  __decorateParam(1, Inject4(DatabaseService)),
  __decorateParam(2, Inject4(UserAuthGuard))
], EventIngestorAuthGuard);
var WorkspaceAccessGuard = class {
  constructor(reflector, db) {
    this.reflector = reflector;
    this.db = db;
  }
  reflector;
  db;
  async canActivate(context) {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest();
    const res = httpCtx.getResponse();
    if (req.auth?.kind === "api_key" && req.auth.apiKey) {
      req.workspaceAccess = {
        workspaceId: req.auth.apiKey.workspaceId,
        role: "Developer"
      };
      return true;
    }
    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ error: "Unauthorized", message: "Authentication required" });
      return false;
    }
    const minRole = this.reflector.getAllAndOverride(WORKSPACE_ROLE_KEY, [
      context.getHandler(),
      context.getClass()
    ]) || "Viewer";
    const useParamId = Boolean(
      this.reflector.getAllAndOverride(WORKSPACE_USE_PARAM_ID_KEY, [
        context.getHandler(),
        context.getClass()
      ])
    );
    const workspaceId = (useParamId ? String(req.params.id || "") : req.get("x-workspace-id")?.trim()) || "";
    if (!workspaceId) {
      res.status(400).json({ error: "Bad Request", message: "X-Workspace-Id header is required" });
      return false;
    }
    const membership = await this.db.getWorkspaceMembership(workspaceId, user.id);
    if (!membership) {
      res.status(403).json({ error: "Forbidden", message: "Workspace access denied" });
      return false;
    }
    if (ROLE_WEIGHT[membership.role] < ROLE_WEIGHT[minRole]) {
      res.status(403).json({
        error: "Forbidden",
        message: `Role ${minRole} or higher is required for this action`
      });
      return false;
    }
    req.workspaceAccess = {
      workspaceId,
      role: membership.role
    };
    return true;
  }
};
WorkspaceAccessGuard = __decorateClass([
  Injectable4(),
  __decorateParam(0, Inject4(Reflector)),
  __decorateParam(1, Inject4(DatabaseService))
], WorkspaceAccessGuard);

// apps/api/src/common/common.module.ts
init_realtime_bus_service();
var CommonModule = class {
};
CommonModule = __decorateClass([
  Global(),
  Module({
    providers: [
      CryptoService,
      RealtimeBusService,
      UserAuthGuard,
      EventIngestorAuthGuard,
      WorkspaceAccessGuard,
      AllExceptionsFilter
    ],
    exports: [
      CryptoService,
      RealtimeBusService,
      UserAuthGuard,
      EventIngestorAuthGuard,
      WorkspaceAccessGuard,
      AllExceptionsFilter
    ]
  })
], CommonModule);

// apps/api/src/common/middleware/request-context.middleware.ts
init_app_config_service();
import crypto5 from "node:crypto";
import { Inject as Inject6, Injectable as Injectable6 } from "@nestjs/common";
var RequestContextMiddleware = class {
  constructor(config) {
    this.config = config;
  }
  config;
  use(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const cid = req.get("x-request-id") || crypto5.randomUUID();
    req.correlationId = cid;
    res.setHeader("X-Request-Id", cid);
    const start = Date.now();
    res.on("finish", () => {
      if (req.path.startsWith("/api/")) {
        this.config.logger.info({
          correlationId: cid,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start
        });
      }
    });
    next();
  }
};
RequestContextMiddleware = __decorateClass([
  Injectable6(),
  __decorateParam(0, Inject6(AppConfigService))
], RequestContextMiddleware);

// apps/api/src/config/app-config.module.ts
init_app_config_service();
import { Global as Global2, Module as Module2 } from "@nestjs/common";
var AppConfigModule = class {
};
AppConfigModule = __decorateClass([
  Global2(),
  Module2({
    providers: [AppConfigService],
    exports: [AppConfigService]
  })
], AppConfigModule);

// apps/api/src/health/health.module.ts
import { Module as Module3 } from "@nestjs/common";

// apps/api/src/health/health.controller.ts
init_app_config_service();
init_database_service();
import { Controller, Get, Inject as Inject11, Res } from "@nestjs/common";

// apps/api/src/infrastructure/queues/delivery-engine.service.ts
import crypto6 from "node:crypto";
import { Inject as Inject10, Injectable as Injectable10, Optional as Optional2 } from "@nestjs/common";
init_realtime_bus_service();

// apps/api/src/common/ssrf.ts
init_errors();
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
var BLOCKED_HOSTNAMES = /* @__PURE__ */ new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
  "169.254.169.254"
]);
var RESTRICTED_PORTS = /* @__PURE__ */ new Set([
  21,
  22,
  23,
  25,
  53,
  110,
  111,
  135,
  137,
  138,
  139,
  143,
  389,
  445,
  465,
  587,
  636,
  993,
  995,
  1433,
  1521,
  2049,
  2375,
  2376,
  3306,
  3389,
  5432,
  5900,
  6379,
  6380,
  9200,
  11211,
  27017,
  27018,
  27019
]);
function ipv4ToInt(ip) {
  const parts = ip.split(".").map(Number);
  return (parts[0] << 24 | parts[1] << 16 | parts[2] << 8 | parts[3]) >>> 0;
}
function inCidr4(ip, base, prefix) {
  const mask = prefix === 0 ? 0 : ~0 << 32 - prefix >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}
function isBlockedIp(rawIp) {
  const ip = rawIp.split("%")[0].trim().toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    return inCidr4(ip, "0.0.0.0", 8) || inCidr4(ip, "10.0.0.0", 8) || inCidr4(ip, "100.64.0.0", 10) || inCidr4(ip, "127.0.0.0", 8) || inCidr4(ip, "169.254.0.0", 16) || inCidr4(ip, "172.16.0.0", 12) || inCidr4(ip, "192.0.0.0", 24) || inCidr4(ip, "192.0.2.0", 24) || inCidr4(ip, "192.168.0.0", 16) || inCidr4(ip, "198.18.0.0", 15) || inCidr4(ip, "198.51.100.0", 24) || inCidr4(ip, "203.0.113.0", 24) || inCidr4(ip, "224.0.0.0", 4) || inCidr4(ip, "240.0.0.0", 4);
  }
  if (version === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) return isBlockedIp(mapped);
      const hexParts = mapped.split(":");
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${hi >> 8 & 255}.${hi & 255}.${lo >> 8 & 255}.${lo & 255}`;
          return isBlockedIp(v4);
        }
      }
      return true;
    }
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
      return true;
    }
    if (ip.startsWith("ff")) return true;
    if (ip.startsWith("2001:db8:")) return true;
    if (ip.startsWith("64:ff9b:")) return true;
    if (ip.startsWith("100::")) return true;
    return false;
  }
  return true;
}
function validateWebhookUrlStatic(rawUrl, options = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError("Invalid webhook URL format");
  }
  const allowHttp = options.allowHttp ?? process.env.ALLOW_HTTP_WEBHOOKS === "true";
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new SsrfBlockedError(
      `Unsupported URL scheme "${parsed.protocol}". Only HTTPS is permitted.`
    );
  }
  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError("Embedded credentials in webhook URLs are forbidden");
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new SsrfBlockedError("Webhook URL must contain a valid hostname");
  }
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new SsrfBlockedError(`Destination hostname "${hostname}" is blocked by SSRF policy`);
  }
  if (net.isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    throw new SsrfBlockedError(`Destination IP "${hostname}" falls in a restricted range`);
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || RESTRICTED_PORTS.has(port)) {
    throw new SsrfBlockedError(`Destination port ${port} is restricted`);
  }
  return parsed;
}
async function resolveAndValidateDestination(rawUrl, options = {}) {
  const parsed = validateWebhookUrlStatic(rawUrl, options);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfBlockedError(`IP address ${hostname} is blocked`);
    }
    return {
      url: parsed,
      pinnedIp: hostname,
      family: net.isIP(hostname)
    };
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new SsrfBlockedError(`DNS resolution returned no addresses for ${hostname}`);
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new SsrfBlockedError(
        `DNS resolved ${hostname} to blocked address ${rec.address} (DNS rebinding protection)`
      );
    }
  }
  const chosen = records[0];
  return {
    url: parsed,
    pinnedIp: chosen.address,
    family: chosen.family === 6 ? 6 : 4
  };
}
async function sendPinnedWebhookRequest(params) {
  const maxResponseBytes = params.maxResponseBytes ?? 65536;
  const resolved = await resolveAndValidateDestination(params.url, { allowHttp: params.allowHttp });
  const start = Date.now();
  const targetUrl = resolved.url;
  const isHttps = targetUrl.protocol === "https:";
  const transport = isHttps ? https : http;
  const port = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    const req = transport.request(
      {
        hostname: targetUrl.hostname,
        port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: "POST",
        headers: {
          ...params.headers,
          Host: targetUrl.host,
          "Content-Length": Buffer.byteLength(params.body, "utf8").toString()
        },
        lookup: (_hostname, _opts, cb) => {
          cb(null, resolved.pinnedIp, resolved.family);
        },
        servername: isHttps ? targetUrl.hostname : void 0,
        timeout: params.timeoutMs
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return finishErr(
            new SsrfBlockedError(`HTTP ${res.statusCode} redirect blocked by SSRF policy`)
          );
        }
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total <= maxResponseBytes) {
            chunks.push(chunk);
          } else if (chunks.length > 0 && total - chunk.length < maxResponseBytes) {
            chunks.push(chunk.subarray(0, maxResponseBytes - (total - chunk.length)));
          }
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          const flatHeaders = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") flatHeaders[k] = v;
            else if (Array.isArray(v)) flatHeaders[k] = v.join(", ");
          }
          const rawPreview = Buffer.concat(chunks).toString("utf8").slice(0, 4096);
          resolve({
            statusCode: res.statusCode || 0,
            headers: flatHeaders,
            bodyPreview: rawPreview,
            durationMs: Date.now() - start
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Delivery request timed out after ${params.timeoutMs}ms`));
    });
    req.on("error", (err) => finishErr(err));
    req.write(params.body);
    req.end();
  });
}

// apps/api/src/infrastructure/queues/delivery-engine.service.ts
init_app_config_service();

// apps/api/src/modules/notifications/notifications.service.ts
init_errors();
init_realtime_bus_service();
init_app_config_service();
init_database_service();
import { Inject as Inject8, Injectable as Injectable8 } from "@nestjs/common";

// apps/api/src/infrastructure/mail/email.service.ts
init_src();
init_app_config_service();
import { Inject as Inject7, Injectable as Injectable7 } from "@nestjs/common";
import nodemailer from "nodemailer";
var capturedOutbox = [];
function escapeHtml(raw) {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
var DEFAULT_PLACEHOLDER_FROM = "no-reply@zenvoket.dev";
function sanitizeSmtpResponse(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.replace(/[\r\n\t]+/g, " ").replace(/token=[^&\s]+/gi, "token=[REDACTED]").replace(/https?:\/\/\S+\/reset-password\S*/gi, "[REDACTED_URL]").trim();
  if (!normalized) return null;
  return normalized.slice(0, 200);
}
function getEmailDomain(address) {
  if (!address) return null;
  const atIndex = address.lastIndexOf("@");
  if (atIndex === -1 || atIndex === address.length - 1) return null;
  return address.slice(atIndex + 1).toLowerCase();
}
function renderRegistrationOtpEmail(params) {
  const safeName = escapeHtml(params.name.trim() || "there");
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiryMinutes;
  const subject = `Your Zenvoket verification code: ${params.otp}`;
  const text = [
    `Hi ${params.name.trim() || "there"},`,
    "",
    "Complete your Zenvoket registration by entering this 6-digit verification code:",
    "",
    `    ${params.otp}`,
    "",
    `This code expires in ${mins} minutes.`,
    "",
    "Security notice: Never share this verification code with anyone. Zenvoket staff will never ask you for your code.",
    "If you did not request a Zenvoket account, you can safely ignore this email."
  ].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #27272A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">Zenvoket</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">Account Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit verification code to verify your email address and activate your Zenvoket workspace:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #27272A;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> Your account is only created after this code is verified.
          </p>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> Do not share this code with anyone. Zenvoket support will never ask for your verification code. If you did not initiate this sign-up, please ignore this email.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket Webhook Infrastructure Platform
        </td>
      </tr>
    </table>
  </body>
</html>`;
  return { subject, text, html };
}
function renderPasswordResetEmail(params) {
  const parsedUrl = new URL(params.resetUrl);
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("Password reset URL must use http or https protocol");
  }
  const normalizedUrl = parsedUrl.toString();
  const safeName = escapeHtml(params.name.trim() || "there");
  const safeUrl = escapeHtml(normalizedUrl);
  const mins = params.expiryMinutes ?? 60;
  const subject = "Reset Your Zenvoket Password";
  const text = [
    `Hi ${params.name.trim() || "there"},`,
    "",
    "We received a request to reset the password for your Zenvoket account.",
    "Use the link below to choose a new password:",
    "",
    `Reset Password: ${normalizedUrl}`,
    "",
    `This password reset link expires in ${mins} minutes and can only be used once.`,
    "",
    "Security notice: If you did not request a password reset, you can safely ignore this email and your password will remain unchanged. Never share this reset link with anyone.",
    "",
    "Zenvoket Security Team"
  ].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:22px 28px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td>
                <span style="display:inline-block;padding:4px 8px;border-radius:6px;background-color:#8B5CF6;color:#FFFFFF;font-size:12px;font-weight:700;letter-spacing:0.04em;vertical-align:middle;">ZV</span>
                <span style="display:inline-block;margin-left:10px;font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;vertical-align:middle;">Zenvoket</span>
              </td>
              <td align="right" style="font-size:12px;color:#A1A1AA;">
                Password Recovery
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;font-weight:600;color:#FAFAFA;">Reset your Zenvoket password</h1>
          <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            We received a request to reset the password associated with your Zenvoket account. Click the button below to set a new password.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
            <tr>
              <td align="center" style="border-radius:8px;background-color:#8B5CF6;">
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">
                  Reset Password
                </a>
              </td>
            </tr>
          </table>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>This link expires in ${mins} minutes</strong> and can only be used once.
          </p>
          <div style="margin:0 0 20px;padding:12px 14px;background-color:#09090B;border:1px solid #27272A;border-radius:8px;">
            <p style="margin:0 0 6px;font-size:12px;color:#A1A1AA;">If the button does not work, copy and paste this URL into your browser:</p>
            <p style="margin:0;font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px;line-height:1.5;color:#C4B5FD;word-break:break-all;">${safeUrl}</p>
          </div>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> If you did not request a password reset, you can safely ignore this email\u2014your account password has not been changed. Do not share this reset link with anyone.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket \xB7 Automated Security Notification
        </td>
      </tr>
    </table>
  </body>
</html>`;
  return { subject, text, html };
}
function renderAlertNotificationEmail(params) {
  const safeName = escapeHtml(params.recipientName.trim() || "there");
  const safeWorkspace = escapeHtml(params.workspaceName.trim() || "Workspace");
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const severityTag = params.severity.toUpperCase();
  const severityColor = params.severity === "critical" ? "#EF4444" : params.severity === "warning" ? "#F59E0B" : "#10B981";
  const subject = `[Zenvoket \xB7 ${severityTag}] ${params.title}`;
  const detailLines = [
    `Workspace: ${params.workspaceName}`,
    params.endpointUrl ? `Endpoint: ${params.endpointUrl}` : null,
    params.eventType ? `Event Type: ${params.eventType}` : null,
    params.deliveryId ? `Delivery ID: ${params.deliveryId}` : null,
    params.httpStatus !== void 0 && params.httpStatus !== null ? `HTTP Status: ${params.httpStatus}` : null,
    params.errorDetail ? `Detail: ${params.errorDetail}` : null
  ].filter(Boolean);
  const text = [
    `Hi ${params.recipientName.trim() || "there"},`,
    "",
    `${params.title}`,
    params.message,
    "",
    ...detailLines,
    params.dashboardUrl ? `
Inspect in Zenvoket: ${params.dashboardUrl}` : ""
  ].filter((line) => line !== "").join("\n");
  const safeDetailsHtml = detailLines.map(
    (line) => `<p style="margin:0 0 6px;font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.5;color:#D4D4D8;">${escapeHtml(line)}</p>`
  ).join("");
  const safeCta = params.dashboardUrl ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0 0;">
        <tr>
          <td align="center" style="border-radius:8px;background-color:#8B5CF6;">
            <a href="${escapeHtml(params.dashboardUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">
              Open Notification Center
            </a>
          </td>
        </tr>
      </table>` : "";
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:20px 26px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <span style="font-size:15px;font-weight:700;color:#FAFAFA;">Zenvoket Alert</span>
          <span style="display:inline-block;margin-left:10px;font-size:11px;font-weight:700;color:${severityColor};letter-spacing:0.06em;">${severityTag}</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">\xB7 ${safeWorkspace}</span>
        </td>
      </tr>
      <tr>
        <td style="padding:26px;">
          <h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;font-weight:600;color:#FAFAFA;">${safeTitle}</h1>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#A1A1AA;">${safeMessage}</p>
          <div style="padding:14px 16px;background-color:#09090B;border:1px solid #27272A;border-radius:8px;">
            ${safeDetailsHtml}
          </div>
          ${safeCta}
        </td>
      </tr>
      <tr>
        <td style="padding:14px 26px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket Webhook Reliability &amp; Alerting
        </td>
      </tr>
    </table>
  </body>
</html>`;
  return { subject, text, html };
}
function renderAccountDeletionOtpEmail(params) {
  const safeName = escapeHtml(params.name.trim() || "there");
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiryMinutes;
  const subject = `Confirm Zenvoket account deletion: ${params.otp}`;
  const text = [
    `Hi ${params.name.trim() || "there"},`,
    "",
    "We received a request to permanently delete your Zenvoket account.",
    "Enter this 6-digit verification code to confirm account deletion:",
    "",
    `    ${params.otp}`,
    "",
    `This code expires in ${mins} minutes and can only be used once.`,
    "",
    "Security notice: Account deletion is permanent. If you did not request this deletion, immediately secure your account and ignore this email."
  ].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:22px 28px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">Zenvoket</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#FCA5A5;">Account Deletion Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit security code to confirm permanent deletion of your Zenvoket account:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #7F1D1D;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> This code authorizes permanent deletion of your account and solo workspaces.
          </p>
          <div style="padding:12px 14px;border:1px solid #7F1D1D;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#FCA5A5;">
            <strong>Security warning:</strong> Never share this code with anyone. If you did not request account deletion, ignore this email and review your active sessions immediately.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket \xB7 Automated Security Notification
        </td>
      </tr>
    </table>
  </body>
</html>`;
  return { subject, text, html };
}
var EmailService = class {
  constructor(config) {
    this.config = config;
  }
  config;
  transporter = null;
  getTransporter() {
    if (this.transporter) return this.transporter;
    if (this.config.smtpHost) {
      if (this.config.smtpUser && !this.config.smtpPass || !this.config.smtpUser && this.config.smtpPass) {
        throw new Error("SMTP_USER and SMTP_PASS must both be configured for SMTP authentication");
      }
      this.transporter = nodemailer.createTransport({
        host: this.config.smtpHost,
        port: this.config.smtpPort,
        secure: this.config.smtpSecure,
        auth: this.config.smtpUser ? {
          user: this.config.smtpUser,
          pass: this.config.smtpPass
        } : void 0
      });
      return this.transporter;
    }
    if (this.config.isProd) {
      throw new Error("SMTP_HOST is not configured for production email delivery");
    }
    this.transporter = nodemailer.createTransport({ jsonTransport: true });
    return this.transporter;
  }
  async sendRegistrationOtpEmail(params) {
    const expiryMinutes = params.expiryMinutes ?? this.config.otpExpiryMinutes;
    const rendered = renderRegistrationOtpEmail({
      name: params.name,
      otp: params.otp,
      expiryMinutes
    });
    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: this.config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html
    });
    if (!this.config.smtpHost && !this.config.isProd) {
      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (capturedOutbox.length > 50) {
        capturedOutbox.length = 50;
      }
      this.config.logger.info(
        { to: params.to },
        "Registration OTP email queued via non-production transport"
      );
    } else {
      this.config.logger.info({ to: params.to }, "Registration OTP email dispatched via SMTP");
    }
  }
  resolveEffectiveSender() {
    const configuredFrom = this.config.emailFrom.trim();
    const isGmail = isGmailSmtpHost(this.config.smtpHost);
    const smtpUserEmail = extractEmailAddress(this.config.smtpUser);
    if (!isGmail || !smtpUserEmail) {
      return configuredFrom;
    }
    const fromEmail = extractEmailAddress(configuredFrom);
    if (!fromEmail || fromEmail === DEFAULT_PLACEHOLDER_FROM) {
      this.config.logger.warn(
        {
          stage: "smtp_send",
          smtpHost: this.config.smtpHost,
          reason: "default_sender_aligned_to_gmail_account"
        },
        "EMAIL_FROM used placeholder sender with Gmail SMTP; using authenticated Gmail account address"
      );
      return `Zenvoket <${smtpUserEmail}>`;
    }
    if (fromEmail !== smtpUserEmail) {
      this.config.logger.warn(
        {
          stage: "smtp_send",
          smtpHost: this.config.smtpHost,
          fromDomain: getEmailDomain(fromEmail),
          smtpUserDomain: getEmailDomain(smtpUserEmail),
          matchesAuthenticatedAccount: false
        },
        "EMAIL_FROM differs from authenticated Gmail account; ensure it is a verified Gmail Send-As alias"
      );
    }
    return configuredFrom;
  }
  async sendPasswordResetEmail(params) {
    const expiryMinutes = params.expiryMinutes ?? 60;
    const rendered = renderPasswordResetEmail({
      name: params.name,
      resetUrl: params.resetUrl,
      expiryMinutes
    });
    const senderFrom = this.resolveEffectiveSender();
    const transporter = this.getTransporter();
    const info = await transporter.sendMail({
      from: senderFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html
    });
    const messageId = info && typeof info === "object" && "messageId" in info && typeof info.messageId === "string" ? info.messageId : null;
    if (!this.config.smtpHost && !this.config.isProd) {
      const hasExplicitRecipientLists = info && typeof info === "object" && (Array.isArray(info.accepted) || Array.isArray(info.rejected));
      if (hasExplicitRecipientLists) {
        const target2 = params.to.toLowerCase().trim();
        const acceptedRaw2 = info.accepted;
        const rejectedRaw2 = info.rejected;
        const accepted2 = Array.isArray(acceptedRaw2) ? acceptedRaw2.map((entry) => String(entry).toLowerCase().trim()) : [];
        const rejected2 = Array.isArray(rejectedRaw2) ? rejectedRaw2.map((entry) => String(entry).toLowerCase().trim()) : [];
        const response2 = sanitizeSmtpResponse(info.response);
        if (rejected2.includes(target2) || rejected2.length > 0 || !accepted2.includes(target2)) {
          this.config.logger.error(
            {
              stage: "smtp_send",
              messageId,
              acceptedCount: accepted2.length,
              rejectedCount: rejected2.length,
              response: response2
            },
            "Password reset email rejected by mail transport"
          );
          throw new Error(
            `Password reset email recipient was rejected (accepted=${accepted2.length}, rejected=${rejected2.length})`
          );
        }
        capturedOutbox.unshift({
          to: target2,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          sentAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        if (capturedOutbox.length > 200) {
          capturedOutbox.length = 200;
        }
        this.config.logger.info(
          {
            stage: "smtp_send",
            messageId,
            acceptedCount: accepted2.length,
            rejectedCount: rejected2.length,
            response: response2
          },
          "Password reset email accepted by non-production transport"
        );
        return;
      }
      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        {
          stage: "smtp_send",
          transport: "json",
          messageId,
          acceptedCount: 1,
          rejectedCount: 0
        },
        "Password reset email queued via non-production transport"
      );
      return;
    }
    const target = params.to.toLowerCase().trim();
    const acceptedRaw = info && typeof info === "object" ? info.accepted : void 0;
    const rejectedRaw = info && typeof info === "object" ? info.rejected : void 0;
    const accepted = Array.isArray(acceptedRaw) ? acceptedRaw.map((entry) => String(entry).toLowerCase().trim()) : [];
    const rejected = Array.isArray(rejectedRaw) ? rejectedRaw.map((entry) => String(entry).toLowerCase().trim()) : [];
    const response = info && typeof info === "object" ? sanitizeSmtpResponse(info.response) : null;
    if (rejected.includes(target) || rejected.length > 0 || !accepted.includes(target)) {
      this.config.logger.error(
        {
          stage: "smtp_send",
          messageId,
          acceptedCount: accepted.length,
          rejectedCount: rejected.length,
          response
        },
        "Password reset email rejected by SMTP server"
      );
      throw new Error(
        `SMTP server did not accept password reset recipient (accepted=${accepted.length}, rejected=${rejected.length})`
      );
    }
    this.config.logger.info(
      {
        stage: "smtp_send",
        messageId,
        acceptedCount: accepted.length,
        rejectedCount: rejected.length,
        response
      },
      "Password reset email accepted by SMTP server"
    );
  }
  async sendAlertNotificationEmail(params) {
    const rendered = renderAlertNotificationEmail(params);
    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: this.config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html
    });
    if (!this.config.smtpHost && !this.config.isProd) {
      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        { to: params.to, title: params.title },
        "Alert notification email queued via non-production transport"
      );
    } else {
      this.config.logger.info(
        { to: params.to, title: params.title },
        "Alert notification email dispatched via SMTP"
      );
    }
  }
  async sendAccountDeletionOtpEmail(params) {
    const expiryMinutes = params.expiryMinutes ?? this.config.otpExpiryMinutes;
    const rendered = renderAccountDeletionOtpEmail({
      name: params.name,
      otp: params.otp,
      expiryMinutes
    });
    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: this.config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html
    });
    if (!this.config.smtpHost && !this.config.isProd) {
      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        { to: params.to },
        "Account deletion OTP email queued via non-production transport"
      );
    } else {
      this.config.logger.info({ to: params.to }, "Account deletion OTP email dispatched via SMTP");
    }
  }
};
EmailService = __decorateClass([
  Injectable7(),
  __decorateParam(0, Inject7(AppConfigService))
], EmailService);

// apps/api/src/modules/notifications/notifications.service.ts
var NotificationsService = class {
  constructor(config, db, emailService, realtimeBus) {
    this.config = config;
    this.db = db;
    this.emailService = emailService;
    this.realtimeBus = realtimeBus;
  }
  config;
  db;
  emailService;
  realtimeBus;
  async listNotifications(params) {
    return this.db.listNotifications(params);
  }
  async getUnreadCount(workspaceId, userId) {
    const unreadCount = await this.db.countUnreadNotifications(workspaceId, userId);
    return { unreadCount };
  }
  async markRead(workspaceId, userId, notificationId) {
    const updated = await this.db.markNotificationRead(workspaceId, userId, notificationId);
    if (!updated) {
      throw new NotFoundError("Notification not found");
    }
    return { notification: updated };
  }
  async markAllRead(workspaceId, userId) {
    const markedCount = await this.db.markAllNotificationsRead(workspaceId, userId);
    return { ok: true, markedCount };
  }
  async getPreferences(workspaceId, userId) {
    const preferences = await this.db.getNotificationPreferences(workspaceId, userId);
    return { preferences };
  }
  async updatePreferences(workspaceId, userId, dto) {
    const preferences = await this.db.upsertNotificationPreferences(workspaceId, userId, dto);
    return { preferences };
  }
  async listRules(workspaceId) {
    const items = await this.db.listAlertRules(workspaceId);
    return { items };
  }
  async createRule(workspaceId, user, dto, correlationId) {
    if (dto.endpointId) {
      const ep = await this.db.findEndpointById(workspaceId, dto.endpointId);
      if (!ep) {
        throw new NotFoundError("Endpoint not found in this workspace");
      }
    }
    const rule = await this.db.createAlertRule({
      workspaceId,
      name: dto.name.trim(),
      ruleType: dto.ruleType,
      enabled: dto.enabled ?? true,
      endpointId: dto.endpointId ?? null,
      consecutiveFailuresThreshold: dto.consecutiveFailuresThreshold ?? 3,
      failureRateThresholdPercent: dto.failureRateThresholdPercent ?? null,
      windowMinutes: dto.windowMinutes ?? 15,
      cooldownMinutes: dto.cooldownMinutes ?? 15,
      channels: {
        inApp: dto.channels?.inApp ?? true,
        email: dto.channels?.email ?? true
      },
      createdByUserId: user.id
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "alert_rule.created",
      resourceType: "alert_rule",
      resourceId: rule.id,
      correlationId,
      metadata: { name: rule.name, ruleType: rule.ruleType, endpointId: rule.endpointId || null }
    });
    return { rule };
  }
  async updateRule(workspaceId, user, ruleId, dto, correlationId) {
    if (dto.endpointId) {
      const ep = await this.db.findEndpointById(workspaceId, dto.endpointId);
      if (!ep) {
        throw new NotFoundError("Endpoint not found in this workspace");
      }
    }
    const patch = {};
    if (dto.name !== void 0) patch.name = dto.name.trim();
    if (dto.enabled !== void 0) patch.enabled = dto.enabled;
    if (dto.endpointId !== void 0) patch.endpointId = dto.endpointId;
    if (dto.consecutiveFailuresThreshold !== void 0) {
      patch.consecutiveFailuresThreshold = dto.consecutiveFailuresThreshold;
    }
    if (dto.failureRateThresholdPercent !== void 0) {
      patch.failureRateThresholdPercent = dto.failureRateThresholdPercent;
    }
    if (dto.windowMinutes !== void 0) patch.windowMinutes = dto.windowMinutes;
    if (dto.cooldownMinutes !== void 0) patch.cooldownMinutes = dto.cooldownMinutes;
    if (dto.channels !== void 0) patch.channels = dto.channels;
    const updated = await this.db.updateAlertRule(workspaceId, ruleId, patch);
    if (!updated) {
      throw new NotFoundError("Alert rule not found");
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "alert_rule.updated",
      resourceType: "alert_rule",
      resourceId: updated.id,
      correlationId,
      metadata: { enabled: updated.enabled, name: updated.name }
    });
    return { rule: updated };
  }
  async deleteRule(workspaceId, user, ruleId, correlationId) {
    const deleted = await this.db.deleteAlertRule(workspaceId, ruleId);
    if (!deleted) {
      throw new NotFoundError("Alert rule not found");
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "alert_rule.deleted",
      resourceType: "alert_rule",
      resourceId: ruleId,
      correlationId,
      metadata: {}
    });
    return { ok: true };
  }
  prefAllowsCategory(pref, category) {
    switch (category) {
      case "delivery_failed":
        return pref.notifyOnDeliveryFailed;
      case "retry_exhausted":
        return pref.notifyOnRetryExhausted;
      case "endpoint_failing":
        return pref.notifyOnEndpointFailing;
      case "endpoint_recovered":
        return pref.notifyOnEndpointRecovered;
    }
  }
  async dispatchRuleAlert(params) {
    if (!params.rule.channels.inApp && !params.rule.channels.email) {
      return;
    }
    const acquired = await this.db.tryAcquireAlertDedupe({
      workspaceId: params.workspaceId,
      dedupeKey: params.dedupeKey,
      category: params.category,
      ttlMinutes: params.ttlMinutes
    });
    if (!acquired) {
      return;
    }
    const members = await this.db.listWorkspaceMembers(params.workspaceId);
    if (members.length === 0) return;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const inAppInputs = [];
    const emailRecipients = [];
    for (const member of members) {
      const pref = await this.db.getNotificationPreferences(params.workspaceId, member.userId);
      if (!this.prefAllowsCategory(pref, params.category)) {
        continue;
      }
      const wantsInApp = params.rule.channels.inApp && pref.inAppEnabled;
      const wantsEmail = params.rule.channels.email && pref.emailEnabled && Boolean(member.user.email);
      if (wantsEmail) {
        emailRecipients.push({ email: member.user.email, name: member.user.name });
      }
      if (wantsInApp || wantsEmail) {
        inAppInputs.push({
          workspaceId: params.workspaceId,
          userId: member.userId,
          ruleId: params.rule.id,
          category: params.category,
          severity: params.severity,
          title: params.title,
          message: params.message,
          dedupeKey: params.dedupeKey,
          endpointId: params.endpoint.id,
          deliveryId: params.delivery?.id ?? null,
          eventId: params.delivery?.eventId ?? null,
          metadata: params.metadata,
          readAt: wantsInApp ? null : now,
          emailSent: wantsEmail
        });
      }
    }
    if (inAppInputs.length > 0) {
      const created = await this.db.createNotifications(inAppInputs);
      for (const notif of created) {
        if (!notif.readAt) {
          this.realtimeBus.publish({
            kind: "notification.created",
            workspaceId: params.workspaceId,
            userId: notif.userId,
            notification: notif,
            timestamp: notif.createdAt
          });
        }
      }
    }
    for (const recipient of emailRecipients) {
      try {
        await this.emailService.sendAlertNotificationEmail({
          to: recipient.email,
          recipientName: recipient.name,
          workspaceName: params.workspaceName,
          severity: params.severity,
          title: params.title,
          message: params.message,
          endpointUrl: params.endpoint.url,
          deliveryId: params.delivery?.id ?? null,
          eventType: params.delivery?.eventType ?? null,
          httpStatus: typeof params.metadata.httpStatus === "number" ? params.metadata.httpStatus : null,
          errorDetail: typeof params.metadata.errorMessage === "string" ? params.metadata.errorMessage : typeof params.metadata.reason === "string" ? params.metadata.reason : null,
          dashboardUrl: `${this.config.appUrl.replace(/\/$/, "")}`
        });
      } catch (err) {
        this.config.logger.warn(
          {
            err: err.message,
            workspaceId: params.workspaceId,
            category: params.category
          },
          "Alert notification email send failed"
        );
      }
    }
    await this.db.updateAlertRule(params.workspaceId, params.rule.id, {
      lastTriggeredAt: now
    });
  }
  async evaluateEndpointFailingRules(params) {
    const failingRules = params.rules.filter(
      (r) => r.enabled && r.ruleType === "endpoint_failing" && (!r.endpointId || r.endpointId === params.endpoint.id)
    );
    if (failingRules.length === 0) return;
    for (const rule of failingRules) {
      let triggered = params.consecutiveFailures >= rule.consecutiveFailuresThreshold;
      let failureRatePercent = null;
      if (!triggered && rule.failureRateThresholdPercent != null && rule.failureRateThresholdPercent > 0) {
        const sinceIso = new Date(
          Date.now() - Math.max(1, rule.windowMinutes) * 6e4
        ).toISOString();
        const outcomes = await this.db.countRecentEndpointDeliveryOutcomes(
          params.workspaceId,
          params.endpoint.id,
          sinceIso
        );
        if (outcomes.total >= Math.max(1, rule.consecutiveFailuresThreshold)) {
          failureRatePercent = Number((outcomes.failed / outcomes.total * 100).toFixed(1));
          if (failureRatePercent >= rule.failureRateThresholdPercent) {
            triggered = true;
          }
        }
      }
      if (!triggered) continue;
      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const dedupeKey = rule.cooldownMinutes > 0 ? `endpoint_failing:${rule.id}:${params.endpoint.id}` : `endpoint_failing:${rule.id}:${params.endpoint.id}:${params.endpoint.lastSuccessfulDeliveryAt || "init"}`;
      const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 60;
      await this.dispatchRuleAlert({
        workspaceId: params.workspaceId,
        workspaceName: params.workspaceName,
        rule,
        category: "endpoint_failing",
        severity: "critical",
        title: `Endpoint failing: ${endpointLabel}`,
        message: failureRatePercent !== null ? `Endpoint ${endpointLabel} exceeded failure rate threshold (${failureRatePercent}% over ${rule.windowMinutes}m). Latest error: ${params.errorMessage}` : `Endpoint ${endpointLabel} recorded ${params.consecutiveFailures} consecutive delivery failures. Latest error: ${params.errorMessage}`,
        dedupeKey,
        ttlMinutes,
        endpoint: params.endpoint,
        delivery: params.delivery,
        metadata: {
          endpointUrl: params.endpoint.url,
          consecutiveFailures: params.consecutiveFailures,
          failureRatePercent,
          httpStatus: params.httpStatus,
          errorMessage: params.errorMessage
        }
      });
    }
  }
  async handleDeliveryAttemptFailed(params) {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      if (rules.length === 0) return;
      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const deliveryFailedRules = rules.filter(
        (r) => r.enabled && r.ruleType === "delivery_failed" && (!r.endpointId || r.endpointId === params.endpoint.id)
      );
      for (const rule of deliveryFailedRules) {
        const dedupeKey = rule.cooldownMinutes > 0 ? `delivery_failed:${rule.id}:${params.endpoint.id}` : `delivery_failed:${rule.id}:${params.delivery.id}:r${params.delivery.dlqReplayCount || 0}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 60;
        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: "delivery_failed",
          severity: "warning",
          title: `Delivery failed for ${params.delivery.eventType}`,
          message: `Attempt ${params.attemptNumber}/${params.delivery.maxAttempts} to ${endpointLabel} failed (${params.httpStatus ? `HTTP ${params.httpStatus}` : "network/runtime error"}): ${params.errorMessage}`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            eventType: params.delivery.eventType,
            attemptNumber: params.attemptNumber,
            maxAttempts: params.delivery.maxAttempts,
            httpStatus: params.httpStatus,
            errorMessage: params.errorMessage
          }
        });
      }
      await this.evaluateEndpointFailingRules({
        workspaceId: params.workspaceId,
        workspaceName: workspace.name,
        rules,
        endpoint: params.endpoint,
        delivery: params.delivery,
        consecutiveFailures: params.consecutiveFailures,
        errorMessage: params.errorMessage,
        httpStatus: params.httpStatus
      });
    } catch (err) {
      this.config.logger.warn(
        { err: err.message, workspaceId: params.workspaceId },
        "handleDeliveryAttemptFailed notification evaluation failed"
      );
    }
  }
  async handleDeliveryExhausted(params) {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      if (rules.length === 0) return;
      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const exhaustedRules = rules.filter(
        (r) => r.enabled && r.ruleType === "retry_exhausted" && (!r.endpointId || r.endpointId === params.endpoint.id)
      );
      for (const rule of exhaustedRules) {
        const dedupeKey = rule.cooldownMinutes > 0 ? `retry_exhausted:${rule.id}:${params.endpoint.id}` : `retry_exhausted:${rule.id}:${params.delivery.id}:r${params.delivery.dlqReplayCount || 0}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 1440;
        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: "retry_exhausted",
          severity: "critical",
          title: `Retries exhausted: ${params.delivery.eventType} moved to DLQ`,
          message: `Delivery ${params.delivery.id} to ${endpointLabel} exhausted ${params.delivery.attemptCount} attempts and moved to the Dead Letter Queue. Reason: ${params.reason}`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            eventType: params.delivery.eventType,
            attemptCount: params.delivery.attemptCount,
            httpStatus: params.httpStatus,
            reason: params.reason
          }
        });
      }
      await this.evaluateEndpointFailingRules({
        workspaceId: params.workspaceId,
        workspaceName: workspace.name,
        rules,
        endpoint: params.endpoint,
        delivery: params.delivery,
        consecutiveFailures: params.consecutiveFailures,
        errorMessage: params.reason,
        httpStatus: params.httpStatus
      });
    } catch (err) {
      this.config.logger.warn(
        { err: err.message, workspaceId: params.workspaceId },
        "handleDeliveryExhausted notification evaluation failed"
      );
    }
  }
  async handleEndpointRecovered(params) {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      const recoveryRules = rules.filter(
        (r) => r.enabled && r.ruleType === "endpoint_recovered" && (!r.endpointId || r.endpointId === params.endpoint.id)
      );
      if (recoveryRules.length === 0) return;
      const endpointLabel = params.endpoint.description || params.endpoint.url;
      for (const rule of recoveryRules) {
        const dedupeKey = rule.cooldownMinutes > 0 ? `endpoint_recovered:${rule.id}:${params.endpoint.id}` : `endpoint_recovered:${rule.id}:${params.endpoint.id}:${params.lastFailedAt || "recover"}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 5;
        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: "endpoint_recovered",
          severity: "info",
          title: `Endpoint recovered: ${endpointLabel}`,
          message: `Endpoint ${endpointLabel} is healthy again (HTTP ${params.httpStatus}) after ${Math.max(1, params.previousConsecutiveFailures)} prior failure(s).`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            httpStatus: params.httpStatus,
            previousConsecutiveFailures: params.previousConsecutiveFailures,
            lastFailedAt: params.lastFailedAt
          }
        });
      }
    } catch (err) {
      this.config.logger.warn(
        { err: err.message, workspaceId: params.workspaceId },
        "handleEndpointRecovered notification evaluation failed"
      );
    }
  }
};
NotificationsService = __decorateClass([
  Injectable8(),
  __decorateParam(0, Inject8(AppConfigService)),
  __decorateParam(1, Inject8(DatabaseService)),
  __decorateParam(2, Inject8(EmailService)),
  __decorateParam(3, Inject8(RealtimeBusService))
], NotificationsService);

// apps/api/src/infrastructure/queues/delivery-engine.service.ts
init_database_service();
init_schemas();

// apps/api/src/infrastructure/rate-limit/rate-limiter.service.ts
init_app_config_service();
init_database_service();
init_schemas();
import { Inject as Inject9, Injectable as Injectable9 } from "@nestjs/common";
var MAX_LOCAL_BUCKETS = 1e4;
var RateLimiterService = class {
  constructor(config, db) {
    this.config = config;
    this.db = db;
  }
  config;
  db;
  initialized = false;
  memoryBuckets = /* @__PURE__ */ new Map();
  sweepTimer = null;
  async onModuleInit() {
    await this.init();
  }
  async onModuleDestroy() {
    await this.close();
  }
  async init() {
    if (this.initialized) return;
    this.initialized = true;
    const useMongo = this.db.isUsingMongo();
    if (!useMongo && !this.config.isServerless) {
      this.sweepTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, bucket] of this.memoryBuckets.entries()) {
          if (bucket.expiresAtMs <= now) {
            this.memoryBuckets.delete(key);
          }
        }
      }, 6e4);
      this.sweepTimer.unref();
    }
    this.config.logger.info(
      { backend: useMongo ? "mongodb" : "local-fallback", serverless: this.config.isServerless },
      "Rate limiter initialized without Redis"
    );
  }
  getBackendMode() {
    return this.db.isUsingMongo() ? "mongodb" : "local-fallback";
  }
  async close() {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.initialized = false;
  }
  resetForTesting() {
    this.memoryBuckets.clear();
  }
  async consume(key, limit, windowMs) {
    const safeWindowMs = Math.max(1e3, windowMs);
    const safeLimit = Math.max(1, limit);
    const now = Date.now();
    const windowId = Math.floor(now / safeWindowMs);
    const windowEndMs = (windowId + 1) * safeWindowMs;
    const resetAtEpochSeconds = Math.ceil(windowEndMs / 1e3);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now) / 1e3));
    if (this.db.isUsingMongo()) {
      const bucketKey = `rl:${key}:${safeWindowMs}:${windowId}`;
      const expiresAtDate = new Date(windowEndMs + 5e3);
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const incremented = await Models.RateLimitEntry.findOneAndUpdate(
            { key: bucketKey, count: { $lt: safeLimit } },
            { $inc: { count: 1 } },
            { new: true }
          ).lean();
          if (incremented) {
            const count = Number(incremented.count ?? 1);
            return {
              allowed: true,
              limit: safeLimit,
              remaining: Math.max(0, safeLimit - count),
              resetAtEpochSeconds,
              retryAfterSeconds: 0
            };
          }
          const existing2 = await Models.RateLimitEntry.findOne({ key: bucketKey }).lean();
          if (existing2) {
            if (Number(existing2.count ?? 0) >= safeLimit) {
              return {
                allowed: false,
                limit: safeLimit,
                remaining: 0,
                resetAtEpochSeconds,
                retryAfterSeconds
              };
            }
            continue;
          }
          try {
            await Models.RateLimitEntry.create({
              key: bucketKey,
              count: 1,
              expiresAtDate
            });
            return {
              allowed: true,
              limit: safeLimit,
              remaining: Math.max(0, safeLimit - 1),
              resetAtEpochSeconds,
              retryAfterSeconds: 0
            };
          } catch (createErr) {
            if (createErr?.code === 11e3) {
              continue;
            }
            throw createErr;
          }
        }
        const finalDoc = await Models.RateLimitEntry.findOne({ key: bucketKey }).lean();
        return {
          allowed: false,
          limit: safeLimit,
          remaining: Math.max(0, safeLimit - Number(finalDoc?.count ?? safeLimit)),
          resetAtEpochSeconds,
          retryAfterSeconds
        };
      } catch (err) {
        this.config.logger.error(
          { err: err.message, key },
          "MongoDB rate-limit check failed; failing safely without local-memory bypass"
        );
        return {
          allowed: false,
          storageUnavailable: true,
          limit: safeLimit,
          remaining: 0,
          resetAtEpochSeconds,
          retryAfterSeconds: 5
        };
      }
    }
    const localKey = `rl:${key}:${safeWindowMs}`;
    if (this.memoryBuckets.size >= MAX_LOCAL_BUCKETS && !this.memoryBuckets.has(localKey)) {
      for (const [k, v] of this.memoryBuckets.entries()) {
        if (v.expiresAtMs <= now) {
          this.memoryBuckets.delete(k);
        }
      }
      while (this.memoryBuckets.size >= MAX_LOCAL_BUCKETS) {
        const oldestKey = this.memoryBuckets.keys().next().value;
        if (!oldestKey) break;
        this.memoryBuckets.delete(oldestKey);
      }
    }
    const existing = this.memoryBuckets.get(localKey);
    if (!existing || existing.windowId !== windowId) {
      const nextBucket = {
        windowId,
        count: 1,
        expiresAtMs: windowEndMs
      };
      this.memoryBuckets.set(localKey, nextBucket);
      return {
        allowed: true,
        limit: safeLimit,
        remaining: Math.max(0, safeLimit - 1),
        resetAtEpochSeconds,
        retryAfterSeconds: 0
      };
    }
    if (existing.count >= safeLimit) {
      return {
        allowed: false,
        limit: safeLimit,
        remaining: 0,
        resetAtEpochSeconds,
        retryAfterSeconds
      };
    }
    existing.count += 1;
    this.memoryBuckets.delete(localKey);
    this.memoryBuckets.set(localKey, existing);
    return {
      allowed: true,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - existing.count),
      resetAtEpochSeconds,
      retryAfterSeconds: 0
    };
  }
  async applyRateLimit(req, res, key, limit, windowMs) {
    const result = await this.consume(key, limit, windowMs);
    res.setHeader("X-RateLimit-Limit", String(result.limit));
    res.setHeader("X-RateLimit-Remaining", String(result.remaining));
    res.setHeader("X-RateLimit-Reset", String(result.resetAtEpochSeconds));
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      if (result.storageUnavailable) {
        res.status(503).json({
          error: "ServiceUnavailable",
          message: "Rate limit store temporarily unavailable. Please retry shortly.",
          retryAfterSeconds: result.retryAfterSeconds,
          correlationId: req.correlationId
        });
        return false;
      }
      res.status(429).json({
        error: "Too Many Requests",
        message: "Rate limit exceeded. Retry after cooldown.",
        retryAfterSeconds: result.retryAfterSeconds,
        correlationId: req.correlationId
      });
      return false;
    }
    return true;
  }
};
RateLimiterService = __decorateClass([
  Injectable9(),
  __decorateParam(0, Inject9(AppConfigService)),
  __decorateParam(1, Inject9(DatabaseService))
], RateLimiterService);

// apps/api/src/infrastructure/queues/delivery-engine.service.ts
var SENSITIVE_HEADER_KEYS = /* @__PURE__ */ new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token"
]);
function redactHeaders(headers) {
  const safe = {};
  for (const [key, val] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      safe[key] = "[REDACTED]";
    } else {
      safe[key] = String(val).slice(0, 512);
    }
  }
  return safe;
}
function computeBackoffMs(attemptNumber, baseMs = 1e3, maxMs = 6e4) {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptNumber - 1)));
  const jitter = Math.floor(Math.random() * Math.min(500, exp * 0.25));
  return Math.min(maxMs, exp + jitter);
}
var DeliveryEngineService = class {
  constructor(config, db, rateLimiter, cryptoService, realtimeBus, notifications) {
    this.config = config;
    this.db = db;
    this.rateLimiter = rateLimiter;
    this.cryptoService = cryptoService;
    this.realtimeBus = realtimeBus;
    this.notifications = notifications;
  }
  config;
  db;
  rateLimiter;
  cryptoService;
  realtimeBus;
  notifications;
  initialized = false;
  outboxTimer = null;
  workerTimer = null;
  reconcilerTimer = null;
  dlqCleanupTimer = null;
  outboxChangeStream = null;
  jobChangeStream = null;
  outboxReconnectTimer = null;
  jobReconnectTimer = null;
  outboxReconnectAttempt = 0;
  jobReconnectAttempt = 0;
  outboxResumeToken = null;
  jobResumeToken = null;
  activeWorkerPromises = /* @__PURE__ */ new Set();
  activeAbortControllers = /* @__PURE__ */ new Set();
  outboxRunning = false;
  workerPumping = false;
  lastAgentRecoverySweepMs = 0;
  inFlightGlobal = 0;
  inFlightWorkspace = /* @__PURE__ */ new Map();
  inFlightEndpoint = /* @__PURE__ */ new Map();
  instanceId = `node_${crypto6.randomBytes(4).toString("hex")}`;
  baseBackoffMs = process.env.NODE_ENV === "test" ? 60 : 1200;
  halfOpenProbing = /* @__PURE__ */ new Set();
  deletingWorkspaces = /* @__PURE__ */ new Set();
  stopped = false;
  emitDeliveryUpdated(delivery) {
    if (!delivery) return;
    this.realtimeBus.publish({
      kind: "delivery.updated",
      workspaceId: delivery.workspaceId,
      delivery,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  emitEventUpdated(event) {
    if (!event) return;
    this.realtimeBus.publish({
      kind: "event.updated",
      workspaceId: event.workspaceId,
      event,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  async onModuleInit() {
    await this.init();
  }
  async onModuleDestroy() {
    await this.close();
  }
  async init() {
    if (this.initialized) return;
    this.initialized = true;
    this.stopped = false;
    if (this.config.isServerless) {
      this.config.logger.info(
        { instanceId: this.instanceId, role: this.config.serviceRole },
        "Serverless runtime detected; background outbox/worker loops disabled"
      );
      return;
    }
    const isTest = process.env.NODE_ENV === "test";
    const outboxPollMs = isTest ? Math.min(this.config.outboxPollMs, 50) : this.config.outboxPollMs;
    const workerPollMs = isTest ? Math.min(this.config.workerPollMs, 40) : this.config.workerPollMs;
    if (this.config.enableOutbox) {
      this.outboxTimer = setInterval(() => {
        void this.dispatchOutboxOnce();
      }, outboxPollMs);
      this.outboxTimer.unref();
      this.reconcilerTimer = setInterval(() => {
        void this.reconcileOrphanedDeliveries();
      }, isTest ? 2e3 : 15e3);
      this.reconcilerTimer.unref();
      this.dlqCleanupTimer = setInterval(() => {
        void this.db.cleanupAllWorkspacesExpiredDlq().catch(() => void 0);
      }, 60 * 60 * 1e3);
      this.dlqCleanupTimer.unref();
      void this.startOutboxChangeStream();
      this.config.logger.info(
        { instanceId: this.instanceId, pollMs: outboxPollMs },
        "Canonical NestJS outbox dispatcher started (MongoDB-backed)"
      );
    }
    if (this.config.enableWorker) {
      this.workerTimer = setInterval(() => {
        void this.pumpWorkerQueueOnce();
      }, workerPollMs);
      this.workerTimer.unref();
      void this.startJobChangeStream();
      this.config.logger.info(
        {
          instanceId: this.instanceId,
          concurrency: this.config.workerConcurrency,
          leaseMs: this.config.jobLeaseMs,
          pollMs: workerPollMs
        },
        "Canonical NestJS delivery worker started (durable MongoDB job queue)"
      );
    }
  }
  get outboxStreamKey() {
    return `engine_outbox:${this.config.serviceRole}`;
  }
  get jobStreamKey() {
    return `engine_jobs:${this.config.serviceRole}`;
  }
  async startOutboxChangeStream() {
    if (this.stopped || this.config.isServerless || !this.config.enableOutbox || !this.db.isReplicaSet() || this.outboxChangeStream) {
      return;
    }
    try {
      if (!this.outboxResumeToken) {
        this.outboxResumeToken = await this.db.getChangeStreamResumeToken(this.outboxStreamKey).catch(() => null);
      }
      if (this.stopped) return;
      const options = { fullDocument: "updateLookup" };
      if (this.outboxResumeToken) {
        options.resumeAfter = this.outboxResumeToken;
      }
      const stream = Models.OutboxRecord.watch(
        [{ $match: { operationType: "insert" } }],
        options
      );
      const handleDisconnect = (err) => {
        if (this.outboxChangeStream === stream) {
          this.outboxChangeStream = null;
        }
        void stream.close().catch(() => void 0);
        const invalidToken = isInvalidResumeTokenError(err);
        if (invalidToken) {
          this.outboxResumeToken = null;
          void this.db.clearChangeStreamResumeToken(this.outboxStreamKey).catch(() => void 0);
          this.triggerOutboxSoon();
        }
        this.scheduleOutboxStreamReconnect(invalidToken);
      };
      stream.on("change", (change) => {
        this.outboxReconnectAttempt = 0;
        const changeId = change._id;
        if (changeId) {
          this.outboxResumeToken = changeId;
          void this.db.saveChangeStreamResumeToken(this.outboxStreamKey, changeId).catch(() => void 0);
        }
        this.triggerOutboxSoon();
      });
      stream.on("invalidate", () => handleDisconnect(new Error("Outbox ChangeStream invalidated")));
      stream.on("error", (err) => handleDisconnect(err));
      stream.on("close", () => {
        if (!this.stopped && this.outboxChangeStream === stream) {
          handleDisconnect(new Error("Outbox ChangeStream closed"));
        }
      });
      this.outboxChangeStream = stream;
      this.triggerOutboxSoon();
    } catch (err) {
      if (isInvalidResumeTokenError(err)) {
        this.outboxResumeToken = null;
        await this.db.clearChangeStreamResumeToken(this.outboxStreamKey).catch(() => void 0);
      }
      this.scheduleOutboxStreamReconnect(isInvalidResumeTokenError(err));
    }
  }
  scheduleOutboxStreamReconnect(immediate = false) {
    if (this.stopped || this.config.isServerless || !this.config.enableOutbox || !this.db.isReplicaSet() || this.outboxReconnectTimer || this.outboxChangeStream) {
      return;
    }
    const baseMs = process.env.NODE_ENV === "test" ? 60 : 500;
    const maxMs = process.env.NODE_ENV === "test" ? 1e3 : 3e4;
    const delayMs = immediate ? 25 : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.outboxReconnectAttempt, 7)));
    this.outboxReconnectAttempt += 1;
    this.outboxReconnectTimer = setTimeout(() => {
      this.outboxReconnectTimer = null;
      void this.startOutboxChangeStream();
    }, delayMs);
    this.outboxReconnectTimer.unref();
  }
  async startJobChangeStream() {
    if (this.stopped || this.config.isServerless || !this.config.enableWorker || !this.db.isReplicaSet() || this.jobChangeStream) {
      return;
    }
    try {
      if (!this.jobResumeToken) {
        this.jobResumeToken = await this.db.getChangeStreamResumeToken(this.jobStreamKey).catch(() => null);
      }
      if (this.stopped) return;
      const options = { fullDocument: "updateLookup" };
      if (this.jobResumeToken) {
        options.resumeAfter = this.jobResumeToken;
      }
      const stream = Models.DeliveryJob.watch(
        [{ $match: { operationType: { $in: ["insert", "update"] } } }],
        options
      );
      const handleDisconnect = (err) => {
        if (this.jobChangeStream === stream) {
          this.jobChangeStream = null;
        }
        void stream.close().catch(() => void 0);
        const invalidToken = isInvalidResumeTokenError(err);
        if (invalidToken) {
          this.jobResumeToken = null;
          void this.db.clearChangeStreamResumeToken(this.jobStreamKey).catch(() => void 0);
          this.triggerWorkerSoon();
        }
        this.scheduleJobStreamReconnect(invalidToken);
      };
      stream.on("change", (change) => {
        this.jobReconnectAttempt = 0;
        const changeId = change._id;
        if (changeId) {
          this.jobResumeToken = changeId;
          void this.db.saveChangeStreamResumeToken(this.jobStreamKey, changeId).catch(() => void 0);
        }
        this.triggerWorkerSoon();
      });
      stream.on("invalidate", () => handleDisconnect(new Error("Job ChangeStream invalidated")));
      stream.on("error", (err) => handleDisconnect(err));
      stream.on("close", () => {
        if (!this.stopped && this.jobChangeStream === stream) {
          handleDisconnect(new Error("Job ChangeStream closed"));
        }
      });
      this.jobChangeStream = stream;
      this.triggerWorkerSoon();
    } catch (err) {
      if (isInvalidResumeTokenError(err)) {
        this.jobResumeToken = null;
        await this.db.clearChangeStreamResumeToken(this.jobStreamKey).catch(() => void 0);
      }
      this.scheduleJobStreamReconnect(isInvalidResumeTokenError(err));
    }
  }
  scheduleJobStreamReconnect(immediate = false) {
    if (this.stopped || this.config.isServerless || !this.config.enableWorker || !this.db.isReplicaSet() || this.jobReconnectTimer || this.jobChangeStream) {
      return;
    }
    const baseMs = process.env.NODE_ENV === "test" ? 60 : 500;
    const maxMs = process.env.NODE_ENV === "test" ? 1e3 : 3e4;
    const delayMs = immediate ? 25 : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.jobReconnectAttempt, 7)));
    this.jobReconnectAttempt += 1;
    this.jobReconnectTimer = setTimeout(() => {
      this.jobReconnectTimer = null;
      void this.startJobChangeStream();
    }, delayMs);
    this.jobReconnectTimer.unref();
  }
  async close() {
    this.stopped = true;
    if (this.outboxTimer) {
      clearInterval(this.outboxTimer);
      this.outboxTimer = null;
    }
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    if (this.reconcilerTimer) {
      clearInterval(this.reconcilerTimer);
      this.reconcilerTimer = null;
    }
    if (this.dlqCleanupTimer) {
      clearInterval(this.dlqCleanupTimer);
      this.dlqCleanupTimer = null;
    }
    if (this.outboxReconnectTimer) {
      clearTimeout(this.outboxReconnectTimer);
      this.outboxReconnectTimer = null;
    }
    if (this.jobReconnectTimer) {
      clearTimeout(this.jobReconnectTimer);
      this.jobReconnectTimer = null;
    }
    if (this.outboxChangeStream) {
      const s = this.outboxChangeStream;
      this.outboxChangeStream = null;
      await s.close().catch(() => void 0);
    }
    if (this.jobChangeStream) {
      const s = this.jobChangeStream;
      this.jobChangeStream = null;
      await s.close().catch(() => void 0);
    }
    if (this.activeWorkerPromises.size > 0) {
      const drainTimeoutMs = process.env.NODE_ENV === "test" ? 1500 : 5e3;
      const drainPromise = Promise.allSettled(Array.from(this.activeWorkerPromises));
      await Promise.race([
        drainPromise,
        new Promise((resolve) => setTimeout(resolve, drainTimeoutMs))
      ]);
      if (this.activeWorkerPromises.size > 0) {
        for (const ac of this.activeAbortControllers) {
          if (!ac.signal.aborted) {
            ac.abort(new Error("Worker graceful shutdown timeout"));
          }
        }
        await Promise.allSettled(Array.from(this.activeWorkerPromises));
      }
    }
    this.deletingWorkspaces.clear();
    this.initialized = false;
  }
  async resetForTesting() {
    this.deletingWorkspaces.clear();
    this.halfOpenProbing.clear();
    for (const ac of this.activeAbortControllers) {
      if (!ac.signal.aborted) {
        ac.abort(new Error("Test reset"));
      }
    }
    if (this.activeWorkerPromises.size > 0) {
      await Promise.allSettled(Array.from(this.activeWorkerPromises));
    }
    this.inFlightGlobal = 0;
    this.inFlightWorkspace.clear();
    this.inFlightEndpoint.clear();
  }
  markWorkspacesDeleting(workspaceIds) {
    for (const wsId of workspaceIds) {
      this.deletingWorkspaces.add(wsId);
    }
  }
  async cancelDeliveriesForWorkspaces(workspaceIds) {
    if (workspaceIds.length === 0) return 0;
    this.markWorkspacesDeleting(workspaceIds);
    await this.db.cancelDeliveryJobsForWorkspaces(workspaceIds);
    return this.db.cancelDeliveriesForWorkspaces(workspaceIds);
  }
  async cancelScheduledDelivery(deliveryId) {
    await this.db.cancelDeliveryJobsForDelivery(deliveryId);
  }
  cancelLocalScheduled(deliveryId) {
    void this.db.cancelDeliveryJobsForDelivery(deliveryId).catch(() => void 0);
  }
  getInstanceId() {
    return this.instanceId;
  }
  isWorkerActive() {
    return !this.config.isServerless && this.config.enableWorker && !this.stopped;
  }
  isOutboxActive() {
    return !this.config.isServerless && this.config.enableOutbox && !this.stopped;
  }
  isStopped() {
    return this.stopped;
  }
  getActiveWorkerCount() {
    return this.activeWorkerPromises.size;
  }
  async getQueueMetrics() {
    const [outboxBacklog, jobCounts] = await Promise.all([
      this.db.countOutboxBacklog(),
      this.db.getDeliveryJobMetrics()
    ]);
    return {
      mode: this.db.isUsingMongo() ? "mongodb-queue" : "local-queue-fallback",
      role: this.config.serviceRole,
      inFlight: Math.max(this.inFlightGlobal, jobCounts.processing),
      pendingLocalTimers: jobCounts.delayed,
      outboxBacklog,
      jobCounts
    };
  }
  triggerOutboxSoon() {
    if (this.stopped || this.config.isServerless || !this.config.enableOutbox) return;
    setImmediate(() => {
      void this.dispatchOutboxOnce();
    });
  }
  triggerWorkerSoon() {
    if (this.stopped || this.config.isServerless || !this.config.enableWorker) return;
    setImmediate(() => {
      void this.pumpWorkerQueueOnce();
    });
  }
  async dispatchOutboxOnce() {
    if (this.stopped || this.outboxRunning || !this.config.enableOutbox || this.config.isServerless) {
      return 0;
    }
    this.outboxRunning = true;
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastAgentRecoverySweepMs >= 1e3) {
        this.lastAgentRecoverySweepMs = nowMs;
        await this.recoverExpiredLocalAgentDeliveriesOnce();
      }
      const claimed = await this.db.claimPendingOutboxBatch(this.instanceId, 20);
      if (claimed.length === 0) return 0;
      let dispatched = 0;
      for (const record of claimed) {
        if (this.stopped) break;
        if (this.deletingWorkspaces.has(record.workspaceId)) {
          await this.db.markOutboxPublished(record.id).catch(() => void 0);
          continue;
        }
        try {
          await this.publishDeliveryJob(record.payload);
          await this.db.markOutboxPublished(record.id);
          dispatched++;
        } catch (err) {
          await this.db.markOutboxFailed(record.id, err.message, record.attempts);
        }
      }
      if (dispatched > 0 && this.config.enableWorker && !this.stopped) {
        this.triggerWorkerSoon();
      }
      return dispatched;
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: err.message }, "Outbox poll iteration failed");
      }
      return 0;
    } finally {
      this.outboxRunning = false;
    }
  }
  async recoverExpiredLocalAgentDeliveriesOnce() {
    if (this.stopped) return 0;
    let recoveredCount = 0;
    const expiredAgentDeliveries = await this.db.findExpiredLocalAgentProcessingDeliveries();
    for (const del of expiredAgentDeliveries) {
      if (this.stopped || this.deletingWorkspaces.has(del.workspaceId)) continue;
      const recovered = await this.db.recoverExpiredLocalAgentDelivery(del);
      if (recovered) {
        recoveredCount += 1;
        this.emitDeliveryUpdated(recovered);
        const updatedEvent = await this.db.updateEventStatus(del.workspaceId, del.eventId);
        this.emitEventUpdated(updatedEvent);
        if (recovered.status === "dlq") {
          const ep = await this.db.findEndpointById(del.workspaceId, del.endpointId);
          if (ep) {
            void this.notifications?.handleDeliveryExhausted({
              workspaceId: del.workspaceId,
              endpoint: ep,
              delivery: recovered,
              consecutiveFailures: ep.circuitBreaker.consecutiveFailures,
              reason: recovered.dlqReason || "Local agent lease expired",
              httpStatus: null
            });
          }
        } else if (this.config.enableWorker) {
          this.triggerWorkerSoon();
        }
      }
    }
    return recoveredCount;
  }
  async reconcileOrphanedDeliveries() {
    if (this.stopped || this.config.isServerless) return;
    try {
      const orphaned = await this.db.findOrphanedQueuedDeliveries(15e3);
      for (const del of orphaned) {
        if (this.stopped || this.deletingWorkspaces.has(del.workspaceId)) continue;
        let current = del;
        const currentGen = current.jobGeneration ?? 0;
        const hasJobAtCurrentGen = await this.db.hasDeliveryJobForKey(
          `${current.id}_gen_${currentGen}`
        );
        if (hasJobAtCurrentGen) {
          const bumped = await this.db.bumpDeliveryGenerationForReconcile(current.id, currentGen);
          if (!bumped) continue;
          current = bumped;
        }
        await this.publishDeliveryJob({
          deliveryId: current.id,
          workspaceId: current.workspaceId,
          eventId: current.eventId,
          endpointId: current.endpointId,
          jobGeneration: current.jobGeneration ?? 0
        });
      }
      await this.recoverExpiredLocalAgentDeliveriesOnce();
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: err.message }, "Delivery reconciler error");
      }
    }
  }
  async publishDeliveryJob(payload) {
    if (this.deletingWorkspaces.has(payload.workspaceId)) return;
    const [del, ws] = await Promise.all([
      this.db.findDeliveryByIdInternal(payload.deliveryId),
      this.db.getWorkspaceById(payload.workspaceId)
    ]);
    if (!ws || !del || del.status === "succeeded" || del.status === "cancelled" || del.status === "dlq") {
      return;
    }
    const currentGeneration = del.jobGeneration ?? 0;
    if (typeof payload.jobGeneration === "number" && payload.jobGeneration < currentGeneration) {
      return;
    }
    const generation = payload.jobGeneration ?? currentGeneration;
    const availableAt = del.status === "retrying" && del.nextAttemptAt ? new Date(del.nextAttemptAt) : /* @__PURE__ */ new Date();
    await this.db.enqueueDeliveryJobIdempotent({
      deliveryId: del.id,
      workspaceId: del.workspaceId,
      eventId: del.eventId,
      endpointId: del.endpointId,
      maxAttempts: del.maxAttempts,
      generation,
      availableAt
    });
  }
  async pumpWorkerQueueOnce() {
    if (this.stopped || this.workerPumping || !this.config.enableWorker || this.config.isServerless) {
      return 0;
    }
    this.workerPumping = true;
    let started = 0;
    try {
      const nowMs = Date.now();
      if (nowMs - this.lastAgentRecoverySweepMs >= 1e3) {
        this.lastAgentRecoverySweepMs = nowMs;
        await this.recoverExpiredLocalAgentDeliveriesOnce();
      }
      while (!this.stopped && this.activeWorkerPromises.size < this.config.workerConcurrency) {
        const job = await this.db.claimNextDeliveryJob({
          lockOwner: this.instanceId,
          leaseMs: this.config.jobLeaseMs
        });
        if (!job) break;
        started++;
        const task = this.runClaimedJob(job).finally(() => {
          this.activeWorkerPromises.delete(task);
        });
        this.activeWorkerPromises.add(task);
      }
      return started;
    } catch (err) {
      if (!this.stopped) {
        this.config.logger.warn({ err: err.message }, "Worker queue poll iteration failed");
      }
      return 0;
    } finally {
      this.workerPumping = false;
    }
  }
  async runClaimedJob(job) {
    const token = job.attemptToken || "";
    const abortController = new AbortController();
    this.activeAbortControllers.add(abortController);
    let leaseLost = false;
    let renewInFlight = false;
    const renewIntervalMs = Math.max(50, Math.floor(this.config.jobLeaseMs / 3));
    const renewTimer = setInterval(() => {
      if (this.stopped || leaseLost || abortController.signal.aborted || renewInFlight) return;
      renewInFlight = true;
      void this.db.renewDeliveryJobLease(job.id, this.instanceId, token, this.config.jobLeaseMs).then((ok) => {
        if (!ok) {
          leaseLost = true;
          abortController.abort(new Error("Worker lease renewal failed"));
        }
      }).catch(() => {
        leaseLost = true;
        abortController.abort(new Error("Worker lease renewal error"));
      }).finally(() => {
        renewInFlight = false;
      });
    }, renewIntervalMs);
    renewTimer.unref();
    try {
      const outcome = await this.performSingleAttempt(job, abortController.signal);
      if (leaseLost) {
        this.config.logger.warn(
          { jobId: job.id, deliveryId: job.deliveryId },
          "Worker lost lease during job execution; skipping DeliveryJob state update"
        );
        return;
      }
      if (outcome.outcome === "deferred") {
        const ok2 = await this.db.rescheduleDeliveryJob(
          job.id,
          this.instanceId,
          token,
          new Date(Date.now() + (outcome.deferMs ?? 250)),
          outcome.reason || "Deferred"
        );
        if (!ok2) {
          this.config.logger.warn({ jobId: job.id }, "Lost lease before deferring DeliveryJob");
        }
        return;
      }
      if (outcome.outcome === "retry") {
        const availableAt = new Date(Date.now() + (outcome.nextDelayMs ?? this.baseBackoffMs));
        const ok2 = await this.db.rescheduleDeliveryJob(
          job.id,
          this.instanceId,
          token,
          availableAt,
          outcome.errorMessage || "Retry scheduled"
        );
        if (!ok2) {
          this.config.logger.warn({ jobId: job.id }, "Lost lease before rescheduling DeliveryJob");
        }
        return;
      }
      if (outcome.outcome === "dlq") {
        const ok2 = await this.db.completeDeliveryJob(
          job.id,
          this.instanceId,
          token,
          "dead",
          outcome.errorMessage || "Moved to DLQ"
        );
        if (!ok2) {
          this.config.logger.warn({ jobId: job.id }, "Lost lease before marking DeliveryJob dead");
        }
        return;
      }
      if (outcome.outcome === "cancelled") {
        if (this.stopped && !leaseLost && abortController.signal.aborted) {
          await this.db.rescheduleDeliveryJob(
            job.id,
            this.instanceId,
            token,
            /* @__PURE__ */ new Date(),
            "Worker shut down during execution"
          ).catch(() => void 0);
          return;
        }
        const ok2 = await this.db.completeDeliveryJob(
          job.id,
          this.instanceId,
          token,
          "cancelled",
          outcome.reason || "Delivery cancelled"
        );
        if (!ok2) {
          this.config.logger.warn({ jobId: job.id }, "Lost lease before cancelling DeliveryJob");
        }
        return;
      }
      const ok = await this.db.completeDeliveryJob(job.id, this.instanceId, token, "completed", null);
      if (!ok) {
        this.config.logger.warn({ jobId: job.id }, "Lost lease before completing DeliveryJob");
      }
    } catch (err) {
      if (leaseLost) {
        this.config.logger.warn(
          { jobId: job.id, deliveryId: job.deliveryId },
          "Worker lost lease during job error handling; exiting cleanly"
        );
        return;
      }
      const msg = err.message || "Unhandled worker execution error";
      this.config.logger.error({ err: msg, jobId: job.id, deliveryId: job.deliveryId }, "Worker job error");
      await this.db.rescheduleDeliveryJob(job.id, this.instanceId, token, new Date(Date.now() + 1e3), msg).catch(() => void 0);
    } finally {
      clearInterval(renewTimer);
      this.activeAbortControllers.delete(abortController);
    }
  }
  acquireLocalConcurrency(workspaceId, endpoint, wsMax) {
    const wsActive = this.inFlightWorkspace.get(workspaceId) || 0;
    const epActive = this.inFlightEndpoint.get(endpoint.id) || 0;
    if (this.inFlightGlobal >= this.config.workerConcurrency || wsActive >= wsMax || epActive >= endpoint.maxConcurrency) {
      return false;
    }
    this.inFlightGlobal += 1;
    this.inFlightWorkspace.set(workspaceId, wsActive + 1);
    this.inFlightEndpoint.set(endpoint.id, epActive + 1);
    return true;
  }
  releaseLocalConcurrency(workspaceId, endpointId) {
    this.inFlightGlobal = Math.max(0, this.inFlightGlobal - 1);
    this.inFlightWorkspace.set(workspaceId, Math.max(0, (this.inFlightWorkspace.get(workspaceId) || 1) - 1));
    this.inFlightEndpoint.set(endpointId, Math.max(0, (this.inFlightEndpoint.get(endpointId) || 1) - 1));
  }
  async performSingleAttempt(job, signal) {
    const token = job.attemptToken || "";
    if (signal.aborted) {
      return { outcome: "cancelled", reason: "Worker aborted before execution" };
    }
    const delivery = await this.db.findDeliveryByIdInternal(job.deliveryId);
    if (!delivery) return { outcome: "cancelled", reason: "Delivery not found" };
    if (this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { outcome: "cancelled", reason: "Workspace deleting" };
    }
    if (delivery.status === "succeeded" || delivery.status === "cancelled" || delivery.status === "dlq") {
      return { outcome: "completed" };
    }
    const jobGeneration = delivery.jobGeneration ?? 0;
    if (typeof job.jobGeneration === "number" && job.jobGeneration !== jobGeneration) {
      return { outcome: "cancelled", reason: "Stale jobGeneration superseded by newer dispatch" };
    }
    if (!await this.db.verifyDeliveryJobLeaseActive(job.id, this.instanceId, token)) {
      return { outcome: "cancelled", reason: "Worker job lease lost before execution" };
    }
    const [event, endpoint, workspace] = await Promise.all([
      this.db.findEventById(delivery.workspaceId, delivery.eventId),
      this.db.findEndpointById(delivery.workspaceId, delivery.endpointId),
      this.db.getWorkspaceById(delivery.workspaceId)
    ]);
    if (!workspace || this.deletingWorkspaces.has(delivery.workspaceId)) {
      return { outcome: "cancelled", reason: "Workspace not found" };
    }
    if (!event || !endpoint) {
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (!claim.claimed) {
        return { outcome: "cancelled", reason: claim.reason };
      }
      const dlqResult = await this.db.completeWorkerAttemptFenced({
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        endpointId: delivery.endpointId,
        jobGeneration,
        attemptInput: {
          workspaceId: delivery.workspaceId,
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          endpointId: delivery.endpointId,
          attemptNumber: claim.attemptNumber,
          requestTimestamp: (/* @__PURE__ */ new Date()).toISOString(),
          responseTimestamp: (/* @__PURE__ */ new Date()).toISOString(),
          httpStatus: null,
          responseBodyPreview: null,
          responseHeadersPreview: null,
          durationMs: 0,
          errorMessage: "Missing event or endpoint reference",
          success: false,
          willRetry: false,
          nextRetryAt: null
        },
        deliveryPatch: {
          status: "dlq",
          attemptCount: claim.attemptNumber,
          completedAt: (/* @__PURE__ */ new Date()).toISOString(),
          nextAttemptAt: null,
          lastError: "Missing event or endpoint reference",
          dlqReason: "Missing event or endpoint reference",
          dlqEnteredAt: (/* @__PURE__ */ new Date()).toISOString(),
          dlqRecoveryStatus: (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === "replaying" ? "re_failed" : "in_dlq"
        }
      });
      if (dlqResult.committed) {
        this.emitDeliveryUpdated(dlqResult.delivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
      }
      return { outcome: "dlq", errorMessage: "Missing entity reference" };
    }
    if (endpoint.status === "disabled") {
      const updatedDelivery = await this.db.fencedCancelDeliveryByWorker({
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobGeneration,
        lastError: "Endpoint is disabled"
      });
      if (updatedDelivery) {
        this.emitDeliveryUpdated(updatedDelivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
      }
      return { outcome: "cancelled", reason: "Endpoint disabled" };
    }
    if (endpoint.deliveryMode === "local_agent") {
      if (delivery.status === "processing" && delivery.leaseOwner?.startsWith("local-agent") && delivery.leaseExpiresAt && delivery.leaseExpiresAt >= (/* @__PURE__ */ new Date()).toISOString()) {
        return {
          outcome: "deferred",
          deferMs: 3e3,
          reason: "Active local agent lease holds delivery"
        };
      }
      const agentOnline = Boolean(
        endpoint.localAgentLastSeenAt && Date.now() - Date.parse(endpoint.localAgentLastSeenAt) < 3e4
      );
      if (agentOnline) {
        return {
          outcome: "deferred",
          deferMs: 5e3,
          reason: "Waiting for online local agent poll"
        };
      }
      const reqTs = (/* @__PURE__ */ new Date()).toISOString();
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: reqTs
      });
      if (!claim.claimed) {
        if (claim.reason.toLowerCase().includes("local agent lease")) {
          return { outcome: "deferred", deferMs: 2e3, reason: claim.reason };
        }
        return { outcome: "cancelled", reason: claim.reason };
      }
      return this.recordFencedFailureAndSchedule({
        job,
        token,
        jobGeneration,
        delivery: claim.delivery,
        endpoint,
        attemptNumber: claim.attemptNumber,
        requestTimestamp: reqTs,
        durationMs: 0,
        httpStatus: null,
        responseBodyPreview: null,
        responseHeadersPreview: null,
        errorMessage: "Local development agent is offline. Start the Zenvoket Local Agent CLI to deliver events.",
        forceNonRetryable: false
      });
    }
    if (this.db.isUsingMongo()) {
      const counts = await this.db.countActiveProcessingJobs(
        delivery.workspaceId,
        endpoint.id,
        job.id
      );
      if (counts.workspace >= workspace.quotas.maxConcurrentDeliveries || counts.endpoint >= endpoint.maxConcurrency) {
        return {
          outcome: "deferred",
          deferMs: 180 + Math.floor(Math.random() * 180),
          reason: "Distributed concurrency limit deferred"
        };
      }
    }
    if (!this.acquireLocalConcurrency(delivery.workspaceId, endpoint, workspace.quotas.maxConcurrentDeliveries)) {
      return {
        outcome: "deferred",
        deferMs: 180 + Math.floor(Math.random() * 180),
        reason: "Worker concurrency limit deferred"
      };
    }
    let claimedHalfOpenProbe = false;
    try {
      const nowMs = Date.now();
      if (endpoint.circuitBreaker.state === "open") {
        const reopenAt = endpoint.circuitBreaker.nextAttemptAt ? Date.parse(endpoint.circuitBreaker.nextAttemptAt) : 0;
        if (nowMs < reopenAt || this.halfOpenProbing.has(endpoint.id)) {
          const reqTs2 = (/* @__PURE__ */ new Date()).toISOString();
          const claim2 = await this.db.claimDeliveryForWorkerAttempt({
            deliveryId: delivery.id,
            workspaceId: delivery.workspaceId,
            jobId: job.id,
            lockOwner: this.instanceId,
            attemptToken: token,
            leaseMs: this.config.jobLeaseMs,
            jobGeneration,
            requestTimestamp: reqTs2
          });
          if (!claim2.claimed) {
            return { outcome: "cancelled", reason: claim2.reason };
          }
          return await this.recordFencedFailureAndSchedule({
            job,
            token,
            jobGeneration,
            delivery: claim2.delivery,
            endpoint,
            attemptNumber: claim2.attemptNumber,
            requestTimestamp: reqTs2,
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: "Circuit breaker is open for this endpoint",
            forceNonRetryable: false
          });
        }
        const transitioned = await this.db.fencedTransitionCircuitBreakerHalfOpen({
          jobId: job.id,
          lockOwner: this.instanceId,
          attemptToken: token,
          workspaceId: endpoint.workspaceId,
          endpointId: endpoint.id,
          circuitBreaker: { ...endpoint.circuitBreaker, state: "half-open" }
        });
        if (!transitioned) {
          if (!await this.db.verifyDeliveryJobLeaseActive(job.id, this.instanceId, token)) {
            return { outcome: "cancelled", reason: "Worker lease lost transitioning circuit breaker" };
          }
          return {
            outcome: "deferred",
            deferMs: 250,
            reason: "Circuit breaker half-open contention deferred"
          };
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
        endpoint.circuitBreaker = transitioned.circuitBreaker;
      } else if (endpoint.circuitBreaker.state === "half-open") {
        if (this.halfOpenProbing.has(endpoint.id)) {
          const reqTs2 = (/* @__PURE__ */ new Date()).toISOString();
          const claim2 = await this.db.claimDeliveryForWorkerAttempt({
            deliveryId: delivery.id,
            workspaceId: delivery.workspaceId,
            jobId: job.id,
            lockOwner: this.instanceId,
            attemptToken: token,
            leaseMs: this.config.jobLeaseMs,
            jobGeneration,
            requestTimestamp: reqTs2
          });
          if (!claim2.claimed) {
            return { outcome: "cancelled", reason: claim2.reason };
          }
          return await this.recordFencedFailureAndSchedule({
            job,
            token,
            jobGeneration,
            delivery: claim2.delivery,
            endpoint,
            attemptNumber: claim2.attemptNumber,
            requestTimestamp: reqTs2,
            durationMs: 0,
            httpStatus: null,
            responseBodyPreview: null,
            responseHeadersPreview: null,
            errorMessage: "Circuit breaker half-open probe already in progress",
            forceNonRetryable: false
          });
        }
        this.halfOpenProbing.add(endpoint.id);
        claimedHalfOpenProbe = true;
      }
      const rl = await this.rateLimiter.consume(
        `ep:${endpoint.id}`,
        endpoint.rateLimitPerMinute,
        6e4
      );
      if (!rl.allowed) {
        const deferMs = Math.max(200, Math.min(1e4, rl.retryAfterSeconds * 1e3));
        return {
          outcome: "deferred",
          deferMs,
          reason: rl.storageUnavailable ? "Rate limit store unavailable; deferred without burning attempts" : `Endpoint rate limit (${endpoint.rateLimitPerMinute}/min) deferred without burning attempts`
        };
      }
      const reqTs = (/* @__PURE__ */ new Date()).toISOString();
      const claim = await this.db.claimDeliveryForWorkerAttempt({
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        jobId: job.id,
        lockOwner: this.instanceId,
        attemptToken: token,
        leaseMs: this.config.jobLeaseMs,
        jobGeneration,
        requestTimestamp: reqTs
      });
      if (!claim.claimed) {
        if (claim.reason.toLowerCase().includes("local agent lease")) {
          return { outcome: "deferred", deferMs: 2e3, reason: claim.reason };
        }
        return { outcome: "cancelled", reason: claim.reason };
      }
      const claimedDelivery = claim.delivery;
      const attemptNumber = claim.attemptNumber;
      this.emitDeliveryUpdated(claimedDelivery);
      const payloadObj = {
        id: event.id,
        type: event.type,
        createdAt: event.createdAt,
        data: event.data,
        metadata: event.metadata
      };
      const rawBody = JSON.stringify(payloadObj);
      const timestampSec = Math.floor(Date.now() / 1e3);
      const primarySecret = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
      const previousSecret = endpoint.previousEncryptedSecret ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret) : null;
      const signature = this.cryptoService.signWebhookPayload({
        secret: primarySecret,
        previousSecret,
        timestamp: timestampSec,
        eventId: event.id,
        eventType: event.type,
        rawBody
      });
      const headers = {
        "Content-Type": "application/json",
        "User-Agent": "Zenvoket-Delivery/1.0",
        "X-Zenvoket-Event-Id": event.id,
        "X-Zenvoket-Event-Type": event.type,
        "X-Zenvoket-Timestamp": String(timestampSec),
        "X-Zenvoket-Signature": signature,
        "X-Zenvoket-Delivery-Id": delivery.id
      };
      let statusCode = null;
      let bodyPreview = null;
      let headersPreview = null;
      let durationMs = 0;
      let errorMessage = null;
      let ssrfBlocked = false;
      if (endpoint.isBuiltInTestReceiver && endpoint.testReceiverToken) {
        try {
          const res = await this.deliverToBuiltInTestReceiver({
            token: endpoint.testReceiverToken,
            endpoint,
            headers,
            rawBody,
            eventId: event.id,
            eventType: event.type,
            timestampHeader: String(timestampSec),
            signatureHeader: signature,
            signal
          });
          statusCode = res.statusCode;
          bodyPreview = res.bodyPreview;
          headersPreview = redactHeaders(res.headers);
          durationMs = res.durationMs;
        } catch (err) {
          if (signal.aborted) {
            return { outcome: "cancelled", reason: "Worker lease aborted during test receiver execution" };
          }
          errorMessage = err.message;
        }
      } else {
        const start = Date.now();
        try {
          const res = await sendPinnedWebhookRequest({
            url: endpoint.url,
            body: rawBody,
            headers,
            timeoutMs: endpoint.timeoutMs,
            allowHttp: this.config.allowHttpWebhooks
          });
          statusCode = res.statusCode;
          bodyPreview = res.bodyPreview;
          headersPreview = redactHeaders(res.headers);
          durationMs = res.durationMs;
        } catch (err) {
          if (signal.aborted) {
            return { outcome: "cancelled", reason: "Worker lease aborted active HTTP request" };
          }
          durationMs = Date.now() - start;
          errorMessage = err.message;
          if (err instanceof SsrfBlockedError) {
            ssrfBlocked = true;
          }
        }
      }
      if (signal.aborted) {
        return { outcome: "cancelled", reason: "Worker lease aborted before committing outcome" };
      }
      if (this.deletingWorkspaces.has(delivery.workspaceId) || !await this.db.getWorkspaceById(delivery.workspaceId)) {
        return { outcome: "cancelled", reason: "Workspace deleted during attempt" };
      }
      const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300 && !errorMessage;
      const respTs = (/* @__PURE__ */ new Date()).toISOString();
      if (isSuccess) {
        const wasFailing = endpoint.circuitBreaker.consecutiveFailures > 0 || endpoint.circuitBreaker.state !== "closed" || Boolean(
          endpoint.lastFailedDeliveryAt && (!endpoint.lastSuccessfulDeliveryAt || endpoint.lastFailedDeliveryAt > endpoint.lastSuccessfulDeliveryAt)
        );
        const previousFailures = endpoint.circuitBreaker.consecutiveFailures;
        const previousFailedAt = endpoint.lastFailedDeliveryAt ?? null;
        const isDlqRecovered = (claimedDelivery.dlqReplayCount || 0) > 0 || claimedDelivery.dlqRecoveryStatus === "replaying";
        const commitRes = await this.db.completeWorkerAttemptFenced({
          jobId: job.id,
          lockOwner: this.instanceId,
          attemptToken: token,
          deliveryId: delivery.id,
          workspaceId: delivery.workspaceId,
          endpointId: endpoint.id,
          jobGeneration,
          attemptInput: {
            workspaceId: delivery.workspaceId,
            deliveryId: delivery.id,
            eventId: delivery.eventId,
            endpointId: delivery.endpointId,
            attemptNumber,
            requestTimestamp: reqTs,
            responseTimestamp: respTs,
            httpStatus: statusCode,
            responseBodyPreview: bodyPreview,
            responseHeadersPreview: headersPreview,
            durationMs,
            errorMessage: null,
            success: true,
            willRetry: false,
            nextRetryAt: null
          },
          deliveryPatch: {
            status: "succeeded",
            attemptCount: attemptNumber,
            completedAt: respTs,
            lastHttpStatus: statusCode,
            lastError: null,
            nextAttemptAt: null,
            ...isDlqRecovered ? { dlqRecoveryStatus: "recovered", dlqRecoveredAt: respTs } : {}
          },
          endpointPatch: {
            lastSuccessfulDeliveryAt: respTs,
            circuitBreaker: {
              state: "closed",
              consecutiveFailures: 0,
              openedAt: null,
              nextAttemptAt: null
            }
          }
        });
        if (!commitRes.committed) {
          this.config.logger.warn(
            { jobId: job.id, deliveryId: delivery.id, reason: commitRes.reason },
            "Fenced worker completion rejected because lease or generation changed"
          );
          return { outcome: "cancelled", reason: commitRes.reason };
        }
        this.emitDeliveryUpdated(commitRes.delivery);
        const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
        this.emitEventUpdated(updatedEvent);
        if (wasFailing && commitRes.endpoint) {
          void this.notifications?.handleEndpointRecovered({
            workspaceId: delivery.workspaceId,
            endpoint: commitRes.endpoint,
            delivery: commitRes.delivery,
            httpStatus: statusCode,
            previousConsecutiveFailures: previousFailures,
            lastFailedAt: previousFailedAt
          });
        }
        return { outcome: "completed" };
      }
      const finalErr = errorMessage || (statusCode ? `Receiver returned HTTP ${statusCode}` : "Delivery failed");
      const nonRetryable = ssrfBlocked || statusCode !== null && statusCode >= 400 && statusCode < 500 && statusCode !== 429 && statusCode !== 408;
      return await this.recordFencedFailureAndSchedule({
        job,
        token,
        jobGeneration,
        delivery: claimedDelivery,
        endpoint,
        attemptNumber,
        requestTimestamp: reqTs,
        durationMs,
        httpStatus: statusCode,
        responseBodyPreview: bodyPreview,
        responseHeadersPreview: headersPreview,
        errorMessage: finalErr,
        forceNonRetryable: nonRetryable
      });
    } finally {
      if (claimedHalfOpenProbe) {
        this.halfOpenProbing.delete(endpoint.id);
      }
      this.releaseLocalConcurrency(delivery.workspaceId, endpoint.id);
    }
  }
  async recordFencedFailureAndSchedule(params) {
    const { delivery, endpoint } = params;
    const respTs = (/* @__PURE__ */ new Date()).toISOString();
    const canRetry = !params.forceNonRetryable && params.attemptNumber < delivery.maxAttempts;
    const nextDelayMs = canRetry ? computeBackoffMs(params.attemptNumber, this.baseBackoffMs) : void 0;
    const nextRetryAt = canRetry && nextDelayMs !== void 0 ? new Date(Date.now() + nextDelayMs).toISOString() : null;
    const newFailures = endpoint.circuitBreaker.consecutiveFailures + 1;
    const shouldOpenBreaker = newFailures >= 5;
    const endpointPatch = {
      lastFailedDeliveryAt: respTs,
      circuitBreaker: shouldOpenBreaker ? {
        state: "open",
        consecutiveFailures: newFailures,
        openedAt: respTs,
        nextAttemptAt: new Date(Date.now() + 3e4).toISOString()
      } : {
        state: endpoint.circuitBreaker.state,
        consecutiveFailures: newFailures,
        openedAt: endpoint.circuitBreaker.openedAt || null,
        nextAttemptAt: endpoint.circuitBreaker.nextAttemptAt || null
      }
    };
    const isReFailed = (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === "replaying";
    const deliveryPatch = canRetry && nextDelayMs !== void 0 ? {
      status: "retrying",
      attemptCount: params.attemptNumber,
      nextAttemptAt: nextRetryAt,
      lastHttpStatus: params.httpStatus,
      lastError: params.errorMessage
    } : {
      status: "dlq",
      attemptCount: params.attemptNumber,
      completedAt: respTs,
      nextAttemptAt: null,
      lastHttpStatus: params.httpStatus,
      lastError: params.errorMessage,
      dlqReason: params.errorMessage,
      dlqEnteredAt: respTs,
      dlqRecoveryStatus: isReFailed ? "re_failed" : "in_dlq"
    };
    const commitRes = await this.db.completeWorkerAttemptFenced({
      jobId: params.job.id,
      lockOwner: this.instanceId,
      attemptToken: params.token,
      deliveryId: delivery.id,
      workspaceId: delivery.workspaceId,
      endpointId: endpoint.id,
      jobGeneration: params.jobGeneration,
      attemptInput: {
        workspaceId: delivery.workspaceId,
        deliveryId: delivery.id,
        eventId: delivery.eventId,
        endpointId: delivery.endpointId,
        attemptNumber: params.attemptNumber,
        requestTimestamp: params.requestTimestamp,
        responseTimestamp: respTs,
        httpStatus: params.httpStatus,
        responseBodyPreview: params.responseBodyPreview,
        responseHeadersPreview: params.responseHeadersPreview,
        durationMs: params.durationMs,
        errorMessage: params.errorMessage,
        success: false,
        willRetry: canRetry,
        nextRetryAt
      },
      deliveryPatch,
      endpointPatch
    });
    if (!commitRes.committed) {
      this.config.logger.warn(
        { jobId: params.job.id, deliveryId: delivery.id, reason: commitRes.reason },
        "Fenced failure persistence rejected because lease or generation changed"
      );
      return { outcome: "cancelled", reason: commitRes.reason };
    }
    this.emitDeliveryUpdated(commitRes.delivery);
    const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
    this.emitEventUpdated(updatedEvent);
    if (canRetry && nextDelayMs !== void 0) {
      if (commitRes.endpoint) {
        void this.notifications?.handleDeliveryAttemptFailed({
          workspaceId: delivery.workspaceId,
          endpoint: commitRes.endpoint,
          delivery: commitRes.delivery,
          attemptNumber: params.attemptNumber,
          consecutiveFailures: newFailures,
          errorMessage: params.errorMessage,
          httpStatus: params.httpStatus
        });
      }
      return {
        outcome: "retry",
        nextDelayMs,
        errorMessage: params.errorMessage
      };
    }
    if (commitRes.endpoint) {
      void this.notifications?.handleDeliveryExhausted({
        workspaceId: delivery.workspaceId,
        endpoint: commitRes.endpoint,
        delivery: commitRes.delivery,
        consecutiveFailures: newFailures,
        reason: params.errorMessage,
        httpStatus: params.httpStatus
      });
    }
    return { outcome: "dlq", errorMessage: params.errorMessage };
  }
  async deliverToBuiltInTestReceiver(params) {
    if (params.signal?.aborted) {
      throw params.signal.reason instanceof Error ? params.signal.reason : new Error("Test receiver request aborted");
    }
    const start = Date.now();
    const cfg = await this.db.getTestReceiverConfig(params.token) || {
      token: params.token,
      workspaceId: params.endpoint.workspaceId,
      endpointId: params.endpoint.id,
      responseStatus: 200,
      delayMs: 25,
      responseBody: JSON.stringify({ received: true, verifiedBy: "Zenvoket-TestReceiver" })
    };
    if (cfg.delayMs > 0) {
      const waitMs = Math.min(cfg.delayMs, params.endpoint.timeoutMs + 200);
      await new Promise((resolve, reject) => {
        if (params.signal?.aborted) {
          reject(new Error("Test receiver delay aborted"));
          return;
        }
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("Test receiver delay aborted"));
        };
        const timer = setTimeout(() => {
          params.signal?.removeEventListener("abort", onAbort);
          resolve();
        }, waitMs);
        params.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (params.signal?.aborted) {
      throw new Error("Test receiver request aborted");
    }
    const secrets = [this.cryptoService.decryptSigningSecret(params.endpoint.encryptedSecret)];
    if (params.endpoint.previousEncryptedSecret) {
      secrets.push(this.cryptoService.decryptSigningSecret(params.endpoint.previousEncryptedSecret));
    }
    const sigCheck = verifyWebhookSignature({
      secrets,
      signatureHeader: params.signatureHeader,
      timestampHeader: params.timestampHeader,
      eventId: params.eventId,
      eventType: params.eventType,
      rawBody: params.rawBody
    });
    if (!params.signal?.aborted && !this.deletingWorkspaces.has(params.endpoint.workspaceId) && await this.db.getWorkspaceById(params.endpoint.workspaceId)) {
      await this.db.addTestReceiverCapture({
        token: params.token,
        workspaceId: params.endpoint.workspaceId,
        endpointId: params.endpoint.id,
        headers: redactHeaders(params.headers),
        body: params.rawBody,
        signatureValid: sigCheck.valid,
        signatureError: sigCheck.reason || null,
        simulatedStatus: cfg.responseStatus,
        receivedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    return {
      statusCode: cfg.responseStatus,
      headers: {
        "content-type": "application/json",
        "x-test-receiver-signature-valid": String(sigCheck.valid)
      },
      bodyPreview: cfg.responseBody.slice(0, 4096),
      durationMs: Date.now() - start
    };
  }
};
DeliveryEngineService = __decorateClass([
  Injectable10(),
  __decorateParam(0, Inject10(AppConfigService)),
  __decorateParam(1, Inject10(DatabaseService)),
  __decorateParam(2, Inject10(RateLimiterService)),
  __decorateParam(3, Inject10(CryptoService)),
  __decorateParam(4, Inject10(RealtimeBusService)),
  __decorateParam(5, Optional2()),
  __decorateParam(5, Inject10(NotificationsService))
], DeliveryEngineService);

// apps/api/src/health/health.controller.ts
var HealthController = class {
  constructor(config, db, rateLimiter, deliveryEngine) {
    this.config = config;
    this.db = db;
    this.rateLimiter = rateLimiter;
    this.deliveryEngine = deliveryEngine;
  }
  config;
  db;
  rateLimiter;
  deliveryEngine;
  getHealth() {
    return {
      status: "ok",
      service: "zenvoket-api",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  async getReadiness(res) {
    const storeInfo = this.db.getRuntimeInfo();
    const dbHealthy = this.db.isHealthy();
    const queueMetrics = await this.deliveryEngine.getQueueMetrics();
    const ready = dbHealthy;
    res.status(ready ? 200 : 503);
    return {
      status: ready ? "ready" : "degraded",
      role: "api",
      database: {
        healthy: dbHealthy,
        mode: storeInfo.mode,
        replicaSetTransactions: storeInfo.replicaSetTransactions
      },
      rolesActive: {
        http: this.config.enableHttp,
        worker: this.deliveryEngine.isWorkerActive(),
        outbox: this.deliveryEngine.isOutboxActive()
      },
      rateLimiter: {
        backend: this.rateLimiter.getBackendMode()
      },
      queue: queueMetrics,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
};
__decorateClass([
  Get()
], HealthController.prototype, "getHealth", 1);
__decorateClass([
  Get("ready"),
  __decorateParam(0, Res({ passthrough: true }))
], HealthController.prototype, "getReadiness", 1);
HealthController = __decorateClass([
  Controller("health"),
  __decorateParam(0, Inject11(AppConfigService)),
  __decorateParam(1, Inject11(DatabaseService)),
  __decorateParam(2, Inject11(RateLimiterService)),
  __decorateParam(3, Inject11(DeliveryEngineService))
], HealthController);

// apps/api/src/health/health.module.ts
var HealthModule = class {
};
HealthModule = __decorateClass([
  Module3({
    controllers: [HealthController]
  })
], HealthModule);

// apps/api/src/infrastructure/database/database.module.ts
init_database_service();
import { Global as Global3, Module as Module4 } from "@nestjs/common";
var DatabaseModule = class {
};
DatabaseModule = __decorateClass([
  Global3(),
  Module4({
    providers: [DatabaseService],
    exports: [DatabaseService]
  })
], DatabaseModule);

// apps/api/src/infrastructure/mail/mail.module.ts
import { Global as Global4, Module as Module5 } from "@nestjs/common";
var MailModule = class {
};
MailModule = __decorateClass([
  Global4(),
  Module5({
    providers: [EmailService],
    exports: [EmailService]
  })
], MailModule);

// apps/api/src/infrastructure/queues/queues.module.ts
import { Global as Global5, Module as Module6 } from "@nestjs/common";
var QueuesModule = class {
};
QueuesModule = __decorateClass([
  Global5(),
  Module6({
    providers: [DeliveryEngineService],
    exports: [DeliveryEngineService]
  })
], QueuesModule);

// apps/api/src/infrastructure/rate-limit/rate-limit.module.ts
import { Global as Global6, Module as Module7 } from "@nestjs/common";
var RateLimitModule = class {
};
RateLimitModule = __decorateClass([
  Global6(),
  Module7({
    providers: [RateLimiterService],
    exports: [RateLimiterService]
  })
], RateLimitModule);

// apps/api/src/modules/analytics/analytics.module.ts
import { Module as Module8 } from "@nestjs/common";

// apps/api/src/modules/analytics/analytics.controller.ts
import { Controller as Controller2, Get as Get2, Inject as Inject13, Query, UseGuards } from "@nestjs/common";

// apps/api/src/common/http-helpers.ts
init_errors();
function sanitizeEndpoint(ep) {
  const deliveryMode = ep.deliveryMode || (ep.isBuiltInTestReceiver ? "test_receiver" : "production");
  const localAgentOnline = deliveryMode === "local_agent" && Boolean(ep.localAgentLastSeenAt && Date.now() - Date.parse(ep.localAgentLastSeenAt) < 3e4);
  return {
    id: ep.id,
    workspaceId: ep.workspaceId,
    url: ep.url,
    description: ep.description,
    status: ep.status,
    deliveryMode,
    subscribedEventTypes: ep.subscribedEventTypes,
    metadata: ep.metadata,
    rateLimitPerMinute: ep.rateLimitPerMinute,
    timeoutMs: ep.timeoutMs,
    maxConcurrency: ep.maxConcurrency,
    secretReference: {
      keyVersion: ep.encryptedSecret.keyVersion,
      hasPreviousGraceSecret: Boolean(ep.previousEncryptedSecret),
      rotatedAt: ep.secretRotatedAt || null
    },
    isBuiltInTestReceiver: ep.isBuiltInTestReceiver,
    testReceiverToken: ep.testReceiverToken || null,
    localAgentTokenPrefix: ep.localAgentTokenPrefix || null,
    localAgentLastSeenAt: ep.localAgentLastSeenAt || null,
    localAgentOnline,
    lastSuccessfulDeliveryAt: ep.lastSuccessfulDeliveryAt || null,
    lastFailedDeliveryAt: ep.lastFailedDeliveryAt || null,
    circuitBreaker: ep.circuitBreaker,
    createdAt: ep.createdAt,
    updatedAt: ep.updatedAt
  };
}
function setRefreshCookie(res, rawRefreshToken, maxAgeSeconds) {
  res.cookie("hr_refresh_token", rawRefreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    partitioned: true,
    path: "/api/v1/auth",
    maxAge: maxAgeSeconds * 1e3
  });
}
function clearRefreshCookie(res) {
  res.clearCookie("hr_refresh_token", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    partitioned: true,
    path: "/api/v1/auth"
  });
}
function verifyCsrfForCookieRequest(req, trustProxy) {
  const xRequestedWith = req.get("x-requested-with");
  if (xRequestedWith === "Zenvoket") return true;
  const origin = req.get("origin");
  const host = (trustProxy ? req.get("x-forwarded-host") : void 0) || req.get("host");
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}
function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || "127.0.0.1";
}
function escapeHtml2(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function parseOptionalIsoParam(value, fieldName) {
  if (value === void 0 || value === null || value === "") return void 0;
  if (typeof value !== "string") {
    throw new QueryValidationError(`Query parameter "${fieldName}" must be an ISO-8601 date string`);
  }
  const trimmed = value.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new QueryValidationError(`Query parameter "${fieldName}" is not a valid ISO-8601 date`);
  }
  return new Date(parsed).toISOString();
}
function parsePositiveLimitParam(value, fallback, max) {
  if (value === void 0 || value === null || value === "") return fallback;
  const raw = typeof value === "string" ? value.trim() : String(value);
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new QueryValidationError(`Query parameter "limit" must be a positive integer between 1 and ${max}`);
  }
  return Math.min(parsed, max);
}

// apps/api/src/modules/analytics/analytics.service.ts
init_database_service();
import { Inject as Inject12, Injectable as Injectable11 } from "@nestjs/common";
var AnalyticsService = class {
  constructor(db, deliveryEngine) {
    this.db = db;
    this.deliveryEngine = deliveryEngine;
  }
  db;
  deliveryEngine;
  async getOverview(params) {
    const [data, queue, dlqRes] = await Promise.all([
      this.db.getWorkspaceAnalytics(params),
      this.deliveryEngine.getQueueMetrics(),
      this.db.listDlqDeliveries({ workspaceId: params.workspaceId, limit: 1 })
    ]);
    return {
      ...data,
      queue,
      dlqSummary: dlqRes.summary
    };
  }
  async getEventsAnalytics(params) {
    const data = await this.db.getWorkspaceAnalytics(params);
    return { totalEvents: data.overview.totalEvents, series: data.series };
  }
  async getDeliveriesAnalytics(params) {
    const [data, queue] = await Promise.all([
      this.db.getWorkspaceAnalytics(params),
      this.deliveryEngine.getQueueMetrics()
    ]);
    return {
      overview: data.overview,
      series: data.series,
      endpointHealth: data.endpointHealth,
      queue
    };
  }
  async listAuditLogs(params) {
    return this.db.listAuditLogs(params);
  }
};
AnalyticsService = __decorateClass([
  Injectable11(),
  __decorateParam(0, Inject12(DatabaseService)),
  __decorateParam(1, Inject12(DeliveryEngineService))
], AnalyticsService);

// apps/api/src/modules/analytics/analytics.controller.ts
var AnalyticsController = class {
  constructor(analyticsService) {
    this.analyticsService = analyticsService;
  }
  analyticsService;
  async overview(access, from, to, endpointId, eventType) {
    return this.analyticsService.getOverview({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, "from"),
      toIso: parseOptionalIsoParam(to, "to"),
      endpointId: typeof endpointId === "string" ? endpointId : void 0,
      eventType: typeof eventType === "string" ? eventType : void 0
    });
  }
  async events(access, from, to, eventType) {
    return this.analyticsService.getEventsAnalytics({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, "from"),
      toIso: parseOptionalIsoParam(to, "to"),
      eventType: typeof eventType === "string" ? eventType : void 0
    });
  }
  async deliveries(access, from, to, endpointId, eventType) {
    return this.analyticsService.getDeliveriesAnalytics({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, "from"),
      toIso: parseOptionalIsoParam(to, "to"),
      endpointId: typeof endpointId === "string" ? endpointId : void 0,
      eventType: typeof eventType === "string" ? eventType : void 0
    });
  }
};
__decorateClass([
  Get2("overview"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query("from")),
  __decorateParam(2, Query("to")),
  __decorateParam(3, Query("endpointId")),
  __decorateParam(4, Query("eventType"))
], AnalyticsController.prototype, "overview", 1);
__decorateClass([
  Get2("events"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query("from")),
  __decorateParam(2, Query("to")),
  __decorateParam(3, Query("eventType"))
], AnalyticsController.prototype, "events", 1);
__decorateClass([
  Get2("deliveries"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query("from")),
  __decorateParam(2, Query("to")),
  __decorateParam(3, Query("endpointId")),
  __decorateParam(4, Query("eventType"))
], AnalyticsController.prototype, "deliveries", 1);
AnalyticsController = __decorateClass([
  Controller2("analytics"),
  UseGuards(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject13(AnalyticsService))
], AnalyticsController);

// apps/api/src/modules/analytics/audit-logs.controller.ts
import { Controller as Controller3, Get as Get3, Inject as Inject14, Query as Query2, UseGuards as UseGuards2 } from "@nestjs/common";
var AuditLogsController = class {
  constructor(analyticsService) {
    this.analyticsService = analyticsService;
  }
  analyticsService;
  async list(access, action, cursor, limit) {
    return this.analyticsService.listAuditLogs({
      workspaceId: access.workspaceId,
      action: typeof action === "string" ? action : void 0,
      cursor: parseOptionalIsoParam(cursor, "cursor"),
      limit: parsePositiveLimitParam(limit, 40, 100)
    });
  }
};
__decorateClass([
  Get3(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query2("action")),
  __decorateParam(2, Query2("cursor")),
  __decorateParam(3, Query2("limit"))
], AuditLogsController.prototype, "list", 1);
AuditLogsController = __decorateClass([
  Controller3("audit-logs"),
  UseGuards2(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject14(AnalyticsService))
], AuditLogsController);

// apps/api/src/modules/analytics/analytics.module.ts
var AnalyticsModule = class {
};
AnalyticsModule = __decorateClass([
  Module8({
    controllers: [AnalyticsController, AuditLogsController],
    providers: [AnalyticsService],
    exports: [AnalyticsService]
  })
], AnalyticsModule);

// apps/api/src/modules/auth/auth.module.ts
import { Module as Module10 } from "@nestjs/common";

// apps/api/src/modules/oauth/oauth.module.ts
import { Module as Module9 } from "@nestjs/common";

// apps/api/src/modules/oauth/oauth.controller.ts
init_errors();
import crypto8 from "node:crypto";
import { Body, Controller as Controller4, Get as Get4, HttpCode, Inject as Inject16, Param, Post, Query as Query3, Req, Res as Res2 } from "@nestjs/common";

// apps/api/src/common/pipes/zod-validation.pipe.ts
init_errors();
var ZodValidationPipe = class {
  constructor(schema, customMessage) {
    this.schema = schema;
    this.customMessage = customMessage;
  }
  schema;
  customMessage;
  transform(value) {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      const details = parsed.error.flatten();
      throw new ApiDomainError(
        400,
        "ValidationError",
        this.customMessage ? this.customMessage(firstIssue) : firstIssue || "Validation failed",
        { details }
      );
    }
    return parsed.data;
  }
};

// apps/api/src/modules/oauth/oauth.controller.ts
init_app_config_service();

// apps/api/src/modules/oauth/dto/oauth.dto.ts
import { z } from "zod";
var oauthExchangeSchema = z.object({
  exchangeCode: z.string().min(10).max(128)
});

// apps/api/src/modules/oauth/oauth.service.ts
import crypto7 from "node:crypto";
import { Inject as Inject15, Injectable as Injectable12 } from "@nestjs/common";
init_errors();
init_app_config_service();
init_database_service();
var STATE_TTL_MS = 10 * 6e4;
var EXCHANGE_TICKET_TTL_MS = 6e4;
var REAUTH_CHALLENGE_TTL_MS = 5 * 6e4;
function base64UrlSha256(input) {
  return crypto7.createHash("sha256").update(input).digest("base64url");
}
function normalizeExactHttpOrigin(raw) {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned || cleaned === "*" || cleaned.includes("*")) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
var OAuthService = class {
  constructor(config, cryptoService, db) {
    this.config = config;
    this.cryptoService = cryptoService;
    this.db = db;
    this.adapter = this.createDefaultAdapter();
  }
  config;
  cryptoService;
  db;
  adapter;
  getProviderCredentials(provider) {
    if (provider === "google") {
      return {
        clientId: this.config.googleClientId,
        clientSecret: this.config.googleClientSecret
      };
    }
    return {
      clientId: this.config.githubClientId,
      clientSecret: this.config.githubClientSecret
    };
  }
  isTrustedOrigin(origin) {
    const normalized = normalizeExactHttpOrigin(origin);
    if (!normalized) return false;
    return this.config.trustedOrigins.includes(normalized);
  }
  getFallbackTargetOrigin() {
    const fromFrontend = normalizeExactHttpOrigin(this.config.frontendUrl);
    if (fromFrontend && this.isTrustedOrigin(fromFrontend)) {
      return fromFrontend;
    }
    const fromApp = normalizeExactHttpOrigin(this.config.appUrl);
    if (fromApp && this.isTrustedOrigin(fromApp)) {
      return fromApp;
    }
    if (this.config.trustedOrigins.length > 0) {
      return this.config.trustedOrigins[0];
    }
    return `http://localhost:${this.config.port}`;
  }
  resolveValidatedOrigins(clientOrigin) {
    let targetOrigin;
    if (clientOrigin !== void 0 && clientOrigin.trim() !== "") {
      const normalized = normalizeExactHttpOrigin(clientOrigin);
      if (!normalized || !this.isTrustedOrigin(normalized)) {
        throw new OAuthError(
          400,
          "UntrustedOrigin",
          "The provided OAuth origin is not in the configured trusted origins list."
        );
      }
      targetOrigin = normalized;
    } else {
      targetOrigin = this.getFallbackTargetOrigin();
    }
    const explicitApiUrl = (process.env.APP_URL || process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
    if (explicitApiUrl) {
      const normalizedApi = normalizeExactHttpOrigin(explicitApiUrl);
      if (normalizedApi) {
        return { targetOrigin, apiBaseUrl: normalizedApi };
      }
    }
    const configuredApi = normalizeExactHttpOrigin(this.config.appUrl);
    const defaultLocalOrigin = `http://localhost:${this.config.port}`;
    const apiBaseUrl = !explicitApiUrl && targetOrigin && (!configuredApi || configuredApi === defaultLocalOrigin) ? targetOrigin : configuredApi || targetOrigin;
    return { targetOrigin, apiBaseUrl };
  }
  createDefaultAdapter() {
    const getCreds = (provider) => this.getProviderCredentials(provider);
    return {
      async exchangeCodeForProfile({ provider, code, redirectUri, codeVerifier }) {
        const { clientId, clientSecret } = getCreds(provider);
        if (!clientId || !clientSecret) {
          throw new OAuthError(
            503,
            "OAuthNotConfigured",
            `${provider === "google" ? "Google" : "GitHub"} OAuth is not configured on this server.`
          );
        }
        if (provider === "google") {
          const tokenBody = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri,
            grant_type: "authorization_code"
          });
          if (codeVerifier) {
            tokenBody.set("code_verifier", codeVerifier);
          }
          const tokenRes2 = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body: tokenBody.toString(),
            signal: AbortSignal.timeout(1e4)
          });
          const tokenJson2 = await tokenRes2.json().catch(() => ({}));
          if (!tokenRes2.ok || !tokenJson2.access_token) {
            throw new OAuthError(
              401,
              "OAuthTokenExchangeFailed",
              tokenJson2.error_description || "Google authentication could not be completed. Please try again."
            );
          }
          const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { Authorization: `Bearer ${tokenJson2.access_token}`, Accept: "application/json" },
            signal: AbortSignal.timeout(1e4)
          });
          const profileJson = await profileRes.json().catch(() => ({}));
          if (!profileRes.ok || !profileJson.sub || !profileJson.email) {
            throw new OAuthError(
              401,
              "OAuthProfileFetchFailed",
              "Unable to retrieve your Google profile information."
            );
          }
          if (!profileJson.email_verified) {
            throw new OAuthError(
              400,
              "UnverifiedEmail",
              "Your Google account email address must be verified to sign in."
            );
          }
          return {
            provider: "google",
            providerUserId: String(profileJson.sub),
            email: profileJson.email.toLowerCase().trim(),
            name: (profileJson.name || profileJson.email.split("@")[0] || "Google User").trim(),
            emailVerified: true
          };
        }
        const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "User-Agent": "Zenvoket-OAuth"
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri
          }),
          signal: AbortSignal.timeout(1e4)
        });
        const tokenJson = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenJson.access_token || tokenJson.error) {
          throw new OAuthError(
            401,
            "OAuthTokenExchangeFailed",
            tokenJson.error_description || "GitHub authentication could not be completed. Please try again."
          );
        }
        const ghHeaders = {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "Zenvoket-OAuth"
        };
        const [userRes, emailsRes] = await Promise.all([
          fetch("https://api.github.com/user", { headers: ghHeaders, signal: AbortSignal.timeout(1e4) }),
          fetch("https://api.github.com/user/emails", {
            headers: ghHeaders,
            signal: AbortSignal.timeout(1e4)
          })
        ]);
        const userJson = await userRes.json().catch(() => ({}));
        if (!userRes.ok || userJson.id === void 0 || userJson.id === null) {
          throw new OAuthError(
            401,
            "OAuthProfileFetchFailed",
            "Unable to retrieve your GitHub account profile."
          );
        }
        const emailsList = emailsRes.ok ? await emailsRes.json().catch(() => []) : [];
        const selectedEmail = emailsList.find((e) => e.verified === true && e.primary === true && typeof e.email === "string") || emailsList.find((e) => e.verified === true && typeof e.email === "string");
        if (!selectedEmail?.email) {
          throw new OAuthError(
            400,
            "UnverifiedEmail",
            "Your GitHub account must have a verified email address to sign in."
          );
        }
        const cleanEmail = selectedEmail.email.toLowerCase().trim();
        const displayName = (userJson.name || userJson.login || cleanEmail.split("@")[0] || "GitHub User").trim();
        return {
          provider: "github",
          providerUserId: String(userJson.id),
          email: cleanEmail,
          name: displayName,
          emailVerified: true
        };
      }
    };
  }
  setAdapterForTesting(adapter) {
    this.adapter = adapter || this.createDefaultAdapter();
  }
  resetForTesting() {
    this.adapter = this.createDefaultAdapter();
  }
  getProviderAvailability() {
    const g = this.getProviderCredentials("google");
    const gh = this.getProviderCredentials("github");
    return {
      google: {
        configured: Boolean(g.clientId && g.clientSecret),
        callbackPath: "/api/v1/auth/oauth/google/callback"
      },
      github: {
        configured: Boolean(gh.clientId && gh.clientSecret),
        callbackPath: "/api/v1/auth/oauth/github/callback"
      }
    };
  }
  async createAuthorizationUrl(params) {
    const { provider } = params;
    const purpose = params.purpose || "login";
    const { clientId, clientSecret } = this.getProviderCredentials(provider);
    if (!clientId || !clientSecret) {
      const label = provider === "google" ? "Google" : "GitHub";
      const envPrefix = provider === "google" ? "GOOGLE" : "GITHUB";
      throw new OAuthError(
        503,
        "OAuthNotConfigured",
        `${label} OAuth is not configured. Set ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET environment variables.`
      );
    }
    if (purpose === "delete_reauth") {
      if (!params.userId) {
        throw new OAuthError(401, "Unauthorized", "Authenticated user required for re-authentication.");
      }
      const user = await this.db.findUserById(params.userId);
      if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user.id)) {
        throw new OAuthError(401, "Unauthorized", "User account is not active.");
      }
    }
    const { targetOrigin, apiBaseUrl } = this.resolveValidatedOrigins(params.clientOrigin);
    const redirectUri = `${apiBaseUrl}/api/v1/auth/oauth/${provider}/callback`;
    const state = crypto7.randomBytes(32).toString("base64url");
    const stateHash = this.cryptoService.hashOpaqueToken(state);
    const codeVerifier = provider === "google" ? crypto7.randomBytes(32).toString("base64url") : null;
    const nonceHash = params.stateNonce ? this.cryptoService.hashOpaqueToken(params.stateNonce) : null;
    const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();
    await this.db.createOAuthState({
      stateHash,
      provider,
      purpose,
      userId: params.userId || null,
      redirectUri,
      targetOrigin,
      codeVerifier,
      nonceHash,
      expiresAt
    });
    if (provider === "google") {
      const query2 = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: base64UrlSha256(codeVerifier),
        code_challenge_method: "S256",
        access_type: "online",
        prompt: "select_account"
      });
      return {
        url: `https://accounts.google.com/o/oauth2/v2/auth?${query2.toString()}`,
        provider,
        redirectUri,
        state,
        targetOrigin,
        purpose
      };
    }
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "read:user user:email",
      state
    });
    return {
      url: `https://github.com/login/oauth/authorize?${query.toString()}`,
      provider,
      redirectUri,
      state,
      targetOrigin,
      purpose
    };
  }
  async completeCallback(params) {
    const stateRecord = params.state ? await this.db.consumeOAuthState(
      this.cryptoService.hashOpaqueToken(params.state),
      params.provider
    ) : null;
    const safeTargetOrigin = stateRecord && this.isTrustedOrigin(stateRecord.targetOrigin) ? stateRecord.targetOrigin : this.getFallbackTargetOrigin();
    if (params.providerError) {
      const desc = params.providerError === "access_denied" ? "Sign-in was cancelled before authorization completed." : params.providerErrorDescription || "OAuth authorization was declined by the provider.";
      throw new OAuthError(400, "OAuthAccessDenied", desc, safeTargetOrigin);
    }
    if (!params.state || !params.code) {
      throw new OAuthError(
        400,
        "InvalidOAuthCallback",
        "Missing authorization code or state parameter.",
        safeTargetOrigin
      );
    }
    if (!stateRecord) {
      throw new OAuthError(
        400,
        "InvalidOAuthState",
        "OAuth session expired or invalid. Please start sign-in again.",
        safeTargetOrigin
      );
    }
    if (params.stateNonceCookie) {
      const incomingNonceHash = this.cryptoService.hashOpaqueToken(params.stateNonceCookie);
      if (!stateRecord.nonceHash || !constantTimeEqual(incomingNonceHash, stateRecord.nonceHash)) {
        throw new OAuthError(
          400,
          "InvalidOAuthState",
          "OAuth browser session verification failed. Please try again.",
          safeTargetOrigin
        );
      }
    }
    let profile;
    try {
      profile = await this.adapter.exchangeCodeForProfile({
        provider: params.provider,
        code: params.code,
        redirectUri: stateRecord.redirectUri,
        codeVerifier: stateRecord.codeVerifier || void 0
      });
    } catch (err) {
      if (err instanceof OAuthError && !err.targetOrigin) {
        throw new OAuthError(err.statusCode, err.code, err.message, safeTargetOrigin);
      }
      throw err;
    }
    if (!profile.emailVerified) {
      throw new OAuthError(
        400,
        "UnverifiedEmail",
        "Your OAuth provider account email address must be verified to sign in.",
        safeTargetOrigin
      );
    }
    if (stateRecord.purpose === "delete_reauth") {
      if (!stateRecord.userId) {
        throw new OAuthError(
          400,
          "InvalidOAuthState",
          "Missing user context for OAuth re-authentication.",
          safeTargetOrigin
        );
      }
      const user2 = await this.db.findUserById(stateRecord.userId);
      if (!user2 || user2.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user2.id)) {
        throw new OAuthError(401, "Unauthorized", "User account is no longer active.", safeTargetOrigin);
      }
      const linkedIdentities = (user2.oauthProviders || []).filter(
        (p) => p.provider === params.provider
      );
      if (linkedIdentities.length > 0) {
        const matchesLinked = linkedIdentities.some(
          (p) => p.providerUserId === profile.providerUserId
        );
        if (!matchesLinked) {
          throw new OAuthError(
            403,
            "OAuthIdentityMismatch",
            "Re-authentication must be completed using the OAuth account linked to your profile.",
            safeTargetOrigin
          );
        }
      } else if (profile.email.toLowerCase().trim() !== user2.email.toLowerCase().trim()) {
        throw new OAuthError(
          403,
          "OAuthIdentityMismatch",
          "The verified OAuth email does not match your Zenvoket account.",
          safeTargetOrigin
        );
      }
      const exchangeCode2 = crypto7.randomBytes(24).toString("base64url");
      await this.db.createOAuthExchangeTicket({
        ticketHash: this.cryptoService.hashOpaqueToken(exchangeCode2),
        purpose: "delete_reauth",
        provider: params.provider,
        userId: user2.id,
        accessToken: null,
        refreshToken: null,
        isNewUser: false,
        expiresAt: new Date(Date.now() + EXCHANGE_TICKET_TTL_MS).toISOString()
      });
      this.config.logger.info(
        { provider: params.provider, purpose: "delete_reauth", correlationId: params.correlationId },
        "OAuth re-authentication completed"
      );
      return {
        purpose: "delete_reauth",
        targetOrigin: safeTargetOrigin,
        exchangeCode: exchangeCode2,
        user: user2,
        isNewUser: false
      };
    }
    let accountResult;
    try {
      accountResult = await this.db.findOrCreateOAuthUser(profile);
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new OAuthError(409, "OAuthAccountConflict", err.message, safeTargetOrigin);
      }
      if (err instanceof OtpVerificationError) {
        throw new OAuthError(err.statusCode, err.code, err.message, safeTargetOrigin);
      }
      throw err;
    }
    const { user, workspace, workspaces, isNewUser } = accountResult;
    const familyId = `fam_${crypto7.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const tokenId = `rt_${crypto7.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);
    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: params.userAgent,
      ipAddress: params.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1e3).toISOString()
    });
    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: isNewUser ? "user.registered_oauth" : "user.logged_in_oauth",
      resourceType: isNewUser ? "user" : "session",
      resourceId: isNewUser ? user.id : tokenId,
      correlationId: params.correlationId,
      metadata: {
        provider: params.provider,
        workspaceId: workspace.id,
        emailVerified: true
      }
    });
    const exchangeCode = crypto7.randomBytes(24).toString("base64url");
    await this.db.createOAuthExchangeTicket({
      ticketHash: this.cryptoService.hashOpaqueToken(exchangeCode),
      purpose: "login",
      provider: params.provider,
      userId: user.id,
      accessToken,
      refreshToken,
      isNewUser,
      expiresAt: new Date(Date.now() + EXCHANGE_TICKET_TTL_MS).toISOString()
    });
    this.config.logger.info(
      { provider: params.provider, isNewUser, correlationId: params.correlationId },
      "OAuth authentication completed"
    );
    return {
      purpose: "login",
      targetOrigin: safeTargetOrigin,
      exchangeCode,
      refreshToken,
      user,
      workspaces,
      isNewUser
    };
  }
  async consumeExchangeCode(exchangeCode) {
    const ticket = await this.db.consumeOAuthExchangeTicket(
      this.cryptoService.hashOpaqueToken(exchangeCode),
      "login"
    );
    if (!ticket || !ticket.accessToken || !ticket.refreshToken) {
      throw new OAuthError(401, "InvalidOAuthExchange", "OAuth sign-in ticket is invalid or expired.");
    }
    const activeUser = await this.db.findUserById(ticket.userId);
    if (!activeUser || activeUser.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(activeUser.id)) {
      throw new OAuthError(401, "Unauthorized", "User account is no longer active.");
    }
    const workspaces = await this.db.listWorkspacesForUser(activeUser.id);
    if (workspaces.length === 0) {
      throw new OAuthError(401, "Unauthorized", "No active workspaces found for user.");
    }
    return {
      user: {
        id: activeUser.id,
        email: activeUser.email,
        name: activeUser.name,
        emailVerified: activeUser.emailVerified,
        emailVerifiedAt: activeUser.emailVerifiedAt,
        hasPassword: !activeUser.passwordHash.startsWith("!"),
        oauthProviders: (activeUser.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt
        })),
        createdAt: activeUser.createdAt
      },
      accessToken: ticket.accessToken,
      refreshToken: ticket.refreshToken,
      defaultWorkspace: workspaces[0],
      workspaces,
      isNewUser: ticket.isNewUser
    };
  }
  async consumeReauthExchangeCode(exchangeCode, expectedUserId) {
    const ticket = await this.db.consumeOAuthExchangeTicket(
      this.cryptoService.hashOpaqueToken(exchangeCode),
      "delete_reauth"
    );
    if (!ticket || ticket.userId !== expectedUserId) {
      throw new OAuthError(
        401,
        "InvalidOAuthExchange",
        "OAuth re-authentication ticket is invalid or expired."
      );
    }
    const activeUser = await this.db.findUserById(expectedUserId);
    if (!activeUser || activeUser.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(activeUser.id)) {
      throw new OAuthError(401, "Unauthorized", "User account is no longer active.");
    }
    const reauthToken = crypto7.randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + REAUTH_CHALLENGE_TTL_MS).toISOString();
    await this.db.createAccountDeletionOAuthReauthChallenge({
      userId: expectedUserId,
      provider: ticket.provider,
      secretHash: this.cryptoService.hashOpaqueToken(reauthToken),
      expiresAt
    });
    return {
      reauthToken,
      provider: ticket.provider,
      expiresAt
    };
  }
};
OAuthService = __decorateClass([
  Injectable12(),
  __decorateParam(0, Inject15(AppConfigService)),
  __decorateParam(1, Inject15(CryptoService)),
  __decorateParam(2, Inject15(DatabaseService))
], OAuthService);

// apps/api/src/modules/oauth/oauth.controller.ts
var OAUTH_NONCE_COOKIE = "hr_oauth_nonce";
function parseOAuthProvider(raw) {
  if (raw === "google" || raw === "github") return raw;
  return null;
}
function renderOAuthCallbackHtml(payload) {
  const providerLabel = payload.provider === "google" ? "Google" : "GitHub";
  const serialized = JSON.stringify({
    type: "Zenvoket_OAUTH_RESULT",
    ok: payload.ok,
    provider: payload.provider,
    purpose: payload.purpose,
    exchangeCode: payload.exchangeCode,
    error: payload.error
  }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const safeTargetOriginJson = JSON.stringify(payload.targetOrigin).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const queryParams = payload.ok && payload.exchangeCode ? payload.purpose === "delete_reauth" ? `oauth_reauth_code=${encodeURIComponent(payload.exchangeCode)}&oauth_provider=${encodeURIComponent(payload.provider)}` : `oauth_code=${encodeURIComponent(payload.exchangeCode)}&oauth_provider=${encodeURIComponent(payload.provider)}` : `oauth_error=${encodeURIComponent(payload.error || "Authentication failed")}`;
  const fallbackHref = `${payload.targetOrigin}/?${queryParams}`;
  const heading = payload.ok ? `${providerLabel} authentication complete` : `${providerLabel} authentication failed`;
  const detail = payload.ok ? "Returning you to Zenvoket. You can close this window if it does not close automatically." : escapeHtml2(payload.error || "Unable to complete OAuth sign-in.");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml2(heading)} \u2014 Zenvoket</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #09090b; color: #fafafa; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; padding: 24px; }
    .card { max-width: 400px; width: 100%; border: 1px solid #27272a; background: #101014; border-radius: 12px; padding: 24px; text-align: center; }
    h1 { font-size: 16px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 13px; line-height: 1.5; color: #a1a1aa; margin: 0 0 18px; }
    a, button { display: inline-block; padding: 8px 14px; border-radius: 8px; border: 1px solid #27272a; background: #8b5cf6; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 500; cursor: pointer; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml2(heading)}</h1>
    <p>${detail}</p>
    <a id="fallback-link" href="${escapeHtml2(fallbackHref)}">Return to Zenvoket</a>
  </main>
  <script>
    (function () {
      var payload = ${serialized};
      var targetOrigin = ${safeTargetOriginJson};
      var delivered = false;
      try {
        if (window.opener && !window.opener.closed && targetOrigin && targetOrigin !== '*') {
          window.opener.postMessage(payload, targetOrigin);
          delivered = true;
          window.close();
        }
      } catch (e) {
        delivered = false;
      }
      if (!delivered) {
        var link = document.getElementById('fallback-link');
        if (link && link.getAttribute('href')) {
          window.location.replace(link.getAttribute('href'));
        }
      }
    })();
  </script>
</body>
</html>`;
}
var OAuthController = class {
  constructor(config, oauthService, rateLimiter) {
    this.config = config;
    this.oauthService = oauthService;
    this.rateLimiter = rateLimiter;
  }
  config;
  oauthService;
  rateLimiter;
  getProviders() {
    return { providers: this.oauthService.getProviderAvailability() };
  }
  async getAuthorizationUrl(req, res, rawProvider, queryOrigin) {
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:oauth-url:${getClientIp(req)}`,
      30,
      6e4
    )) {
      return;
    }
    const provider = parseOAuthProvider(rawProvider);
    if (!provider) {
      res.status(400);
      return { error: "ValidationError", message: "Unsupported OAuth provider" };
    }
    const clientOrigin = typeof queryOrigin === "string" && queryOrigin.trim() || req.get("origin") || void 0;
    const stateNonce = crypto8.randomBytes(16).toString("base64url");
    const result = await this.oauthService.createAuthorizationUrl({
      provider,
      clientOrigin,
      purpose: "login",
      stateNonce
    });
    res.cookie(OAUTH_NONCE_COOKIE, stateNonce, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/api/v1/auth/oauth",
      maxAge: 10 * 6e4
    });
    return {
      url: result.url,
      provider: result.provider,
      redirectUri: result.redirectUri
    };
  }
  async handleCallback(req, res, rawProvider, code, state, providerError, providerErrorDescription) {
    const provider = parseOAuthProvider(rawProvider);
    if (!provider) {
      res.status(400).json({ error: "ValidationError", message: "Unsupported OAuth provider" });
      return;
    }
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:oauth-cb:${getClientIp(req)}`,
      30,
      6e4
    )) {
      return;
    }
    const stateNonceCookie = typeof req.cookies?.[OAUTH_NONCE_COOKIE] === "string" ? req.cookies[OAUTH_NONCE_COOKIE] : void 0;
    res.clearCookie(OAUTH_NONCE_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/api/v1/auth/oauth"
    });
    try {
      const result = await this.oauthService.completeCallback({
        provider,
        code: typeof code === "string" ? code : void 0,
        state: typeof state === "string" ? state : void 0,
        providerError: typeof providerError === "string" ? providerError : void 0,
        providerErrorDescription: typeof providerErrorDescription === "string" ? providerErrorDescription : void 0,
        stateNonceCookie,
        userAgent: req.get("user-agent") || "unknown",
        ipAddress: getClientIp(req),
        correlationId: req.correlationId || ""
      });
      if (result.purpose === "login" && result.refreshToken) {
        setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
      }
      res.setHeader("Cache-Control", "no-store");
      res.status(200).type("text/html").send(
        renderOAuthCallbackHtml({
          ok: true,
          provider,
          purpose: result.purpose,
          targetOrigin: result.targetOrigin,
          exchangeCode: result.exchangeCode
        })
      );
    } catch (err) {
      const status = err instanceof OAuthError ? err.statusCode : 500;
      const safeMessage = err instanceof OAuthError ? err.message : "Authentication could not be completed. Please try again.";
      const targetOrigin = err instanceof OAuthError && err.targetOrigin ? err.targetOrigin : this.oauthService.getFallbackTargetOrigin();
      this.config.logger.warn(
        {
          provider,
          statusCode: status,
          error: err instanceof Error ? err.message : "OAuth error",
          correlationId: req.correlationId
        },
        "OAuth callback failed"
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(status).type("text/html").send(
        renderOAuthCallbackHtml({
          ok: false,
          provider,
          purpose: "login",
          targetOrigin,
          error: safeMessage
        })
      );
    }
  }
  async exchangeCode(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:oauth-exch:${getClientIp(req)}`,
      30,
      6e4
    )) {
      return;
    }
    const dto = new ZodValidationPipe(
      oauthExchangeSchema,
      () => "Valid OAuth exchange code is required"
    ).transform(rawBody);
    const result = await this.oauthService.consumeExchangeCode(dto.exchangeCode);
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
    return {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      defaultWorkspace: result.defaultWorkspace,
      workspaces: result.workspaces,
      isNewUser: result.isNewUser
    };
  }
};
__decorateClass([
  Get4("providers")
], OAuthController.prototype, "getProviders", 1);
__decorateClass([
  Get4(":provider/url"),
  __decorateParam(0, Req()),
  __decorateParam(1, Res2({ passthrough: true })),
  __decorateParam(2, Param("provider")),
  __decorateParam(3, Query3("origin"))
], OAuthController.prototype, "getAuthorizationUrl", 1);
__decorateClass([
  Get4([":provider/callback", ":provider/callback/"]),
  __decorateParam(0, Req()),
  __decorateParam(1, Res2()),
  __decorateParam(2, Param("provider")),
  __decorateParam(3, Query3("code")),
  __decorateParam(4, Query3("state")),
  __decorateParam(5, Query3("error")),
  __decorateParam(6, Query3("error_description"))
], OAuthController.prototype, "handleCallback", 1);
__decorateClass([
  Post("exchange"),
  HttpCode(200),
  __decorateParam(0, Req()),
  __decorateParam(1, Res2({ passthrough: true })),
  __decorateParam(2, Body())
], OAuthController.prototype, "exchangeCode", 1);
OAuthController = __decorateClass([
  Controller4("auth/oauth"),
  __decorateParam(0, Inject16(AppConfigService)),
  __decorateParam(1, Inject16(OAuthService)),
  __decorateParam(2, Inject16(RateLimiterService))
], OAuthController);

// apps/api/src/modules/oauth/oauth.module.ts
var OAuthModule = class {
};
OAuthModule = __decorateClass([
  Module9({
    controllers: [OAuthController],
    providers: [OAuthService],
    exports: [OAuthService]
  })
], OAuthModule);

// apps/api/src/modules/auth/account-deletion.service.ts
import crypto9 from "node:crypto";
import { Inject as Inject17, Injectable as Injectable13 } from "@nestjs/common";
init_errors();
init_app_config_service();
init_database_service();
var AccountDeletionService = class {
  constructor(config, db, cryptoService, deliveryEngine, emailService) {
    this.config = config;
    this.db = db;
    this.cryptoService = cryptoService;
    this.deliveryEngine = deliveryEngine;
    this.emailService = emailService;
  }
  config;
  db;
  cryptoService;
  deliveryEngine;
  emailService;
  userLockChains = /* @__PURE__ */ new Map();
  async onModuleInit() {
    await this.recoverPendingDeletions().catch(() => void 0);
  }
  resetForTesting() {
    this.userLockChains.clear();
  }
  redactUserRef(userId) {
    return crypto9.createHmac("sha256", this.config.apiKeyPepper).update(`zenvoket:deletion_log:${userId}`).digest("hex").slice(0, 16);
  }
  async withUserChain(userId, fn) {
    let chain = this.userLockChains.get(userId);
    if (!chain) {
      chain = {
        tail: Promise.resolve(),
        activeWaiters: 0
      };
      this.userLockChains.set(userId, chain);
    }
    chain.activeWaiters += 1;
    const prevTail = chain.tail;
    let release;
    const myTurn = new Promise((resolve) => {
      release = resolve;
    });
    chain.tail = prevTail.then(
      () => myTurn,
      () => myTurn
    );
    await prevTail;
    try {
      return await fn(chain);
    } finally {
      chain.activeWaiters -= 1;
      if (chain.activeWaiters === 0 && this.userLockChains.get(userId) === chain) {
        this.userLockChains.delete(userId);
      }
      release();
    }
  }
  async getPreflight(userId) {
    const user = await this.db.findUserById(userId);
    if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(userId)) {
      throw new AccountDeletionNotFoundError("User account not found");
    }
    return this.db.getAccountDeletionPreflight(userId);
  }
  async requestDeletionEmailOtp(userId) {
    const user = await this.db.findUserById(userId);
    if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(userId)) {
      throw new AccountDeletionNotFoundError("User account not found");
    }
    if (!user.emailVerified) {
      throw new AccountDeletionValidationError(
        "Your email address must be verified before using email OTP verification."
      );
    }
    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const secretHash = this.cryptoService.hashAccountDeletionOtp(user.id, rawOtp);
    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 6e4).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1e3
    ).toISOString();
    const challenge = await this.db.createAccountDeletionEmailOtpChallenge({
      userId: user.id,
      secretHash,
      expiresAt,
      resendAvailableAt,
      maxAttempts: this.config.otpMaxAttempts
    });
    try {
      await this.emailService.sendAccountDeletionOtpEmail({
        to: user.email,
        name: user.name,
        otp: rawOtp,
        expiryMinutes: this.config.otpExpiryMinutes
      });
    } catch (mailErr) {
      await this.db.deleteAccountDeletionChallengeById(challenge.id).catch(() => void 0);
      throw mailErr;
    }
    return {
      ok: true,
      email: user.email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt,
      resendAvailableAt,
      message: "A 6-digit account deletion verification code has been sent to your email address."
    };
  }
  async deleteAccount(params) {
    if (params.confirmationText.trim() !== "DELETE") {
      throw new AccountDeletionValidationError(
        "Type DELETE exactly to confirm permanent account deletion"
      );
    }
    const providedMethods = [
      Boolean(params.password && params.password.length > 0),
      Boolean(params.otp && params.otp.trim().length > 0),
      Boolean(params.reauthToken && params.reauthToken.trim().length > 0)
    ].filter(Boolean).length;
    if (providedMethods !== 1) {
      throw new InvalidReauthenticationError(
        "Provide exactly one verification method: current password, email OTP, or OAuth re-authentication token"
      );
    }
    return this.withUserChain(params.userId, async (chain) => {
      if (chain.completed) {
        if (params.password && chain.completed.usedPassword) {
          const passwordOk = await this.cryptoService.verifyPassword(
            params.password,
            chain.completed.passwordHash
          );
          if (!passwordOk) {
            throw new InvalidReauthenticationError("Current password is incorrect");
          }
          return { ...chain.completed.result, idempotentReplay: true };
        }
        throw new InvalidReauthenticationError(
          "This verification challenge has already been consumed."
        );
      }
      const user = await this.db.findUserById(params.userId);
      if (!user) {
        throw new AccountDeletionNotFoundError("User account not found");
      }
      let challengeToConsume = null;
      let usedPassword = false;
      if (params.password) {
        if (user.passwordHash.startsWith("!")) {
          throw new InvalidReauthenticationError(
            "This account uses OAuth sign-in without a password. Verify deletion using an Email OTP or OAuth re-authentication."
          );
        }
        const passwordOk = await this.cryptoService.verifyPassword(params.password, user.passwordHash);
        if (!passwordOk) {
          throw new InvalidReauthenticationError("Current password is incorrect");
        }
        usedPassword = true;
      } else if (params.otp) {
        if (!user.emailVerified) {
          throw new InvalidReauthenticationError(
            "Your email address must be verified to use email OTP verification."
          );
        }
        challengeToConsume = await this.db.verifyAccountDeletionEmailOtpChallenge({
          userId: user.id,
          verifySecret: (secretHash) => this.cryptoService.verifyAccountDeletionOtp(user.id, params.otp.trim(), secretHash)
        });
      } else if (params.reauthToken) {
        const tokenHash = this.cryptoService.hashOpaqueToken(params.reauthToken.trim());
        const found = await this.db.findValidAccountDeletionOAuthReauthChallenge({
          userId: user.id,
          secretHash: tokenHash
        });
        if (!found) {
          throw new InvalidReauthenticationError(
            "OAuth re-authentication token is invalid or expired."
          );
        }
        challengeToConsume = found;
      }
      const result = await this.performDeletion({
        userId: user.id,
        userEmail: user.email,
        alreadyMarkedDeleting: user.deletionStatus === "deleting",
        challengeToConsume,
        correlationId: params.correlationId,
        hooks: params.hooks
      });
      chain.completed = {
        passwordHash: user.passwordHash,
        usedPassword,
        result
      };
      return result;
    });
  }
  async recoverIncompleteDeletion(userId, correlationId) {
    return this.withUserChain(userId, async (chain) => {
      if (chain.completed) {
        return { ...chain.completed.result, idempotentReplay: true };
      }
      const user = await this.db.findUserById(userId);
      if (!user) {
        throw new AccountDeletionNotFoundError("User account not found");
      }
      if (user.deletionStatus !== "deleting") {
        throw new AccountDeletionValidationError("User account is not in a pending deletion state");
      }
      const result = await this.performDeletion({
        userId: user.id,
        userEmail: user.email,
        alreadyMarkedDeleting: true,
        correlationId
      });
      chain.completed = {
        passwordHash: user.passwordHash,
        usedPassword: !user.passwordHash.startsWith("!"),
        result
      };
      return result;
    });
  }
  async recoverPendingDeletions() {
    const pendingUsers = await this.db.findUsersPendingDeletion();
    let recovered = 0;
    for (const user of pendingUsers) {
      try {
        await this.recoverIncompleteDeletion(user.id);
        recovered += 1;
      } catch (err) {
        this.config.logger.warn(
          { userRef: this.redactUserRef(user.id), err: err.message },
          "Failed to recover pending account deletion"
        );
      }
    }
    return recovered;
  }
  async performDeletion(params) {
    const preflight = await this.db.getAccountDeletionPreflight(params.userId);
    if (!params.alreadyMarkedDeleting && !preflight.canDelete) {
      throw new OwnershipTransferRequiredError(preflight.blockingOwnedSharedWorkspaces);
    }
    if (params.challengeToConsume) {
      const consumed = await this.db.consumeAccountDeletionChallengeById(
        params.challengeToConsume.id,
        params.userId
      );
      if (!consumed) {
        throw new InvalidReauthenticationError(
          "Verification challenge is expired or has already been used."
        );
      }
    }
    const soloWorkspaceIds = preflight.soloWorkspacesToDelete.map((w) => w.workspaceId);
    const sharedMemberWorkspaceIds = preflight.sharedMemberWorkspacesToLeave.map(
      (w) => w.workspaceId
    );
    await this.db.markUserDeletingImmediate(params.userId);
    const cancelledDeliveries = await this.deliveryEngine.cancelDeliveriesForWorkspaces(soloWorkspaceIds);
    await this.db.executeAccountDeletionCleanup({
      userId: params.userId,
      userEmail: params.userEmail,
      soloWorkspaceIds,
      sharedMemberWorkspaceIds,
      hooks: params.hooks
    });
    this.config.logger.info(
      {
        userRef: this.redactUserRef(params.userId),
        deletedWorkspaceCount: soloWorkspaceIds.length,
        leftWorkspaceCount: sharedMemberWorkspaceIds.length,
        cancelledDeliveries,
        correlationId: params.correlationId
      },
      "Permanent account deletion completed"
    );
    return {
      ok: true,
      deleted: true,
      deletedWorkspaceIds: soloWorkspaceIds,
      leftWorkspaceIds: sharedMemberWorkspaceIds,
      cancelledDeliveries,
      idempotentReplay: false
    };
  }
};
AccountDeletionService = __decorateClass([
  Injectable13(),
  __decorateParam(0, Inject17(AppConfigService)),
  __decorateParam(1, Inject17(DatabaseService)),
  __decorateParam(2, Inject17(CryptoService)),
  __decorateParam(3, Inject17(DeliveryEngineService)),
  __decorateParam(4, Inject17(EmailService))
], AccountDeletionService);

// apps/api/src/modules/auth/auth.controller.ts
import crypto11 from "node:crypto";
import {
  Body as Body2,
  Controller as Controller5,
  Delete,
  Get as Get5,
  HttpCode as HttpCode2,
  Inject as Inject19,
  Param as Param2,
  Patch,
  Post as Post2,
  Query as Query4,
  Req as Req2,
  Res as Res3,
  UseGuards as UseGuards3
} from "@nestjs/common";
init_errors();
init_app_config_service();

// apps/api/src/modules/auth/auth.service.ts
init_src();
import crypto10 from "node:crypto";
import { Inject as Inject18, Injectable as Injectable14 } from "@nestjs/common";
init_errors();
init_app_config_service();
init_database_service();
var AuthService = class {
  constructor(config, db, cryptoService, emailService) {
    this.config = config;
    this.db = db;
    this.cryptoService = cryptoService;
    this.emailService = emailService;
  }
  config;
  db;
  cryptoService;
  emailService;
  async register(dto) {
    const email = dto.email.toLowerCase().trim();
    const name = dto.name.trim();
    const passwordHash = await this.cryptoService.hashPassword(dto.password);
    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const otpHash = this.cryptoService.hashRegistrationOtp(email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 6e4).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1e3
    ).toISOString();
    await this.db.createPendingRegistration({
      email,
      name,
      passwordHash,
      otpHash,
      otpExpiresAt,
      resendAvailableAt,
      maxAttempts: this.config.otpMaxAttempts
    });
    try {
      await this.emailService.sendRegistrationOtpEmail({
        to: email,
        name,
        otp: rawOtp,
        expiryMinutes: this.config.otpExpiryMinutes
      });
    } catch (mailErr) {
      await this.db.deletePendingRegistrationByEmail(email).catch(() => void 0);
      throw mailErr;
    }
    return {
      ok: true,
      verificationRequired: true,
      email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt: otpExpiresAt,
      resendAvailableAt,
      message: "A 6-digit verification code has been sent to your email address."
    };
  }
  async verifyOtp(dto, ctx) {
    const email = dto.email.toLowerCase().trim();
    const { user, workspace } = await this.db.verifyAndPromotePendingRegistration({
      email,
      verifyOtp: (expectedHash) => this.cryptoService.verifyRegistrationOtp(email, dto.otp, expectedHash)
    });
    const familyId = `fam_${crypto10.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const tokenId = `rt_${crypto10.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);
    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1e3).toISOString()
    });
    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "user.registered",
      resourceType: "user",
      resourceId: user.id,
      correlationId: ctx.correlationId,
      metadata: { workspaceId: workspace.id, emailVerified: true }
    });
    const defaultWorkspaceWithRole = { ...workspace, role: "Owner" };
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        emailVerifiedAt: user.emailVerifiedAt,
        hasPassword: !user.passwordHash.startsWith("!"),
        oauthProviders: (user.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt
        })),
        createdAt: user.createdAt
      },
      accessToken,
      refreshToken,
      defaultWorkspace: defaultWorkspaceWithRole,
      workspaces: [defaultWorkspaceWithRole]
    };
  }
  async resendOtp(dto) {
    const email = dto.email.toLowerCase().trim();
    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const newOtpHash = this.cryptoService.hashRegistrationOtp(email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 6e4).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1e3
    ).toISOString();
    const updated = await this.db.resendPendingRegistrationOtp({
      email,
      newOtpHash,
      otpExpiresAt,
      resendAvailableAt
    });
    await this.emailService.sendRegistrationOtpEmail({
      to: email,
      name: updated.name,
      otp: rawOtp,
      expiryMinutes: this.config.otpExpiryMinutes
    });
    return {
      ok: true,
      email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt: updated.otpExpiresAt,
      resendAvailableAt: updated.resendAvailableAt,
      message: "A new 6-digit verification code has been sent to your email address."
    };
  }
  async login(dto, ctx) {
    const user = await this.db.findUserByEmail(dto.email);
    if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user.id) || user.passwordHash.startsWith("!") || !await this.cryptoService.verifyPassword(dto.password, user.passwordHash)) {
      throw new ApiDomainError(401, "Unauthorized", "Invalid email or password");
    }
    const familyId = `fam_${crypto10.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const tokenId = `rt_${crypto10.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);
    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1e3).toISOString()
    });
    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    const workspaces = await this.db.listWorkspacesForUser(user.id);
    if (workspaces[0]) {
      await this.db.appendAuditLog({
        workspaceId: workspaces[0].id,
        actorId: user.id,
        actorType: "user",
        actorLabel: user.email,
        action: "user.logged_in",
        resourceType: "session",
        resourceId: tokenId,
        correlationId: ctx.correlationId,
        metadata: {}
      });
    }
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        hasPassword: !user.passwordHash.startsWith("!"),
        oauthProviders: (user.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt
        })),
        createdAt: user.createdAt
      },
      accessToken,
      refreshToken,
      workspaces
    };
  }
  async refresh(params) {
    let decoded;
    try {
      decoded = this.cryptoService.verifyRefreshToken(params.rawToken);
    } catch {
      return {
        ok: false,
        statusCode: 401,
        error: "Unauthorized",
        message: "Invalid or expired refresh token",
        clearCookie: false
      };
    }
    const tokenHash = this.cryptoService.hashOpaqueToken(params.rawToken);
    const stored = await this.db.findRefreshTokenByHash(tokenHash);
    if (!stored) {
      return {
        ok: false,
        statusCode: 401,
        error: "Unauthorized",
        message: "Refresh session not recognized",
        clearCookie: false
      };
    }
    if (stored.revokedAt) {
      await this.db.revokeRefreshTokenFamily(stored.familyId);
      this.config.logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        "Refresh token reuse detected"
      );
      return {
        ok: false,
        statusCode: 401,
        error: "TokenReuseDetected",
        message: "Refresh token reuse detected. Session family has been revoked.",
        clearCookie: true
      };
    }
    if (stored.expiresAt <= (/* @__PURE__ */ new Date()).toISOString()) {
      return {
        ok: false,
        statusCode: 401,
        error: "Unauthorized",
        message: "Refresh token expired",
        clearCookie: false
      };
    }
    const user = await this.db.findUserById(decoded.sub);
    if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user.id)) {
      return {
        ok: false,
        statusCode: 401,
        error: "Unauthorized",
        message: "User not found",
        clearCookie: true
      };
    }
    const nextTokenId = `rt_${crypto10.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const nextRefreshToken = this.cryptoService.signRefreshToken(user.id, stored.familyId, nextTokenId);
    await this.db.rotateRefreshToken({
      oldTokenId: stored.id,
      newToken: {
        id: nextTokenId,
        userId: user.id,
        familyId: stored.familyId,
        tokenHash: this.cryptoService.hashOpaqueToken(nextRefreshToken),
        userAgent: params.userAgent || stored.userAgent,
        ipAddress: params.ipAddress,
        expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1e3).toISOString()
      }
    });
    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    return { ok: true, accessToken, refreshToken: nextRefreshToken };
  }
  async logout(rawToken) {
    if (rawToken) {
      const stored = await this.db.findRefreshTokenByHash(this.cryptoService.hashOpaqueToken(rawToken));
      if (stored) {
        await this.db.revokeSessionById(stored.userId, stored.id);
      }
    }
  }
  async logoutAll(userId) {
    await this.db.revokeAllUserRefreshTokens(userId);
  }
  async updateProfile(userId, dto) {
    const updated = await this.db.updateUser(userId, { name: dto.name });
    return {
      user: {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        emailVerified: updated.emailVerified
      }
    };
  }
  async listSessions(userId) {
    const sessions = await this.db.listUserActiveSessions(userId);
    return {
      items: sessions.map((s) => ({
        id: s.id,
        familyId: s.familyId,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt
      }))
    };
  }
  async revokeSession(userId, sessionId) {
    return this.db.revokeSessionById(userId, sessionId);
  }
  async verifyEmailToken(dto) {
    const consumed = await this.db.consumeOneTimeToken(
      "email_verify",
      this.cryptoService.hashOpaqueToken(dto.token)
    );
    if (!consumed) {
      throw new ApiDomainError(400, "InvalidToken", "Verification token is invalid or expired");
    }
    const updated = await this.db.updateUser(consumed.userId, {
      emailVerified: true,
      emailVerifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    return { ok: true, emailVerified: updated.emailVerified };
  }
  async resendVerification(userId) {
    const raw = this.cryptoService.generateSecureToken(24);
    await this.db.createOneTimeToken(
      "email_verify",
      userId,
      this.cryptoService.hashOpaqueToken(raw),
      new Date(Date.now() + 24 * 60 * 60 * 1e3).toISOString()
    );
    return {
      ok: true,
      message: "Verification email queued",
      devVerificationToken: this.config.isProd ? void 0 : raw
    };
  }
  resolveFrontendBaseUrl(clientOrigin) {
    const tryParseOrigin = (candidate) => {
      const cleaned = candidate.trim();
      if (!cleaned || cleaned.includes("*")) return null;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        if (!parsed.hostname || parsed.username || parsed.password) return null;
        return parsed.origin;
      } catch {
        return null;
      }
    };
    const rawTrustedOrigins = (process.env.TRUSTED_ORIGINS || "").trim();
    if (rawTrustedOrigins) {
      for (const entry of rawTrustedOrigins.split(",")) {
        const trimmedEntry = entry.trim();
        if (trimmedEntry) {
          validateOriginUrl(trimmedEntry, "TRUSTED_ORIGINS");
        }
      }
    }
    const rawFrontend = (process.env.FRONTEND_URL || "").trim();
    if (rawFrontend) {
      return validateOriginUrl(rawFrontend, "FRONTEND_URL");
    }
    if (clientOrigin) {
      const parsedOrigin = tryParseOrigin(clientOrigin);
      if (parsedOrigin && this.config.trustedOrigins.includes(parsedOrigin)) {
        return parsedOrigin;
      }
    }
    const rawAppUrl = (process.env.APP_URL || "").trim();
    if (rawAppUrl) {
      return validateOriginUrl(rawAppUrl, "APP_URL");
    }
    const rawPublicUrl = (process.env.PUBLIC_URL || "").trim();
    if (rawPublicUrl) {
      return validateOriginUrl(rawPublicUrl, "PUBLIC_URL");
    }
    const rawVercelUrl = (process.env.VERCEL_URL || "").trim();
    if (rawVercelUrl) {
      return validateOriginUrl(
        `https://${rawVercelUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`,
        "VERCEL_URL"
      );
    }
    if (this.config.isProd) {
      throw new Error(
        "FRONTEND_URL (or APP_URL / PUBLIC_URL) must be configured as a valid http(s) origin in production for password reset links"
      );
    }
    const configuredBase = this.config.frontendUrl ? validateOriginUrl(this.config.frontendUrl, "FRONTEND_URL") : "";
    if (configuredBase) {
      return configuredBase;
    }
    return `http://localhost:${this.config.port}`;
  }
  sanitizePasswordResetError(err, rawToken) {
    let message = err instanceof Error ? err.message : "Password reset dispatch failed";
    if (rawToken) {
      message = message.split(rawToken).join("[REDACTED]");
    }
    message = message.replace(/token=[^&\s]+/gi, "token=[REDACTED]").replace(/https?:\/\/\S+\/reset-password\S*/gi, "[REDACTED_URL]").replace(/[\r\n\t]+/g, " ").trim();
    return message.slice(0, 300) || "Password reset dispatch failed";
  }
  async forgotPassword(dto, clientOrigin) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.db.findUserByEmail(email);
    if (user && user.deletionStatus !== "deleting" && !this.db.isUserRevokedOrDeleting(user.id)) {
      let stage = "resolve_url";
      let createdTokenId = null;
      let rawToken = null;
      try {
        stage = "resolve_url";
        const frontendBaseUrl = this.resolveFrontendBaseUrl(clientOrigin);
        stage = "db_token";
        rawToken = this.cryptoService.generateSecureToken(32);
        const tokenHash = this.cryptoService.hashOpaqueToken(rawToken);
        const expiryMinutes = 60;
        const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1e3).toISOString();
        await this.db.invalidateUnusedOneTimeTokens("password_reset", user.id);
        const created = await this.db.createOneTimeToken(
          "password_reset",
          user.id,
          tokenHash,
          expiresAt
        );
        createdTokenId = created.id;
        stage = "smtp_send";
        const resetUrl = `${frontendBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
        await this.emailService.sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
          expiryMinutes
        });
      } catch (err) {
        if (createdTokenId) {
          await this.db.deleteOneTimeTokenById("password_reset", createdTokenId).catch(() => void 0);
        }
        const safeError = this.sanitizePasswordResetError(err, rawToken);
        const errorCode = err && typeof err === "object" && "code" in err && typeof err.code === "string" ? err.code : void 0;
        this.config.logger.error(
          {
            stage,
            errorName: err instanceof Error ? err.name : "UnknownError",
            errorCode,
            error: safeError
          },
          "Failed to process password reset email delivery"
        );
        if (stage === "resolve_url") {
          throw new ApiDomainError(
            500,
            "PasswordResetConfigurationError",
            this.config.isProd ? "Password reset is temporarily unavailable due to a configuration error." : safeError
          );
        }
        if (stage === "db_token") {
          throw new ApiDomainError(
            500,
            "PasswordResetStorageError",
            "Unable to create a password reset request right now. Please try again later."
          );
        }
        throw new ApiDomainError(
          503,
          "PasswordResetEmailDeliveryError",
          "Unable to send the password reset email right now. Please try again later."
        );
      }
    }
    return {
      ok: true,
      message: "If an account matches that email, a password reset link has been sent."
    };
  }
  async resetPassword(dto, correlationId = "") {
    const tokenHash = this.cryptoService.hashOpaqueToken(dto.token.trim());
    const consumed = await this.db.consumeOneTimeToken("password_reset", tokenHash);
    if (!consumed) {
      throw new ApiDomainError(400, "InvalidToken", "Password reset token is invalid or expired");
    }
    const user = await this.db.findUserById(consumed.userId);
    if (!user || user.deletionStatus === "deleting" || this.db.isUserRevokedOrDeleting(user.id)) {
      throw new ApiDomainError(400, "InvalidToken", "Password reset token is invalid or expired");
    }
    const passwordHash = await this.cryptoService.hashPassword(dto.newPassword);
    await this.db.updateUser(consumed.userId, { passwordHash });
    await this.db.revokeAllUserRefreshTokens(consumed.userId);
    const workspaces = await this.db.listWorkspacesForUser(consumed.userId);
    if (workspaces[0]) {
      await this.db.appendAuditLog({
        workspaceId: workspaces[0].id,
        actorId: consumed.userId,
        actorType: "user",
        actorLabel: user.email,
        action: "user.password_reset",
        resourceType: "user",
        resourceId: consumed.userId,
        correlationId,
        metadata: { sessionsRevoked: true }
      });
    }
    return {
      ok: true,
      message: "Your password has been updated. All existing sessions have been signed out."
    };
  }
  async changePassword(user, dto) {
    if (user.passwordHash.startsWith("!")) {
      throw new ApiDomainError(
        400,
        "PasswordNotSet",
        "This account uses OAuth sign-in and has no password yet. Use Forgot Password to set one."
      );
    }
    if (!await this.cryptoService.verifyPassword(dto.currentPassword, user.passwordHash)) {
      throw new ApiDomainError(401, "Unauthorized", "Current password is incorrect");
    }
    const passwordHash = await this.cryptoService.hashPassword(dto.newPassword);
    await this.db.updateUser(user.id, { passwordHash });
    await this.db.revokeAllUserRefreshTokens(user.id);
    return { ok: true };
  }
};
AuthService = __decorateClass([
  Injectable14(),
  __decorateParam(0, Inject18(AppConfigService)),
  __decorateParam(1, Inject18(DatabaseService)),
  __decorateParam(2, Inject18(CryptoService)),
  __decorateParam(3, Inject18(EmailService))
], AuthService);

// apps/api/src/modules/auth/dto/auth.dto.ts
import { z as z2 } from "zod";
var passwordRule = z2.string().min(8, "Password must be at least 8 characters").max(128).regex(/[A-Z]/, "Password must include an uppercase letter").regex(/[a-z]/, "Password must include a lowercase letter").regex(/[0-9]/, "Password must include a number");
var registerSchema = z2.object({
  email: z2.string().email().max(254),
  password: passwordRule,
  name: z2.string().min(2).max(100)
});
var loginSchema = z2.object({
  email: z2.string().email(),
  password: z2.string().min(1).max(128)
});
var verifyOtpSchema = z2.object({
  email: z2.string().email().max(254),
  otp: z2.string().trim().regex(/^\d{6}$/, "Verification code must be a 6-digit number")
});
var resendOtpSchema = z2.object({
  email: z2.string().email().max(254)
});
var updateProfileSchema = z2.object({
  name: z2.string().min(2).max(100)
});
var verifyEmailTokenSchema = z2.object({
  token: z2.string().min(10)
});
var forgotPasswordSchema = z2.object({
  email: z2.string().email()
});
var resetPasswordSchema = z2.object({
  token: z2.string().trim().min(10, "Password reset token is invalid or missing"),
  newPassword: passwordRule,
  confirmPassword: z2.string().optional()
}).superRefine((data, ctx) => {
  if (data.confirmPassword !== void 0 && data.confirmPassword !== data.newPassword) {
    ctx.addIssue({
      code: z2.ZodIssueCode.custom,
      path: ["confirmPassword"],
      message: "Passwords do not match"
    });
  }
});
var changePasswordSchema = z2.object({
  currentPassword: z2.string().min(1),
  newPassword: passwordRule
});
var deleteAccountSchema = z2.object({
  password: z2.string().min(1, "Current password is required").max(128).optional(),
  otp: z2.string().trim().regex(/^\d{6}$/, "Verification code must be a 6-digit number").optional(),
  reauthToken: z2.string().trim().min(16).max(256).optional(),
  confirmationText: z2.string().trim().min(1, "Confirmation text is required").max(32)
}).superRefine((data, ctx) => {
  const providedCount = [
    Boolean(data.password && data.password.length > 0),
    Boolean(data.otp && data.otp.length > 0),
    Boolean(data.reauthToken && data.reauthToken.length > 0)
  ].filter(Boolean).length;
  if (providedCount !== 1) {
    ctx.addIssue({
      code: z2.ZodIssueCode.custom,
      message: "Provide exactly one verification method: current password, 6-digit email OTP, or OAuth re-authentication token."
    });
  }
});
var deleteAccountReauthExchangeSchema = z2.object({
  exchangeCode: z2.string().min(10).max(128)
});

// apps/api/src/modules/auth/auth.controller.ts
var AuthController = class {
  constructor(config, authService, accountDeletionService, oauthService, rateLimiter, cryptoService) {
    this.config = config;
    this.authService = authService;
    this.accountDeletionService = accountDeletionService;
    this.oauthService = oauthService;
    this.rateLimiter = rateLimiter;
    this.cryptoService = cryptoService;
  }
  config;
  authService;
  accountDeletionService;
  oauthService;
  rateLimiter;
  cryptoService;
  async register(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:reg:${getClientIp(req)}`, 20, 6e4)) {
      return;
    }
    const dto = new ZodValidationPipe(registerSchema).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:reg:email:${email}`, 10, 6e4)) {
      return;
    }
    return this.authService.register(dto);
  }
  async verifyOtp(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:verify-otp:${getClientIp(req)}`,
      30,
      6e4
    )) {
      return;
    }
    const dto = new ZodValidationPipe(
      verifyOtpSchema,
      (first) => first || "Valid email and 6-digit OTP are required"
    ).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:verify-otp:email:${email}`,
      15,
      6e4
    )) {
      return;
    }
    const result = await this.authService.verifyOtp(dto, {
      userAgent: req.get("user-agent") || "unknown",
      ipAddress: getClientIp(req),
      correlationId: req.correlationId || ""
    });
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
    return result;
  }
  async resendOtp(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:resend-otp:${getClientIp(req)}`,
      15,
      6e4
    )) {
      return;
    }
    const dto = new ZodValidationPipe(
      resendOtpSchema,
      () => "Valid email address is required"
    ).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:resend-otp:email:${email}`,
      10,
      6e4
    )) {
      return;
    }
    return this.authService.resendOtp(dto);
  }
  async login(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:login:${getClientIp(req)}`, 30, 6e4)) {
      return;
    }
    const dto = new ZodValidationPipe(loginSchema).transform(rawBody);
    const result = await this.authService.login(dto, {
      userAgent: req.get("user-agent") || "unknown",
      ipAddress: getClientIp(req),
      correlationId: req.correlationId || ""
    });
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
    return result;
  }
  async refresh(req, res, body) {
    const cookieToken = req.cookies?.hr_refresh_token;
    const bodyToken = typeof body?.refreshToken === "string" ? body.refreshToken : void 0;
    if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      res.status(403);
      return { error: "Forbidden", message: "CSRF origin verification failed" };
    }
    const rawToken = bodyToken || cookieToken;
    if (!rawToken) {
      res.status(401);
      return { error: "Unauthorized", message: "Refresh token required" };
    }
    const outcome = await this.authService.refresh({
      rawToken,
      userAgent: req.get("user-agent") || "unknown",
      ipAddress: getClientIp(req)
    });
    if (!outcome.ok) {
      if (outcome.clearCookie) clearRefreshCookie(res);
      res.status(outcome.statusCode);
      return { error: outcome.error, message: outcome.message };
    }
    setRefreshCookie(res, outcome.refreshToken, this.config.refreshTokenTtlSeconds);
    return { accessToken: outcome.accessToken, refreshToken: outcome.refreshToken };
  }
  async logout(req, res, body) {
    const cookieToken = req.cookies?.hr_refresh_token;
    const bodyToken = typeof body?.refreshToken === "string" ? body.refreshToken : void 0;
    if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      res.status(403);
      return { error: "Forbidden", message: "CSRF origin verification failed" };
    }
    await this.authService.logout(bodyToken || cookieToken);
    clearRefreshCookie(res);
    return { ok: true };
  }
  async logoutAll(auth, res) {
    await this.authService.logoutAll(auth.user.id);
    clearRefreshCookie(res);
    return { ok: true };
  }
  getMe(auth) {
    const u = auth.user;
    return {
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        emailVerifiedAt: u.emailVerifiedAt,
        hasPassword: !u.passwordHash.startsWith("!"),
        oauthProviders: (u.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt
        })),
        createdAt: u.createdAt
      }
    };
  }
  async updateMe(auth, dto) {
    return this.authService.updateProfile(auth.user.id, dto);
  }
  async listSessions(auth) {
    return this.authService.listSessions(auth.user.id);
  }
  async revokeSession(auth, sessionId, res) {
    const ok = await this.authService.revokeSession(auth.user.id, sessionId);
    if (!ok) {
      res.status(404);
      return { error: "NotFound", message: "Session not found" };
    }
    return { ok: true };
  }
  async verifyEmail(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:verify-email:${getClientIp(req)}`,
      20,
      6e4
    )) {
      return;
    }
    const dto = new ZodValidationPipe(
      verifyEmailTokenSchema,
      () => "Verification token is required"
    ).transform(rawBody);
    return this.authService.verifyEmailToken(dto);
  }
  async resendVerification(req, res, auth) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:verify:${auth.user.id}`, 5, 6e4)) {
      return;
    }
    return this.authService.resendVerification(auth.user.id);
  }
  async forgotPassword(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:forgot:${getClientIp(req)}`, 10, 6e4)) {
      return;
    }
    const dto = new ZodValidationPipe(
      forgotPasswordSchema,
      () => "Valid email required"
    ).transform(rawBody);
    const normalizedEmail = dto.email.toLowerCase().trim();
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:forgot:email:${normalizedEmail}`,
      5,
      6e4
    )) {
      return;
    }
    return this.authService.forgotPassword(dto, req.get("origin"));
  }
  async resetPassword(req, res, rawBody) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `auth:reset-pw:${getClientIp(req)}`, 20, 6e4)) {
      return;
    }
    const dto = new ZodValidationPipe(resetPasswordSchema).transform(rawBody);
    const tokHashPrefix = this.cryptoService.hashOpaqueToken(dto.token.trim()).slice(0, 16);
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:reset-pw:tok:${tokHashPrefix}`,
      10,
      6e4
    )) {
      return;
    }
    return this.authService.resetPassword(dto, req.correlationId || "");
  }
  async changePassword(auth, dto) {
    return this.authService.changePassword(auth.user, dto);
  }
  async getAccountDeletionPreflight(auth) {
    return this.accountDeletionService.getPreflight(auth.user.id);
  }
  async requestAccountDeletionOtp(req, res, auth) {
    const userId = auth.user.id;
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:delete-otp:${userId}:${getClientIp(req)}`,
      10,
      6e4
    )) {
      return;
    }
    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, "Forbidden", "CSRF origin verification failed");
    }
    return this.accountDeletionService.requestDeletionEmailOtp(userId);
  }
  async createAccountDeletionReauthUrl(req, res, auth, rawProvider, queryOrigin) {
    const userId = auth.user.id;
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:delete-reauth-url:${userId}:${getClientIp(req)}`,
      20,
      6e4
    )) {
      return;
    }
    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, "Forbidden", "CSRF origin verification failed");
    }
    const provider = rawProvider === "google" || rawProvider === "github" ? rawProvider : null;
    if (!provider) {
      res.status(400);
      return { error: "ValidationError", message: "Unsupported OAuth provider" };
    }
    const clientOrigin = typeof queryOrigin === "string" && queryOrigin.trim() || req.get("origin") || void 0;
    const stateNonce = crypto11.randomBytes(16).toString("base64url");
    const result = await this.oauthService.createAuthorizationUrl({
      provider,
      clientOrigin,
      purpose: "delete_reauth",
      userId,
      stateNonce
    });
    res.cookie("hr_oauth_nonce", stateNonce, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/api/v1/auth/oauth",
      maxAge: 10 * 6e4
    });
    return {
      url: result.url,
      provider: result.provider,
      redirectUri: result.redirectUri
    };
  }
  async exchangeAccountDeletionReauthCode(req, res, auth, rawBody) {
    const userId = auth.user.id;
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:delete-reauth-exch:${userId}:${getClientIp(req)}`,
      20,
      6e4
    )) {
      return;
    }
    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, "Forbidden", "CSRF origin verification failed");
    }
    const dto = new ZodValidationPipe(
      deleteAccountReauthExchangeSchema,
      () => "Valid OAuth re-authentication exchange code is required"
    ).transform(rawBody);
    return this.oauthService.consumeReauthExchangeCode(dto.exchangeCode, userId);
  }
  async deleteAccount(req, res, auth, rawBody) {
    return this.handleAccountDelete(req, res, auth, rawBody);
  }
  async deleteAccountPost(req, res, auth, rawBody) {
    return this.handleAccountDelete(req, res, auth, rawBody);
  }
  async handleAccountDelete(req, res, auth, rawBody) {
    const userId = auth.user.id;
    if (!await this.rateLimiter.applyRateLimit(
      req,
      res,
      `auth:delete-account:${userId}:${getClientIp(req)}`,
      10,
      6e4
    )) {
      return;
    }
    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, "Forbidden", "CSRF origin verification failed");
    }
    const dto = new ZodValidationPipe(
      deleteAccountSchema,
      (first) => first || 'Verification and confirmation text "DELETE" are required'
    ).transform(rawBody);
    const result = await this.accountDeletionService.deleteAccount({
      userId,
      password: dto.password,
      otp: dto.otp,
      reauthToken: dto.reauthToken,
      confirmationText: dto.confirmationText,
      correlationId: req.correlationId
    });
    clearRefreshCookie(res);
    return {
      ...result,
      message: "Your account and associated personal data have been permanently deleted."
    };
  }
};
__decorateClass([
  Post2("register"),
  HttpCode2(202),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "register", 1);
__decorateClass([
  Post2("verify-otp"),
  HttpCode2(201),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "verifyOtp", 1);
__decorateClass([
  Post2("resend-otp"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "resendOtp", 1);
__decorateClass([
  Post2("login"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "login", 1);
__decorateClass([
  Post2("refresh"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "refresh", 1);
__decorateClass([
  Post2("logout"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "logout", 1);
__decorateClass([
  Post2("logout-all"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, Res3({ passthrough: true }))
], AuthController.prototype, "logoutAll", 1);
__decorateClass([
  Get5("me"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth())
], AuthController.prototype, "getMe", 1);
__decorateClass([
  Patch("me"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, Body2(new ZodValidationPipe(updateProfileSchema)))
], AuthController.prototype, "updateMe", 1);
__decorateClass([
  Get5("sessions"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth())
], AuthController.prototype, "listSessions", 1);
__decorateClass([
  Delete("sessions/:id"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, Param2("id")),
  __decorateParam(2, Res3({ passthrough: true }))
], AuthController.prototype, "revokeSession", 1);
__decorateClass([
  Post2("verify-email"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "verifyEmail", 1);
__decorateClass([
  Post2("resend-verification"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth())
], AuthController.prototype, "resendVerification", 1);
__decorateClass([
  Post2("forgot-password"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "forgotPassword", 1);
__decorateClass([
  Post2("reset-password"),
  HttpCode2(200),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, Body2())
], AuthController.prototype, "resetPassword", 1);
__decorateClass([
  Post2("change-password"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, Body2(new ZodValidationPipe(changePasswordSchema)))
], AuthController.prototype, "changePassword", 1);
__decorateClass([
  Get5("account/deletion-preflight"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, CurrentAuth())
], AuthController.prototype, "getAccountDeletionPreflight", 1);
__decorateClass([
  Post2("account/delete-otp"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth())
], AuthController.prototype, "requestAccountDeletionOtp", 1);
__decorateClass([
  Post2("account/delete-reauth/:provider/url"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, Param2("provider")),
  __decorateParam(4, Query4("origin"))
], AuthController.prototype, "createAccountDeletionReauthUrl", 1);
__decorateClass([
  Post2("account/delete-reauth/exchange"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, Body2())
], AuthController.prototype, "exchangeAccountDeletionReauthCode", 1);
__decorateClass([
  Delete("account"),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, Body2())
], AuthController.prototype, "deleteAccount", 1);
__decorateClass([
  Post2("account/delete"),
  HttpCode2(200),
  UseGuards3(UserAuthGuard),
  __decorateParam(0, Req2()),
  __decorateParam(1, Res3({ passthrough: true })),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, Body2())
], AuthController.prototype, "deleteAccountPost", 1);
AuthController = __decorateClass([
  Controller5("auth"),
  __decorateParam(0, Inject19(AppConfigService)),
  __decorateParam(1, Inject19(AuthService)),
  __decorateParam(2, Inject19(AccountDeletionService)),
  __decorateParam(3, Inject19(OAuthService)),
  __decorateParam(4, Inject19(RateLimiterService)),
  __decorateParam(5, Inject19(CryptoService))
], AuthController);

// apps/api/src/modules/auth/auth.module.ts
var AuthModule = class {
};
AuthModule = __decorateClass([
  Module10({
    imports: [OAuthModule],
    controllers: [AuthController],
    providers: [AuthService, AccountDeletionService],
    exports: [AuthService, AccountDeletionService]
  })
], AuthModule);

// apps/api/src/modules/deliveries/deliveries.module.ts
import { Module as Module11 } from "@nestjs/common";

// apps/api/src/modules/deliveries/deliveries.controller.ts
import { Controller as Controller6, Get as Get6, HttpCode as HttpCode3, Inject as Inject21, Param as Param3, Post as Post3, Query as Query5, Req as Req3, Res as Res4, UseGuards as UseGuards4 } from "@nestjs/common";
init_errors();

// apps/api/src/modules/deliveries/deliveries.service.ts
init_errors();
import { Inject as Inject20, Injectable as Injectable15 } from "@nestjs/common";
init_realtime_bus_service();
init_app_config_service();
init_database_service();
var DeliveriesService = class {
  constructor(config, db, deliveryEngine, realtimeBus) {
    this.config = config;
    this.db = db;
    this.deliveryEngine = deliveryEngine;
    this.realtimeBus = realtimeBus;
  }
  config;
  db;
  deliveryEngine;
  realtimeBus;
  async publishDeliveryAndEvent(workspaceId, deliveryId, eventId) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const [latestDelivery, updatedEvent] = await Promise.all([
      this.db.findDeliveryById(workspaceId, deliveryId),
      this.db.updateEventStatus(workspaceId, eventId)
    ]);
    if (latestDelivery) {
      this.realtimeBus.publish({
        kind: "delivery.updated",
        workspaceId,
        delivery: latestDelivery,
        timestamp: now
      });
    }
    if (updatedEvent) {
      this.realtimeBus.publish({
        kind: "event.updated",
        workspaceId,
        event: updatedEvent,
        timestamp: now
      });
    }
  }
  async listDeliveries(params) {
    return this.db.listDeliveries(params);
  }
  async getDeliveryDetails(workspaceId, deliveryId) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError("Delivery not found");
    }
    const [attempts, event, endpoint] = await Promise.all([
      this.db.listDeliveryAttempts(workspaceId, delivery.id),
      this.db.findEventById(workspaceId, delivery.eventId),
      this.db.findEndpointById(workspaceId, delivery.endpointId)
    ]);
    return {
      delivery,
      attempts,
      event,
      endpoint: endpoint ? sanitizeEndpoint(endpoint) : null
    };
  }
  async getDeliveryAttempts(workspaceId, deliveryId) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError("Delivery not found");
    }
    const items = await this.db.listDeliveryAttempts(workspaceId, delivery.id);
    return { items };
  }
  async retryDelivery(workspaceId, user, deliveryId, correlationId) {
    const existing = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!existing) {
      throw new NotFoundError("Delivery not found");
    }
    const claim = await this.db.claimDeliveryForManualRetryOrReplay(workspaceId, deliveryId, {
      allowedStatuses: ["failed", "cancelled", "retrying", "dlq"]
    });
    if (claim.state === "not_found") {
      throw new NotFoundError("Delivery not found");
    }
    if (claim.state === "conflict") {
      throw new ConflictError(
        `Delivery is currently "${claim.currentStatus}" and cannot be retried concurrently`
      );
    }
    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "delivery.manual_retry",
      resourceType: "delivery",
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        previousStatus: existing.status,
        jobGeneration: claim.delivery.jobGeneration ?? 0
      }
    });
    return { ok: true, status: "queued", delivery: claim.delivery };
  }
  async replayDelivery(workspaceId, user, deliveryId, correlationId) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError("Delivery not found");
    }
    if (delivery.status === "dlq") {
      const claim2 = await this.db.claimDlqDeliveryForReplay(
        workspaceId,
        delivery.id,
        this.config.maxAttempts
      );
      if (claim2.state === "not_found") {
        throw new NotFoundError("Delivery not found");
      }
      if (claim2.state === "conflict") {
        throw new ConflictError(
          `Delivery is already in "${claim2.currentStatus}" state and cannot be replayed concurrently`
        );
      }
      this.deliveryEngine.triggerOutboxSoon();
      await this.publishDeliveryAndEvent(workspaceId, claim2.delivery.id, claim2.delivery.eventId);
      await this.db.appendAuditLog({
        workspaceId,
        actorId: user.id,
        actorType: "user",
        actorLabel: user.email,
        action: "delivery.replayed",
        resourceType: "delivery",
        resourceId: claim2.delivery.id,
        correlationId,
        metadata: {
          previousStatus: delivery.status,
          dlqReplayCount: claim2.delivery.dlqReplayCount,
          jobGeneration: claim2.delivery.jobGeneration ?? 0
        }
      });
      return { ok: true, status: "queued", delivery: claim2.delivery };
    }
    const claim = await this.db.claimDeliveryForManualRetryOrReplay(workspaceId, delivery.id, {
      additionalAttempts: this.config.maxAttempts
    });
    if (claim.state === "not_found") {
      throw new NotFoundError("Delivery not found");
    }
    if (claim.state === "conflict") {
      throw new ConflictError(
        `Delivery is currently "${claim.currentStatus}" and cannot be replayed concurrently`
      );
    }
    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "delivery.replayed",
      resourceType: "delivery",
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        previousStatus: delivery.status,
        jobGeneration: claim.delivery.jobGeneration ?? 0
      }
    });
    return { ok: true, status: "queued", delivery: claim.delivery };
  }
  async cancelDelivery(workspaceId, user, deliveryId, correlationId) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError("Delivery not found");
    }
    if (delivery.status !== "queued" && delivery.status !== "retrying") {
      throw new ApiDomainError(
        400,
        "InvalidState",
        `Cannot cancel delivery in status "${delivery.status}"`
      );
    }
    await this.deliveryEngine.cancelScheduledDelivery(delivery.id);
    const updated = await this.db.updateDelivery(delivery.id, {
      status: "cancelled",
      completedAt: (/* @__PURE__ */ new Date()).toISOString(),
      nextAttemptAt: null,
      lastError: `Cancelled by ${user.email}`
    });
    await this.publishDeliveryAndEvent(workspaceId, delivery.id, delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "delivery.cancelled",
      resourceType: "delivery",
      resourceId: delivery.id,
      correlationId,
      metadata: {}
    });
    return { delivery: updated };
  }
  async listDlq(params) {
    return this.db.listDlqDeliveries(params);
  }
  async replayDlqItem(workspaceId, user, deliveryId, correlationId) {
    const claim = await this.db.claimDlqDeliveryForReplay(
      workspaceId,
      deliveryId,
      this.config.maxAttempts
    );
    if (claim.state === "not_found") {
      throw new NotFoundError("DLQ delivery not found");
    }
    if (claim.state === "conflict") {
      throw new ConflictError(
        `DLQ delivery is already in "${claim.currentStatus}" state and cannot be replayed concurrently`
      );
    }
    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "dlq.replayed",
      resourceType: "delivery",
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        endpointId: claim.delivery.endpointId,
        eventId: claim.delivery.eventId,
        dlqReplayCount: claim.delivery.dlqReplayCount || 1,
        jobGeneration: claim.delivery.jobGeneration ?? 0
      }
    });
    return { ok: true, deliveryId: claim.delivery.id, delivery: claim.delivery };
  }
  async bulkReplayDlq(workspaceId, user, dto, correlationId) {
    let candidateIds;
    if (dto.deliveryIds && dto.deliveryIds.length > 0) {
      candidateIds = Array.from(new Set(dto.deliveryIds));
    } else {
      const list = await this.db.listDlqDeliveries({
        workspaceId,
        endpointId: dto.endpointId,
        eventType: dto.eventType,
        recoveryStatus: dto.recoveryStatus || "in_dlq",
        limit: 50
      });
      candidateIds = list.items.map((d) => d.id);
    }
    const replayedIds = [];
    let skippedConflictCount = 0;
    for (const delId of candidateIds) {
      const claim = await this.db.claimDlqDeliveryForReplay(
        workspaceId,
        delId,
        this.config.maxAttempts
      );
      if (claim.state === "claimed") {
        replayedIds.push(delId);
        await this.publishDeliveryAndEvent(workspaceId, delId, claim.delivery.eventId);
      } else if (claim.state === "conflict") {
        skippedConflictCount++;
      }
    }
    if (replayedIds.length > 0) {
      this.deliveryEngine.triggerOutboxSoon();
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "dlq.bulk_replayed",
      resourceType: "dlq",
      resourceId: workspaceId,
      correlationId,
      metadata: {
        count: replayedIds.length,
        skippedConflictCount,
        endpointId: dto.endpointId || null,
        eventType: dto.eventType || null
      }
    });
    return {
      ok: true,
      replayedCount: replayedIds.length,
      skippedConflictCount,
      deliveryIds: replayedIds
    };
  }
  async getDlqRetention(workspaceId) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    if (!ws) throw new NotFoundError("Workspace not found");
    return { retentionDays: ws.dlqRetentionDays ?? 30 };
  }
  async updateDlqRetention(workspaceId, user, retentionDays, correlationId) {
    const updated = await this.db.updateWorkspace(workspaceId, { dlqRetentionDays: retentionDays });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "dlq.retention_updated",
      resourceType: "workspace",
      resourceId: workspaceId,
      correlationId,
      metadata: { retentionDays: updated.dlqRetentionDays ?? retentionDays }
    });
    return { retentionDays: updated.dlqRetentionDays ?? retentionDays };
  }
  async cleanupDlq(workspaceId, user, olderThanDays, correlationId) {
    const result = await this.db.cleanupExpiredDlq(workspaceId, olderThanDays);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "dlq.cleaned_up",
      resourceType: "dlq",
      resourceId: workspaceId,
      correlationId,
      metadata: {
        deletedCount: result.deletedCount,
        retentionDays: result.retentionDays,
        cutoffIso: result.cutoffIso
      }
    });
    return {
      ok: true,
      ...result
    };
  }
};
DeliveriesService = __decorateClass([
  Injectable15(),
  __decorateParam(0, Inject20(AppConfigService)),
  __decorateParam(1, Inject20(DatabaseService)),
  __decorateParam(2, Inject20(DeliveryEngineService)),
  __decorateParam(3, Inject20(RealtimeBusService))
], DeliveriesService);

// apps/api/src/modules/deliveries/deliveries.controller.ts
var DeliveriesController = class {
  constructor(deliveriesService) {
    this.deliveriesService = deliveriesService;
  }
  deliveriesService;
  async list(access, endpointId, eventId, status, cursor, limit) {
    return this.deliveriesService.listDeliveries({
      workspaceId: access.workspaceId,
      endpointId: typeof endpointId === "string" ? endpointId : void 0,
      eventId: typeof eventId === "string" ? eventId : void 0,
      status: typeof status === "string" ? status : void 0,
      cursor: parseOptionalIsoParam(cursor, "cursor"),
      limit: parsePositiveLimitParam(limit, 25, 200)
    });
  }
  async getOne(access, deliveryId, res) {
    try {
      return await this.deliveriesService.getDeliveryDetails(access.workspaceId, deliveryId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Delivery not found" };
      }
      throw err;
    }
  }
  async getAttempts(access, deliveryId, res) {
    try {
      return await this.deliveriesService.getDeliveryAttempts(access.workspaceId, deliveryId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Delivery not found" };
      }
      throw err;
    }
  }
  async retry(req, auth, access, deliveryId, res) {
    try {
      return await this.deliveriesService.retryDelivery(
        access.workspaceId,
        auth.user,
        deliveryId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Delivery not found" };
      }
      throw err;
    }
  }
  async replay(req, auth, access, deliveryId, res) {
    try {
      return await this.deliveriesService.replayDelivery(
        access.workspaceId,
        auth.user,
        deliveryId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Delivery not found" };
      }
      throw err;
    }
  }
  async cancel(req, auth, access, deliveryId, res) {
    try {
      return await this.deliveriesService.cancelDelivery(
        access.workspaceId,
        auth.user,
        deliveryId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Delivery not found" };
      }
      throw err;
    }
  }
};
__decorateClass([
  Get6(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query5("endpointId")),
  __decorateParam(2, Query5("eventId")),
  __decorateParam(3, Query5("status")),
  __decorateParam(4, Query5("cursor")),
  __decorateParam(5, Query5("limit"))
], DeliveriesController.prototype, "list", 1);
__decorateClass([
  Get6(":id"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Param3("id")),
  __decorateParam(2, Res4({ passthrough: true }))
], DeliveriesController.prototype, "getOne", 1);
__decorateClass([
  Get6(":id/attempts"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Param3("id")),
  __decorateParam(2, Res4({ passthrough: true }))
], DeliveriesController.prototype, "getAttempts", 1);
__decorateClass([
  Post3(":id/retry"),
  HttpCode3(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req3()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param3("id")),
  __decorateParam(4, Res4({ passthrough: true }))
], DeliveriesController.prototype, "retry", 1);
__decorateClass([
  Post3(":id/replay"),
  HttpCode3(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req3()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param3("id")),
  __decorateParam(4, Res4({ passthrough: true }))
], DeliveriesController.prototype, "replay", 1);
__decorateClass([
  Post3(":id/cancel"),
  HttpCode3(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req3()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param3("id")),
  __decorateParam(4, Res4({ passthrough: true }))
], DeliveriesController.prototype, "cancel", 1);
DeliveriesController = __decorateClass([
  Controller6("deliveries"),
  UseGuards4(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject21(DeliveriesService))
], DeliveriesController);

// apps/api/src/modules/deliveries/dlq.controller.ts
import {
  Body as Body3,
  Controller as Controller7,
  Get as Get7,
  HttpCode as HttpCode4,
  Inject as Inject22,
  Param as Param4,
  Patch as Patch2,
  Post as Post4,
  Query as Query6,
  Req as Req4,
  Res as Res5,
  UseGuards as UseGuards5
} from "@nestjs/common";
init_errors();

// apps/api/src/modules/deliveries/dto/deliveries.dto.ts
import { z as z3 } from "zod";
var bulkReplayDlqSchema = z3.object({
  deliveryIds: z3.array(z3.string()).max(50).optional(),
  endpointId: z3.string().optional(),
  eventType: z3.string().optional(),
  recoveryStatus: z3.enum(["in_dlq", "re_failed"]).optional()
});
var dlqRetentionSchema = z3.object({
  retentionDays: z3.number().int().min(1).max(365)
});
var dlqCleanupSchema = z3.object({
  olderThanDays: z3.number().int().min(1).max(365).optional()
});

// apps/api/src/modules/deliveries/dlq.controller.ts
var VALID_RECOVERY_STATUSES = /* @__PURE__ */ new Set([
  "all",
  "in_dlq",
  "replaying",
  "recovered",
  "re_failed"
]);
var DlqController = class {
  constructor(deliveriesService) {
    this.deliveriesService = deliveriesService;
  }
  deliveriesService;
  async list(access, endpointId, eventId, eventType, search, recoveryStatus, from, to, cursor, limit) {
    const normalizedRecovery = typeof recoveryStatus === "string" && VALID_RECOVERY_STATUSES.has(recoveryStatus) ? recoveryStatus : "in_dlq";
    return this.deliveriesService.listDlq({
      workspaceId: access.workspaceId,
      endpointId: typeof endpointId === "string" && endpointId ? endpointId : void 0,
      eventId: typeof eventId === "string" && eventId ? eventId : void 0,
      eventType: typeof eventType === "string" && eventType ? eventType : void 0,
      search: typeof search === "string" && search.trim() ? search.trim() : void 0,
      recoveryStatus: normalizedRecovery,
      fromIso: parseOptionalIsoParam(from, "from"),
      toIso: parseOptionalIsoParam(to, "to"),
      cursor: parseOptionalIsoParam(cursor, "cursor"),
      limit: parsePositiveLimitParam(limit, 50, 200)
    });
  }
  async getRetention(access) {
    return this.deliveriesService.getDlqRetention(access.workspaceId);
  }
  async updateRetention(req, auth, access, dto) {
    return this.deliveriesService.updateDlqRetention(
      access.workspaceId,
      auth.user,
      dto.retentionDays,
      req.correlationId || ""
    );
  }
  async cleanup(req, auth, access, rawBody) {
    const dto = new ZodValidationPipe(dlqCleanupSchema).transform(rawBody || {});
    return this.deliveriesService.cleanupDlq(
      access.workspaceId,
      auth.user,
      dto.olderThanDays,
      req.correlationId || ""
    );
  }
  async bulkReplay(req, auth, access, rawBody) {
    const dto = new ZodValidationPipe(bulkReplayDlqSchema).transform(rawBody || {});
    return this.deliveriesService.bulkReplayDlq(
      access.workspaceId,
      auth.user,
      dto,
      req.correlationId || ""
    );
  }
  async replayOne(req, auth, access, deliveryId, res) {
    try {
      return await this.deliveriesService.replayDlqItem(
        access.workspaceId,
        auth.user,
        deliveryId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "DLQ delivery not found" };
      }
      if (err instanceof ConflictError) {
        res.status(409);
        return { error: "Conflict", message: err.message };
      }
      throw err;
    }
  }
};
__decorateClass([
  Get7(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query6("endpointId")),
  __decorateParam(2, Query6("eventId")),
  __decorateParam(3, Query6("eventType")),
  __decorateParam(4, Query6("search")),
  __decorateParam(5, Query6("recoveryStatus")),
  __decorateParam(6, Query6("from")),
  __decorateParam(7, Query6("to")),
  __decorateParam(8, Query6("cursor")),
  __decorateParam(9, Query6("limit"))
], DlqController.prototype, "list", 1);
__decorateClass([
  Get7("retention"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess())
], DlqController.prototype, "getRetention", 1);
__decorateClass([
  Patch2("retention"),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req4()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body3(new ZodValidationPipe(dlqRetentionSchema)))
], DlqController.prototype, "updateRetention", 1);
__decorateClass([
  Post4("cleanup"),
  HttpCode4(200),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req4()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body3())
], DlqController.prototype, "cleanup", 1);
__decorateClass([
  Post4("bulk-replay"),
  HttpCode4(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req4()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body3())
], DlqController.prototype, "bulkReplay", 1);
__decorateClass([
  Post4(":id/replay"),
  HttpCode4(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req4()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param4("id")),
  __decorateParam(4, Res5({ passthrough: true }))
], DlqController.prototype, "replayOne", 1);
DlqController = __decorateClass([
  Controller7("dlq"),
  UseGuards5(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject22(DeliveriesService))
], DlqController);

// apps/api/src/modules/deliveries/deliveries.module.ts
var DeliveriesModule = class {
};
DeliveriesModule = __decorateClass([
  Module11({
    controllers: [DeliveriesController, DlqController],
    providers: [DeliveriesService],
    exports: [DeliveriesService]
  })
], DeliveriesModule);

// apps/api/src/modules/endpoints/endpoints.module.ts
import { Module as Module12 } from "@nestjs/common";

// apps/api/src/modules/endpoints/endpoints.controller.ts
import {
  Body as Body4,
  Controller as Controller8,
  Delete as Delete2,
  Get as Get8,
  HttpCode as HttpCode5,
  Inject as Inject24,
  Param as Param5,
  Patch as Patch3,
  Post as Post5,
  Req as Req5,
  Res as Res6,
  UseGuards as UseGuards6
} from "@nestjs/common";
init_errors();

// apps/api/src/modules/endpoints/dto/endpoints.dto.ts
import { z as z4 } from "zod";
var endpointDeliveryModeSchema = z4.enum([
  "production",
  "local_tunnel",
  "local_agent",
  "test_receiver"
]);
var createEndpointSchema = z4.object({
  url: z4.string().min(1).max(2048).optional(),
  localTargetUrl: z4.string().min(1).max(2048).optional(),
  deliveryMode: endpointDeliveryModeSchema.optional(),
  description: z4.string().max(500).default(""),
  subscribedEventTypes: z4.array(z4.string().min(1).max(120)).min(1).default(["*"]),
  metadata: z4.record(z4.string(), z4.unknown()).default({}),
  rateLimitPerMinute: z4.number().int().min(1).max(1e4).default(120),
  timeoutMs: z4.number().int().min(500).max(3e4).default(5e3),
  maxConcurrency: z4.number().int().min(1).max(50).default(5),
  isBuiltInTestReceiver: z4.boolean().default(false)
});
var updateEndpointSchema = z4.object({
  url: z4.string().min(1).max(2048).optional(),
  localTargetUrl: z4.string().min(1).max(2048).optional(),
  description: z4.string().max(500).optional(),
  status: z4.enum(["enabled", "disabled"]).optional(),
  subscribedEventTypes: z4.array(z4.string().min(1).max(120)).min(1).optional(),
  metadata: z4.record(z4.string(), z4.unknown()).optional(),
  rateLimitPerMinute: z4.number().int().min(1).max(1e4).optional(),
  timeoutMs: z4.number().int().min(500).max(3e4).optional(),
  maxConcurrency: z4.number().int().min(1).max(50).optional()
});
var testConnectionSchema = z4.object({
  url: z4.string().min(1).max(2048),
  timeoutMs: z4.number().int().min(500).max(15e3).default(5e3)
});

// apps/api/src/modules/endpoints/endpoints.service.ts
import crypto12 from "node:crypto";
import { Inject as Inject23, Injectable as Injectable16 } from "@nestjs/common";
init_errors();
init_realtime_bus_service();
init_app_config_service();
init_database_service();
var LOCAL_FORWARD_HOSTNAMES = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
function validateLocalForwardHint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ApiDomainError(
      400,
      "ValidationError",
      "Local target URL must be a valid URL such as http://localhost:4000/webhooks"
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiDomainError(
      400,
      "ValidationError",
      "Local target URL must use http:// or https:// (for example http://localhost:4000/webhooks)"
    );
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOCAL_FORWARD_HOSTNAMES.has(hostname) && !hostname.endsWith(".localhost")) {
    throw new ApiDomainError(
      400,
      "ValidationError",
      "Local Agent target hint must point to localhost or 127.0.0.1. For remote servers, choose Production Endpoint or HTTPS Tunnel."
    );
  }
  if (parsed.username || parsed.password) {
    throw new ApiDomainError(400, "ValidationError", "Embedded credentials are not allowed in target URLs");
  }
  return parsed.toString();
}
var EndpointsService = class {
  constructor(config, cryptoService, db, deliveryEngine, realtimeBus) {
    this.config = config;
    this.cryptoService = cryptoService;
    this.db = db;
    this.deliveryEngine = deliveryEngine;
    this.realtimeBus = realtimeBus;
  }
  config;
  cryptoService;
  db;
  deliveryEngine;
  realtimeBus;
  async listEndpoints(workspaceId) {
    const endpoints = await this.db.listEndpoints(workspaceId);
    return { items: endpoints.map(sanitizeEndpoint) };
  }
  async createEndpoint(workspaceId, user, dto, correlationId) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    const currentCount = await this.db.countEndpoints(workspaceId);
    if (ws && currentCount >= ws.quotas.maxEndpoints) {
      throw new ApiDomainError(403, "QuotaExceeded", "Maximum endpoint quota reached");
    }
    const deliveryMode = dto.deliveryMode ? dto.deliveryMode : dto.isBuiltInTestReceiver ? "test_receiver" : "production";
    let targetUrl = (dto.url || "").trim();
    let isBuiltInTestReceiver = false;
    let testReceiverToken = null;
    let rawLocalAgentToken = null;
    let localAgentTokenHash = null;
    let localAgentTokenPrefix = null;
    if (deliveryMode === "test_receiver") {
      isBuiltInTestReceiver = true;
      testReceiverToken = `tr_${crypto12.randomBytes(8).toString("hex")}`;
      targetUrl = `${this.config.appUrl.replace(/\/$/, "")}/api/v1/test-receiver/${testReceiverToken}`;
    } else if (deliveryMode === "local_agent") {
      const hintSource = (dto.localTargetUrl || dto.url || "http://127.0.0.1:4000/webhooks").trim();
      targetUrl = validateLocalForwardHint(hintSource);
      rawLocalAgentToken = `hra_${crypto12.randomBytes(24).toString("base64url")}`;
      localAgentTokenHash = this.cryptoService.hashApiKey(rawLocalAgentToken);
      localAgentTokenPrefix = rawLocalAgentToken.slice(0, 12);
    } else {
      if (!targetUrl) {
        throw new ApiDomainError(
          400,
          "ValidationError",
          deliveryMode === "local_tunnel" ? "Public HTTPS tunnel URL is required (e.g., https://dev.trycloudflare.com/webhooks)" : "Production HTTPS endpoint URL is required"
        );
      }
      try {
        validateWebhookUrlStatic(targetUrl, { allowHttp: false });
      } catch (err) {
        if (err instanceof SsrfBlockedError) {
          throw new ApiDomainError(400, "SsrfBlockedError", err.message, {
            suggestion: "For local development, either use an HTTPS tunnel URL (ngrok, Cloudflare Tunnel) or switch to Local Agent mode so Zenvoket never makes SSRF-unsafe outbound calls."
          });
        }
        throw err;
      }
    }
    const rawSigningSecret = this.cryptoService.generateSigningSecret();
    const encryptedSecret = this.cryptoService.encryptSigningSecret(rawSigningSecret);
    const endpoint = await this.db.createEndpoint({
      workspaceId,
      url: targetUrl,
      description: dto.description,
      status: "enabled",
      deliveryMode,
      subscribedEventTypes: dto.subscribedEventTypes,
      metadata: dto.metadata,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      timeoutMs: dto.timeoutMs,
      maxConcurrency: dto.maxConcurrency,
      encryptedSecret,
      previousEncryptedSecret: null,
      secretRotatedAt: null,
      isBuiltInTestReceiver,
      testReceiverToken,
      localAgentTokenHash,
      localAgentTokenPrefix,
      localAgentLastSeenAt: null,
      lastSuccessfulDeliveryAt: null,
      lastFailedDeliveryAt: null
    });
    if (testReceiverToken) {
      await this.db.upsertTestReceiverConfig({
        token: testReceiverToken,
        workspaceId,
        endpointId: endpoint.id,
        responseStatus: 200,
        delayMs: 25,
        responseBody: JSON.stringify({ received: true, source: "zenvoket-test-receiver" })
      });
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "endpoint.created",
      resourceType: "endpoint",
      resourceId: endpoint.id,
      correlationId,
      metadata: {
        url: endpoint.url,
        deliveryMode,
        subscribedEventTypes: endpoint.subscribedEventTypes,
        isBuiltInTestReceiver: endpoint.isBuiltInTestReceiver
      }
    });
    return {
      endpoint: sanitizeEndpoint(endpoint),
      signingSecret: rawSigningSecret,
      ...rawLocalAgentToken ? { localAgentToken: rawLocalAgentToken } : {}
    };
  }
  async testConnection(dto) {
    const rawUrl = dto.url.trim();
    const start = Date.now();
    try {
      await resolveAndValidateDestination(rawUrl, { allowHttp: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : "URL validation failed";
      const isSsrf = err instanceof SsrfBlockedError;
      return {
        ok: false,
        reachable: false,
        ssrfSafe: !isSsrf,
        statusCode: null,
        latencyMs: Date.now() - start,
        message,
        suggestion: isSsrf ? "External destinations must use HTTPS and resolve to public IP addresses. Use HTTPS Tunnel or Zenvoket Local Agent for localhost receivers." : "Check the hostname and DNS configuration, then retry."
      };
    }
    const pingPayload = JSON.stringify({
      type: "zenvoket.connection_test",
      sentAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    try {
      const res = await sendPinnedWebhookRequest({
        url: rawUrl,
        body: pingPayload,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Zenvoket-ConnectionTest/1.0",
          "X-Zenvoket-Event-Type": "zenvoket.connection_test"
        },
        timeoutMs: dto.timeoutMs,
        allowHttp: false
      });
      const healthy = res.statusCode >= 200 && res.statusCode < 300;
      return {
        ok: healthy,
        reachable: true,
        ssrfSafe: true,
        statusCode: res.statusCode,
        latencyMs: res.durationMs,
        responsePreview: res.bodyPreview.slice(0, 500),
        message: healthy ? `Connected successfully (HTTP ${res.statusCode} in ${res.durationMs}ms)` : `Endpoint responded with HTTP ${res.statusCode}`,
        suggestion: healthy ? null : res.statusCode === 401 || res.statusCode === 403 ? "Your receiver rejected the unsigned preflight probe with 401/403 (normal if it checks X-Zenvoket-Signature). You can save the endpoint and verify using Send Test Webhook." : res.statusCode === 404 ? "Check that your webhook route path exists and accepts POST requests." : "Verify your receiver returns a 2xx status code for POST webhook requests."
      };
    } catch (err) {
      const isSsrf = err instanceof SsrfBlockedError;
      return {
        ok: false,
        reachable: false,
        ssrfSafe: !isSsrf,
        statusCode: null,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "Connection failed",
        suggestion: isSsrf ? "Redirect or target address violated SSRF safety policy." : "Ensure the destination server is online, listens on HTTPS (TLS valid), and responds within the timeout."
      };
    }
  }
  async getEndpointDetails(workspaceId, endpointId) {
    const endpoint = await this.db.findEndpointById(workspaceId, endpointId);
    if (!endpoint) {
      throw new NotFoundError("Endpoint not found");
    }
    const deliveries = await this.db.listDeliveries({
      workspaceId,
      endpointId: endpoint.id,
      limit: 50
    });
    return { endpoint: sanitizeEndpoint(endpoint), deliveries: deliveries.items };
  }
  async updateEndpoint(workspaceId, user, endpointId, dto, correlationId) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError("Endpoint not found");
    }
    const mode = existing.deliveryMode || (existing.isBuiltInTestReceiver ? "test_receiver" : "production");
    const patch = {
      description: dto.description,
      status: dto.status,
      subscribedEventTypes: dto.subscribedEventTypes,
      metadata: dto.metadata,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      timeoutMs: dto.timeoutMs,
      maxConcurrency: dto.maxConcurrency
    };
    if (mode === "local_agent" && (dto.localTargetUrl || dto.url)) {
      patch.url = validateLocalForwardHint(dto.localTargetUrl || dto.url);
    } else if (dto.url && !existing.isBuiltInTestReceiver) {
      validateWebhookUrlStatic(dto.url, { allowHttp: false });
      patch.url = dto.url.trim();
    }
    const cleanedPatch = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== void 0)
    );
    const updated = await this.db.updateEndpoint(workspaceId, existing.id, cleanedPatch);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "endpoint.updated",
      resourceType: "endpoint",
      resourceId: updated.id,
      correlationId,
      metadata: { updatedFields: Object.keys(cleanedPatch) }
    });
    return { endpoint: sanitizeEndpoint(updated) };
  }
  async deleteEndpoint(workspaceId, user, endpointId, correlationId) {
    await this.db.deleteEndpoint(workspaceId, endpointId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "endpoint.deleted",
      resourceType: "endpoint",
      resourceId: endpointId,
      correlationId,
      metadata: {}
    });
    return { ok: true };
  }
  async rotateSecret(workspaceId, user, endpointId, correlationId) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError("Endpoint not found");
    }
    const newSecret = this.cryptoService.generateSigningSecret();
    const newEncrypted = this.cryptoService.encryptSigningSecret(
      newSecret,
      this.config.signingKeyVersion
    );
    const updated = await this.db.updateEndpoint(workspaceId, existing.id, {
      previousEncryptedSecret: existing.encryptedSecret,
      encryptedSecret: newEncrypted,
      secretRotatedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "endpoint.secret_rotated",
      resourceType: "endpoint",
      resourceId: existing.id,
      correlationId,
      metadata: { keyVersion: newEncrypted.keyVersion }
    });
    return { endpoint: sanitizeEndpoint(updated), signingSecret: newSecret };
  }
  async rotateAgentToken(workspaceId, user, endpointId, correlationId) {
    const existing = await this.db.findEndpointById(workspaceId, endpointId);
    if (!existing) {
      throw new NotFoundError("Endpoint not found");
    }
    const mode = existing.deliveryMode || (existing.isBuiltInTestReceiver ? "test_receiver" : "production");
    if (mode !== "local_agent") {
      throw new ApiDomainError(
        400,
        "InvalidState",
        "Agent tokens are only supported on Local Agent endpoints"
      );
    }
    const rawToken = `hra_${crypto12.randomBytes(24).toString("base64url")}`;
    const tokenHash = this.cryptoService.hashApiKey(rawToken);
    const tokenPrefix = rawToken.slice(0, 12);
    const updated = await this.db.updateEndpoint(workspaceId, existing.id, {
      localAgentTokenHash: tokenHash,
      localAgentTokenPrefix: tokenPrefix,
      localAgentLastSeenAt: null
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "endpoint.agent_token_rotated",
      resourceType: "endpoint",
      resourceId: existing.id,
      correlationId,
      metadata: { tokenPrefix }
    });
    return {
      endpoint: sanitizeEndpoint(updated),
      localAgentToken: rawToken
    };
  }
  async sendTestPing(workspaceId, user, endpointId) {
    const endpoint = await this.db.findEndpointById(workspaceId, endpointId);
    if (!endpoint) {
      throw new NotFoundError("Endpoint not found");
    }
    if (endpoint.status !== "enabled") {
      throw new ApiDomainError(
        400,
        "InvalidState",
        "Endpoint must be enabled before sending a test webhook"
      );
    }
    const sampleType = endpoint.subscribedEventTypes.find((t) => t !== "*" && !t.endsWith(".*")) || "zenvoket.test.ping";
    const testData = {
      ping: true,
      endpointId: endpoint.id,
      triggeredBy: user.email,
      sentAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const ingested = await this.db.ingestEventAtomic({
      workspaceId,
      type: sampleType,
      data: testData,
      metadata: { source: "endpoint_test_button", targetEndpointId: endpoint.id },
      payloadSizeBytes: Buffer.byteLength(JSON.stringify(testData), "utf8"),
      maxAttempts: this.config.maxAttempts
    });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.realtimeBus.publish({
      kind: "event.created",
      workspaceId,
      event: ingested.event,
      deliveries: ingested.deliveries,
      timestamp: now
    });
    for (const del of ingested.deliveries) {
      this.realtimeBus.publish({
        kind: "delivery.updated",
        workspaceId,
        delivery: del,
        timestamp: now
      });
    }
    this.deliveryEngine.triggerOutboxSoon();
    return {
      event: ingested.event,
      scheduledDeliveries: ingested.deliveries.length,
      deliveries: ingested.deliveries
    };
  }
};
EndpointsService = __decorateClass([
  Injectable16(),
  __decorateParam(0, Inject23(AppConfigService)),
  __decorateParam(1, Inject23(CryptoService)),
  __decorateParam(2, Inject23(DatabaseService)),
  __decorateParam(3, Inject23(DeliveryEngineService)),
  __decorateParam(4, Inject23(RealtimeBusService))
], EndpointsService);

// apps/api/src/modules/endpoints/endpoints.controller.ts
var EndpointsController = class {
  constructor(endpointsService) {
    this.endpointsService = endpointsService;
  }
  endpointsService;
  async list(access) {
    return this.endpointsService.listEndpoints(access.workspaceId);
  }
  async testConnection(dto) {
    return this.endpointsService.testConnection(dto);
  }
  async create(req, auth, access, dto) {
    return this.endpointsService.createEndpoint(
      access.workspaceId,
      auth.user,
      dto,
      req.correlationId || ""
    );
  }
  async getOne(access, endpointId, res) {
    try {
      return await this.endpointsService.getEndpointDetails(access.workspaceId, endpointId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Endpoint not found" };
      }
      throw err;
    }
  }
  async update(req, auth, access, endpointId, dto, res) {
    try {
      return await this.endpointsService.updateEndpoint(
        access.workspaceId,
        auth.user,
        endpointId,
        dto,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Endpoint not found" };
      }
      throw err;
    }
  }
  async remove(req, auth, access, endpointId) {
    return this.endpointsService.deleteEndpoint(
      access.workspaceId,
      auth.user,
      endpointId,
      req.correlationId || ""
    );
  }
  async rotateSecret(req, auth, access, endpointId, res) {
    try {
      return await this.endpointsService.rotateSecret(
        access.workspaceId,
        auth.user,
        endpointId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Endpoint not found" };
      }
      throw err;
    }
  }
  async rotateAgentToken(req, auth, access, endpointId, res) {
    try {
      return await this.endpointsService.rotateAgentToken(
        access.workspaceId,
        auth.user,
        endpointId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Endpoint not found" };
      }
      throw err;
    }
  }
  async sendTest(auth, access, endpointId, res) {
    try {
      return await this.endpointsService.sendTestPing(access.workspaceId, auth.user, endpointId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Endpoint not found" };
      }
      throw err;
    }
  }
};
__decorateClass([
  Get8(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess())
], EndpointsController.prototype, "list", 1);
__decorateClass([
  Post5("test-connection"),
  HttpCode5(200),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Body4(new ZodValidationPipe(testConnectionSchema)))
], EndpointsController.prototype, "testConnection", 1);
__decorateClass([
  Post5(),
  HttpCode5(201),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req5()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body4(new ZodValidationPipe(createEndpointSchema)))
], EndpointsController.prototype, "create", 1);
__decorateClass([
  Get8(":id"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Param5("id")),
  __decorateParam(2, Res6({ passthrough: true }))
], EndpointsController.prototype, "getOne", 1);
__decorateClass([
  Patch3(":id"),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req5()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param5("id")),
  __decorateParam(4, Body4(new ZodValidationPipe(updateEndpointSchema))),
  __decorateParam(5, Res6({ passthrough: true }))
], EndpointsController.prototype, "update", 1);
__decorateClass([
  Delete2(":id"),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req5()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param5("id"))
], EndpointsController.prototype, "remove", 1);
__decorateClass([
  Post5(":id/rotate-secret"),
  HttpCode5(200),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req5()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param5("id")),
  __decorateParam(4, Res6({ passthrough: true }))
], EndpointsController.prototype, "rotateSecret", 1);
__decorateClass([
  Post5(":id/rotate-agent-token"),
  HttpCode5(200),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req5()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param5("id")),
  __decorateParam(4, Res6({ passthrough: true }))
], EndpointsController.prototype, "rotateAgentToken", 1);
__decorateClass([
  Post5(":id/test"),
  HttpCode5(201),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess()),
  __decorateParam(2, Param5("id")),
  __decorateParam(3, Res6({ passthrough: true }))
], EndpointsController.prototype, "sendTest", 1);
EndpointsController = __decorateClass([
  Controller8("endpoints"),
  UseGuards6(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject24(EndpointsService))
], EndpointsController);

// apps/api/src/modules/endpoints/endpoints.module.ts
var EndpointsModule = class {
};
EndpointsModule = __decorateClass([
  Module12({
    controllers: [EndpointsController],
    providers: [EndpointsService],
    exports: [EndpointsService]
  })
], EndpointsModule);

// apps/api/src/modules/events/events.module.ts
import { Module as Module13 } from "@nestjs/common";

// apps/api/src/modules/events/events.controller.ts
import { Body as Body5, Controller as Controller9, Get as Get9, Inject as Inject26, Param as Param6, Post as Post6, Query as Query7, Req as Req6, Res as Res7, UseGuards as UseGuards7 } from "@nestjs/common";
init_errors();
init_realtime_bus_service();

// apps/api/src/modules/events/dto/events.dto.ts
import { z as z5 } from "zod";
var ingestEventSchema = z5.object({
  type: z5.string().min(2).max(120).regex(/^[a-zA-Z0-9._-]+$/, "Event type may contain letters, numbers, dots, underscores, hyphens"),
  data: z5.record(z5.string(), z5.unknown()),
  metadata: z5.record(z5.string(), z5.unknown()).optional()
});

// apps/api/src/modules/events/events.service.ts
init_errors();
init_realtime_bus_service();
init_app_config_service();
init_database_service();
import { Inject as Inject25, Injectable as Injectable17 } from "@nestjs/common";
var EventsService = class {
  constructor(config, db, deliveryEngine, realtimeBus) {
    this.config = config;
    this.db = db;
    this.deliveryEngine = deliveryEngine;
    this.realtimeBus = realtimeBus;
  }
  config;
  db;
  deliveryEngine;
  realtimeBus;
  async ingestEvent(workspaceId, dto, idempotencyKey) {
    const rawJson = JSON.stringify(dto.data);
    const payloadSizeBytes = Buffer.byteLength(rawJson, "utf8");
    const result = await this.db.ingestEventAtomic({
      workspaceId,
      type: dto.type,
      data: dto.data,
      metadata: dto.metadata || {},
      idempotencyKey,
      payloadSizeBytes,
      maxAttempts: this.config.maxAttempts
    });
    if (!result.deduplicated) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      this.realtimeBus.publish({
        kind: "event.created",
        workspaceId,
        event: result.event,
        deliveries: result.deliveries,
        timestamp: now
      });
      for (const delivery of result.deliveries) {
        this.realtimeBus.publish({
          kind: "delivery.updated",
          workspaceId,
          delivery,
          timestamp: now
        });
      }
    }
    if (!result.deduplicated && result.outboxCount > 0) {
      this.deliveryEngine.triggerOutboxSoon();
    }
    return {
      deduplicated: result.deduplicated,
      payload: {
        eventId: result.event.id,
        deduplicated: result.deduplicated,
        event: result.event,
        scheduling: {
          matchedEndpoints: result.deliveries.length,
          deliveries: result.deliveries.map((d) => ({
            id: d.id,
            endpointId: d.endpointId,
            status: d.status
          }))
        }
      }
    };
  }
  async listEvents(params) {
    return this.db.listEvents(params);
  }
  async getEventDetails(workspaceId, eventId) {
    const event = await this.db.findEventById(workspaceId, eventId);
    if (!event) {
      throw new NotFoundError("Event not found");
    }
    const deliveries = await this.db.listDeliveries({
      workspaceId,
      eventId: event.id,
      limit: 100
    });
    return { event, deliveries: deliveries.items };
  }
};
EventsService = __decorateClass([
  Injectable17(),
  __decorateParam(0, Inject25(AppConfigService)),
  __decorateParam(1, Inject25(DatabaseService)),
  __decorateParam(2, Inject25(DeliveryEngineService)),
  __decorateParam(3, Inject25(RealtimeBusService))
], EventsService);

// apps/api/src/modules/events/events.controller.ts
var EventsController = class {
  constructor(eventsService, rateLimiter, realtimeBus) {
    this.eventsService = eventsService;
    this.rateLimiter = rateLimiter;
    this.realtimeBus = realtimeBus;
  }
  eventsService;
  rateLimiter;
  realtimeBus;
  async ingest(req, res, auth, access, rawBody) {
    const rateKey = auth.kind === "api_key" && auth.apiKey ? `ingest:key:${auth.apiKey.id}` : `ingest:ws:${access.workspaceId}`;
    if (!await this.rateLimiter.applyRateLimit(req, res, rateKey, 600, 6e4)) {
      return;
    }
    const dto = new ZodValidationPipe(ingestEventSchema).transform(rawBody);
    const idempotencyKey = req.get("idempotency-key")?.trim() || null;
    const outcome = await this.eventsService.ingestEvent(access.workspaceId, dto, idempotencyKey);
    res.status(outcome.deduplicated ? 200 : 201);
    return outcome.payload;
  }
  streamWorkspaceEvents(req, res, auth, access) {
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const writeSse = (eventName, data) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${eventName}
data: ${JSON.stringify(data)}

`);
    };
    writeSse("connected", {
      workspaceId: access.workspaceId,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    const unsubscribe = this.realtimeBus.subscribeWorkspace(
      access.workspaceId,
      (msg) => {
        if (msg.kind === "notification.created" && msg.userId !== auth.user?.id) {
          return;
        }
        writeSse(msg.kind, msg);
      }
    );
    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`: heartbeat ${Date.now()}

`);
    }, 15e3);
    heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
  }
  async list(access, type, status, search, cursor, limit) {
    return this.eventsService.listEvents({
      workspaceId: access.workspaceId,
      type: typeof type === "string" ? type : void 0,
      status: typeof status === "string" ? status : void 0,
      search: typeof search === "string" ? search : void 0,
      cursor: parseOptionalIsoParam(cursor, "cursor"),
      limit: parsePositiveLimitParam(limit, 25, 100)
    });
  }
  async getOne(access, eventId, res) {
    try {
      return await this.eventsService.getEventDetails(access.workspaceId, eventId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Event not found" };
      }
      throw err;
    }
  }
};
__decorateClass([
  Post6(),
  UseGuards7(EventIngestorAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req6()),
  __decorateParam(1, Res7({ passthrough: true })),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, CurrentWorkspaceAccess()),
  __decorateParam(4, Body5())
], EventsController.prototype, "ingest", 1);
__decorateClass([
  Get9("stream"),
  UseGuards7(UserAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, Req6()),
  __decorateParam(1, Res7()),
  __decorateParam(2, CurrentAuth()),
  __decorateParam(3, CurrentWorkspaceAccess())
], EventsController.prototype, "streamWorkspaceEvents", 1);
__decorateClass([
  Get9(),
  UseGuards7(UserAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query7("type")),
  __decorateParam(2, Query7("status")),
  __decorateParam(3, Query7("search")),
  __decorateParam(4, Query7("cursor")),
  __decorateParam(5, Query7("limit"))
], EventsController.prototype, "list", 1);
__decorateClass([
  Get9(":id"),
  UseGuards7(UserAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Param6("id")),
  __decorateParam(2, Res7({ passthrough: true }))
], EventsController.prototype, "getOne", 1);
EventsController = __decorateClass([
  Controller9("events"),
  __decorateParam(0, Inject26(EventsService)),
  __decorateParam(1, Inject26(RateLimiterService)),
  __decorateParam(2, Inject26(RealtimeBusService))
], EventsController);

// apps/api/src/modules/events/events.module.ts
var EventsModule = class {
};
EventsModule = __decorateClass([
  Module13({
    controllers: [EventsController],
    providers: [EventsService],
    exports: [EventsService]
  })
], EventsModule);

// apps/api/src/modules/local-agent/local-agent.module.ts
import { Module as Module14 } from "@nestjs/common";

// apps/api/src/modules/local-agent/local-agent.controller.ts
init_errors();
import { Body as Body6, Controller as Controller10, Get as Get10, Header, HttpCode as HttpCode6, Inject as Inject28, Post as Post7, Req as Req7, Res as Res8 } from "@nestjs/common";

// apps/api/src/modules/local-agent/dto/local-agent.dto.ts
import { z as z6 } from "zod";
var localAgentPollSchema = z6.object({
  limit: z6.number().int().min(1).max(10).default(5)
});
var localAgentAckSchema = z6.object({
  deliveryId: z6.string().min(1).max(120),
  attemptNumber: z6.number().int().min(1).max(100).optional(),
  leaseToken: z6.string().min(1).max(120).optional(),
  requestTimestamp: z6.string().min(1).max(64).optional(),
  httpStatus: z6.number().int().min(100).max(599).nullable().optional(),
  durationMs: z6.number().int().min(0).max(12e4).default(0),
  responseBodyPreview: z6.string().max(4096).nullable().optional(),
  responseHeadersPreview: z6.record(z6.string(), z6.string()).nullable().optional(),
  errorMessage: z6.string().max(1e3).nullable().optional()
});

// apps/api/src/modules/local-agent/local-agent.service.ts
import { Inject as Inject27, Injectable as Injectable18, Optional as Optional3 } from "@nestjs/common";
init_errors();
init_realtime_bus_service();
init_app_config_service();
init_database_service();
var LocalAgentService = class {
  constructor(config, cryptoService, db, realtimeBus, notifications) {
    this.config = config;
    this.cryptoService = cryptoService;
    this.db = db;
    this.realtimeBus = realtimeBus;
    this.notifications = notifications;
  }
  config;
  cryptoService;
  db;
  realtimeBus;
  notifications;
  async authenticateAgentToken(authHeader) {
    if (!authHeader?.startsWith("Bearer ")) {
      throw new ApiDomainError(
        401,
        "Unauthorized",
        "Bearer local agent token (hra_...) is required"
      );
    }
    const rawToken = authHeader.slice(7).trim();
    if (!rawToken.startsWith("hra_")) {
      throw new ApiDomainError(
        401,
        "Unauthorized",
        "Invalid local agent token format (expected hra_...)"
      );
    }
    const tokenHash = this.cryptoService.hashApiKey(rawToken);
    const endpoint = await this.db.findEndpointByLocalAgentTokenHash(tokenHash);
    if (!endpoint) {
      throw new ApiDomainError(401, "Unauthorized", "Invalid or rotated local agent token");
    }
    if (endpoint.status !== "enabled") {
      throw new ApiDomainError(403, "EndpointDisabled", "Endpoint is currently disabled");
    }
    return endpoint;
  }
  async recordHeartbeat(endpoint) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now
    });
    return {
      ok: true,
      endpointId: endpoint.id,
      lastSeenAt: now
    };
  }
  async pollDeliveries(endpoint, limit = 5) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now
    });
    const expiredForEndpoint = await this.db.findExpiredLocalAgentProcessingDeliveries(
      now,
      endpoint.id
    );
    for (const staleDel of expiredForEndpoint) {
      const recovered = await this.db.recoverExpiredLocalAgentDelivery(staleDel);
      if (recovered) {
        this.realtimeBus.publish({
          kind: "delivery.updated",
          workspaceId: endpoint.workspaceId,
          delivery: recovered,
          timestamp: now
        });
        const updatedEvent = await this.db.updateEventStatus(endpoint.workspaceId, staleDel.eventId);
        if (updatedEvent) {
          this.realtimeBus.publish({
            kind: "event.updated",
            workspaceId: endpoint.workspaceId,
            event: updatedEvent,
            timestamp: now
          });
        }
      }
    }
    const claimed = await this.db.claimNextLocalAgentDeliveries(endpoint.id, endpoint.workspaceId, limit);
    if (claimed.length === 0) {
      return {
        endpointId: endpoint.id,
        lastSeenAt: now,
        deliveries: []
      };
    }
    const primarySecret = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
    const previousSecret = endpoint.previousEncryptedSecret ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret) : null;
    const payloads = [];
    for (const delivery of claimed) {
      const event = await this.db.findEventById(endpoint.workspaceId, delivery.eventId);
      if (!event) {
        await this.db.updateDelivery(delivery.id, {
          status: "dlq",
          completedAt: now,
          lastError: "Missing event reference",
          dlqReason: "Missing event reference",
          dlqEnteredAt: now,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null
        });
        continue;
      }
      const rawBody = JSON.stringify({
        id: event.id,
        type: event.type,
        createdAt: event.createdAt,
        data: event.data,
        metadata: event.metadata
      });
      const timestampSec = Math.floor(Date.now() / 1e3);
      const signature = this.cryptoService.signWebhookPayload({
        secret: primarySecret,
        previousSecret,
        timestamp: timestampSec,
        eventId: event.id,
        eventType: event.type,
        rawBody
      });
      this.realtimeBus.publish({
        kind: "delivery.updated",
        workspaceId: endpoint.workspaceId,
        delivery,
        timestamp: now
      });
      payloads.push({
        deliveryId: delivery.id,
        eventId: event.id,
        eventType: event.type,
        attemptNumber: delivery.attemptCount,
        leaseToken: delivery.leaseToken ?? void 0,
        leaseOwner: delivery.leaseOwner ?? void 0,
        maxAttempts: delivery.maxAttempts,
        timeoutMs: endpoint.timeoutMs,
        targetHint: endpoint.url,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Zenvoket-LocalAgent/1.0",
          "X-Zenvoket-Event-Id": event.id,
          "X-Zenvoket-Event-Type": event.type,
          "X-Zenvoket-Timestamp": String(timestampSec),
          "X-Zenvoket-Signature": signature,
          "X-Zenvoket-Delivery-Id": delivery.id
        },
        rawBody
      });
    }
    return {
      endpointId: endpoint.id,
      lastSeenAt: now,
      deliveries: payloads
    };
  }
  async acknowledgeDelivery(endpoint, dto) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await this.db.updateEndpoint(endpoint.workspaceId, endpoint.id, {
      localAgentLastSeenAt: now
    });
    const delivery = await this.db.findDeliveryById(endpoint.workspaceId, dto.deliveryId);
    if (!delivery || delivery.endpointId !== endpoint.id) {
      throw new NotFoundError("Delivery not found for this local agent endpoint");
    }
    if (delivery.status !== "processing") {
      throw new ConflictError(
        `Delivery "${delivery.id}" is in status "${delivery.status}" and is not awaiting agent acknowledgment`
      );
    }
    if (!delivery.leaseOwner?.startsWith("local-agent")) {
      throw new ConflictError("Delivery is not currently leased by a local agent");
    }
    if (delivery.leaseExpiresAt && delivery.leaseExpiresAt < now) {
      throw new ConflictError("Local agent lease has expired");
    }
    if (dto.leaseToken !== void 0 && delivery.leaseToken !== dto.leaseToken) {
      throw new ConflictError("Stale or mismatched local agent lease token");
    }
    if (dto.attemptNumber !== void 0 && dto.attemptNumber !== delivery.attemptCount) {
      throw new ConflictError(
        `Stale attemptNumber ${dto.attemptNumber}; active attempt is ${delivery.attemptCount}`
      );
    }
    const attemptNumber = dto.attemptNumber ?? delivery.attemptCount;
    const reqTs = dto.requestTimestamp || delivery.lastAttemptAt || now;
    const httpStatus = dto.httpStatus ?? null;
    const isSuccess = httpStatus !== null && httpStatus >= 200 && httpStatus < 300 && !dto.errorMessage;
    const safeHeaders = dto.responseHeadersPreview ? redactHeaders(dto.responseHeadersPreview) : null;
    if (isSuccess) {
      const wasFailing = endpoint.circuitBreaker.consecutiveFailures > 0 || endpoint.circuitBreaker.state !== "closed" || Boolean(
        endpoint.lastFailedDeliveryAt && (!endpoint.lastSuccessfulDeliveryAt || endpoint.lastFailedDeliveryAt > endpoint.lastSuccessfulDeliveryAt)
      );
      const previousFailures = endpoint.circuitBreaker.consecutiveFailures;
      const previousFailedAt = endpoint.lastFailedDeliveryAt ?? null;
      const isDlqRecovered = (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === "replaying";
      const ackRes2 = await this.db.completeLocalAgentAckAtomic({
        workspaceId: delivery.workspaceId,
        endpointId: endpoint.id,
        deliveryId: delivery.id,
        expectedAttemptNumber: attemptNumber,
        expectedLeaseToken: dto.leaseToken,
        deliveryPatch: {
          status: "succeeded",
          completedAt: now,
          lastHttpStatus: httpStatus,
          lastError: null,
          nextAttemptAt: null,
          ...isDlqRecovered ? { dlqRecoveryStatus: "recovered", dlqRecoveredAt: now } : {}
        },
        attemptInput: {
          workspaceId: delivery.workspaceId,
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          endpointId: delivery.endpointId,
          attemptNumber,
          requestTimestamp: reqTs,
          responseTimestamp: now,
          httpStatus,
          responseBodyPreview: dto.responseBodyPreview ?? null,
          responseHeadersPreview: safeHeaders,
          durationMs: dto.durationMs,
          errorMessage: null,
          success: true,
          willRetry: false,
          nextRetryAt: null
        },
        endpointPatch: {
          lastSuccessfulDeliveryAt: now,
          circuitBreaker: {
            state: "closed",
            consecutiveFailures: 0,
            openedAt: null,
            nextAttemptAt: null
          }
        }
      });
      if (!ackRes2.ok) {
        throw new ConflictError(ackRes2.reason);
      }
      const updatedEvent2 = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
      this.realtimeBus.publish({
        kind: "delivery.updated",
        workspaceId: delivery.workspaceId,
        delivery: ackRes2.delivery,
        timestamp: now
      });
      if (updatedEvent2) {
        this.realtimeBus.publish({
          kind: "event.updated",
          workspaceId: delivery.workspaceId,
          event: updatedEvent2,
          timestamp: now
        });
      }
      if (wasFailing) {
        void this.notifications?.handleEndpointRecovered({
          workspaceId: delivery.workspaceId,
          endpoint: ackRes2.endpoint,
          delivery: ackRes2.delivery,
          httpStatus,
          previousConsecutiveFailures: previousFailures,
          lastFailedAt: previousFailedAt
        });
      }
      return { ok: true, status: "succeeded" };
    }
    const finalError = dto.errorMessage || (httpStatus ? `Local receiver returned HTTP ${httpStatus}` : "Local delivery failed");
    const nonRetryable = httpStatus !== null && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429 && httpStatus !== 408;
    const canRetry = !nonRetryable && attemptNumber < delivery.maxAttempts;
    const baseMs = process.env.NODE_ENV === "test" ? 60 : 1200;
    const nextDelayMs = canRetry ? computeBackoffMs(attemptNumber, baseMs) : void 0;
    const nextRetryAt = canRetry && nextDelayMs !== void 0 ? new Date(Date.now() + nextDelayMs).toISOString() : null;
    const isReFailed = (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === "replaying";
    const newFailures = endpoint.circuitBreaker.consecutiveFailures + 1;
    const ackRes = await this.db.completeLocalAgentAckAtomic({
      workspaceId: delivery.workspaceId,
      endpointId: endpoint.id,
      deliveryId: delivery.id,
      expectedAttemptNumber: attemptNumber,
      expectedLeaseToken: dto.leaseToken,
      deliveryPatch: canRetry ? {
        status: "retrying",
        attemptCount: attemptNumber,
        nextAttemptAt: nextRetryAt,
        lastHttpStatus: httpStatus,
        lastError: finalError
      } : {
        status: "dlq",
        attemptCount: attemptNumber,
        completedAt: now,
        nextAttemptAt: null,
        lastHttpStatus: httpStatus,
        lastError: finalError,
        dlqReason: finalError,
        dlqEnteredAt: now,
        dlqRecoveryStatus: isReFailed ? "re_failed" : "in_dlq"
      },
      attemptInput: {
        workspaceId: delivery.workspaceId,
        deliveryId: delivery.id,
        eventId: delivery.eventId,
        endpointId: delivery.endpointId,
        attemptNumber,
        requestTimestamp: reqTs,
        responseTimestamp: now,
        httpStatus,
        responseBodyPreview: dto.responseBodyPreview ?? null,
        responseHeadersPreview: safeHeaders,
        durationMs: dto.durationMs,
        errorMessage: finalError,
        success: false,
        willRetry: canRetry,
        nextRetryAt
      },
      endpointPatch: {
        lastFailedDeliveryAt: now,
        circuitBreaker: {
          ...endpoint.circuitBreaker,
          consecutiveFailures: newFailures
        }
      }
    });
    if (!ackRes.ok) {
      throw new ConflictError(ackRes.reason);
    }
    const updatedEvent = await this.db.updateEventStatus(delivery.workspaceId, delivery.eventId);
    this.realtimeBus.publish({
      kind: "delivery.updated",
      workspaceId: delivery.workspaceId,
      delivery: ackRes.delivery,
      timestamp: now
    });
    if (canRetry) {
      void this.notifications?.handleDeliveryAttemptFailed({
        workspaceId: delivery.workspaceId,
        endpoint: ackRes.endpoint,
        delivery: ackRes.delivery,
        attemptNumber,
        consecutiveFailures: newFailures,
        errorMessage: finalError,
        httpStatus
      });
    } else {
      void this.notifications?.handleDeliveryExhausted({
        workspaceId: delivery.workspaceId,
        endpoint: ackRes.endpoint,
        delivery: ackRes.delivery,
        consecutiveFailures: newFailures,
        reason: finalError,
        httpStatus
      });
    }
    if (updatedEvent) {
      this.realtimeBus.publish({
        kind: "event.updated",
        workspaceId: delivery.workspaceId,
        event: updatedEvent,
        timestamp: now
      });
    }
    return { ok: true, status: canRetry ? "retrying" : "dlq", nextRetryAt };
  }
  getAgentCliScript() {
    const apiBase = `${this.config.appUrl.replace(/\/$/, "")}/api/v1`;
    return `#!/usr/bin/env node
// Zenvoket Local Development Agent (Pull-based localhost bridge - SSRF-safe)
// Usage: node local-agent.mjs --token hra_... --target http://localhost:4000/webhooks [--api ${apiBase}]
import { argv, exit } from 'node:process';

function readArg(name, fallback) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return fallback;
}

const token = readArg('--token', process.env.Zenvoket_AGENT_TOKEN || '');
const targetUrl = readArg('--target', process.env.Zenvoket_LOCAL_TARGET || 'http://127.0.0.1:4000/webhooks');
const apiBase = readArg('--api', process.env.Zenvoket_API_URL || '${apiBase}').replace(/\\/+$/, '');

if (!token) {
  console.error('Missing --token hra_... (or Zenvoket_AGENT_TOKEN)');
  exit(1);
}

console.log(\`[Zenvoket Agent] Polling \${apiBase}/local-agent/poll -> forwarding to \${targetUrl}\`);

async function pollLoop() {
  while (true) {
    try {
      const pollRes = await fetch(\`\${apiBase}/local-agent/poll\`, {
        method: 'POST',
        headers: {
          Authorization: \`Bearer \${token}\`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ limit: 5 }),
      });

      if (!pollRes.ok) {
        const text = await pollRes.text();
        console.error(\`[Zenvoket Agent] Poll error \${pollRes.status}: \${text}\`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }

      const { deliveries } = await pollRes.json();
      for (const item of deliveries || []) {
        const reqTs = new Date().toISOString();
        const start = Date.now();
        let httpStatus = null;
        let responseBodyPreview = null;
        let responseHeadersPreview = null;
        let errorMessage = null;

        try {
          const forwardRes = await fetch(targetUrl, {
            method: 'POST',
            headers: item.headers,
            body: item.rawBody,
            signal: AbortSignal.timeout(item.timeoutMs || 5000),
          });
          httpStatus = forwardRes.status;
          responseBodyPreview = (await forwardRes.text()).slice(0, 4096);
          responseHeadersPreview = Object.fromEntries(forwardRes.headers.entries());
          console.log(\`[Zenvoket Agent] Delivered \${item.eventType} (\${item.deliveryId}) -> HTTP \${httpStatus}\`);
        } catch (err) {
          errorMessage = err instanceof Error ? err.message : String(err);
          console.error(\`[Zenvoket Agent] Local forward error (\${item.deliveryId}): \${errorMessage}\`);
        }

        await fetch(\`\${apiBase}/local-agent/ack\`, {
          method: 'POST',
          headers: {
            Authorization: \`Bearer \${token}\`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            deliveryId: item.deliveryId,
            attemptNumber: item.attemptNumber,
            leaseToken: item.leaseToken,
            requestTimestamp: reqTs,
            httpStatus,
            durationMs: Date.now() - start,
            responseBodyPreview,
            responseHeadersPreview,
            errorMessage,
          }),
        }).catch((ackErr) => {
          console.error('[Zenvoket Agent] Ack failed:', ackErr);
        });
      }
    } catch (err) {
      console.error('[Zenvoket Agent] Connection error:', err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

void pollLoop();
`;
  }
};
LocalAgentService = __decorateClass([
  Injectable18(),
  __decorateParam(0, Inject27(AppConfigService)),
  __decorateParam(1, Inject27(CryptoService)),
  __decorateParam(2, Inject27(DatabaseService)),
  __decorateParam(3, Inject27(RealtimeBusService)),
  __decorateParam(4, Optional3()),
  __decorateParam(4, Inject27(NotificationsService))
], LocalAgentService);

// apps/api/src/modules/local-agent/local-agent.controller.ts
var LocalAgentController = class {
  constructor(localAgentService) {
    this.localAgentService = localAgentService;
  }
  localAgentService;
  async heartbeat(req) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get("authorization"));
    return this.localAgentService.recordHeartbeat(endpoint);
  }
  async poll(req, dto) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get("authorization"));
    return this.localAgentService.pollDeliveries(endpoint, dto.limit);
  }
  async ack(req, dto, res) {
    const endpoint = await this.localAgentService.authenticateAgentToken(req.get("authorization"));
    try {
      return await this.localAgentService.acknowledgeDelivery(endpoint, dto);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: err.message };
      }
      throw err;
    }
  }
  getScript() {
    return this.localAgentService.getAgentCliScript();
  }
};
__decorateClass([
  Post7("heartbeat"),
  HttpCode6(200),
  __decorateParam(0, Req7())
], LocalAgentController.prototype, "heartbeat", 1);
__decorateClass([
  Post7("poll"),
  HttpCode6(200),
  __decorateParam(0, Req7()),
  __decorateParam(1, Body6(new ZodValidationPipe(localAgentPollSchema)))
], LocalAgentController.prototype, "poll", 1);
__decorateClass([
  Post7("ack"),
  HttpCode6(200),
  __decorateParam(0, Req7()),
  __decorateParam(1, Body6(new ZodValidationPipe(localAgentAckSchema))),
  __decorateParam(2, Res8({ passthrough: true }))
], LocalAgentController.prototype, "ack", 1);
__decorateClass([
  Get10("script"),
  Header("Content-Type", "text/javascript; charset=utf-8"),
  Header("Content-Disposition", 'attachment; filename="zenvoket-local-agent.mjs"')
], LocalAgentController.prototype, "getScript", 1);
LocalAgentController = __decorateClass([
  Controller10("local-agent"),
  __decorateParam(0, Inject28(LocalAgentService))
], LocalAgentController);

// apps/api/src/modules/local-agent/local-agent.module.ts
var LocalAgentModule = class {
};
LocalAgentModule = __decorateClass([
  Module14({
    controllers: [LocalAgentController],
    providers: [LocalAgentService],
    exports: [LocalAgentService]
  })
], LocalAgentModule);

// apps/api/src/modules/notifications/notifications.module.ts
import { Global as Global7, Module as Module15 } from "@nestjs/common";

// apps/api/src/modules/notifications/notifications.controller.ts
import {
  Body as Body7,
  Controller as Controller11,
  Delete as Delete3,
  Get as Get11,
  HttpCode as HttpCode7,
  Inject as Inject29,
  Param as Param7,
  Patch as Patch4,
  Post as Post8,
  Put,
  Query as Query8,
  Req as Req8,
  Res as Res9,
  UseGuards as UseGuards8
} from "@nestjs/common";
init_errors();

// apps/api/src/modules/notifications/dto/notifications.dto.ts
import { z as z7 } from "zod";
var alertRuleTypeSchema = z7.enum([
  "delivery_failed",
  "retry_exhausted",
  "endpoint_failing",
  "endpoint_recovered"
]);
var createAlertRuleSchema = z7.object({
  name: z7.string().min(2).max(100),
  ruleType: alertRuleTypeSchema,
  enabled: z7.boolean().default(true),
  endpointId: z7.string().min(4).nullable().optional(),
  consecutiveFailuresThreshold: z7.number().int().min(1).max(100).default(3),
  failureRateThresholdPercent: z7.number().min(1).max(100).nullable().optional(),
  windowMinutes: z7.number().int().min(1).max(1440).default(15),
  cooldownMinutes: z7.number().int().min(0).max(1440).default(15),
  channels: z7.object({
    inApp: z7.boolean().default(true),
    email: z7.boolean().default(true)
  }).default({ inApp: true, email: true })
});
var updateAlertRuleSchema = z7.object({
  name: z7.string().min(2).max(100).optional(),
  enabled: z7.boolean().optional(),
  endpointId: z7.string().min(4).nullable().optional(),
  consecutiveFailuresThreshold: z7.number().int().min(1).max(100).optional(),
  failureRateThresholdPercent: z7.number().min(1).max(100).nullable().optional(),
  windowMinutes: z7.number().int().min(1).max(1440).optional(),
  cooldownMinutes: z7.number().int().min(0).max(1440).optional(),
  channels: z7.object({
    inApp: z7.boolean(),
    email: z7.boolean()
  }).optional()
});
var updateNotificationPreferencesSchema = z7.object({
  inAppEnabled: z7.boolean().optional(),
  emailEnabled: z7.boolean().optional(),
  notifyOnDeliveryFailed: z7.boolean().optional(),
  notifyOnRetryExhausted: z7.boolean().optional(),
  notifyOnEndpointFailing: z7.boolean().optional(),
  notifyOnEndpointRecovered: z7.boolean().optional()
});

// apps/api/src/modules/notifications/notifications.controller.ts
var NotificationsController = class {
  constructor(notificationsService) {
    this.notificationsService = notificationsService;
  }
  notificationsService;
  async list(auth, access, unreadOnly, category, severity, cursor, limit) {
    return this.notificationsService.listNotifications({
      workspaceId: access.workspaceId,
      userId: auth.user.id,
      unreadOnly: unreadOnly === "true" || unreadOnly === "1",
      category: typeof category === "string" && category ? category : void 0,
      severity: typeof severity === "string" && severity ? severity : void 0,
      cursor: parseOptionalIsoParam(cursor, "cursor"),
      limit: parsePositiveLimitParam(limit, 30, 100)
    });
  }
  async unreadCount(auth, access) {
    return this.notificationsService.getUnreadCount(access.workspaceId, auth.user.id);
  }
  async markAllRead(auth, access) {
    return this.notificationsService.markAllRead(access.workspaceId, auth.user.id);
  }
  async getPreferences(auth, access) {
    return this.notificationsService.getPreferences(access.workspaceId, auth.user.id);
  }
  async updatePreferences(auth, access, dto) {
    return this.notificationsService.updatePreferences(access.workspaceId, auth.user.id, dto);
  }
  async listRules(access) {
    return this.notificationsService.listRules(access.workspaceId);
  }
  async createRule(req, auth, access, dto) {
    return this.notificationsService.createRule(
      access.workspaceId,
      auth.user,
      dto,
      req.correlationId || ""
    );
  }
  async updateRule(req, auth, access, ruleId, dto, res) {
    try {
      return await this.notificationsService.updateRule(
        access.workspaceId,
        auth.user,
        ruleId,
        dto,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: err.message };
      }
      throw err;
    }
  }
  async deleteRule(req, auth, access, ruleId, res) {
    try {
      return await this.notificationsService.deleteRule(
        access.workspaceId,
        auth.user,
        ruleId,
        req.correlationId || ""
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: err.message };
      }
      throw err;
    }
  }
  async markRead(auth, access, notificationId, res) {
    try {
      return await this.notificationsService.markRead(
        access.workspaceId,
        auth.user.id,
        notificationId
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: "NotFound", message: "Notification not found" };
      }
      throw err;
    }
  }
};
__decorateClass([
  Get11(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess()),
  __decorateParam(2, Query8("unreadOnly")),
  __decorateParam(3, Query8("category")),
  __decorateParam(4, Query8("severity")),
  __decorateParam(5, Query8("cursor")),
  __decorateParam(6, Query8("limit"))
], NotificationsController.prototype, "list", 1);
__decorateClass([
  Get11("unread-count"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess())
], NotificationsController.prototype, "unreadCount", 1);
__decorateClass([
  Post8("read-all"),
  HttpCode7(200),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess())
], NotificationsController.prototype, "markAllRead", 1);
__decorateClass([
  Get11("preferences"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess())
], NotificationsController.prototype, "getPreferences", 1);
__decorateClass([
  Put("preferences"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess()),
  __decorateParam(2, Body7(new ZodValidationPipe(updateNotificationPreferencesSchema)))
], NotificationsController.prototype, "updatePreferences", 1);
__decorateClass([
  Get11("rules"),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess())
], NotificationsController.prototype, "listRules", 1);
__decorateClass([
  Post8("rules"),
  HttpCode7(201),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req8()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body7(new ZodValidationPipe(createAlertRuleSchema)))
], NotificationsController.prototype, "createRule", 1);
__decorateClass([
  Patch4("rules/:id"),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req8()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param7("id")),
  __decorateParam(4, Body7(new ZodValidationPipe(updateAlertRuleSchema))),
  __decorateParam(5, Res9({ passthrough: true }))
], NotificationsController.prototype, "updateRule", 1);
__decorateClass([
  Delete3("rules/:id"),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, Req8()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param7("id")),
  __decorateParam(4, Res9({ passthrough: true }))
], NotificationsController.prototype, "deleteRule", 1);
__decorateClass([
  Post8(":id/read"),
  HttpCode7(200),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentAuth()),
  __decorateParam(1, CurrentWorkspaceAccess()),
  __decorateParam(2, Param7("id")),
  __decorateParam(3, Res9({ passthrough: true }))
], NotificationsController.prototype, "markRead", 1);
NotificationsController = __decorateClass([
  Controller11("notifications"),
  UseGuards8(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject29(NotificationsService))
], NotificationsController);

// apps/api/src/modules/notifications/notifications.module.ts
var NotificationsModule = class {
};
NotificationsModule = __decorateClass([
  Global7(),
  Module15({
    controllers: [NotificationsController],
    providers: [NotificationsService],
    exports: [NotificationsService]
  })
], NotificationsModule);

// apps/api/src/modules/system/system.module.ts
import { Module as Module16 } from "@nestjs/common";

// apps/api/src/modules/system/system.controller.ts
import { Controller as Controller12, Get as Get12, Inject as Inject30, Req as Req9, Res as Res10 } from "@nestjs/common";
init_app_config_service();

// apps/api/src/modules/system/system.service.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { Injectable as Injectable19 } from "@nestjs/common";
import JSZip from "jszip";
var SystemService = class {
  async buildExportZipBuffer() {
    const zip = new JSZip();
    const rootDir = process.cwd();
    const allowedRootDirs = /* @__PURE__ */ new Set(["apps", "packages", "infrastructure", "scripts", "tests", "docs"]);
    const allowedRootFiles = /* @__PURE__ */ new Set([
      "package.json",
      "tsconfig.json",
      "tsconfig.base.json",
      "docker-compose.yml",
      ".env.example",
      ".gitignore",
      "README.md",
      "metadata.json"
    ]);
    const excludedDirs = /* @__PURE__ */ new Set([
      "node_modules",
      ".git",
      "dist",
      ".nuxt",
      ".output",
      ".vercel",
      "coverage",
      "tmp"
    ]);
    const isBlockedFile = (name) => {
      if (name === ".env.example" || name === ".gitignore") return false;
      if (name.startsWith(".env") || name.startsWith(".zenvoket")) return true;
      return name.endsWith(".zip") || name.endsWith(".tar.gz") || name.endsWith(".tgz") || name.endsWith(".log") || name.endsWith(".pem") || name.endsWith(".key") || name.endsWith(".p12") || name.endsWith(".pfx") || name.endsWith(".crt") || name.endsWith(".db") || name.endsWith(".sqlite");
    };
    const walk = (dir, relBase) => {
      const entries = fs2.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (excludedDirs.has(entry.name) || isBlockedFile(entry.name)) continue;
        const full = path2.join(dir, entry.name);
        const rel = `${relBase}/${entry.name}`;
        if (entry.isDirectory()) {
          walk(full, rel);
        } else if (entry.isFile()) {
          zip.file(rel, fs2.readFileSync(full));
        }
      }
    };
    for (const entry of fs2.readdirSync(rootDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && allowedRootDirs.has(entry.name)) {
        walk(path2.join(rootDir, entry.name), `zenvoket-bundle/${entry.name}`);
      } else if (entry.isFile() && allowedRootFiles.has(entry.name) && !isBlockedFile(entry.name)) {
        zip.file(`zenvoket-bundle/${entry.name}`, fs2.readFileSync(path2.join(rootDir, entry.name)));
      }
    }
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }
};
SystemService = __decorateClass([
  Injectable19()
], SystemService);

// apps/api/src/modules/system/system.controller.ts
var SystemController = class {
  constructor(config, rateLimiter, systemService) {
    this.config = config;
    this.rateLimiter = rateLimiter;
    this.systemService = systemService;
  }
  config;
  rateLimiter;
  systemService;
  async exportZip(req, res) {
    if (!await this.rateLimiter.applyRateLimit(req, res, `sys:export:${getClientIp(req)}`, 10, 6e4)) {
      return;
    }
    if (this.config.isProd) {
      res.status(404).json({ error: "NotFound", message: "Not found" });
      return;
    }
    const expectedToken = this.config.sourceExportToken;
    const providedToken = (req.get("x-source-export-token") || "").trim();
    if (!this.config.enableSourceExport || expectedToken.length < 16 || !providedToken || !constantTimeEqual(providedToken, expectedToken)) {
      res.status(403).json({
        error: "SourceExportDisabled",
        message: "Source code export is disabled."
      });
      return;
    }
    const buffer = await this.systemService.buildExportZipBuffer();
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="zenvoket-platform.zip"');
    res.setHeader("Cache-Control", "no-store");
    res.send(buffer);
  }
};
__decorateClass([
  Get12("export-zip"),
  __decorateParam(0, Req9()),
  __decorateParam(1, Res10())
], SystemController.prototype, "exportZip", 1);
SystemController = __decorateClass([
  Controller12("system"),
  __decorateParam(0, Inject30(AppConfigService)),
  __decorateParam(1, Inject30(RateLimiterService)),
  __decorateParam(2, Inject30(SystemService))
], SystemController);

// apps/api/src/modules/system/system.module.ts
var SystemModule = class {
};
SystemModule = __decorateClass([
  Module16({
    controllers: [SystemController],
    providers: [SystemService],
    exports: [SystemService]
  })
], SystemModule);

// apps/api/src/modules/test-receiver/test-receiver.module.ts
import { Module as Module17 } from "@nestjs/common";

// apps/api/src/modules/test-receiver/test-receiver.controller.ts
import {
  Body as Body8,
  Controller as Controller13,
  Get as Get13,
  Inject as Inject32,
  Param as Param8,
  Post as Post9,
  Put as Put2,
  Query as Query9,
  Req as Req10,
  Res as Res11,
  UseGuards as UseGuards9
} from "@nestjs/common";
init_errors();

// apps/api/src/modules/test-receiver/dto/test-receiver.dto.ts
import { z as z8 } from "zod";
var updateTestReceiverConfigSchema = z8.object({
  token: z8.string().min(4),
  responseStatus: z8.number().int().min(200).max(599),
  delayMs: z8.number().int().min(0).max(1e4).default(25),
  responseBody: z8.string().max(4096).default('{"ok":true}')
});

// apps/api/src/modules/test-receiver/test-receiver.service.ts
import { Inject as Inject31, Injectable as Injectable20 } from "@nestjs/common";
init_errors();
init_database_service();
var TestReceiverService = class {
  constructor(cryptoService, db) {
    this.cryptoService = cryptoService;
    this.db = db;
  }
  cryptoService;
  db;
  async listCaptures(workspaceId, token) {
    const captures = await this.db.listTestReceiverCaptures(workspaceId, token);
    const endpoints = await this.db.listEndpoints(workspaceId);
    const receiverEndpoints = endpoints.filter(
      (e) => e.isBuiltInTestReceiver && e.testReceiverToken
    );
    const configs = await Promise.all(
      receiverEndpoints.map((e) => this.db.getTestReceiverConfig(e.testReceiverToken))
    );
    return {
      captures,
      receivers: receiverEndpoints.map((e, i) => ({
        endpointId: e.id,
        url: e.url,
        token: e.testReceiverToken,
        config: configs[i]
      }))
    };
  }
  async updateConfig(workspaceId, dto) {
    const existing = await this.db.getTestReceiverConfig(dto.token);
    if (!existing || existing.workspaceId !== workspaceId) {
      throw new NotFoundError("Test receiver not found in workspace");
    }
    const updated = await this.db.upsertTestReceiverConfig({
      ...existing,
      responseStatus: dto.responseStatus,
      delayMs: dto.delayMs,
      responseBody: dto.responseBody
    });
    return { config: updated };
  }
  async receiveWebhook(token, req) {
    const receiverCfg = await this.db.getTestReceiverConfig(token);
    if (!receiverCfg) {
      return { ok: false, message: "Test receiver not found" };
    }
    const endpoint = await this.db.findEndpointById(receiverCfg.workspaceId, receiverCfg.endpointId);
    if (!endpoint) {
      return { ok: false, message: "Receiver endpoint not found" };
    }
    if (receiverCfg.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(receiverCfg.delayMs, 5e3)));
    }
    const rawBody = req.rawBody ?? (typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));
    const eventId = req.get("x-zenvoket-event-id") || "";
    const eventType = req.get("x-zenvoket-event-type") || "";
    const tsHeader = req.get("x-zenvoket-timestamp") || "";
    const sigHeader = req.get("x-zenvoket-signature") || "";
    const primary = this.cryptoService.decryptSigningSecret(endpoint.encryptedSecret);
    const previous = endpoint.previousEncryptedSecret ? this.cryptoService.decryptSigningSecret(endpoint.previousEncryptedSecret) : null;
    const secrets = [primary, ...previous ? [previous] : []];
    const verification = this.cryptoService.verifyWebhookSignature({
      rawBody,
      eventId,
      eventType,
      timestampHeader: tsHeader,
      signatureHeader: sigHeader,
      secrets
    });
    const safeHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k === "authorization" || k === "cookie" || k === "x-api-key") continue;
      if (typeof v === "string") safeHeaders[k] = v.slice(0, 512);
    }
    await this.db.addTestReceiverCapture({
      token,
      workspaceId: receiverCfg.workspaceId,
      endpointId: endpoint.id,
      headers: safeHeaders,
      body: rawBody.slice(0, 8192),
      signatureValid: verification.valid,
      signatureError: verification.reason || null,
      simulatedStatus: receiverCfg.responseStatus,
      receivedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    return {
      ok: true,
      status: receiverCfg.responseStatus,
      body: receiverCfg.responseBody
    };
  }
};
TestReceiverService = __decorateClass([
  Injectable20(),
  __decorateParam(0, Inject31(CryptoService)),
  __decorateParam(1, Inject31(DatabaseService))
], TestReceiverService);

// apps/api/src/modules/test-receiver/test-receiver.controller.ts
var TestReceiverController = class {
  constructor(testReceiverService) {
    this.testReceiverService = testReceiverService;
  }
  testReceiverService;
  async listCaptures(access, token) {
    return this.testReceiverService.listCaptures(
      access.workspaceId,
      typeof token === "string" ? token : void 0
    );
  }
  async updateConfig(access, dto, res) {
    try {
      return await this.testReceiverService.updateConfig(
        access.workspaceId,
        dto
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return {
          error: "NotFound",
          message: "Test receiver not found in workspace"
        };
      }
      throw err;
    }
  }
  async ingestTestWebhook(token, req, res) {
    const result = await this.testReceiverService.receiveWebhook(token, req);
    if (result.ok === false) {
      res.status(404).json({
        error: "NotFound",
        message: result.message
      });
      return;
    }
    res.status(result.status).type("application/json").send(result.body);
  }
};
__decorateClass([
  Get13("captures"),
  UseGuards9(UserAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Query9("token"))
], TestReceiverController.prototype, "listCaptures", 1);
__decorateClass([
  Put2("config"),
  UseGuards9(UserAuthGuard, WorkspaceAccessGuard),
  MinWorkspaceRole("Developer"),
  __decorateParam(0, CurrentWorkspaceAccess()),
  __decorateParam(1, Body8(new ZodValidationPipe(updateTestReceiverConfigSchema))),
  __decorateParam(2, Res11({ passthrough: true }))
], TestReceiverController.prototype, "updateConfig", 1);
__decorateClass([
  Post9(":token"),
  __decorateParam(0, Param8("token")),
  __decorateParam(1, Req10()),
  __decorateParam(2, Res11())
], TestReceiverController.prototype, "ingestTestWebhook", 1);
TestReceiverController = __decorateClass([
  Controller13("test-receiver"),
  __decorateParam(0, Inject32(TestReceiverService))
], TestReceiverController);

// apps/api/src/modules/test-receiver/test-receiver.module.ts
var TestReceiverModule = class {
};
TestReceiverModule = __decorateClass([
  Module17({
    controllers: [TestReceiverController],
    providers: [TestReceiverService],
    exports: [TestReceiverService]
  })
], TestReceiverModule);

// apps/api/src/modules/workspaces/workspaces.module.ts
import { Module as Module18 } from "@nestjs/common";

// apps/api/src/modules/workspaces/api-keys.controller.ts
import {
  Body as Body9,
  Controller as Controller14,
  Delete as Delete4,
  Get as Get14,
  HttpCode as HttpCode8,
  Inject as Inject34,
  Param as Param9,
  Post as Post10,
  Req as Req11,
  Res as Res12,
  UseGuards as UseGuards10
} from "@nestjs/common";

// apps/api/src/modules/workspaces/dto/workspaces.dto.ts
import { z as z9 } from "zod";
var createWorkspaceSchema = z9.object({
  name: z9.string().min(2).max(80),
  slug: z9.string().min(2).max(60).regex(/^[a-z0-9-]+$/, "Slug may contain only lowercase letters, numbers, and hyphens").optional()
});
var updateWorkspaceSchema = z9.object({
  name: z9.string().min(2).max(80).optional(),
  dlqRetentionDays: z9.number().int().min(1).max(365).optional()
});
var createInvitationSchema = z9.object({
  email: z9.string().email(),
  role: z9.enum(["Admin", "Developer", "Viewer"])
});
var acceptInvitationSchema = z9.object({
  token: z9.string().min(10)
});
var updateMemberRoleSchema = z9.object({
  role: z9.enum(["Admin", "Developer", "Viewer"])
});
var transferOwnershipSchema = z9.object({
  newOwnerUserId: z9.string().min(4)
});
var createApiKeySchema = z9.object({
  name: z9.string().min(2).max(80),
  scopes: z9.array(z9.enum(["*", "events:write", "events:read", "endpoints:read", "endpoints:write"])).min(1),
  expiresInDays: z9.number().int().min(1).max(365).optional()
});

// apps/api/src/modules/workspaces/workspaces.service.ts
import crypto13 from "node:crypto";
import { Inject as Inject33, Injectable as Injectable21 } from "@nestjs/common";
init_errors();
init_app_config_service();
init_database_service();
var WorkspacesService = class {
  constructor(config, cryptoService, db, deliveryEngine) {
    this.config = config;
    this.cryptoService = cryptoService;
    this.db = db;
    this.deliveryEngine = deliveryEngine;
  }
  config;
  cryptoService;
  db;
  deliveryEngine;
  async listForUser(userId) {
    return this.db.listWorkspacesForUser(userId);
  }
  async createWorkspace(user, dto, correlationId) {
    const baseSlug = dto.slug || dto.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "ws";
    const slug = dto.slug ? baseSlug : `${baseSlug}-${crypto13.randomBytes(2).toString("hex")}`;
    const { workspace, membership } = await this.db.createWorkspaceWithOwner({
      name: dto.name,
      slug,
      ownerId: user.id
    });
    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "workspace.created",
      resourceType: "workspace",
      resourceId: workspace.id,
      correlationId,
      metadata: { name: workspace.name, slug: workspace.slug }
    });
    return { workspace: { ...workspace, role: membership.role } };
  }
  async getWorkspaceDetails(workspaceId, role) {
    const [workspace, usage] = await Promise.all([
      this.db.getWorkspaceById(workspaceId),
      this.db.getWorkspaceUsageThisMonth(workspaceId)
    ]);
    return { workspace, role, usage };
  }
  async updateWorkspace(workspaceId, user, patch, correlationId) {
    const updated = await this.db.updateWorkspace(workspaceId, patch);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "workspace.updated",
      resourceType: "workspace",
      resourceId: workspaceId,
      correlationId,
      metadata: { name: updated.name, dlqRetentionDays: updated.dlqRetentionDays }
    });
    return { workspace: updated };
  }
  async deleteWorkspace(workspaceId) {
    await this.deliveryEngine.cancelDeliveriesForWorkspaces([workspaceId]);
    await this.db.deleteWorkspace(workspaceId);
    return { ok: true };
  }
  async listMembersAndInvitations(workspaceId) {
    const [members, invitations] = await Promise.all([
      this.db.listWorkspaceMembers(workspaceId),
      this.db.listWorkspaceInvitations(workspaceId)
    ]);
    return { members, invitations };
  }
  async createInvitation(workspaceId, user, dto, correlationId) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    const usage = await this.db.getWorkspaceUsageThisMonth(workspaceId);
    if (ws && usage.members >= ws.quotas.maxMembers) {
      throw new ApiDomainError(403, "QuotaExceeded", "Workspace member quota reached");
    }
    const rawToken = this.cryptoService.generateSecureToken(24);
    const invitation = await this.db.createInvitation({
      workspaceId,
      email: dto.email,
      role: dto.role,
      invitedByUserId: user.id,
      tokenHash: this.cryptoService.hashOpaqueToken(rawToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString()
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "member.invited",
      resourceType: "invitation",
      resourceId: invitation.id,
      correlationId,
      metadata: { email: invitation.email, role: invitation.role }
    });
    return {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt
      },
      inviteToken: this.config.isProd ? void 0 : rawToken
    };
  }
  async acceptInvitation(user, token, correlationId) {
    const result = await this.db.acceptInvitation(
      this.cryptoService.hashOpaqueToken(token),
      user.id,
      user.email
    );
    await this.db.appendAuditLog({
      workspaceId: result.invitation.workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "member.joined",
      resourceType: "membership",
      resourceId: result.membership.id,
      correlationId,
      metadata: { role: result.membership.role }
    });
    return result;
  }
  async updateMemberRole(workspaceId, actor, targetUserId, newRole, correlationId) {
    const targetMembership = await this.db.getWorkspaceMembership(workspaceId, targetUserId);
    if (!targetMembership) {
      throw new NotFoundError("Member not found");
    }
    if (targetMembership.role === "Owner") {
      throw new ApiDomainError(400, "BadRequest", "Use ownership transfer to change Owner role");
    }
    const updated = await this.db.updateMemberRole(workspaceId, targetUserId, newRole);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: actor.id,
      actorType: "user",
      actorLabel: actor.email,
      action: "member.role_changed",
      resourceType: "membership",
      resourceId: updated.id,
      correlationId,
      metadata: { targetUserId, newRole }
    });
    return { membership: updated };
  }
  async removeMember(workspaceId, actor, targetUserId, correlationId) {
    const target = await this.db.getWorkspaceMembership(workspaceId, targetUserId);
    if (!target) {
      throw new NotFoundError("Member not found");
    }
    if (target.role === "Owner") {
      throw new ApiDomainError(400, "BadRequest", "Cannot remove workspace owner");
    }
    await this.db.removeMember(workspaceId, targetUserId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: actor.id,
      actorType: "user",
      actorLabel: actor.email,
      action: "member.removed",
      resourceType: "membership",
      resourceId: target.id,
      correlationId,
      metadata: { targetUserId }
    });
    return { ok: true };
  }
  async transferOwnership(workspaceId, currentOwner, newOwnerUserId, correlationId) {
    await this.db.transferOwnership(workspaceId, currentOwner.id, newOwnerUserId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: currentOwner.id,
      actorType: "user",
      actorLabel: currentOwner.email,
      action: "workspace.ownership_transferred",
      resourceType: "workspace",
      resourceId: workspaceId,
      correlationId,
      metadata: { newOwnerUserId }
    });
    return { ok: true };
  }
  async listApiKeys(workspaceId) {
    const keys = await this.db.listApiKeys(workspaceId);
    return {
      items: keys.map((k) => ({
        id: k.id,
        workspaceId: k.workspaceId,
        name: k.name,
        keyPrefix: k.keyPrefix,
        scopes: k.scopes,
        createdByUserId: k.createdByUserId,
        expiresAt: k.expiresAt,
        revokedAt: k.revokedAt,
        lastUsedAt: k.lastUsedAt,
        createdAt: k.createdAt
      }))
    };
  }
  async createApiKey(workspaceId, user, dto, correlationId) {
    const generated = this.cryptoService.generateApiKey();
    const expiresAt = dto.expiresInDays ? new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1e3).toISOString() : null;
    const apiKey = await this.db.createApiKey({
      workspaceId,
      name: dto.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: dto.scopes,
      createdByUserId: user.id,
      expiresAt
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "api_key.created",
      resourceType: "api_key",
      resourceId: apiKey.id,
      correlationId,
      metadata: { name: apiKey.name, keyPrefix: apiKey.keyPrefix, scopes: apiKey.scopes }
    });
    return {
      apiKey: {
        id: apiKey.id,
        name: apiKey.name,
        keyPrefix: apiKey.keyPrefix,
        scopes: apiKey.scopes,
        expiresAt: apiKey.expiresAt,
        createdAt: apiKey.createdAt
      },
      rawKey: generated.rawKey
    };
  }
  async revokeApiKey(workspaceId, user, keyId, correlationId) {
    const revoked = await this.db.revokeApiKey(workspaceId, keyId);
    if (!revoked) {
      return null;
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "api_key.revoked",
      resourceType: "api_key",
      resourceId: revoked.id,
      correlationId,
      metadata: { keyPrefix: revoked.keyPrefix }
    });
    return { ok: true };
  }
  async rotateApiKey(workspaceId, user, keyId, correlationId) {
    const existing = await this.db.findApiKeyById(workspaceId, keyId);
    if (!existing) {
      return null;
    }
    await this.db.revokeApiKey(workspaceId, existing.id);
    const generated = this.cryptoService.generateApiKey();
    const nextKey = await this.db.createApiKey({
      workspaceId,
      name: existing.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: existing.scopes,
      createdByUserId: user.id,
      expiresAt: existing.expiresAt || null
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: "user",
      actorLabel: user.email,
      action: "api_key.rotated",
      resourceType: "api_key",
      resourceId: nextKey.id,
      correlationId,
      metadata: { previousKeyId: existing.id, newPrefix: nextKey.keyPrefix }
    });
    return {
      apiKey: {
        id: nextKey.id,
        name: nextKey.name,
        keyPrefix: nextKey.keyPrefix,
        scopes: nextKey.scopes,
        expiresAt: nextKey.expiresAt,
        createdAt: nextKey.createdAt
      },
      rawKey: generated.rawKey
    };
  }
};
WorkspacesService = __decorateClass([
  Injectable21(),
  __decorateParam(0, Inject33(AppConfigService)),
  __decorateParam(1, Inject33(CryptoService)),
  __decorateParam(2, Inject33(DatabaseService)),
  __decorateParam(3, Inject33(DeliveryEngineService))
], WorkspacesService);

// apps/api/src/modules/workspaces/api-keys.controller.ts
var ApiKeysController = class {
  constructor(workspacesService) {
    this.workspacesService = workspacesService;
  }
  workspacesService;
  async listKeys(access) {
    return this.workspacesService.listApiKeys(access.workspaceId);
  }
  async createKey(req, auth, access, dto) {
    return this.workspacesService.createApiKey(
      access.workspaceId,
      auth.user,
      dto,
      req.correlationId || ""
    );
  }
  async revokeKey(req, auth, access, keyId, res) {
    const result = await this.workspacesService.revokeApiKey(
      access.workspaceId,
      auth.user,
      keyId,
      req.correlationId || ""
    );
    if (!result) {
      res.status(404);
      return { error: "NotFound", message: "API key not found or already revoked" };
    }
    return result;
  }
  async rotateKey(req, auth, access, keyId, res) {
    const result = await this.workspacesService.rotateApiKey(
      access.workspaceId,
      auth.user,
      keyId,
      req.correlationId || ""
    );
    if (!result) {
      res.status(404);
      return { error: "NotFound", message: "API key not found" };
    }
    return result;
  }
};
__decorateClass([
  Get14(),
  MinWorkspaceRole("Viewer"),
  __decorateParam(0, CurrentWorkspaceAccess())
], ApiKeysController.prototype, "listKeys", 1);
__decorateClass([
  Post10(),
  HttpCode8(201),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req11()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body9(new ZodValidationPipe(createApiKeySchema)))
], ApiKeysController.prototype, "createKey", 1);
__decorateClass([
  Delete4(":id"),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req11()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param9("id")),
  __decorateParam(4, Res12({ passthrough: true }))
], ApiKeysController.prototype, "revokeKey", 1);
__decorateClass([
  Post10(":id/rotate"),
  HttpCode8(200),
  MinWorkspaceRole("Admin"),
  __decorateParam(0, Req11()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param9("id")),
  __decorateParam(4, Res12({ passthrough: true }))
], ApiKeysController.prototype, "rotateKey", 1);
ApiKeysController = __decorateClass([
  Controller14("api-keys"),
  UseGuards10(UserAuthGuard, WorkspaceAccessGuard),
  __decorateParam(0, Inject34(WorkspacesService))
], ApiKeysController);

// apps/api/src/modules/workspaces/workspaces.controller.ts
import {
  Body as Body10,
  Controller as Controller15,
  Delete as Delete5,
  Get as Get15,
  HttpCode as HttpCode9,
  Inject as Inject35,
  Param as Param10,
  Patch as Patch5,
  Post as Post11,
  Req as Req12,
  Res as Res13,
  UseGuards as UseGuards11
} from "@nestjs/common";
var WorkspacesController = class {
  constructor(workspacesService) {
    this.workspacesService = workspacesService;
  }
  workspacesService;
  async listWorkspaces(auth) {
    const items = await this.workspacesService.listForUser(auth.user.id);
    return { items };
  }
  async createWorkspace(req, auth, dto) {
    return this.workspacesService.createWorkspace(auth.user, dto, req.correlationId || "");
  }
  async acceptInvitation(req, auth, dto) {
    return this.workspacesService.acceptInvitation(auth.user, dto.token, req.correlationId || "");
  }
  async getWorkspace(access) {
    return this.workspacesService.getWorkspaceDetails(access.workspaceId, access.role);
  }
  async updateWorkspace(req, auth, access, dto) {
    return this.workspacesService.updateWorkspace(
      access.workspaceId,
      auth.user,
      { name: dto.name, dlqRetentionDays: dto.dlqRetentionDays },
      req.correlationId || ""
    );
  }
  async deleteWorkspace(access) {
    return this.workspacesService.deleteWorkspace(access.workspaceId);
  }
  async listMembers(access) {
    return this.workspacesService.listMembersAndInvitations(access.workspaceId);
  }
  async createInvitation(req, auth, access, dto) {
    return this.workspacesService.createInvitation(
      access.workspaceId,
      auth.user,
      dto,
      req.correlationId || ""
    );
  }
  async updateMemberRole(req, auth, access, targetUserId, dto) {
    return this.workspacesService.updateMemberRole(
      access.workspaceId,
      auth.user,
      targetUserId,
      dto.role,
      req.correlationId || ""
    );
  }
  async removeMember(req, auth, access, targetUserId) {
    return this.workspacesService.removeMember(
      access.workspaceId,
      auth.user,
      targetUserId,
      req.correlationId || ""
    );
  }
  async transferOwnership(req, auth, access, dto, _res) {
    return this.workspacesService.transferOwnership(
      access.workspaceId,
      auth.user,
      dto.newOwnerUserId,
      req.correlationId || ""
    );
  }
};
__decorateClass([
  Get15(),
  __decorateParam(0, CurrentAuth())
], WorkspacesController.prototype, "listWorkspaces", 1);
__decorateClass([
  Post11(),
  HttpCode9(201),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, Body10(new ZodValidationPipe(createWorkspaceSchema)))
], WorkspacesController.prototype, "createWorkspace", 1);
__decorateClass([
  Post11("invitations/accept"),
  HttpCode9(200),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, Body10(new ZodValidationPipe(acceptInvitationSchema, () => "Invitation token required")))
], WorkspacesController.prototype, "acceptInvitation", 1);
__decorateClass([
  Get15(":id"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer", { useParamId: true }),
  __decorateParam(0, CurrentWorkspaceAccess())
], WorkspacesController.prototype, "getWorkspace", 1);
__decorateClass([
  Patch5(":id"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Admin", { useParamId: true }),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body10(new ZodValidationPipe(updateWorkspaceSchema)))
], WorkspacesController.prototype, "updateWorkspace", 1);
__decorateClass([
  Delete5(":id"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Owner", { useParamId: true }),
  __decorateParam(0, CurrentWorkspaceAccess())
], WorkspacesController.prototype, "deleteWorkspace", 1);
__decorateClass([
  Get15(":id/members"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Viewer", { useParamId: true }),
  __decorateParam(0, CurrentWorkspaceAccess())
], WorkspacesController.prototype, "listMembers", 1);
__decorateClass([
  Post11(":id/invitations"),
  HttpCode9(201),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Admin", { useParamId: true }),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body10(new ZodValidationPipe(createInvitationSchema)))
], WorkspacesController.prototype, "createInvitation", 1);
__decorateClass([
  Patch5(":id/members/:userId/role"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Admin", { useParamId: true }),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param10("userId")),
  __decorateParam(4, Body10(new ZodValidationPipe(updateMemberRoleSchema)))
], WorkspacesController.prototype, "updateMemberRole", 1);
__decorateClass([
  Delete5(":id/members/:userId"),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Admin", { useParamId: true }),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Param10("userId"))
], WorkspacesController.prototype, "removeMember", 1);
__decorateClass([
  Post11(":id/transfer-ownership"),
  HttpCode9(200),
  UseGuards11(WorkspaceAccessGuard),
  MinWorkspaceRole("Owner", { useParamId: true }),
  __decorateParam(0, Req12()),
  __decorateParam(1, CurrentAuth()),
  __decorateParam(2, CurrentWorkspaceAccess()),
  __decorateParam(3, Body10(new ZodValidationPipe(transferOwnershipSchema, () => "newOwnerUserId required"))),
  __decorateParam(4, Res13({ passthrough: true }))
], WorkspacesController.prototype, "transferOwnership", 1);
WorkspacesController = __decorateClass([
  Controller15("workspaces"),
  UseGuards11(UserAuthGuard),
  __decorateParam(0, Inject35(WorkspacesService))
], WorkspacesController);

// apps/api/src/modules/workspaces/workspaces.module.ts
var WorkspacesModule = class {
};
WorkspacesModule = __decorateClass([
  Module18({
    controllers: [WorkspacesController, ApiKeysController],
    providers: [WorkspacesService],
    exports: [WorkspacesService]
  })
], WorkspacesModule);

// apps/api/src/app.module.ts
var AppModule = class {
  configure(consumer) {
    consumer.apply(RequestContextMiddleware).forRoutes("*");
  }
};
AppModule = __decorateClass([
  Module19({
    imports: [
      AppConfigModule,
      CommonModule,
      DatabaseModule,
      RateLimitModule,
      MailModule,
      NotificationsModule,
      QueuesModule,
      HealthModule,
      AuthModule,
      OAuthModule,
      WorkspacesModule,
      EndpointsModule,
      EventsModule,
      DeliveriesModule,
      AnalyticsModule,
      TestReceiverModule,
      LocalAgentModule,
      SystemModule
    ]
  })
], AppModule);

// apps/api/src/app.bootstrap.ts
init_app_config_service();
init_database_service();
function isCorsOriginAllowed(origin, allowedOrigins) {
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  if (!cleanOrigin || cleanOrigin === "*" || cleanOrigin.includes("*")) {
    return false;
  }
  try {
    const parsedOrigin = new URL(cleanOrigin);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
      return false;
    }
    return allowedOrigins.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}
function configureNestApp(app) {
  const config = app.get(AppConfigService);
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.disable("x-powered-by");
  expressApp.set("trust proxy", config.trustProxy);
  expressApp.use(cookieParser());
  expressApp.use((req, res, next) => {
    const origin = req.get("origin");
    const allowedOrigins = config.corsOrigins;
    if (origin && isCorsOriginAllowed(origin, allowedOrigins)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type,Authorization,X-Workspace-Id,X-API-Key,X-Requested-With,Idempotency-Key,X-Request-Id"
      );
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  expressApp.use(
    express.json({
      limit: "512kb",
      verify: (req, _res, buf) => {
        if (buf.length > 512 * 1024) {
          throw new Error("Payload exceeds maximum 512KB limit");
        }
        req.rawBody = buf.toString("utf8");
      }
    })
  );
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new AllExceptionsFilter(config));
  if (config.enableSwagger) {
    try {
      const swaggerConfig = new DocumentBuilder().setTitle("Zenvoket API").setDescription("Multi-tenant Webhook Relay & Delivery Platform").setVersion("1.0").addBearerAuth().build();
      const document = SwaggerModule.createDocument(app, swaggerConfig);
      SwaggerModule.setup("api/docs", app, document);
    } catch (err) {
      config.logger.warn(
        { err: err.message },
        "Swagger setup skipped because optional swagger UI dependency is unavailable"
      );
    }
  }
  return { config, expressApp };
}
function attachApiNotFoundFallback(expressApp) {
  expressApp.use("/api", (_req, res) => {
    res.status(404).json({ error: "NotFound", message: "API route not found" });
  });
}

// apps/api/api/index.ts
var cachedExpressAppPromise = null;
async function getInitializedExpressApp() {
  if (!cachedExpressAppPromise) {
    cachedExpressAppPromise = (async () => {
      const app = await NestFactory2.create(AppModule, {
        bodyParser: false,
        logger: ["error", "warn"]
      });
      const { expressApp } = configureNestApp(app);
      await app.init();
      attachApiNotFoundFallback(expressApp);
      const accountDeletionService = app.get(AccountDeletionService);
      await accountDeletionService.recoverPendingDeletions().catch(() => void 0);
      return expressApp;
    })().catch((err) => {
      cachedExpressAppPromise = null;
      throw err;
    });
  }
  return cachedExpressAppPromise;
}
async function handler(req, res) {
  const expressApp = await getInitializedExpressApp();
  expressApp(req, res);
}
export {
  handler as default
};
