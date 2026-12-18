import type { Response } from 'express';
import { QueryValidationError } from './errors.js';
import type { EndpointDoc, RequestWithContext } from './types.js';

export function sanitizeEndpoint(ep: EndpointDoc) {
  const deliveryMode = ep.deliveryMode || (ep.isBuiltInTestReceiver ? 'test_receiver' : 'production');
  const localAgentOnline =
    deliveryMode === 'local_agent' &&
    Boolean(ep.localAgentLastSeenAt && Date.now() - Date.parse(ep.localAgentLastSeenAt) < 30_000);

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
      rotatedAt: ep.secretRotatedAt || null,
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
    updatedAt: ep.updatedAt,
  };
}

export function setRefreshCookie(res: Response, rawRefreshToken: string, maxAgeSeconds: number): void {
  res.cookie('hr_refresh_token', rawRefreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/api/v1/auth',
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie('hr_refresh_token', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/api/v1/auth',
  });
}

export function verifyCsrfForCookieRequest(
  req: RequestWithContext,
  trustProxy: boolean | number | string
): boolean {
  const xRequestedWith = req.get('x-requested-with');
  if (xRequestedWith === 'Zenvoket') return true;
  const origin = req.get('origin');
  const host = (trustProxy ? req.get('x-forwarded-host') : undefined) || req.get('host');
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export function getClientIp(req: RequestWithContext): string {
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseOptionalIsoParam(value: unknown, fieldName: string): string | undefined {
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

export function parsePositiveLimitParam(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = typeof value === 'string' ? value.trim() : String(value);
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new QueryValidationError(`Query parameter "limit" must be a positive integer between 1 and ${max}`);
  }
  return Math.min(parsed, max);
}
