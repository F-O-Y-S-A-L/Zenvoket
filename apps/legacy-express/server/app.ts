import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import { z } from 'zod';
import { config, logger } from './config.ts';
import {
  decryptSigningSecret,
  encryptSigningSecret,
  generateApiKey,
  generateNumericOtp,
  generateSecureToken,
  generateSigningSecret,
  hashApiKey,
  hashOpaqueToken,
  hashPassword,
  hashRegistrationOtp,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyPassword,
  verifyRefreshToken,
  verifyRegistrationOtp,
  verifyWebhookSignature,
} from './crypto.ts';
import { deliveryEngine } from './delivery-engine.ts';
import { emailService } from './email.ts';
import { rateLimiter } from './rate-limiter.ts';
import { SsrfBlockedError, validateWebhookUrlStatic } from './ssrf.ts';
import {
  AccountDeletionNotFoundError,
  AccountDeletionValidationError,
  accountDeletionService,
  InvalidReauthenticationError,
  OwnershipTransferRequiredError,
} from './account-deletion.ts';
import {
  ConflictError,
  NotFoundError,
  OtpVerificationError,
  PendingRegistrationExistsError,
  store,
} from './store.ts';
import {
  OAuthError,
  oauthService,
} from './oauth.ts';
import type { EndpointDoc, OAuthProvider, UserDoc, WorkspaceRole } from './types.ts';

interface AuthContext {
  kind: 'user' | 'api_key';
  user?: UserDoc;
  apiKey?: {
    id: string;
    workspaceId: string;
    name: string;
    scopes: string[];
  };
  correlationId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      correlationId?: string;
    }
  }
}

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  Viewer: 1,
  Developer: 2,
  Admin: 3,
  Owner: 4,
};

function sanitizeEndpoint(ep: EndpointDoc) {
  return {
    id: ep.id,
    workspaceId: ep.workspaceId,
    url: ep.url,
    description: ep.description,
    status: ep.status,
    subscribedEventTypes: ep.subscribedEventTypes,
    metadata: ep.metadata,
    rateLimitPerMinute: ep.rateLimitPerMinute,
    timeoutMs: ep.timeoutMs,
    maxConcurrency: ep.maxConcurrency,
    secretReference: {
      keyVersion: ep.encryptedSecret.keyVersion,
      hasPreviousGraceSecret: Boolean(ep.previousEncryptedSecret),
      rotatedAt: ep.secretRotatedAt || null,
    },
    isBuiltInTestReceiver: ep.isBuiltInTestReceiver,
    testReceiverToken: ep.testReceiverToken || null,
    lastSuccessfulDeliveryAt: ep.lastSuccessfulDeliveryAt || null,
    lastFailedDeliveryAt: ep.lastFailedDeliveryAt || null,
    circuitBreaker: ep.circuitBreaker,
    createdAt: ep.createdAt,
    updatedAt: ep.updatedAt,
  };
}

function setRefreshCookie(res: Response, rawRefreshToken: string): void {
  res.cookie('hr_refresh_token', rawRefreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/api/v1/auth',
    maxAge: config.refreshTokenTtlSeconds * 1000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie('hr_refresh_token', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/api/v1/auth',
  });
}

function verifyCsrfForCookieRequest(req: Request): boolean {
  const xRequestedWith = req.get('x-requested-with');
  if (xRequestedWith === 'HookRelay') return true;
  const origin = req.get('origin');
  const host = (config.trustProxy ? req.get('x-forwarded-host') : undefined) || req.get('host');
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

async function applyRateLimit(
  req: Request,
  res: Response,
  key: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const result = await rateLimiter.consume(key, limit, windowMs);
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(result.resetAtEpochSeconds));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Retry after cooldown.',
      retryAfterSeconds: result.retryAfterSeconds,
      correlationId: req.correlationId,
    });
    return false;
  }
  return true;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

function parseOAuthProvider(raw: unknown): OAuthProvider | null {
  if (raw === 'google' || raw === 'github') return raw;
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderOAuthCallbackHtml(payload: {
  ok: boolean;
  provider: OAuthProvider;
  exchangeCode?: string;
  error?: string;
}): string {
  const providerLabel = payload.provider === 'google' ? 'Google' : 'GitHub';
  const serialized = JSON.stringify({
    type: 'HOOKRELAY_OAUTH_RESULT',
    ok: payload.ok,
    provider: payload.provider,
    exchangeCode: payload.exchangeCode,
    error: payload.error,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const fallbackHref = payload.ok && payload.exchangeCode
    ? `/?oauth_code=${encodeURIComponent(payload.exchangeCode)}&oauth_provider=${encodeURIComponent(payload.provider)}`
    : `/?oauth_error=${encodeURIComponent(payload.error || 'Authentication failed')}`;

  const heading = payload.ok
    ? `${providerLabel} authentication complete`
    : `${providerLabel} authentication failed`;
  const detail = payload.ok
    ? 'Returning you to HookRelay. You can close this window if it does not close automatically.'
    : escapeHtml(payload.error || 'Unable to complete OAuth sign-in.');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)} — HookRelay</title>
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
    <h1>${escapeHtml(heading)}</h1>
    <p>${detail}</p>
    <a id="fallback-link" href="${escapeHtml(fallbackHref)}">Return to HookRelay</a>
  </main>
  <script>
    (function () {
      var payload = ${serialized};
      var delivered = false;
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, '*');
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

class QueryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueryValidationError';
  }
}

function parseOptionalIsoParam(value: unknown, fieldName: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new QueryValidationError(`Query parameter "${fieldName}" must be an ISO-8601 date string`);
  }
  const trimmed = value.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new QueryValidationError(`Query parameter "${fieldName}" is not a valid ISO-8601 date`);
  }
  return new Date(parsed).toISOString();
}

function parsePositiveLimitParam(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = typeof value === 'string' ? value.trim() : String(value);
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new QueryValidationError(`Query parameter "limit" must be a positive integer between 1 and ${max}`);
  }
  return Math.min(parsed, max);
}

function requireUser(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized', message: 'Bearer access token required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (token.startsWith('hr_live_')) {
    res.status(401).json({ error: 'Unauthorized', message: 'User JWT required for this route' });
    return;
  }
  try {
    const payload = verifyAccessToken(token);
    if (store.isUserRevokedOrDeleting(payload.sub)) {
      res.status(401).json({ error: 'Unauthorized', message: 'User account has been deleted' });
      return;
    }
    void store
      .findUserById(payload.sub)
      .then((user) => {
        if (!user || user.deletionStatus === 'deleting' || store.isUserRevokedOrDeleting(user.id)) {
          res.status(401).json({ error: 'Unauthorized', message: 'User account not found' });
          return;
        }
        req.auth = { kind: 'user', user, correlationId: req.correlationId! };
        next();
      })
      .catch(next);
  } catch {
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired access token' });
  }
}

async function authenticateEventIngestor(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const xApiKey = req.get('x-api-key');
    const authHeader = req.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const candidateKey = xApiKey || (bearer.startsWith('hr_live_') ? bearer : '');

    if (candidateKey) {
      const keyHash = hashApiKey(candidateKey);
      const keyDoc = await store.findApiKeyByHash(keyHash);
      if (!keyDoc || keyDoc.revokedAt) {
        res.status(401).json({ error: 'Unauthorized', message: 'Invalid or revoked API key' });
        return;
      }
      if (keyDoc.expiresAt && keyDoc.expiresAt <= new Date().toISOString()) {
        res.status(401).json({ error: 'Unauthorized', message: 'API key has expired' });
        return;
      }
      if (!keyDoc.scopes.includes('*') && !keyDoc.scopes.includes('events:write')) {
        res.status(403).json({ error: 'Forbidden', message: 'API key lacks events:write scope' });
        return;
      }
      void store.touchApiKeyLastUsed(keyDoc.id);
      req.auth = {
        kind: 'api_key',
        apiKey: {
          id: keyDoc.id,
          workspaceId: keyDoc.workspaceId,
          name: keyDoc.name,
          scopes: keyDoc.scopes,
        },
        correlationId: req.correlationId!,
      };
      next();
      return;
    }

    requireUser(req, res, next);
  } catch (err) {
    next(err);
  }
}

