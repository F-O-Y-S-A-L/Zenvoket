import { execFileSync } from 'node:child_process';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrations, runMigrations } from '../../scripts/migrate.ts';

describe('MongoDB Schema Migrations & Index Parity', () => {
  let replSet: MongoMemoryReplSet;
  let conn: mongoose.Connection;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'zenvoket_migrate_rs' },
    });
    conn = await mongoose
      .createConnection(replSet.getUri('zenvoket_migrate_test'), {
        dbName: 'zenvoket_migrate_test',
      })
      .asPromise();
  }, 120_000);

  afterAll(async () => {
    await conn?.close().catch(() => undefined);
    await replSet?.stop().catch(() => undefined);
  }, 30_000);

  it('applies all migrations deterministically, enforces index parity, and is safe under concurrent reruns', async () => {
    const db = conn.db!;

    const first = await runMigrations(db);
    expect(first.appliedVersions).toEqual(migrations.map((m) => m.version));
    expect(first.skippedVersions).toEqual([]);

    // Concurrent + idempotent rerun check
    const [rerunA, rerunB] = await Promise.all([runMigrations(db), runMigrations(db)]);
    expect(rerunA.appliedVersions).toEqual([]);
    expect(rerunB.appliedVersions).toEqual([]);
    expect(rerunA.skippedVersions).toEqual(migrations.map((m) => m.version));
    expect(rerunB.skippedVersions).toEqual(migrations.map((m) => m.version));

    // Critical schema indexes exist
    const attemptsIdx = await db.collection('deliveryattempts').indexes();
    expect(
      attemptsIdx.some(
        (idx) =>
          idx.unique === true &&
          idx.key?.deliveryId === 1 &&
          idx.key?.attemptNumber === 1
      )
    ).toBe(true);

    const jobIdx = await db.collection('deliveryjobs').indexes();
    expect(jobIdx.some((idx) => idx.unique === true && idx.key?.jobKey === 1)).toBe(true);
    expect(jobIdx.some((idx) => idx.expireAfterSeconds === 604800 && idx.key?.completedAt === 1)).toBe(true);

    const oauthStateIdx = await db.collection('oauthstates').indexes();
    expect(oauthStateIdx.some((idx) => idx.unique === true && idx.key?.stateHash === 1)).toBe(true);

    const usageCounterIdx = await db.collection('workspaceusagecounters').indexes();
    expect(usageCounterIdx.some((idx) => idx.unique === true && idx.key?.key === 1)).toBe(true);
  });

  it('exits non-zero when executed via CLI against an unreachable MongoDB URI', () => {
    expect(() =>
      execFileSync(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        ['tsx', path.resolve(process.cwd(), 'scripts/migrate.ts')],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            NODE_ENV: 'production',
            MONGODB_URI: 'mongodb://127.0.0.1:1/zenvoket_unreachable?serverSelectionTimeoutMS=500',
            JWT_ACCESS_SECRET: '0123456789abcdef0123456789abcdef',
            JWT_REFRESH_SECRET: '0123456789abcdef0123456789abcdef',
            API_KEY_PEPPER: '0123456789abcdef0123456789abcdef',
            SIGNING_MASTER_KEY: '0123456789abcdef0123456789abcdef',
          },
          stdio: 'pipe',
          timeout: 15_000,
        }
      )
    ).toThrow();
  });
});
