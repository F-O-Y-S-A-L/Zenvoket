import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import Redis from 'ioredis';
import { AppConfigService } from '../../config/app-config.service.js';
import type { RequestWithContext } from '../../common/types.js';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtEpochSeconds: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RateLimiterService implements OnModuleInit, OnModuleDestroy {
  private redis: Redis | null = null;
  private redisHealthy = false;
  private initialized = false;
  private memoryBuckets = new Map<string, number[]>();

  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (!this.config.redisUrl) {
      this.config.logger.info('REDIS_URL not configured; rate limiter using local sliding-window fallback');
      return;
    }
    try {
      this.redis = new Redis(this.config.redisUrl, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
      });
      this.redis.on('error', (err) => {
        this.redisHealthy = false;
        this.config.logger.warn({ err: err.message }, 'Redis rate-limiter connection error');
      });
      this.redis.on('ready', () => {
        this.redisHealthy = true;
      });
      await this.redis.connect();
      await this.redis.ping();
      this.redisHealthy = true;
      this.config.logger.info('Redis distributed rate limiter connected');
    } catch (err) {
      this.redisHealthy = false;
      this.config.logger.warn(
        { err: (err as Error).message },
        'Redis unavailable; using local rate limiter fallback'
      );
    }
  }

  isRedisConnected(): boolean {
    return this.redisHealthy;
  }

  getRedisClient(): Redis | null {
    return this.redisHealthy ? this.redis : null;
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
      this.redis = null;
      this.redisHealthy = false;
    }
    this.initialized = false;
  }

  resetForTesting(): void {
    this.memoryBuckets.clear();
  }

  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - windowMs;
    const resetAtEpochSeconds = Math.ceil((now + windowMs) / 1000);

    if (this.redis && this.redisHealthy) {
      const redisKey = `hr:rl:${key}`;
      const member = `${now}:${Math.random().toString(36).slice(2, 10)}`;
      try {
        const multi = this.redis.multi();
        multi.zremrangebyscore(redisKey, 0, windowStart);
        multi.zadd(redisKey, now, member);
        multi.zcard(redisKey);
        multi.pexpire(redisKey, windowMs);
        const results = await multi.exec();
        const count = Number(results?.[2]?.[1] ?? 1);
        const allowed = count <= limit;
        if (!allowed) {
          await this.redis.zrem(redisKey, member);
        }
        return {
          allowed,
          limit,
          remaining: Math.max(0, limit - Math.min(count, limit)),
          resetAtEpochSeconds,
          retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(windowMs / 1000)),
        };
      } catch (err) {
        this.config.logger.warn({ err: (err as Error).message }, 'Redis rate-limit fallback triggered');
      }
    }

    const bucket = (this.memoryBuckets.get(key) || []).filter((ts) => ts > windowStart);
    if (bucket.length >= limit) {
      this.memoryBuckets.set(key, bucket);
      const oldest = bucket[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAtEpochSeconds,
        retryAfterSeconds,
      };
    }
    bucket.push(now);
    this.memoryBuckets.set(key, bucket);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - bucket.length),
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
