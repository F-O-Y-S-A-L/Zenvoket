import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { Queue, Worker, type Job } from 'bullmq';
import Redis from 'ioredis';
import mongoose, { Schema } from 'mongoose';
import pino from 'pino';
import { loadConfig } from '@hookrelay/config';
import {
  assertSafeDestinationUrl,
  decryptSecret,
  HOOKRELAY_HEADERS,
  signWebhook,
  SsrfValidationError,
  type EncryptedSecret,
} from '@hookrelay/shared';

const cfg = loadConfig();
const logger = pino({ name: 'hookrelay-worker' });

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
]);

function redactHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (val === undefined) continue;
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      safe[key] = '[REDACTED]';
    } else {
      const str = Array.isArray(val) ? val.join(', ') : String(val);
      safe[key] = str.slice(0, 512);
    }
  }
  return safe;
}

const DeliveryModel = mongoose.model(
  'Delivery',
  new Schema(
    {
      id: String,
      workspaceId: String,
      eventId: String,
      endpointId: String,
      status: String,
      attemptCount: Number,
      maxAttempts: Number,
      nextAttemptAt: String,
      lastAttemptAt: String,
      completedAt: String,
      lastHttpStatus: Number,
      lastError: String,
      dlqReason: String,
      dlqEnteredAt: String,
    },
    { strict: false, timestamps: true }
  )
);

const EndpointModel = mongoose.model(
  'Endpoint',
  new Schema(
    {
      id: String,
      workspaceId: String,
      url: String,
      status: String,
      timeoutMs: Number,
      encryptedSecret: Schema.Types.Mixed,
      previousEncryptedSecret: Schema.Types.Mixed,
      lastSuccessfulDeliveryAt: String,
      lastFailedDeliveryAt: String,
    },
    { strict: false, timestamps: true }
  )
);

const WorkspaceModel = mongoose.model(
  'Workspace',
  new Schema({ id: String }, { strict: false, timestamps: true })
);

const EventModel = mongoose.model(
  'Event',
  new Schema(
    { id: String, workspaceId: String, type: String, data: Schema.Types.Mixed, metadata: Schema.Types.Mixed, status: String },
    { strict: false, timestamps: true }
  )
);

const AttemptModel = mongoose.model(
  'DeliveryAttempt',
  new Schema(
    {
      id: String,
      workspaceId: String,
      deliveryId: String,
      eventId: String,
      endpointId: String,
      attemptNumber: Number,
      requestTimestamp: String,
      responseTimestamp: String,
      httpStatus: Number,
      durationMs: Number,
      success: Boolean,
      willRetry: Boolean,
      nextRetryAt: String,
      errorMessage: String,
      responseBodyPreview: String,
      responseHeadersPreview: Schema.Types.Mixed,
    },
    { strict: false, timestamps: true }
  )
);

async function updateAggregateEventStatus(workspaceId: string, eventId: string): Promise<void> {
  const deliveries = (await DeliveryModel.find({ workspaceId, eventId }, { status: 1 }).lean()) as Array<{ status: string }>;
  if (deliveries.length === 0) return;
  const statuses = deliveries.map((d) => d.status);
  let next = 'processing';
  if (statuses.every((s) => s === 'succeeded' || s === 'cancelled')) next = 'delivered';
  else if (statuses.every((s) => s === 'failed' || s === 'dlq')) next = 'failed';
  else if (
    statuses.some((s) => s === 'succeeded') &&
    statuses.some((s) => s === 'failed' || s === 'dlq') &&
    !statuses.some((s) => s === 'queued' || s === 'processing' || s === 'retrying')
  ) {
    next = 'partial_failure';
  }
  await EventModel.updateOne({ id: eventId, workspaceId }, { $set: { status: next } });
}

