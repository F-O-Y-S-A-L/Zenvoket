import crypto from 'node:crypto';
import http from 'node:http';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import mongoose, { Schema } from 'mongoose';
import pino from 'pino';
import { loadConfig } from '@zenvoket/config';

const cfg = loadConfig();
const logger = pino({ name: 'zenvoket-outbox-dispatcher' });
const instanceId = `outbox_${crypto.randomBytes(4).toString('hex')}`;

const OutboxModel = mongoose.model(
  'OutboxRecord',
  new Schema(
    {
      id: String,
      workspaceId: String,
      eventId: String,
      deliveryId: String,
      payload: Schema.Types.Mixed,
      status: String,
      lockOwner: String,
      lockedAt: String,
      attempts: Number,
      publishedAt: String,
      lastError: String,
    },
    { strict: false, timestamps: true }
  )
);
const DeliveryModel = mongoose.model(
  'Delivery',
  new Schema(
    { id: String, workspaceId: String, eventId: String, endpointId: String, status: String, attemptCount: Number },
    { strict: false, timestamps: true }
  )
);
const WorkspaceModel = mongoose.model('Workspace', new Schema({ id: String }, { strict: false }));

async function main() {
  await mongoose.connect(cfg.mongodbUri, { dbName: cfg.mongodbDbName });
  const redis = new Redis(cfg.redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue('zenvoket-deliveries', {
    connection: redis,
    defaultJobOptions: { attempts: cfg.maxAttempts, backoff: { type: 'exponential', delay: 1500 } },
  });

  let running = true;
  const poll = async () => {
    if (!running) return;
    try {
      const staleBefore = new Date(Date.now() - 30_000).toISOString();
      for (let i = 0; i < 25; i++) {
        const rec = (await OutboxModel.findOneAndUpdate(
          { $or: [{ status: 'pending' }, { status: 'claimed', lockedAt: { $lt: staleBefore } }] },
          { $set: { status: 'claimed', lockOwner: instanceId, lockedAt: new Date().toISOString() }, $inc: { attempts: 1 } },
          { sort: { createdAt: 1 }, new: true }
        ).lean()) as { id: string; workspaceId: string; deliveryId: string; payload: Record<string, unknown> } | null;
        if (!rec) break;
        try {
          const ws = await WorkspaceModel.findOne({ id: rec.workspaceId }, { id: 1 }).lean();
          if (!ws) {
            await OutboxModel.deleteOne({ id: rec.id });
            continue;
          }
          await queue.add('deliver', rec.payload, { jobId: `${rec.deliveryId}_${rec.id}` });
          await OutboxModel.updateOne(
            { id: rec.id },
            { $set: { status: 'published', publishedAt: new Date().toISOString(), lockOwner: null } }
          );
        } catch (err) {
          await OutboxModel.updateOne(
            { id: rec.id },
            { $set: { status: 'pending', lockOwner: null, lastError: (err as Error).message } }
          );
        }
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Outbox poll iteration failed');
    }
  };

  const reconcile = async () => {
    if (!running) return;
    try {
      const cutoffDate = new Date(Date.now() - 20_000);
      const stuck = (await DeliveryModel.find({
        status: 'queued',
        updatedAt: { $lt: cutoffDate },
      })
        .limit(50)
        .lean()) as Array<{ id: string; workspaceId: string; eventId: string; endpointId: string; attemptCount?: number }>;

      for (const del of stuck) {
        const ws = await WorkspaceModel.findOne({ id: del.workspaceId }, { id: 1 }).lean();
        if (!ws) continue;
        const activeOutbox = await OutboxModel.findOne({
          deliveryId: del.id,
          status: { $in: ['pending', 'claimed'] },
        }).lean();
        if (activeOutbox) continue;
        await queue.add(
          'deliver',
          { deliveryId: del.id, workspaceId: del.workspaceId, eventId: del.eventId, endpointId: del.endpointId },
          { jobId: `${del.id}_reconcile_${del.attemptCount || 0}` }
        );
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Outbox reconcile iteration failed');
    }
  };

  const pollTimer = setInterval(() => void poll(), 400);
  const reconcileTimer = setInterval(() => void reconcile(), 15_000);

  const healthServer = http.createServer((_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    const redisReady = redis.status === 'ready';
    const healthy = dbReady && redisReady;
    res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'degraded',
        service: 'zenvoket-outbox-dispatcher',
        instanceId,
        database: dbReady,
        redis: redisReady,
      })
    );
  });
  healthServer.listen(4002, '0.0.0.0');

  const shutdown = async () => {
    running = false;
    clearInterval(pollTimer);
    clearInterval(reconcileTimer);
    logger.info('Outbox dispatcher shutting down...');
    await queue.close();
    await redis.quit();
    await mongoose.disconnect();
    healthServer.close(() => process.exit(0));
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