async function resolveWorkspaceAccess(
  req: Request,
  res: Response,
  minRole: WorkspaceRole,
  explicitWorkspaceId?: string
): Promise<{ workspaceId: string; role: WorkspaceRole } | null> {
  if (req.auth?.kind === 'api_key' && req.auth.apiKey) {
    return { workspaceId: req.auth.apiKey.workspaceId, role: 'Developer' };
  }
  const user = req.auth?.user;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized', message: 'Authentication required' });
    return null;
  }
  const workspaceId = explicitWorkspaceId || req.get('x-workspace-id')?.trim();
  if (!workspaceId) {
    res.status(400).json({ error: 'Bad Request', message: 'X-Workspace-Id header is required' });
    return null;
  }
  const membership = await store.getWorkspaceMembership(workspaceId, user.id);
  if (!membership) {
    res.status(403).json({ error: 'Forbidden', message: 'Workspace access denied' });
    return null;
  }
  if (ROLE_WEIGHT[membership.role] < ROLE_WEIGHT[minRole]) {
    res.status(403).json({
      error: 'Forbidden',
      message: `Role ${minRole} or higher is required for this action`,
    });
    return null;
  }
  return { workspaceId, role: membership.role };
}

const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  name: z.string().min(2).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

const verifyOtpSchema = z.object({
  email: z.string().email().max(254),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be a 6-digit number'),
});

const resendOtpSchema = z.object({
  email: z.string().email().max(254),
});

const createWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers, and hyphens')
    .optional(),
});

const createApiKeySchema = z.object({
  name: z.string().min(2).max(80),
  scopes: z.array(z.enum(['*', 'events:write', 'events:read', 'endpoints:read', 'endpoints:write'])).min(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

const createEndpointSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  description: z.string().max(500).default(''),
  subscribedEventTypes: z.array(z.string().min(1).max(120)).min(1).default(['*']),
  metadata: z.record(z.string(), z.unknown()).default({}),
  rateLimitPerMinute: z.number().int().min(1).max(10000).default(120),
  timeoutMs: z.number().int().min(500).max(30000).default(5000),
  maxConcurrency: z.number().int().min(1).max(50).default(5),
  isBuiltInTestReceiver: z.boolean().default(false),
});

const updateEndpointSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  description: z.string().max(500).optional(),
  status: z.enum(['enabled', 'disabled']).optional(),
  subscribedEventTypes: z.array(z.string().min(1).max(120)).min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  rateLimitPerMinute: z.number().int().min(1).max(10000).optional(),
  timeoutMs: z.number().int().min(500).max(30000).optional(),
  maxConcurrency: z.number().int().min(1).max(50).optional(),
});

