import crypto from 'node:crypto';

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
  }
}

export interface WebhookEvent<T = Record<string, unknown>> {
  id: string;
  type: string;
  createdAt: string;
  data: T;
  metadata?: Record<string, unknown>;
}

export interface VerifyOptions {
  rawBody: string | Buffer;
  headers: Record<string, string | string[] | undefined>;
  secrets: string[];
  toleranceSeconds?: number;
  nowSeconds?: number;
}

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] || '' : v || '';
    }
  }
  return '';
}

export function verifyWebhookSignature(options: VerifyOptions): void {
  const rawBody = Buffer.isBuffer(options.rawBody) ? options.rawBody.toString('utf8') : options.rawBody;
  const eventId = getHeader(options.headers, 'x-hookrelay-event-id');
  const eventType = getHeader(options.headers, 'x-hookrelay-event-type');
  const tsHeader = getHeader(options.headers, 'x-hookrelay-timestamp');
  const sigHeader = getHeader(options.headers, 'x-hookrelay-signature');

  if (!eventId || !eventType || !tsHeader || !sigHeader) {
    throw new WebhookVerificationError('Missing required HookRelay signature headers');
  }

  const ts = Number(tsHeader);
  if (!Number.isFinite(ts) || ts <= 0) {
    throw new WebhookVerificationError('Invalid X-HookRelay-Timestamp header');
  }

  const tolerance = options.toleranceSeconds ?? 300;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > tolerance) {
    throw new WebhookVerificationError('Webhook timestamp outside tolerance window (replay rejected)');
  }

  const parsedParts: Record<string, string> = {};
  for (const seg of sigHeader.split(',')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      parsedParts[seg.slice(0, idx).trim()] = seg.slice(idx + 1).trim();
    }
  }

  if (Number(parsedParts.t) !== ts) {
    throw new WebhookVerificationError('Signature header timestamp does not match header');
  }

  const candidates = [parsedParts.v1, parsedParts.v1_prev].filter(Boolean);
  if (candidates.length === 0) {
    throw new WebhookVerificationError('No v1 signature present');
  }

  const canonical = `${ts}.${eventId}.${eventType}.${rawBody}`;
  for (const secret of options.secrets) {
    if (!secret) continue;
    const expected = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    for (const candidate of candidates) {
      if (!/^[0-9a-fA-F]+$/.test(candidate) || candidate.length !== expected.length) continue;
      const candBuf = Buffer.from(candidate, 'hex');
      if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, candBuf)) {
        return;
      }
    }
  }

  throw new WebhookVerificationError('Invalid HMAC-SHA256 webhook signature');
}

export function constructEvent<T = Record<string, unknown>>(options: VerifyOptions): WebhookEvent<T> {
  verifyWebhookSignature(options);
  const rawBody = Buffer.isBuffer(options.rawBody) ? options.rawBody.toString('utf8') : options.rawBody;
  try {
    return JSON.parse(rawBody) as WebhookEvent<T>;
  } catch {
    throw new WebhookVerificationError('Webhook body is not valid JSON');
  }
}
