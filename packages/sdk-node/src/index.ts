import crypto from 'node:crypto';

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
  }
}

export class ZenvoketApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly correlationId?: string;
  readonly retryAfterSeconds?: number;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    correlationId?: string;
    retryAfterSeconds?: number;
  }) {
    super(params.message);
    this.name = 'ZenvoketApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.correlationId = params.correlationId;
    this.retryAfterSeconds = params.retryAfterSeconds;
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

export interface SdkHttpResponse {
  ok: boolean;
  status: number;
  headers: {
    get(name: string): string | null;
  };
  text(): Promise<string>;
}

export type SdkFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<SdkHttpResponse>;

export interface ZenvoketClientOptions {
  /** Workspace API key with events:write or * scope (e.g. hr_live_...). */
  apiKey: string;
  /** Base URL of the Zenvoket API server (defaults to http://127.0.0.1:3000). */
  baseUrl?: string;
  /** Optional explicit workspace ID check (X-Workspace-Id). Must match the API key workspace if supplied. */
  workspaceId?: string;
  /** Default request timeout in milliseconds (defaults to 10000). */
  timeoutMs?: number;
  /** Custom fetch implementation for runtimes or unit tests. */
  fetch?: SdkFetch;
}

export interface IngestEventInput<TData = Record<string, unknown>> {
  type: string;
  data: TData;
  metadata?: Record<string, unknown>;
  /** Optional Idempotency-Key header for safe retries on POST /api/v1/events. */
  idempotencyKey?: string;
}

export interface IngestEventOptions {
  idempotencyKey?: string;
  timeoutMs?: number;
}

export interface IngestedEventSummary<TData = Record<string, unknown>> {
  id: string;
  workspaceId: string;
  type: string;
  payload: TData;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  status: string;
  matchedEndpoints: number;
  deliveredEndpoints?: number;
  failedEndpoints?: number;
  createdAt: string;
}

export interface IngestedDeliverySummary {
  id: string;
  endpointId: string;
  status: string;
}

export interface IngestEventResponse<TData = Record<string, unknown>> {
  eventId: string;
  event: IngestedEventSummary<TData>;
  deduplicated: boolean;
  matchedEndpoints: number;
  deliveries: IngestedDeliverySummary[];
  /** Actual HTTP status code returned by the API (201 Created for new events, 200 OK for idempotent replays). */
  statusCode: number;
  correlationId?: string;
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
  const eventId = getHeader(options.headers, 'x-zenvoket-event-id');
  const eventType = getHeader(options.headers, 'x-zenvoket-event-type');
  const tsHeader = getHeader(options.headers, 'x-zenvoket-timestamp');
  const sigHeader = getHeader(options.headers, 'x-zenvoket-signature');

  if (!eventId || !eventType || !tsHeader || !sigHeader) {
    throw new WebhookVerificationError('Missing required X-zenvoket webhook signature headers');
  }

  const ts = Number(tsHeader);
  if (!Number.isFinite(ts) || ts <= 0) {
    throw new WebhookVerificationError('Invalid X-Zenvoket-Timestamp header');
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

function normalizeBaseUrl(raw?: string): string {
  const value = (raw || 'http://127.0.0.1:3000').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ZenvoketApiError({
      status: 0,
      code: 'InvalidConfiguration',
      message: `Invalid Zenvoket baseUrl: ${value}`,
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ZenvoketApiError({
      status: 0,
      code: 'InvalidConfiguration',
      message: 'Zenvoket baseUrl must use http or https protocol',
    });
  }
  return value;
}

export class ZenvoketClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly workspaceId?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: SdkFetch;

  readonly events: {
    ingest: <TData = Record<string, unknown>>(
      input: IngestEventInput<TData>,
      options?: IngestEventOptions
    ) => Promise<IngestEventResponse<TData>>;
  };

  readonly webhooks: {
    verifySignature: (options: VerifyOptions) => void;
    constructEvent: <T = Record<string, unknown>>(options: VerifyOptions) => WebhookEvent<T>;
  };

  constructor(options: ZenvoketClientOptions) {
    const apiKey = options.apiKey?.trim();
    if (!apiKey) {
      throw new ZenvoketApiError({
        status: 0,
        code: 'InvalidConfiguration',
        message: 'ZenvoketClient requires a non-empty apiKey',
      });
    }

    const resolvedFetch = options.fetch ?? (globalThis.fetch as unknown as SdkFetch | undefined);
    if (typeof resolvedFetch !== 'function') {
      throw new ZenvoketApiError({
        status: 0,
        code: 'InvalidConfiguration',
        message: 'No fetch implementation available. Pass options.fetch or use Node.js 18+.',
      });
    }

    this.apiKey = apiKey;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.workspaceId = options.workspaceId?.trim() || undefined;
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? Math.round(options.timeoutMs)
        : 10_000;
    this.fetchImpl = resolvedFetch;

    this.events = {
      ingest: async <TData = Record<string, unknown>>(
        input: IngestEventInput<TData>,
        requestOptions?: IngestEventOptions
      ): Promise<IngestEventResponse<TData>> => {
        if (!input?.type?.trim()) {
          throw new ZenvoketApiError({
            status: 400,
            code: 'ValidationError',
            message: 'Event type is required (e.g. "order.created")',
          });
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'X-Requested-With': 'Zenvoket',
        };
        if (this.workspaceId) {
          headers['X-Workspace-Id'] = this.workspaceId;
        }
        const idempotencyKey = (input.idempotencyKey || requestOptions?.idempotencyKey || '').trim();
        if (idempotencyKey) {
          headers['Idempotency-Key'] = idempotencyKey;
        }

        const timeoutMs =
          typeof requestOptions?.timeoutMs === 'number' &&
          Number.isFinite(requestOptions.timeoutMs) &&
          requestOptions.timeoutMs > 0
            ? Math.round(requestOptions.timeoutMs)
            : this.timeoutMs;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await this.fetchImpl(`${this.baseUrl}/api/v1/events`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              type: input.type.trim(),
              data: input.data ?? {},
              ...(input.metadata ? { metadata: input.metadata } : {}),
            }),
            signal: controller.signal,
          });

          const rawText = await response.text();
          let parsed: Record<string, unknown> | null = null;
          if (rawText) {
            try {
              parsed = JSON.parse(rawText) as Record<string, unknown>;
            } catch {
              parsed = null;
            }
          }

          const headerCorrelationId =
            response.headers.get('x-correlation-id') ||
            response.headers.get('x-request-id') ||
            undefined;
          const bodyCorrelationId =
            typeof parsed?.correlationId === 'string' ? parsed.correlationId : undefined;
          const correlationId = bodyCorrelationId || headerCorrelationId;

          if (!response.ok) {
            const retryAfterRaw = response.headers.get('retry-after');
            const retryAfterHeader = retryAfterRaw ? Number(retryAfterRaw) : undefined;
            const retryAfterBody =
              typeof parsed?.retryAfterSeconds === 'number' ? parsed.retryAfterSeconds : undefined;
            throw new ZenvoketApiError({
              status: response.status,
              code: typeof parsed?.error === 'string' ? parsed.error : `Http${response.status}`,
              message:
                typeof parsed?.message === 'string'
                  ? parsed.message
                  : `Zenvoket API returned HTTP ${response.status}`,
              details: parsed?.details,
              correlationId,
              retryAfterSeconds:
                typeof retryAfterBody === 'number'
                  ? retryAfterBody
                  : Number.isFinite(retryAfterHeader)
                    ? retryAfterHeader
                    : undefined,
            });
          }

          if (!parsed || typeof parsed !== 'object' || !parsed.event) {
            throw new ZenvoketApiError({
              status: response.status,
              code: 'InvalidResponse',
              message: 'Unexpected response payload from Zenvoket API',
              correlationId,
            });
          }

          const eventObj = parsed.event as IngestedEventSummary<TData>;
          const schedulingObj =
            parsed.scheduling && typeof parsed.scheduling === 'object'
              ? (parsed.scheduling as Record<string, unknown>)
              : null;
          const matchedEndpoints =
            typeof schedulingObj?.matchedEndpoints === 'number'
              ? schedulingObj.matchedEndpoints
              : typeof parsed.matchedEndpoints === 'number'
                ? parsed.matchedEndpoints
                : typeof eventObj.matchedEndpoints === 'number'
                  ? eventObj.matchedEndpoints
                  : 0;
          const deliveries = Array.isArray(schedulingObj?.deliveries)
            ? (schedulingObj.deliveries as IngestedDeliverySummary[])
            : [];

          return {
            eventId: typeof parsed.eventId === 'string' ? parsed.eventId : eventObj.id,
            event: eventObj,
            deduplicated: Boolean(parsed.deduplicated),
            matchedEndpoints,
            deliveries,
            statusCode: response.status,
            correlationId,
          };
        } catch (err) {
          if (err instanceof ZenvoketApiError) {
            throw err;
          }
          if (err instanceof Error && err.name === 'AbortError') {
            throw new ZenvoketApiError({
              status: 0,
              code: 'RequestTimeout',
              message: `Request to POST /api/v1/events timed out after ${timeoutMs}ms`,
            });
          }
          throw new ZenvoketApiError({
            status: 0,
            code: 'NetworkError',
            message: err instanceof Error ? err.message : 'Failed to connect to Zenvoket API',
          });
        } finally {
          clearTimeout(timer);
        }
      },
    };

    this.webhooks = {
      verifySignature: verifyWebhookSignature,
      constructEvent,
    };
  }
}
