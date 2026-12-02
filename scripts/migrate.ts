import mongoose from 'mongoose';
import { loadConfig } from '@hookrelay/config';

interface Migration {
  version: string;
  description: string;
  up: (db: mongoose.mongo.Db) => Promise<void>;
}

const migrations: Migration[] = [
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
      await db.collection('deliveryattempts').createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
    },
  },
];

async function main() {
  const cfg = loadConfig();
  await mongoose.connect(cfg.mongodbUri, { dbName: cfg.mongodbDbName });
  const db = mongoose.connection.db!;
  const applied = db.collection('_migrations');
  for (const m of migrations) {
    const exists = await applied.findOne({ version: m.version });
    if (exists) continue;
    await m.up(db);
    await applied.insertOne({ version: m.version, description: m.description, appliedAt: new Date() });
    console.log(`Applied migration ${m.version}`);
  }
  await mongoose.disconnect();
}

void main();
