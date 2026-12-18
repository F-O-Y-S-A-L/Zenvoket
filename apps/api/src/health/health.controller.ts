import { Controller, Get, Inject, Res } from "@nestjs/common";
import type { Response } from "express";
import { AppConfigService } from "../config/app-config.service.js";
import { DatabaseService } from "../infrastructure/database/database.service.js";
import { DeliveryEngineService } from "../infrastructure/queues/delivery-engine.service.js";
import { RateLimiterService } from "../infrastructure/rate-limit/rate-limiter.service.js";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(RateLimiterService)
    private readonly rateLimiter: RateLimiterService,
    @Inject(DeliveryEngineService)
    private readonly deliveryEngine: DeliveryEngineService,
  ) {}

  @Get()
  getHealth() {
    return {
      status: "ok",
      service: "zenvoket-api",
      timestamp: new Date().toISOString(),
    };
  }

  @Get("ready")
  async getReadiness(@Res({ passthrough: true }) res: Response) {
    const storeInfo = this.db.getRuntimeInfo();
    const dbHealthy = this.db.isHealthy();
    const queueMetrics = await this.deliveryEngine.getQueueMetrics();
    const ready = dbHealthy;

    res.status(ready ? 200 : 503);

    return {
      status: ready ? "ready" : "degraded",
      role: "api",
      database: {
        healthy: dbHealthy,
        mode: storeInfo.mode,
        replicaSetTransactions: storeInfo.replicaSetTransactions,
      },
      rolesActive: {
        http: this.config.enableHttp,
        worker: this.deliveryEngine.isWorkerActive(),
        outbox: this.deliveryEngine.isOutboxActive(),
      },
      rateLimiter: {
        backend: this.rateLimiter.getBackendMode(),
      },
      queue: queueMetrics,
      timestamp: new Date().toISOString(),
    };
  }
}
