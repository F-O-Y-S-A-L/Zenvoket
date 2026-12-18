import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import { AppConfigService } from '../../config/app-config.service.js';
import type { RequestWithContext } from '../../common/types.js';
import { DatabaseService } from '../database/database.service.js';
import { Models } from '../database/schemas.js';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtEpochSeconds: number;
  retryAfterSeconds: number;
  storageUnavailable?: boolean;
}

interface LocalRateBucket {
  windowId: number;
  count: number;
  expiresAtMs: number;
}

const MAX_LOCAL_BUCKETS = 10_000;

@Injectable()
export class RateLimiterService implements OnModuleInit, OnModuleDestroy {
  private initialized = false;
  private memoryBuckets = new Map<string, LocalRateBucket>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService
  ) {}

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async init(): Promise<void> {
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
      }, 60_000);
      this.sweepTimer.unref();
    }

    this.config.logger.info(
      { backend: useMongo ? 'mongodb' : 'local-fallback', serverless: this.config.isServerless },
      'Rate limiter initialized without Redis'
    );
  }

  getBackendMode(): 'mongodb' | 'local-fallback' {
    return this.db.isUsingMongo() ? 'mongodb' : 'local-fallback';
  }

  async close(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.initialized = false;
  }

  resetForTesting(): void {
    this.memoryBuckets.clear();
  }

  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const safeWindowMs = Math.max(1000, windowMs);
    const safeLimit = Math.max(1, limit);
    const now = Date.now();
    const windowId = Math.floor(now / safeWindowMs);
    const windowEndMs = (windowId + 1) * safeWindowMs;
    const resetAtEpochSeconds = Math.ceil(windowEndMs / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now) / 1000));

    if (this.db.isUsingMongo()) {
      const bucketKey = `rl:${key}:${safeWindowMs}:${windowId}`;
      const expiresAtDate = new Date(windowEndMs + 5000);
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const incremented = await Models.RateLimitEntry.findOneAndUpdate(
            { key: bucketKey, count: { $lt: safeLimit } },
            { $inc: { count: 1 } },
            { new: true }
          ).lean<{ count?: number } | null>();

          if (incremented) {
            const count = Number(incremented.count ?? 1);
            return {
              allowed: true,
              limit: safeLimit,
              remaining: Math.max(0, safeLimit - count),
              resetAtEpochSeconds,
              retryAfterSeconds: 0,
            };
          }

          const existing = await Models.RateLimitEntry.findOne({ key: bucketKey }).lean<{
            count?: number;
          } | null>();
          if (existing) {
            if (Number(existing.count ?? 0) >= safeLimit) {
              return {
                allowed: false,
                limit: safeLimit,
                remaining: 0,
                resetAtEpochSeconds,
                retryAfterSeconds,
              };
            }
            // Existing entry has count < safeLimit (created concurrently); retry conditional increment
            continue;
          }

          try {
            await Models.RateLimitEntry.create({
              key: bucketKey,
              count: 1,
              expiresAtDate,
            });
            return {
              allowed: true,
              limit: safeLimit,
              remaining: Math.max(0, safeLimit - 1),
              resetAtEpochSeconds,
              retryAfterSeconds: 0,
            };
          } catch (createErr: unknown) {
            if ((createErr as { code?: number })?.code === 11000) {
              continue;
            }
            throw createErr;
          }
        }

        // Contention exhausted retries safely -> inspect latest bucket state without drifting counters
        const finalDoc = await Models.RateLimitEntry.findOne({ key: bucketKey }).lean<{
          count?: number;
        } | null>();
        return {
          allowed: false,
          limit: safeLimit,
          remaining: Math.max(0, safeLimit - Number(finalDoc?.count ?? safeLimit)),
          resetAtEpochSeconds,
          retryAfterSeconds,
        };
      } catch (err) {
        this.config.logger.error(
          { err: (err as Error).message, key },
          'MongoDB rate-limit check failed; failing safely without local-memory bypass'
        );
        return {
          allowed: false,
          storageUnavailable: true,
          limit: safeLimit,
          remaining: 0,
          resetAtEpochSeconds,
          retryAfterSeconds: 5,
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
        const oldestKey = this.memoryBuckets.keys().next().value as string | undefined;
        if (!oldestKey) break;
        this.memoryBuckets.delete(oldestKey);
      }
    }

    const existing = this.memoryBuckets.get(localKey);
    if (!existing || existing.windowId !== windowId) {
      const nextBucket: LocalRateBucket = {
        windowId,
        count: 1,
        expiresAtMs: windowEndMs,
      };
      this.memoryBuckets.set(localKey, nextBucket);
      return {
        allowed: true,
        limit: safeLimit,
        remaining: Math.max(0, safeLimit - 1),
        resetAtEpochSeconds,
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= safeLimit) {
      return {
        allowed: false,
        limit: safeLimit,
        remaining: 0,
        resetAtEpochSeconds,
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    // Refresh insertion order for bounded LRU eviction
    this.memoryBuckets.delete(localKey);
    this.memoryBuckets.set(localKey, existing);
    return {
      allowed: true,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - existing.count),
      resetAtEpochSeconds,
      retryAfterSeconds: 0,
    };
  }

  async applyRateLimit(
    req: RequestWithContext,
    res: Response,
    key: string,
    limit: number,
    windowMs: number
  ): Promise<boolean> {
    const result = await this.consume(key, limit, windowMs);
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(result.resetAtEpochSeconds));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      if (result.storageUnavailable) {
        res.status(503).json({
          error: 'ServiceUnavailable',
          message: 'Rate limit store temporarily unavailable. Please retry shortly.',
          retryAfterSeconds: result.retryAfterSeconds,
          correlationId: req.correlationId,
        });
        return false;
      }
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
}
