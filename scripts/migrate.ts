import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { loadConfig } from '@zenvoket/config';

export interface Migration {
  version: string;
  description: string;
  up: (db: mongoose.mongo.Db) => Promise<void>;
}

export interface MigrationRunResult {
  appliedVersions: string[];
  skippedVersions: string[];
}

export const migrations: Migration[] = [
  {
    version: '2026_01_001_initial_indexes',
    description: 'Create compound workspace indexes, unique idempotency index, and TTL indexes',
    up: async (db) => {
      await db.collection('events').createIndex(
        { workspaceId: 1, idempotencyKey: 1 },
        { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
      );
      await db.collection('deliveries').createIndex({ workspaceId: 1, status: 1, createdAt: -1 });
      await db.collection('outboxrecords').createIndex({ status: 1, lockedAt: 1, createdAt: 1 });
      await db
        .collection('deliveryattempts')
        .createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
    },
  },
  {
    version: '2026_02_002_mongodb_queue_and_realtime_indexes',
    description: 'Create durable MongoDB job queue, lease recovery, rate limit TTL, and realtime event TTL indexes',
    up: async (db) => {
      await db.collection('deliveries').createIndex({ status: 1, leaseExpiresAt: 1 });
      await db.collection('deliveryjobs').createIndex({ jobKey: 1 }, { unique: true });
      await db.collection('deliveryjobs').createIndex({ status: 1, availableAt: 1, createdAt: 1 });
      await db.collection('deliveryjobs').createIndex({ status: 1, leaseExpiresAt: 1 });
      await db.collection('deliveryjobs').createIndex({ workspaceId: 1, status: 1 });
      await db.collection('deliveryjobs').createIndex({ endpointId: 1, status: 1 });
      await db.collection('deliveryjobs').createIndex({ deliveryId: 1, status: 1 });
      await db
        .collection('deliveryjobs')
        .createIndex({ completedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
      await db.collection('ratelimitentries').createIndex({ key: 1 }, { unique: true });
      await db.collection('ratelimitentries').createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });
      await db.collection('realtimeevents').createIndex({ createdAtDate: 1 }, { expireAfterSeconds: 120 });
      await db.collection('realtimeevents').createIndex({ createdAtDate: 1, _id: 1 });
    },
  },
  {
    version: '2026_03_003_complete_schema_index_parity',
    description:
      'Ensure full schema index parity across auth, OAuth, deletion challenges, deliveries, attempts, DLQ, usage counters, change streams, alerts, and notifications',
    up: async (db) => {
      // Users & Auth
      await db.collection('users').createIndex({ id: 1 }, { unique: true });
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await db
        .collection('users')
        .createIndex({ 'oauthProviders.provider': 1, 'oauthProviders.providerUserId': 1 });

      await db.collection('refreshtokens').createIndex({ id: 1 }, { unique: true });
      await db.collection('refreshtokens').createIndex({ tokenHash: 1 }, { unique: true });
      await db.collection('refreshtokens').createIndex({ userId: 1 });
      await db.collection('refreshtokens').createIndex({ familyId: 1 });
      await db.collection('refreshtokens').createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });

      for (const col of ['emailverificationtokens', 'passwordresettokens']) {
        await db.collection(col).createIndex({ id: 1 }, { unique: true });
        await db.collection(col).createIndex({ tokenHash: 1 }, { unique: true });
        await db.collection(col).createIndex({ userId: 1 });
        await db.collection(col).createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });
      }

      await db.collection('pendingregistrations').createIndex({ id: 1 }, { unique: true });
      await db.collection('pendingregistrations').createIndex({ email: 1 }, { unique: true });
      await db
        .collection('pendingregistrations')
        .createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });

      await db.collection('oauthstates').createIndex({ id: 1 }, { unique: true });
      await db.collection('oauthstates').createIndex({ stateHash: 1 }, { unique: true });
      await db.collection('oauthstates').createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });

      await db.collection('oauthexchangetickets').createIndex({ id: 1 }, { unique: true });
      await db.collection('oauthexchangetickets').createIndex({ ticketHash: 1 }, { unique: true });
      await db.collection('oauthexchangetickets').createIndex({ userId: 1 });
      await db
        .collection('oauthexchangetickets')
        .createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });

      await db.collection('accountdeletionchallenges').createIndex({ id: 1 }, { unique: true });
      await db.collection('accountdeletionchallenges').createIndex({ userId: 1 });
      await db
        .collection('accountdeletionchallenges')
        .createIndex({ userId: 1, kind: 1, createdAt: -1 });
      await db
        .collection('accountdeletionchallenges')
        .createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });

      // Workspaces, Memberships, Invitations, API Keys, Endpoints
      await db.collection('workspaces').createIndex({ id: 1 }, { unique: true });
      await db.collection('workspaces').createIndex({ slug: 1 }, { unique: true });
      await db.collection('workspaces').createIndex({ ownerId: 1 });

      await db.collection('workspacememberships').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('workspacememberships')
        .createIndex({ workspaceId: 1, userId: 1 }, { unique: true });
      await db.collection('workspacememberships').createIndex({ userId: 1 });

      await db.collection('workspaceinvitations').createIndex({ id: 1 }, { unique: true });
      await db.collection('workspaceinvitations').createIndex({ tokenHash: 1 }, { unique: true });
      await db
        .collection('workspaceinvitations')
        .createIndex({ workspaceId: 1, email: 1, status: 1 });

      await db.collection('apikeys').createIndex({ id: 1 }, { unique: true });
      await db.collection('apikeys').createIndex({ keyHash: 1 }, { unique: true });
      await db.collection('apikeys').createIndex({ workspaceId: 1, createdAt: -1 });

      await db.collection('endpoints').createIndex({ id: 1 }, { unique: true });
      await db.collection('endpoints').createIndex({ workspaceId: 1, status: 1 });
      await db.collection('endpoints').createIndex({ workspaceId: 1, createdAt: -1 });
      await db.collection('endpoints').createIndex({ localAgentTokenHash: 1 }, { sparse: true });

      // Events, Deliveries, DeliveryAttempts, Outbox, Jobs
      await db.collection('events').createIndex({ id: 1 }, { unique: true });
      await db.collection('events').createIndex({ workspaceId: 1, type: 1, createdAt: -1 });
      await db.collection('events').createIndex({ workspaceId: 1, createdAt: -1 });

      await db.collection('deliveries').createIndex({ id: 1 }, { unique: true });
      await db.collection('deliveries').createIndex({ workspaceId: 1, status: 1, dlqEnteredAt: 1 });
      await db
        .collection('deliveries')
        .createIndex({ workspaceId: 1, dlqRecoveryStatus: 1, updatedAt: -1 });
      await db.collection('deliveries').createIndex({ workspaceId: 1, endpointId: 1, createdAt: -1 });
      await db.collection('deliveries').createIndex({ workspaceId: 1, eventId: 1 });

      await db.collection('deliveryattempts').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('deliveryattempts')
        .createIndex({ deliveryId: 1, attemptNumber: 1 }, { unique: true });
      await db
        .collection('deliveryattempts')
        .createIndex({ workspaceId: 1, deliveryId: 1, attemptNumber: 1 });

      await db.collection('outboxrecords').createIndex({ id: 1 }, { unique: true });
      await db.collection('outboxrecords').createIndex({ workspaceId: 1, deliveryId: 1 });

      await db.collection('deliveryjobs').createIndex({ id: 1 }, { unique: true });

      // Realtime, Cursors, Quotas, Audit, Test Receiver, Alerts & Notifications
      await db.collection('realtimeevents').createIndex({ id: 1 }, { unique: true });
      await db.collection('realtimeevents').createIndex({ workspaceId: 1, createdAtDate: 1 });

      await db.collection('changestreamcursors').createIndex({ streamKey: 1 }, { unique: true });

      await db.collection('workspaceusagecounters').createIndex({ key: 1 }, { unique: true });
      await db.collection('workspaceusagecounters').createIndex({ workspaceId: 1 });

      await db.collection('auditlogs').createIndex({ id: 1 }, { unique: true });
      await db.collection('auditlogs').createIndex({ workspaceId: 1, createdAt: -1 });
      await db.collection('auditlogs').createIndex({ workspaceId: 1, action: 1, createdAt: -1 });

      await db.collection('testreceiverconfigs').createIndex({ token: 1 }, { unique: true });
      await db.collection('testreceivercaptures').createIndex({ id: 1 }, { unique: true });
      await db.collection('testreceivercaptures').createIndex({ token: 1 });
      await db
        .collection('testreceivercaptures')
        .createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

      await db.collection('alertrules').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('alertrules')
        .createIndex({ workspaceId: 1, ruleType: 1, enabled: 1 });

      await db.collection('notifications').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('notifications')
        .createIndex({ workspaceId: 1, userId: 1, createdAt: -1 });
      await db.collection('notifications').createIndex({ workspaceId: 1, userId: 1, readAt: 1 });

      await db.collection('notificationpreferences').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('notificationpreferences')
        .createIndex({ workspaceId: 1, userId: 1 }, { unique: true });

      await db.collection('alertdedupes').createIndex({ id: 1 }, { unique: true });
      await db
        .collection('alertdedupes')
        .createIndex({ workspaceId: 1, dedupeKey: 1 }, { unique: true });
      await db.collection('alertdedupes').createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 0 });
    },
  },
];