const ingestEventSchema = z.object({
  type: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Event type may contain letters, numbers, dots, underscores, hyphens'),
  data: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(cookieParser());

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const cid = req.get('x-request-id') || crypto.randomUUID();
    req.correlationId = cid;
    res.setHeader('X-Request-Id', cid);
    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        logger.info({
          correlationId: cid,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        });
      }
    });
    next();
  });

  app.use(
    express.json({
      limit: '512kb',
      verify: (req, _res, buf) => {
        if (buf.length > 512 * 1024) {
          throw new Error('Payload exceeds maximum 512KB limit');
        }
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  const api = express.Router();

  // ---------------- HEALTH & OBSERVABILITY ----------------

  api.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'hookrelay-api',
      timestamp: new Date().toISOString(),
    });
  });

  api.get('/health/ready', async (_req, res) => {
    const storeInfo = store.getRuntimeInfo();
    const dbHealthy = store.isHealthy();
    const queueMetrics = await deliveryEngine.getQueueMetrics();
    const ready = dbHealthy;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      database: {
        healthy: dbHealthy,
        mode: storeInfo.mode,
        replicaSetTransactions: storeInfo.replicaSetTransactions,
      },
      redis: {
        connected: rateLimiter.isRedisConnected(),
      },
      queue: queueMetrics,
      timestamp: new Date().toISOString(),
    });
  });

  // ---------------- AUTHENTICATION ----------------

  api.post('/auth/register', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:reg:${getClientIp(req)}`, 20, 60_000))) return;
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }

      const email = parsed.data.email.toLowerCase().trim();
      const name = parsed.data.name.trim();
      if (!(await applyRateLimit(req, res, `auth:reg:email:${email}`, 10, 60_000))) return;

      const passwordHash = await hashPassword(parsed.data.password);
      const rawOtp = generateNumericOtp(6);
      const otpHash = hashRegistrationOtp(email, rawOtp);
      const nowMs = Date.now();
      const otpExpiresAt = new Date(nowMs + config.otpExpiryMinutes * 60_000).toISOString();
      const resendAvailableAt = new Date(nowMs + config.otpResendCooldownSeconds * 1000).toISOString();

      await store.createPendingRegistration({
        email,
        name,
        passwordHash,
        otpHash,
        otpExpiresAt,
        resendAvailableAt,
        maxAttempts: config.otpMaxAttempts,
      });

      try {
        await emailService.sendRegistrationOtpEmail({
          to: email,
          name,
          otp: rawOtp,
          expiryMinutes: config.otpExpiryMinutes,
        });
      } catch (mailErr) {
        await store.deletePendingRegistrationByEmail(email).catch(() => undefined);
        throw mailErr;
      }

      res.status(202).json({
        ok: true,
        verificationRequired: true,
        email,
        expiresInSeconds: config.otpExpiryMinutes * 60,
        resendCooldownSeconds: config.otpResendCooldownSeconds,
        expiresAt: otpExpiresAt,
        resendAvailableAt,
        message: 'A 6-digit verification code has been sent to your email address.',
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/verify-otp', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:verify-otp:${getClientIp(req)}`, 30, 60_000))) return;
      const parsed = verifyOtpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'ValidationError',
          message: parsed.error.issues[0]?.message || 'Valid email and 6-digit OTP are required',
          details: parsed.error.flatten(),
        });
        return;
      }

      const email = parsed.data.email.toLowerCase().trim();
      if (!(await applyRateLimit(req, res, `auth:verify-otp:email:${email}`, 15, 60_000))) return;

      const { user, workspace } = await store.verifyAndPromotePendingRegistration({
        email,
        verifyOtp: (expectedHash) => verifyRegistrationOtp(email, parsed.data.otp, expectedHash),
      });

      const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const refreshToken = signRefreshToken(user.id, familyId, tokenId);
      await store.createRefreshToken({
        id: tokenId,
        userId: user.id,
        familyId,
        tokenHash: hashOpaqueToken(refreshToken),
        userAgent: req.get('user-agent') || 'unknown',
        ipAddress: getClientIp(req),
        expiresAt: new Date(Date.now() + config.refreshTokenTtlSeconds * 1000).toISOString(),
      });

      const accessToken = signAccessToken(user.id, user.email);
      setRefreshCookie(res, refreshToken);

      await store.appendAuditLog({
        workspaceId: workspace.id,
        actorId: user.id,
        actorType: 'user',
        actorLabel: user.email,
        action: 'user.registered',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: req.correlationId!,
        metadata: { workspaceId: workspace.id, emailVerified: true },
      });

      const defaultWorkspaceWithRole = { ...workspace, role: 'Owner' as const };
      res.status(201).json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          emailVerified: user.emailVerified,
          emailVerifiedAt: user.emailVerifiedAt,
          createdAt: user.createdAt,
        },
        accessToken,
        refreshToken,
        defaultWorkspace: defaultWorkspaceWithRole,
        workspaces: [defaultWorkspaceWithRole],
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/resend-otp', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:resend-otp:${getClientIp(req)}`, 15, 60_000))) return;
      const parsed = resendOtpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'Valid email address is required' });
        return;
      }

      const email = parsed.data.email.toLowerCase().trim();
      if (!(await applyRateLimit(req, res, `auth:resend-otp:email:${email}`, 10, 60_000))) return;
      const rawOtp = generateNumericOtp(6);
      const newOtpHash = hashRegistrationOtp(email, rawOtp);
      const nowMs = Date.now();
      const otpExpiresAt = new Date(nowMs + config.otpExpiryMinutes * 60_000).toISOString();
      const resendAvailableAt = new Date(nowMs + config.otpResendCooldownSeconds * 1000).toISOString();

      const updated = await store.resendPendingRegistrationOtp({
        email,
        newOtpHash,
        otpExpiresAt,
        resendAvailableAt,
      });

      await emailService.sendRegistrationOtpEmail({
        to: email,
        name: updated.name,
        otp: rawOtp,
        expiryMinutes: config.otpExpiryMinutes,
      });

      res.json({
        ok: true,
        email,
        expiresInSeconds: config.otpExpiryMinutes * 60,
        resendCooldownSeconds: config.otpResendCooldownSeconds,
        expiresAt: updated.otpExpiresAt,
        resendAvailableAt: updated.resendAvailableAt,
        message: 'A new 6-digit verification code has been sent to your email address.',
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/login', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:login:${getClientIp(req)}`, 30, 60_000))) return;
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }

      const user = await store.findUserByEmail(parsed.data.email);
      if (
        !user ||
        user.deletionStatus === 'deleting' ||
        store.isUserRevokedOrDeleting(user.id) ||
        user.passwordHash.startsWith('!') ||
        !(await verifyPassword(parsed.data.password, user.passwordHash))
      ) {
        res.status(401).json({ error: 'Unauthorized', message: 'Invalid email or password' });
        return;
      }

      const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const refreshToken = signRefreshToken(user.id, familyId, tokenId);
      await store.createRefreshToken({
        id: tokenId,
        userId: user.id,
        familyId,
        tokenHash: hashOpaqueToken(refreshToken),
        userAgent: req.get('user-agent') || 'unknown',
        ipAddress: getClientIp(req),
        expiresAt: new Date(Date.now() + config.refreshTokenTtlSeconds * 1000).toISOString(),
      });

      const accessToken = signAccessToken(user.id, user.email);
      setRefreshCookie(res, refreshToken);

      const workspaces = await store.listWorkspacesForUser(user.id);
      if (workspaces[0]) {
        await store.appendAuditLog({
          workspaceId: workspaces[0].id,
          actorId: user.id,
          actorType: 'user',
          actorLabel: user.email,
          action: 'user.logged_in',
          resourceType: 'session',
          resourceId: tokenId,
          correlationId: req.correlationId!,
          metadata: {},
        });
      }

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          emailVerified: user.emailVerified,
          createdAt: user.createdAt,
        },
        accessToken,
        refreshToken,
        workspaces,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/refresh', async (req, res, next) => {
    try {
      const cookieToken = req.cookies?.hr_refresh_token as string | undefined;
      const bodyToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
      if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req)) {
        res.status(403).json({ error: 'Forbidden', message: 'CSRF origin verification failed' });
        return;
      }

      const rawToken = bodyToken || cookieToken;
      if (!rawToken) {
        res.status(401).json({ error: 'Unauthorized', message: 'Refresh token required' });
        return;
      }

      let decoded;
      try {
        decoded = verifyRefreshToken(rawToken);
      } catch {
        res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired refresh token' });
        return;
      }

      const tokenHash = hashOpaqueToken(rawToken);
      const stored = await store.findRefreshTokenByHash(tokenHash);
      if (!stored) {
        res.status(401).json({ error: 'Unauthorized', message: 'Refresh session not recognized' });
        return;
      }

      // Reuse detection: if already revoked, revoke entire family immediately!
      if (stored.revokedAt) {
        await store.revokeRefreshTokenFamily(stored.familyId);
        clearRefreshCookie(res);
        logger.warn({ userId: stored.userId, familyId: stored.familyId }, 'Refresh token reuse detected');
        res.status(401).json({
          error: 'TokenReuseDetected',
          message: 'Refresh token reuse detected. Session family has been revoked.',
        });
        return;
      }

      if (stored.expiresAt <= new Date().toISOString()) {
        res.status(401).json({ error: 'Unauthorized', message: 'Refresh token expired' });
        return;
      }

      const user = await store.findUserById(decoded.sub);
      if (!user || user.deletionStatus === 'deleting' || store.isUserRevokedOrDeleting(user.id)) {
        clearRefreshCookie(res);
        res.status(401).json({ error: 'Unauthorized', message: 'User not found' });
        return;
      }

      const nextTokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const nextRefreshToken = signRefreshToken(user.id, stored.familyId, nextTokenId);
      await store.rotateRefreshToken({
        oldTokenId: stored.id,
        newToken: {
          id: nextTokenId,
          userId: user.id,
          familyId: stored.familyId,
          tokenHash: hashOpaqueToken(nextRefreshToken),
          userAgent: req.get('user-agent') || stored.userAgent,
          ipAddress: getClientIp(req),
          expiresAt: new Date(Date.now() + config.refreshTokenTtlSeconds * 1000).toISOString(),
        },
      });

      const accessToken = signAccessToken(user.id, user.email);
      setRefreshCookie(res, nextRefreshToken);

      res.json({ accessToken, refreshToken: nextRefreshToken });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/logout', async (req, res, next) => {
    try {
      const cookieToken = req.cookies?.hr_refresh_token as string | undefined;
      const bodyToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
      if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req)) {
        res.status(403).json({ error: 'Forbidden', message: 'CSRF origin verification failed' });
        return;
      }
      const rawToken = bodyToken || cookieToken;
      if (rawToken) {
        const stored = await store.findRefreshTokenByHash(hashOpaqueToken(rawToken));
        if (stored) {
          await store.revokeSessionById(stored.userId, stored.id);
        }
      }
      clearRefreshCookie(res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/logout-all', requireUser, async (req, res, next) => {
    try {
      await store.revokeAllUserRefreshTokens(req.auth!.user!.id);
      clearRefreshCookie(res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.get('/auth/me', requireUser, async (req, res) => {
    const u = req.auth!.user!;
    res.json({
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        emailVerifiedAt: u.emailVerifiedAt,
        createdAt: u.createdAt,
      },
    });
  });

  api.patch('/auth/me', requireUser, async (req, res, next) => {
    try {
      const schema = z.object({ name: z.string().min(2).max(100) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const updated = await store.updateUser(req.auth!.user!.id, { name: parsed.data.name });
      res.json({
        user: {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          emailVerified: updated.emailVerified,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/auth/sessions', requireUser, async (req, res, next) => {
    try {
      const sessions = await store.listUserActiveSessions(req.auth!.user!.id);
      res.json({
        items: sessions.map((s) => ({
          id: s.id,
          familyId: s.familyId,
          userAgent: s.userAgent,
          ipAddress: s.ipAddress,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/auth/sessions/:id', requireUser, async (req, res, next) => {
    try {
      const ok = await store.revokeSessionById(req.auth!.user!.id, String(req.params.id));
      if (!ok) {
        res.status(404).json({ error: 'NotFound', message: 'Session not found' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/verify-email', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:verify-email:${getClientIp(req)}`, 20, 60_000))) return;
      const schema = z.object({ token: z.string().min(10) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'Verification token is required' });
        return;
      }
      const consumed = await store.consumeOneTimeToken('email_verify', hashOpaqueToken(parsed.data.token));
      if (!consumed) {
        res.status(400).json({ error: 'InvalidToken', message: 'Verification token is invalid or expired' });
        return;
      }
      const updated = await store.updateUser(consumed.userId, {
        emailVerified: true,
        emailVerifiedAt: new Date().toISOString(),
      });
      res.json({ ok: true, emailVerified: updated.emailVerified });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/resend-verification', requireUser, async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:verify:${req.auth!.user!.id}`, 5, 60_000))) return;
      const raw = generateSecureToken(24);
      await store.createOneTimeToken(
        'email_verify',
        req.auth!.user!.id,
        hashOpaqueToken(raw),
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      );
      res.json({
        ok: true,
        message: 'Verification email queued',
        devVerificationToken: config.isProd ? undefined : raw,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/forgot-password', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:forgot:${getClientIp(req)}`, 10, 60_000))) return;
      const schema = z.object({ email: z.string().email() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'Valid email required' });
        return;
      }
      const user = await store.findUserByEmail(parsed.data.email);
      let devResetToken: string | undefined;
      if (user && user.deletionStatus !== 'deleting' && !store.isUserRevokedOrDeleting(user.id)) {
        const raw = generateSecureToken(24);
        await store.createOneTimeToken(
          'password_reset',
          user.id,
          hashOpaqueToken(raw),
          new Date(Date.now() + 60 * 60 * 1000).toISOString()
        );
        if (!config.isProd) devResetToken = raw;
      }
      res.json({
        ok: true,
        message: 'If an account matches that email, a password reset link has been sent.',
        devResetToken,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/reset-password', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:reset-pw:${getClientIp(req)}`, 20, 60_000))) return;
      const schema = z.object({
        token: z.string().min(10),
        newPassword: registerSchema.shape.password,
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const consumed = await store.consumeOneTimeToken('password_reset', hashOpaqueToken(parsed.data.token));
      if (!consumed) {
        res.status(400).json({ error: 'InvalidToken', message: 'Password reset token is invalid or expired' });
        return;
      }
      const passwordHash = await hashPassword(parsed.data.newPassword);
      await store.updateUser(consumed.userId, { passwordHash });
      await store.revokeAllUserRefreshTokens(consumed.userId);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/auth/change-password', requireUser, async (req, res, next) => {
    try {
      const schema = z.object({
        currentPassword: z.string().min(1),
        newPassword: registerSchema.shape.password,
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const user = req.auth!.user!;
      if (user.passwordHash.startsWith('!')) {
        res.status(400).json({
          error: 'PasswordNotSet',
          message: 'This account uses OAuth sign-in and has no password yet. Use Forgot Password to set one.',
        });
        return;
      }
      if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
        res.status(401).json({ error: 'Unauthorized', message: 'Current password is incorrect' });
        return;
      }
      const passwordHash = await hashPassword(parsed.data.newPassword);
      await store.updateUser(user.id, { passwordHash });
      await store.revokeAllUserRefreshTokens(user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.get('/auth/account/deletion-preflight', requireUser, async (req, res, next) => {
    try {
      const preflight = await accountDeletionService.getPreflight(req.auth!.user!.id);
      res.json(preflight);
    } catch (err) {
      next(err);
    }
  });

  const handleAccountDeleteRequest = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.auth!.user!.id;
      if (!(await applyRateLimit(req, res, `auth:delete-account:${userId}:${getClientIp(req)}`, 10, 60_000))) {
        return;
      }
      if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req)) {
        res.status(403).json({ error: 'Forbidden', message: 'CSRF origin verification failed' });
        return;
      }

      const deleteAccountSchema = z.object({
        password: z.string().min(1, 'Current password is required').max(128),
        confirmationText: z.string().trim().min(1, 'Confirmation text is required').max(32),
      });
      const parsed = deleteAccountSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'ValidationError',
          message: 'Current password and confirmation text "DELETE" are required',
          details: parsed.error.flatten(),
        });
        return;
      }

      const result = await accountDeletionService.deleteAccount({
        userId,
        password: parsed.data.password,
        confirmationText: parsed.data.confirmationText,
        correlationId: req.correlationId,
      });

      clearRefreshCookie(res);
      res.json({
        ...result,
        message: 'Your account and associated personal data have been permanently deleted.',
      });
    } catch (err) {
      next(err);
    }
  };

  api.delete('/auth/account', requireUser, handleAccountDeleteRequest);
  api.post('/auth/account/delete', requireUser, handleAccountDeleteRequest);

  // ---------------- OAUTH (GOOGLE & GITHUB) ----------------

  api.get('/auth/oauth/providers', (_req, res) => {
    res.json({ providers: oauthService.getProviderAvailability() });
  });

  api.get('/auth/oauth/:provider/url', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:oauth-url:${getClientIp(req)}`, 30, 60_000))) return;
      const provider = parseOAuthProvider(req.params.provider);
      if (!provider) {
        res.status(400).json({ error: 'ValidationError', message: 'Unsupported OAuth provider' });
        return;
      }
      const queryOrigin = typeof req.query.origin === 'string' ? req.query.origin : undefined;
      const clientOrigin = queryOrigin || req.get('origin') || undefined;
      const result = oauthService.createAuthorizationUrl({ provider, clientOrigin });
      res.json({
        url: result.url,
        provider: result.provider,
        redirectUri: result.redirectUri,
      });
    } catch (err) {
      next(err);
    }
  });

  api.get(['/auth/oauth/:provider/callback', '/auth/oauth/:provider/callback/'], async (req, res) => {
    const provider = parseOAuthProvider(req.params.provider);
    if (!provider) {
      res.status(400).json({ error: 'ValidationError', message: 'Unsupported OAuth provider' });
      return;
    }

    if (!(await applyRateLimit(req, res, `auth:oauth-cb:${getClientIp(req)}`, 30, 60_000))) {
      return;
    }

    try {
      const result = await oauthService.completeCallback({
        provider,
        code: typeof req.query.code === 'string' ? req.query.code : undefined,
        state: typeof req.query.state === 'string' ? req.query.state : undefined,
        providerError: typeof req.query.error === 'string' ? req.query.error : undefined,
        providerErrorDescription:
          typeof req.query.error_description === 'string' ? req.query.error_description : undefined,
        userAgent: req.get('user-agent') || 'unknown',
        ipAddress: getClientIp(req),
        correlationId: req.correlationId!,
      });

      setRefreshCookie(res, result.refreshToken);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).type('text/html').send(
        renderOAuthCallbackHtml({
          ok: true,
          provider,
          exchangeCode: result.exchangeCode,
        })
      );
    } catch (err) {
      const status = err instanceof OAuthError ? err.statusCode : 500;
      const safeMessage =
        err instanceof OAuthError
          ? err.message
          : 'Authentication could not be completed. Please try again.';
      logger.warn(
        {
          provider,
          statusCode: status,
          error: err instanceof Error ? err.message : 'OAuth error',
          correlationId: req.correlationId,
        },
        'OAuth callback failed'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).type('text/html').send(
        renderOAuthCallbackHtml({
          ok: false,
          provider,
          error: safeMessage,
        })
      );
    }
  });

  api.post('/auth/oauth/exchange', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `auth:oauth-exch:${getClientIp(req)}`, 30, 60_000))) return;
      const schema = z.object({
        exchangeCode: z.string().min(10).max(128),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'Valid OAuth exchange code is required' });
        return;
      }

      const result = await oauthService.consumeExchangeCode(parsed.data.exchangeCode);
      setRefreshCookie(res, result.refreshToken);

      res.json({
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        defaultWorkspace: result.defaultWorkspace,
        workspaces: result.workspaces,
        isNewUser: result.isNewUser,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- WORKSPACES & MEMBERS ----------------

  api.get('/workspaces', requireUser, async (req, res, next) => {
    try {
      const workspaces = await store.listWorkspacesForUser(req.auth!.user!.id);
      res.json({ items: workspaces });
    } catch (err) {
      next(err);
    }
  });

  api.post('/workspaces', requireUser, async (req, res, next) => {
    try {
      const parsed = createWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const baseSlug =
        parsed.data.slug ||
        parsed.data.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') ||
        'ws';
      const slug = parsed.data.slug ? baseSlug : `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
      const { workspace, membership } = await store.createWorkspaceWithOwner({
        name: parsed.data.name,
        slug,
        ownerId: req.auth!.user!.id,
      });
      await store.appendAuditLog({
        workspaceId: workspace.id,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'workspace.created',
        resourceType: 'workspace',
        resourceId: workspace.id,
        correlationId: req.correlationId!,
        metadata: { name: workspace.name, slug: workspace.slug },
      });
      res.status(201).json({ workspace: { ...workspace, role: membership.role } });
    } catch (err) {
      next(err);
    }
  });

  api.get('/workspaces/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer', String(req.params.id));
      if (!access) return;
      const ws = await store.getWorkspaceById(access.workspaceId);
      const usage = await store.getWorkspaceUsageThisMonth(access.workspaceId);
      res.json({ workspace: ws, role: access.role, usage });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/workspaces/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin', String(req.params.id));
      if (!access) return;
      const schema = z.object({ name: z.string().min(2).max(80) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const updated = await store.updateWorkspace(access.workspaceId, { name: parsed.data.name });
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'workspace.updated',
        resourceType: 'workspace',
        resourceId: access.workspaceId,
        correlationId: req.correlationId!,
        metadata: { name: updated.name },
      });
      res.json({ workspace: updated });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/workspaces/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Owner', String(req.params.id));
      if (!access) return;
      await deliveryEngine.cancelDeliveriesForWorkspaces([access.workspaceId]);
      await store.deleteWorkspace(access.workspaceId);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.get('/workspaces/:id/members', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer', String(req.params.id));
      if (!access) return;
      const [members, invitations] = await Promise.all([
        store.listWorkspaceMembers(access.workspaceId),
        store.listWorkspaceInvitations(access.workspaceId),
      ]);
      res.json({ members, invitations });
    } catch (err) {
      next(err);
    }
  });

  api.post('/workspaces/:id/invitations', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin', String(req.params.id));
      if (!access) return;
      const schema = z.object({
        email: z.string().email(),
        role: z.enum(['Admin', 'Developer', 'Viewer']),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const ws = await store.getWorkspaceById(access.workspaceId);
      const usage = await store.getWorkspaceUsageThisMonth(access.workspaceId);
      if (ws && usage.members >= ws.quotas.maxMembers) {
        res.status(403).json({ error: 'QuotaExceeded', message: 'Workspace member quota reached' });
        return;
      }
      const rawToken = generateSecureToken(24);
      const invitation = await store.createInvitation({
        workspaceId: access.workspaceId,
        email: parsed.data.email,
        role: parsed.data.role,
        invitedByUserId: req.auth!.user!.id,
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'member.invited',
        resourceType: 'invitation',
        resourceId: invitation.id,
        correlationId: req.correlationId!,
        metadata: { email: invitation.email, role: invitation.role },
      });
      res.status(201).json({
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          status: invitation.status,
          expiresAt: invitation.expiresAt,
        },
        inviteToken: config.isProd ? undefined : rawToken,
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/workspaces/invitations/accept', requireUser, async (req, res, next) => {
    try {
      const schema = z.object({ token: z.string().min(10) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'Invitation token required' });
        return;
      }
      const user = req.auth!.user!;
      const result = await store.acceptInvitation(hashOpaqueToken(parsed.data.token), user.id, user.email);
      await store.appendAuditLog({
        workspaceId: result.invitation.workspaceId,
        actorId: user.id,
        actorType: 'user',
        actorLabel: user.email,
        action: 'member.joined',
        resourceType: 'membership',
        resourceId: result.membership.id,
        correlationId: req.correlationId!,
        metadata: { role: result.membership.role },
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  api.patch('/workspaces/:id/members/:userId/role', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin', String(req.params.id));
      if (!access) return;
      const schema = z.object({ role: z.enum(['Admin', 'Developer', 'Viewer']) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const targetMembership = await store.getWorkspaceMembership(access.workspaceId, String(req.params.userId));
      if (!targetMembership) {
        res.status(404).json({ error: 'NotFound', message: 'Member not found' });
        return;
      }
      if (targetMembership.role === 'Owner') {
        res.status(400).json({ error: 'BadRequest', message: 'Use ownership transfer to change Owner role' });
        return;
      }
      const updated = await store.updateMemberRole(
        access.workspaceId,
        String(req.params.userId),
        parsed.data.role
      );
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'member.role_changed',
        resourceType: 'membership',
        resourceId: updated.id,
        correlationId: req.correlationId!,
        metadata: { targetUserId: req.params.userId, newRole: parsed.data.role },
      });
      res.json({ membership: updated });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/workspaces/:id/members/:userId', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin', String(req.params.id));
      if (!access) return;
      const target = await store.getWorkspaceMembership(access.workspaceId, String(req.params.userId));
      if (!target) {
        res.status(404).json({ error: 'NotFound', message: 'Member not found' });
        return;
      }
      if (target.role === 'Owner') {
        res.status(400).json({ error: 'BadRequest', message: 'Cannot remove workspace owner' });
        return;
      }
      await store.removeMember(access.workspaceId, String(req.params.userId));
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'member.removed',
        resourceType: 'membership',
        resourceId: target.id,
        correlationId: req.correlationId!,
        metadata: { targetUserId: req.params.userId },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/workspaces/:id/transfer-ownership', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Owner', String(req.params.id));
      if (!access) return;
      const schema = z.object({ newOwnerUserId: z.string().min(4) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', message: 'newOwnerUserId required' });
        return;
      }
      await store.transferOwnership(access.workspaceId, req.auth!.user!.id, parsed.data.newOwnerUserId);
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'workspace.ownership_transferred',
        resourceType: 'workspace',
        resourceId: access.workspaceId,
        correlationId: req.correlationId!,
        metadata: { newOwnerUserId: parsed.data.newOwnerUserId },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- API KEYS ----------------

  api.get('/api-keys', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const keys = await store.listApiKeys(access.workspaceId);
      res.json({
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
          createdAt: k.createdAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  api.post('/api-keys', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin');
      if (!access) return;
      const parsed = createApiKeySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const generated = generateApiKey();
      const expiresAt = parsed.data.expiresInDays
        ? new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
        : null;
      const apiKey = await store.createApiKey({
        workspaceId: access.workspaceId,
        name: parsed.data.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        scopes: parsed.data.scopes,
        createdByUserId: req.auth!.user!.id,
        expiresAt,
      });
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'api_key.created',
        resourceType: 'api_key',
        resourceId: apiKey.id,
        correlationId: req.correlationId!,
        metadata: { name: apiKey.name, keyPrefix: apiKey.keyPrefix, scopes: apiKey.scopes },
      });
      res.status(201).json({
        apiKey: {
          id: apiKey.id,
          name: apiKey.name,
          keyPrefix: apiKey.keyPrefix,
          scopes: apiKey.scopes,
          expiresAt: apiKey.expiresAt,
          createdAt: apiKey.createdAt,
        },
        rawKey: generated.rawKey,
      });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/api-keys/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin');
      if (!access) return;
      const revoked = await store.revokeApiKey(access.workspaceId, String(req.params.id));
      if (!revoked) {
        res.status(404).json({ error: 'NotFound', message: 'API key not found or already revoked' });
        return;
      }
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'api_key.revoked',
        resourceType: 'api_key',
        resourceId: revoked.id,
        correlationId: req.correlationId!,
        metadata: { keyPrefix: revoked.keyPrefix },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/api-keys/:id/rotate', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin');
      if (!access) return;
      const existing = await store.findApiKeyById(access.workspaceId, String(req.params.id));
      if (!existing) {
        res.status(404).json({ error: 'NotFound', message: 'API key not found' });
        return;
      }
      await store.revokeApiKey(access.workspaceId, existing.id);
      const generated = generateApiKey();
      const nextKey = await store.createApiKey({
        workspaceId: access.workspaceId,
        name: existing.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        scopes: existing.scopes,
        createdByUserId: req.auth!.user!.id,
        expiresAt: existing.expiresAt || null,
      });
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'api_key.rotated',
        resourceType: 'api_key',
        resourceId: nextKey.id,
        correlationId: req.correlationId!,
        metadata: { previousKeyId: existing.id, newPrefix: nextKey.keyPrefix },
      });
      res.json({
        apiKey: {
          id: nextKey.id,
          name: nextKey.name,
          keyPrefix: nextKey.keyPrefix,
          scopes: nextKey.scopes,
          expiresAt: nextKey.expiresAt,
          createdAt: nextKey.createdAt,
        },
        rawKey: generated.rawKey,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- ENDPOINTS ----------------

  api.get('/endpoints', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const endpoints = await store.listEndpoints(access.workspaceId);
      res.json({ items: endpoints.map(sanitizeEndpoint) });
    } catch (err) {
      next(err);
    }
  });

  api.post('/endpoints', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const parsed = createEndpointSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }

      const ws = await store.getWorkspaceById(access.workspaceId);
      const currentCount = await store.countEndpoints(access.workspaceId);
      if (ws && currentCount >= ws.quotas.maxEndpoints) {
        res.status(403).json({ error: 'QuotaExceeded', message: 'Maximum endpoint quota reached' });
        return;
      }

      let targetUrl = parsed.data.url || '';
      let testReceiverToken: string | null = null;
      if (parsed.data.isBuiltInTestReceiver) {
        testReceiverToken = `tr_${crypto.randomBytes(8).toString('hex')}`;
        targetUrl = `${config.appUrl.replace(/\/$/, '')}/api/v1/test-receiver/${testReceiverToken}`;
      } else {
        if (!targetUrl) {
          res.status(400).json({ error: 'ValidationError', message: 'Endpoint URL is required' });
          return;
        }
        validateWebhookUrlStatic(targetUrl);
      }

      const rawSigningSecret = generateSigningSecret();
      const encryptedSecret = encryptSigningSecret(rawSigningSecret);

      const endpoint = await store.createEndpoint({
        workspaceId: access.workspaceId,
        url: targetUrl,
        description: parsed.data.description,
        status: 'enabled',
        subscribedEventTypes: parsed.data.subscribedEventTypes,
        metadata: parsed.data.metadata,
        rateLimitPerMinute: parsed.data.rateLimitPerMinute,
        timeoutMs: parsed.data.timeoutMs,
        maxConcurrency: parsed.data.maxConcurrency,
        encryptedSecret,
        previousEncryptedSecret: null,
        secretRotatedAt: null,
        isBuiltInTestReceiver: parsed.data.isBuiltInTestReceiver,
        testReceiverToken,
        lastSuccessfulDeliveryAt: null,
        lastFailedDeliveryAt: null,
      });

      if (testReceiverToken) {
        await store.upsertTestReceiverConfig({
          token: testReceiverToken,
          workspaceId: access.workspaceId,
          endpointId: endpoint.id,
          responseStatus: 200,
          delayMs: 25,
          responseBody: JSON.stringify({ received: true, source: 'hookrelay-test-receiver' }),
        });
      }

      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'endpoint.created',
        resourceType: 'endpoint',
        resourceId: endpoint.id,
        correlationId: req.correlationId!,
        metadata: {
          url: endpoint.url,
          subscribedEventTypes: endpoint.subscribedEventTypes,
          isBuiltInTestReceiver: endpoint.isBuiltInTestReceiver,
        },
      });

      res.status(201).json({
        endpoint: sanitizeEndpoint(endpoint),
        signingSecret: rawSigningSecret,
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/endpoints/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const endpoint = await store.findEndpointById(access.workspaceId, String(req.params.id));
      if (!endpoint) {
        res.status(404).json({ error: 'NotFound', message: 'Endpoint not found' });
        return;
      }
      const deliveries = await store.listDeliveries({
        workspaceId: access.workspaceId,
        endpointId: endpoint.id,
        limit: 50,
      });
      res.json({ endpoint: sanitizeEndpoint(endpoint), deliveries: deliveries.items });
    } catch (err) {
      next(err);
    }
  });

  api.patch('/endpoints/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const parsed = updateEndpointSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const existing = await store.findEndpointById(access.workspaceId, String(req.params.id));
      if (!existing) {
        res.status(404).json({ error: 'NotFound', message: 'Endpoint not found' });
        return;
      }
      if (parsed.data.url && !existing.isBuiltInTestReceiver) {
        validateWebhookUrlStatic(parsed.data.url);
      }
      const updated = await store.updateEndpoint(access.workspaceId, existing.id, parsed.data);
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'endpoint.updated',
        resourceType: 'endpoint',
        resourceId: updated.id,
        correlationId: req.correlationId!,
        metadata: { updatedFields: Object.keys(parsed.data) },
      });
      res.json({ endpoint: sanitizeEndpoint(updated) });
    } catch (err) {
      next(err);
    }
  });

  api.delete('/endpoints/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin');
      if (!access) return;
      await store.deleteEndpoint(access.workspaceId, String(req.params.id));
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'endpoint.deleted',
        resourceType: 'endpoint',
        resourceId: String(req.params.id),
        correlationId: req.correlationId!,
        metadata: {},
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  api.post('/endpoints/:id/rotate-secret', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Admin');
      if (!access) return;
      const existing = await store.findEndpointById(access.workspaceId, String(req.params.id));
      if (!existing) {
        res.status(404).json({ error: 'NotFound', message: 'Endpoint not found' });
        return;
      }
      const newSecret = generateSigningSecret();
      const newEncrypted = encryptSigningSecret(newSecret, config.signingKeyVersion);
      const updated = await store.updateEndpoint(access.workspaceId, existing.id, {
        previousEncryptedSecret: existing.encryptedSecret,
        encryptedSecret: newEncrypted,
        secretRotatedAt: new Date().toISOString(),
      });
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'endpoint.secret_rotated',
        resourceType: 'endpoint',
        resourceId: existing.id,
        correlationId: req.correlationId!,
        metadata: { keyVersion: newEncrypted.keyVersion },
      });
      res.json({ endpoint: sanitizeEndpoint(updated), signingSecret: newSecret });
    } catch (err) {
      next(err);
    }
  });

  api.post('/endpoints/:id/test', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const endpoint = await store.findEndpointById(access.workspaceId, String(req.params.id));
      if (!endpoint) {
        res.status(404).json({ error: 'NotFound', message: 'Endpoint not found' });
        return;
      }
      if (endpoint.status !== 'enabled') {
        res.status(400).json({
          error: 'InvalidState',
          message: 'Endpoint must be enabled before sending a test webhook',
        });
        return;
      }
      const sampleType = endpoint.subscribedEventTypes.find((t) => t !== '*' && !t.endsWith('.*')) || 'hookrelay.test.ping';
      const testData = {
        ping: true,
        endpointId: endpoint.id,
        triggeredBy: req.auth!.user!.email,
        sentAt: new Date().toISOString(),
      };
      const ingested = await store.ingestEventAtomic({
        workspaceId: access.workspaceId,
        type: sampleType,
        data: testData,
        metadata: { source: 'endpoint_test_button', targetEndpointId: endpoint.id },
        payloadSizeBytes: Buffer.byteLength(JSON.stringify(testData), 'utf8'),
        maxAttempts: config.maxAttempts,
      });
      deliveryEngine.triggerOutboxSoon();
      res.status(201).json({
        event: ingested.event,
        scheduledDeliveries: ingested.deliveries.length,
        deliveries: ingested.deliveries,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- EVENTS INGESTION & EXPLORER ----------------

  api.post('/events', authenticateEventIngestor, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;

      const rateKey =
        req.auth?.kind === 'api_key'
          ? `ingest:key:${req.auth.apiKey!.id}`
          : `ingest:ws:${access.workspaceId}`;
      if (!(await applyRateLimit(req, res, rateKey, 600, 60_000))) return;

      const parsed = ingestEventSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }

      const rawJson = JSON.stringify(parsed.data.data);
      const payloadSizeBytes = Buffer.byteLength(rawJson, 'utf8');
      const ws = await store.getWorkspaceById(access.workspaceId);
      if (ws) {
        if (payloadSizeBytes > ws.quotas.maxPayloadBytes) {
          res.status(413).json({
            error: 'PayloadTooLarge',
            message: `Payload size ${payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`,
          });
          return;
        }
        const usage = await store.getWorkspaceUsageThisMonth(access.workspaceId);
        if (usage.eventsThisMonth >= ws.quotas.maxEventsPerMonth) {
          res.status(429).json({ error: 'QuotaExceeded', message: 'Monthly workspace event quota exceeded' });
          return;
        }
      }

      const idempotencyKey = req.get('idempotency-key')?.trim() || null;
      const result = await store.ingestEventAtomic({
        workspaceId: access.workspaceId,
        type: parsed.data.type,
        data: parsed.data.data,
        metadata: parsed.data.metadata || {},
        idempotencyKey,
        payloadSizeBytes,
        maxAttempts: config.maxAttempts,
      });

      if (!result.deduplicated && result.outboxCount > 0) {
        deliveryEngine.triggerOutboxSoon();
      }

      res.status(result.deduplicated ? 200 : 201).json({
        eventId: result.event.id,
        deduplicated: result.deduplicated,
        event: result.event,
        scheduling: {
          matchedEndpoints: result.deliveries.length,
          deliveries: result.deliveries.map((d) => ({
            id: d.id,
            endpointId: d.endpointId,
            status: d.status,
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/events', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const result = await store.listEvents({
        workspaceId: access.workspaceId,
        type: typeof req.query.type === 'string' ? req.query.type : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        cursor: parseOptionalIsoParam(req.query.cursor, 'cursor'),
        limit: parsePositiveLimitParam(req.query.limit, 25, 100),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  api.get('/events/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const event = await store.findEventById(access.workspaceId, String(req.params.id));
      if (!event) {
        res.status(404).json({ error: 'NotFound', message: 'Event not found' });
        return;
      }
      const deliveries = await store.listDeliveries({
        workspaceId: access.workspaceId,
        eventId: event.id,
        limit: 100,
      });
      res.json({ event, deliveries: deliveries.items });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- DELIVERIES, ATTEMPTS & DLQ ----------------

  api.get('/deliveries', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const result = await store.listDeliveries({
        workspaceId: access.workspaceId,
        endpointId: typeof req.query.endpointId === 'string' ? req.query.endpointId : undefined,
        eventId: typeof req.query.eventId === 'string' ? req.query.eventId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        cursor: parseOptionalIsoParam(req.query.cursor, 'cursor'),
        limit: parsePositiveLimitParam(req.query.limit, 25, 200),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  api.get('/deliveries/:id', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery) {
        res.status(404).json({ error: 'NotFound', message: 'Delivery not found' });
        return;
      }
      const [attempts, event, endpoint] = await Promise.all([
        store.listDeliveryAttempts(access.workspaceId, delivery.id),
        store.findEventById(access.workspaceId, delivery.eventId),
        store.findEndpointById(access.workspaceId, delivery.endpointId),
      ]);
      res.json({
        delivery,
        attempts,
        event,
        endpoint: endpoint ? sanitizeEndpoint(endpoint) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/deliveries/:id/attempts', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery) {
        res.status(404).json({ error: 'NotFound', message: 'Delivery not found' });
        return;
      }
      const attempts = await store.listDeliveryAttempts(access.workspaceId, delivery.id);
      res.json({ items: attempts });
    } catch (err) {
      next(err);
    }
  });

  api.post('/deliveries/:id/retry', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery) {
        res.status(404).json({ error: 'NotFound', message: 'Delivery not found' });
        return;
      }
      deliveryEngine.cancelLocalScheduled(delivery.id);
      await store.enqueueOutboxForReplay(delivery);
      deliveryEngine.triggerOutboxSoon();
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'delivery.manual_retry',
        resourceType: 'delivery',
        resourceId: delivery.id,
        correlationId: req.correlationId!,
        metadata: { previousStatus: delivery.status },
      });
      res.json({ ok: true, status: 'queued' });
    } catch (err) {
      next(err);
    }
  });

  api.post('/deliveries/:id/replay', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery) {
        res.status(404).json({ error: 'NotFound', message: 'Delivery not found' });
        return;
      }
      deliveryEngine.cancelLocalScheduled(delivery.id);
      await store.updateDelivery(delivery.id, { maxAttempts: delivery.attemptCount + config.maxAttempts });
      await store.enqueueOutboxForReplay(delivery);
      deliveryEngine.triggerOutboxSoon();
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'delivery.replayed',
        resourceType: 'delivery',
        resourceId: delivery.id,
        correlationId: req.correlationId!,
        metadata: { previousStatus: delivery.status },
      });
      res.json({ ok: true, status: 'queued' });
    } catch (err) {
      next(err);
    }
  });

  api.post('/deliveries/:id/cancel', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery) {
        res.status(404).json({ error: 'NotFound', message: 'Delivery not found' });
        return;
      }
      if (delivery.status !== 'queued' && delivery.status !== 'retrying') {
        res.status(400).json({
          error: 'InvalidState',
          message: `Cannot cancel delivery in status "${delivery.status}"`,
        });
        return;
      }
      deliveryEngine.cancelLocalScheduled(delivery.id);
      const updated = await store.updateDelivery(delivery.id, {
        status: 'cancelled',
        completedAt: new Date().toISOString(),
        nextAttemptAt: null,
        lastError: `Cancelled by ${req.auth!.user!.email}`,
      });
      await store.updateEventStatus(access.workspaceId, delivery.eventId);
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'delivery.cancelled',
        resourceType: 'delivery',
        resourceId: delivery.id,
        correlationId: req.correlationId!,
        metadata: {},
      });
      res.json({ delivery: updated });
    } catch (err) {
      next(err);
    }
  });

  api.get('/dlq', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const result = await store.listDeliveries({
        workspaceId: access.workspaceId,
        endpointId: typeof req.query.endpointId === 'string' ? req.query.endpointId : undefined,
        eventId: typeof req.query.eventId === 'string' ? req.query.eventId : undefined,
        status: 'dlq',
        cursor: parseOptionalIsoParam(req.query.cursor, 'cursor'),
        limit: parsePositiveLimitParam(req.query.limit, 50, 200),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  api.post('/dlq/:id/replay', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const delivery = await store.findDeliveryById(access.workspaceId, String(req.params.id));
      if (!delivery || delivery.status !== 'dlq') {
        res.status(404).json({ error: 'NotFound', message: 'DLQ delivery not found' });
        return;
      }
      await store.updateDelivery(delivery.id, { maxAttempts: delivery.attemptCount + config.maxAttempts });
      await store.enqueueOutboxForReplay(delivery);
      deliveryEngine.triggerOutboxSoon();
      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'dlq.replayed',
        resourceType: 'delivery',
        resourceId: delivery.id,
        correlationId: req.correlationId!,
        metadata: { endpointId: delivery.endpointId, eventId: delivery.eventId },
      });
      res.json({ ok: true, deliveryId: delivery.id });
    } catch (err) {
      next(err);
    }
  });

  api.post('/dlq/bulk-replay', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const schema = z.object({
        deliveryIds: z.array(z.string()).max(50).optional(),
        endpointId: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }

      let targets;
      if (parsed.data.deliveryIds && parsed.data.deliveryIds.length > 0) {
        const fetched = await Promise.all(
          parsed.data.deliveryIds.map((id) => store.findDeliveryById(access.workspaceId, id))
        );
        targets = fetched.filter((d): d is NonNullable<typeof d> => Boolean(d && d.status === 'dlq'));
      } else {
        const list = await store.listDeliveries({
          workspaceId: access.workspaceId,
          endpointId: parsed.data.endpointId,
          status: 'dlq',
          limit: 50,
        });
        targets = list.items;
      }

      for (const del of targets) {
        await store.updateDelivery(del.id, { maxAttempts: del.attemptCount + config.maxAttempts });
        await store.enqueueOutboxForReplay(del);
      }
      if (targets.length > 0) deliveryEngine.triggerOutboxSoon();

      await store.appendAuditLog({
        workspaceId: access.workspaceId,
        actorId: req.auth!.user!.id,
        actorType: 'user',
        actorLabel: req.auth!.user!.email,
        action: 'dlq.bulk_replayed',
        resourceType: 'dlq',
        resourceId: access.workspaceId,
        correlationId: req.correlationId!,
        metadata: { count: targets.length, endpointId: parsed.data.endpointId || null },
      });

      res.json({ ok: true, replayedCount: targets.length });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- ANALYTICS & AUDIT LOGS ----------------

  api.get('/analytics/overview', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const data = await store.getWorkspaceAnalytics({
        workspaceId: access.workspaceId,
        fromIso: parseOptionalIsoParam(req.query.from, 'from'),
        toIso: parseOptionalIsoParam(req.query.to, 'to'),
        endpointId: typeof req.query.endpointId === 'string' ? req.query.endpointId : undefined,
        eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  api.get('/analytics/events', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const data = await store.getWorkspaceAnalytics({
        workspaceId: access.workspaceId,
        fromIso: parseOptionalIsoParam(req.query.from, 'from'),
        toIso: parseOptionalIsoParam(req.query.to, 'to'),
        eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      });
      res.json({ totalEvents: data.overview.totalEvents, series: data.series });
    } catch (err) {
      next(err);
    }
  });

  api.get('/analytics/deliveries', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const data = await store.getWorkspaceAnalytics({
        workspaceId: access.workspaceId,
        fromIso: parseOptionalIsoParam(req.query.from, 'from'),
        toIso: parseOptionalIsoParam(req.query.to, 'to'),
        endpointId: typeof req.query.endpointId === 'string' ? req.query.endpointId : undefined,
      });
      res.json({
        overview: data.overview,
        series: data.series,
        endpointHealth: data.endpointHealth,
      });
    } catch (err) {
      next(err);
    }
  });

  api.get('/audit-logs', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const logs = await store.listAuditLogs({
        workspaceId: access.workspaceId,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        cursor: parseOptionalIsoParam(req.query.cursor, 'cursor'),
        limit: parsePositiveLimitParam(req.query.limit, 40, 100),
      });
      res.json(logs);
    } catch (err) {
      next(err);
    }
  });

  // ---------------- BUILT-IN TEST RECEIVER ----------------

  api.get('/test-receiver/captures', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Viewer');
      if (!access) return;
      const token = typeof req.query.token === 'string' ? req.query.token : undefined;
      const captures = await store.listTestReceiverCaptures(access.workspaceId, token);
      const endpoints = await store.listEndpoints(access.workspaceId);
      const receiverEndpoints = endpoints.filter((e) => e.isBuiltInTestReceiver && e.testReceiverToken);
      const configs = await Promise.all(
        receiverEndpoints.map((e) => store.getTestReceiverConfig(e.testReceiverToken!))
      );
      res.json({
        captures,
        receivers: receiverEndpoints.map((e, i) => ({
          endpointId: e.id,
          url: e.url,
          token: e.testReceiverToken,
          config: configs[i],
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  api.put('/test-receiver/config', requireUser, async (req, res, next) => {
    try {
      const access = await resolveWorkspaceAccess(req, res, 'Developer');
      if (!access) return;
      const schema = z.object({
        token: z.string().min(4),
        responseStatus: z.number().int().min(200).max(599),
        delayMs: z.number().int().min(0).max(10000).default(25),
        responseBody: z.string().max(4096).default('{"ok":true}'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
        return;
      }
      const existing = await store.getTestReceiverConfig(parsed.data.token);
      if (!existing || existing.workspaceId !== access.workspaceId) {
        res.status(404).json({ error: 'NotFound', message: 'Test receiver not found in workspace' });
        return;
      }
      const updated = await store.upsertTestReceiverConfig({
        ...existing,
        responseStatus: parsed.data.responseStatus,
        delayMs: parsed.data.delayMs,
        responseBody: parsed.data.responseBody,
      });
      res.json({ config: updated });
    } catch (err) {
      next(err);
    }
  });

  api.post('/test-receiver/:token', async (req, res, next) => {
    try {
      const token = String(req.params.token);
      const receiverCfg = await store.getTestReceiverConfig(token);
      if (!receiverCfg) {
        res.status(404).json({ error: 'NotFound', message: 'Test receiver not found' });
        return;
      }
      const endpoint = await store.findEndpointById(receiverCfg.workspaceId, receiverCfg.endpointId);
      if (!endpoint) {
        res.status(404).json({ error: 'NotFound', message: 'Receiver endpoint not found' });
        return;
      }

      if (receiverCfg.delayMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(receiverCfg.delayMs, 5000)));
      }

      const rawBody =
        (req as Request & { rawBody?: string }).rawBody ??
        (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
      const eventId = req.get('x-hookrelay-event-id') || '';
      const eventType = req.get('x-hookrelay-event-type') || '';
      const tsHeader = req.get('x-hookrelay-timestamp') || '';
      const sigHeader = req.get('x-hookrelay-signature') || '';

      const primary = decryptSigningSecret(endpoint.encryptedSecret);
      const previous = endpoint.previousEncryptedSecret
        ? decryptSigningSecret(endpoint.previousEncryptedSecret)
        : null;
      const secrets = [primary, ...(previous ? [previous] : [])];
      const verification = verifyWebhookSignature({
        rawBody,
        eventId,
        eventType,
        timestampHeader: tsHeader,
        signatureHeader: sigHeader,
        secrets,
      });

      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (k === 'authorization' || k === 'cookie' || k === 'x-api-key') continue;
        if (typeof v === 'string') safeHeaders[k] = v.slice(0, 512);
      }

      await store.addTestReceiverCapture({
        token,
        workspaceId: receiverCfg.workspaceId,
        endpointId: endpoint.id,
        headers: safeHeaders,
        body: rawBody.slice(0, 8192),
        signatureValid: verification.valid,
        signatureError: verification.reason || null,
        simulatedStatus: receiverCfg.responseStatus,
        receivedAt: new Date().toISOString(),
      });

      res.status(receiverCfg.responseStatus).type('application/json').send(receiverCfg.responseBody);
    } catch (err) {
      next(err);
    }
  });

  // ---------------- ZIP ARCHIVE EXPORT ----------------

  api.get('/system/export-zip', async (req, res, next) => {
    try {
      if (!(await applyRateLimit(req, res, `sys:export:${getClientIp(req)}`, 10, 60_000))) return;
      if (config.isProd) {
        await new Promise<void>((resolve, reject) => {
          requireUser(req, res, (err?: unknown) => {
            if (err) reject(err);
            else resolve();
          });
        });
        if (res.headersSent) return;
      }

      const zip = new JSZip();
      const rootDir = process.cwd();
      const allowedRootDirs = new Set(['apps', 'packages', 'infrastructure', 'scripts', 'tests', 'docs']);
      const allowedRootFiles = new Set([
        'package.json',
        'tsconfig.json',
        'tsconfig.base.json',
        'docker-compose.yml',
        '.env.example',
        '.gitignore',
        'README.md',
        'metadata.json',
      ]);
      const excludedDirs = new Set(['node_modules', '.git', 'dist', '.nuxt', '.output', 'coverage', 'tmp']);
      const isBlockedFile = (name: string) => {
        if (name === '.env.example' || name === '.gitignore') return false;
        if (name.startsWith('.env') || name.startsWith('.hookrelay')) return true;
        return (
          name.endsWith('.zip') ||
          name.endsWith('.tar.gz') ||
          name.endsWith('.tgz') ||
          name.endsWith('.log') ||
          name.endsWith('.pem') ||
          name.endsWith('.key') ||
          name.endsWith('.p12') ||
          name.endsWith('.pfx') ||
          name.endsWith('.crt') ||
          name.endsWith('.db') ||
          name.endsWith('.sqlite')
        );
      };

      const walk = (dir: string, relBase: string) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          if (excludedDirs.has(entry.name) || isBlockedFile(entry.name)) continue;
          const full = path.join(dir, entry.name);
          const rel = `${relBase}/${entry.name}`;
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (entry.isFile()) {
            zip.file(rel, fs.readFileSync(full));
          }
        }
      };

      for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory() && allowedRootDirs.has(entry.name)) {
          walk(path.join(rootDir, entry.name), `hookrelay-bundle/${entry.name}`);
        } else if (entry.isFile() && allowedRootFiles.has(entry.name) && !isBlockedFile(entry.name)) {
          zip.file(`hookrelay-bundle/${entry.name}`, fs.readFileSync(path.join(rootDir, entry.name)));
        }
      }

      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="hookrelay-platform.zip"');
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/v1', api);

  // Error handler (no stack trace leaks in production)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof QueryValidationError) {
      res.status(400).json({
        error: 'ValidationError',
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(400).json({
        error: 'SsrfBlockedError',
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof PendingRegistrationExistsError) {
      res.status(409).json({
        error: 'PendingVerificationExists',
        message: err.message,
        email: err.email,
        expiresAt: err.expiresAt,
        resendAvailableAt: err.resendAvailableAt,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof OtpVerificationError) {
      if (err.retryAfterSeconds !== undefined) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        remainingAttempts: err.remainingAttempts,
        retryAfterSeconds: err.retryAfterSeconds,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof AccountDeletionValidationError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof InvalidReauthenticationError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof OwnershipTransferRequiredError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        blockingWorkspaces: err.blockingWorkspaces,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof OAuthError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof AccountDeletionNotFoundError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({
        error: 'ConflictError',
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({
        error: 'NotFoundError',
        message: err.message,
        correlationId: req.correlationId,
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    logger.error({ err: message, correlationId: req.correlationId }, 'Unhandled API error');
    res.status(500).json({
      error: 'InternalServerError',
      message: config.isProd ? 'An unexpected error occurred' : message,
      correlationId: req.correlationId,
    });
  });

  return app;
}