async function sendPinnedPost(urlStr: string, body: string, headers: Record<string, string>, timeoutMs: number) {
  const { url, pinnedIp, family } = await assertSafeDestinationUrl(urlStr, cfg.allowHttpWebhooks);
  const isHttps = url.protocol === 'https:';
  const transport = isHttps ? https : http;
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const maxResponseBytes = 65536;
  const start = Date.now();

  return new Promise<{
    statusCode: number;
    headersPreview: Record<string, string>;
    bodyPreview: string;
    durationMs: number;
  }>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = transport.request(
      {
        hostname: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: { ...headers, Host: url.host, 'Content-Length': Buffer.byteLength(body, 'utf8').toString() },
        lookup: (_h, _o, cb) => cb(null, pinnedIp, family),
        servername: isHttps ? url.hostname : undefined,
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return finishErr(new SsrfValidationError(`Redirect HTTP ${res.statusCode} blocked by outbound URL policy`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size <= maxResponseBytes) {
            chunks.push(c);
          } else if (size - c.length < maxResponseBytes) {
            chunks.push(c.subarray(0, maxResponseBytes - (size - c.length)));
          }
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode: res.statusCode || 0,
            headersPreview: redactHeaders(res.headers),
            bodyPreview: Buffer.concat(chunks).toString('utf8').slice(0, 4096),
            durationMs: Date.now() - start,
          });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Timeout after ${timeoutMs}ms`)));
    req.on('error', (err) => finishErr(err));
    req.write(body);
    req.end();
  });
}

async function main() {
  await mongoose.connect(cfg.mongodbUri, { dbName: cfg.mongodbDbName });
  const redis = new Redis(cfg.redisUrl, { maxRetriesPerRequest: null });
  const dlqQueue = new Queue('hookrelay-dlq', { connection: redis });

  const worker = new Worker(
    'hookrelay-deliveries',
    async (job: Job<{ deliveryId: string; workspaceId: string }>) => {
      const del = (await DeliveryModel.findOne({ id: job.data.deliveryId }).lean()) as
        | {
            id: string;
            workspaceId: string;
            eventId: string;
            endpointId: string;
            status: string;
            attemptCount: number;
            maxAttempts: number;
          }
        | null;
      if (!del || del.status === 'succeeded' || del.status === 'cancelled' || del.status === 'dlq') return;

      const [event, endpoint, workspace] = await Promise.all([
        EventModel.findOne({ id: del.eventId, workspaceId: del.workspaceId }).lean() as Promise<{
          id: string;
          type: string;
          data: unknown;
          metadata: unknown;
          createdAt?: string | Date;
        } | null>,
        EndpointModel.findOne({ id: del.endpointId, workspaceId: del.workspaceId }).lean() as Promise<{
          id: string;
          url: string;
          status: string;
          timeoutMs: number;
          encryptedSecret: EncryptedSecret;
          previousEncryptedSecret?: EncryptedSecret;
        } | null>,
        WorkspaceModel.findOne({ id: del.workspaceId }, { id: 1 }).lean(),
      ]);

      if (!workspace) {
        return;
      }

      if (!event || !endpoint) {
        const nowIso = new Date().toISOString();
        await DeliveryModel.updateOne(
          { id: del.id },
          { $set: { status: 'dlq', dlqReason: 'Missing event or endpoint reference', dlqEnteredAt: nowIso, completedAt: nowIso } }
        );
        await dlqQueue.add('dlq', { ...job.data, reason: 'Missing event or endpoint reference' });
        return;
      }

      if (endpoint.status !== 'enabled') {
        await DeliveryModel.updateOne(
          { id: del.id },
          { $set: { status: 'cancelled', completedAt: new Date().toISOString(), lastError: 'Endpoint is disabled' } }
        );
        await updateAggregateEventStatus(del.workspaceId, del.eventId);
        return;
      }

      const attemptNumber = (del.attemptCount || 0) + 1;
      const requestTimestamp = new Date().toISOString();
      await DeliveryModel.updateOne(
        { id: del.id },
        { $set: { status: 'processing', attemptCount: attemptNumber, lastAttemptAt: requestTimestamp } }
      );

      const createdAtIso =
        event.createdAt instanceof Date
          ? event.createdAt.toISOString()
          : typeof event.createdAt === 'string'
            ? event.createdAt
            : requestTimestamp;

      const rawBody = JSON.stringify({
        id: event.id,
        type: event.type,
        createdAt: createdAtIso,
        data: event.data,
        metadata: event.metadata ?? {},
      });
      const ts = Math.floor(Date.now() / 1000);
      const primarySecret = decryptSecret(endpoint.encryptedSecret, cfg.signingMasterKey);
      const prevSecret = endpoint.previousEncryptedSecret
        ? decryptSecret(endpoint.previousEncryptedSecret, cfg.signingMasterKey)
        : null;
      const signature = signWebhook({
        secret: primarySecret,
        previousSecret: prevSecret,
        timestamp: ts,
        eventId: event.id,
        eventType: event.type,
        rawBody,
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'HookRelay-Delivery/1.0',
        [HOOKRELAY_HEADERS.EVENT_ID]: event.id,
        [HOOKRELAY_HEADERS.EVENT_TYPE]: event.type,
        [HOOKRELAY_HEADERS.TIMESTAMP]: String(ts),
        [HOOKRELAY_HEADERS.SIGNATURE]: signature,
        [HOOKRELAY_HEADERS.DELIVERY_ID]: del.id,
      };

      const start = Date.now();
      let httpStatus: number | null = null;
      let durationMs = 0;
      let responseBodyPreview: string | null = null;
      let responseHeadersPreview: Record<string, string> | null = null;
      let errorMessage: string | null = null;
      let nonRetryable = false;

      try {
        const res = await sendPinnedPost(endpoint.url, rawBody, headers, endpoint.timeoutMs || cfg.defaultTimeoutMs);
        httpStatus = res.statusCode;
        durationMs = res.durationMs;
        responseBodyPreview = res.bodyPreview;
        responseHeadersPreview = res.headersPreview;
        if (res.statusCode < 200 || res.statusCode >= 300) {
          errorMessage = `Receiver returned HTTP ${res.statusCode}`;
          nonRetryable = res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 408 && res.statusCode !== 429;
        }
      } catch (err) {
        durationMs = Date.now() - start;
        errorMessage = (err as Error).message;
        if (err instanceof SsrfValidationError) {
          nonRetryable = true;
        }
      }

      const stillExists = await WorkspaceModel.findOne({ id: del.workspaceId }, { id: 1 }).lean();
      if (!stillExists) {
        return;
      }

      const responseTimestamp = new Date().toISOString();
      const succeeded = httpStatus !== null && httpStatus >= 200 && httpStatus < 300 && !errorMessage;

      if (succeeded) {
        await AttemptModel.create({
          id: `att_${crypto.randomUUID().slice(0, 16)}`,
          workspaceId: del.workspaceId,
          deliveryId: del.id,
          eventId: del.eventId,
          endpointId: del.endpointId,
          attemptNumber,
          requestTimestamp,
          responseTimestamp,
          httpStatus,
          durationMs,
          success: true,
          willRetry: false,
          nextRetryAt: null,
          errorMessage: null,
          responseBodyPreview,
          responseHeadersPreview,
        });
        await DeliveryModel.updateOne(
          { id: del.id },
          {
            $set: {
              status: 'succeeded',
              attemptCount: attemptNumber,
              lastHttpStatus: httpStatus,
              lastError: null,
              nextAttemptAt: null,
              completedAt: responseTimestamp,
            },
          }
        );
        await EndpointModel.updateOne(
          { id: endpoint.id, workspaceId: del.workspaceId },
          { $set: { lastSuccessfulDeliveryAt: responseTimestamp } }
        );
        await updateAggregateEventStatus(del.workspaceId, del.eventId);
        return;
      }

      const maxAttempts = del.maxAttempts || cfg.maxAttempts;
      const willRetry = !nonRetryable && attemptNumber < maxAttempts;
      const nextRetryAt = willRetry
        ? new Date(Date.now() + Math.min(60_000, 1500 * Math.pow(2, Math.max(0, attemptNumber - 1)))).toISOString()
        : null;

      await AttemptModel.create({
        id: `att_${crypto.randomUUID().slice(0, 16)}`,
        workspaceId: del.workspaceId,
        deliveryId: del.id,
        eventId: del.eventId,
        endpointId: del.endpointId,
        attemptNumber,
        requestTimestamp,
        responseTimestamp,
        httpStatus,
        durationMs,
        success: false,
        willRetry,
        nextRetryAt,
        errorMessage: errorMessage || 'Webhook delivery failed',
        responseBodyPreview,
        responseHeadersPreview,
      });

      await EndpointModel.updateOne(
        { id: endpoint.id, workspaceId: del.workspaceId },
        { $set: { lastFailedDeliveryAt: responseTimestamp } }
      );

      if (!willRetry) {
        const reason = errorMessage || 'Exhausted delivery retries';
        await DeliveryModel.updateOne(
          { id: del.id },
          {
            $set: {
              status: 'dlq',
              attemptCount: attemptNumber,
              lastHttpStatus: httpStatus,
              lastError: reason,
              dlqReason: reason,
              dlqEnteredAt: responseTimestamp,
              completedAt: responseTimestamp,
              nextAttemptAt: null,
            },
          }
        );
        await dlqQueue.add('dlq', { ...job.data, reason });
        await updateAggregateEventStatus(del.workspaceId, del.eventId);
        return;
      }

      await DeliveryModel.updateOne(
        { id: del.id },
        {
          $set: {
            status: 'retrying',
            attemptCount: attemptNumber,
            lastHttpStatus: httpStatus,
            lastError: errorMessage || 'Retry scheduled',
            nextAttemptAt: nextRetryAt,
          },
        }
      );
      throw new Error(errorMessage || 'Retryable webhook delivery failure');
    },
    { connection: redis, concurrency: 25, stalledInterval: 15_000 }
  );

  worker.on('error', (err) => {
    logger.error({ err: err.message }, 'BullMQ worker error');
  });

  const healthServer = http.createServer((_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    const redisReady = redis.status === 'ready';
    const healthy = dbReady && redisReady;
    res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'degraded',
        service: 'hookrelay-worker',
        database: dbReady,
        redis: redisReady,
      })
    );
  });
  healthServer.listen(4001, '0.0.0.0');

  const shutdown = async () => {
    logger.info('Worker shutting down...');
    await worker.close();
    await dlqQueue.close();
    await redis.quit();
    await mongoose.disconnect();
    healthServer.close(() => process.exit(0));
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