async function acquireMigrationLock(
  db: mongoose.mongo.Db,
  ownerId: string,
  leaseMs = 60_000,
  waitTimeoutMs = 15_000
): Promise<void> {
  const locks = db.collection<{
    _id: string;
    ownerId: string;
    expiresAt: Date;
    acquiredAt: Date;
  }>('_migration_locks');

  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + leaseMs);
    try {
      const updated = await locks.findOneAndUpdate(
        {
          _id: 'global_schema_migration',
          $or: [{ ownerId }, { expiresAt: { $lte: now } }],
        },
        { $set: { ownerId, expiresAt, acquiredAt: now } },
        { upsert: true, returnDocument: 'after' }
      );
      if (updated?.ownerId === ownerId) {
        return;
      }
    } catch (err) {
      const code = (err as { code?: number }).code;
      if (code !== 11000) {
        throw err;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for MongoDB schema migration lock');
}

async function releaseMigrationLock(db: mongoose.mongo.Db, ownerId: string): Promise<void> {
  const locks = db.collection<{ _id: string; ownerId: string }>('_migration_locks');
  await locks.deleteOne({ _id: 'global_schema_migration', ownerId }).catch(() => undefined);
}

export async function runMigrations(db: mongoose.mongo.Db): Promise<MigrationRunResult> {
  const ownerId = `mig_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  await acquireMigrationLock(db, ownerId);

  try {
    const applied = db.collection('_migrations');
    await applied.createIndex({ version: 1 }, { unique: true });

    const appliedVersions: string[] = [];
    const skippedVersions: string[] = [];

    for (const m of migrations) {
      const exists = await applied.findOne({ version: m.version, status: 'applied' });
      if (exists) {
        skippedVersions.push(m.version);
        continue;
      }

      const started = Date.now();
      await m.up(db);
      const durationMs = Date.now() - started;

      await applied.updateOne(
        { version: m.version },
        {
          $set: {
            version: m.version,
            description: m.description,
            status: 'applied',
            durationMs,
            appliedAt: new Date(),
          },
        },
        { upsert: true }
      );
      appliedVersions.push(m.version);
      console.log(`Applied migration ${m.version} (${durationMs}ms)`);
    }

    return { appliedVersions, skippedVersions };
  } finally {
    await releaseMigrationLock(db, ownerId);
  }
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg.mongodbUriConfigured && cfg.isProd) {
    throw new Error('MONGODB_URI is required to run database migrations in production');
  }

  await mongoose.connect(cfg.mongodbUri, {
    dbName: cfg.mongodbDbName,
    serverSelectionTimeoutMS: 10_000,
  });

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB connection established without active database handle');
    }
    const result = await runMigrations(db);
    console.log(
      `Migration summary: ${result.appliedVersions.length} applied, ${result.skippedVersions.length} already up-to-date`
    );
  } finally {
    await mongoose.disconnect().catch(() => undefined);
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  main().catch((err: unknown) => {
    console.error('Migration failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
