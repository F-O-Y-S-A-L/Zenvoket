import 'dotenv/config';
import 'reflect-metadata';
import http from 'node:http';
import { type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { AppConfigService } from './config/app-config.service.js';
import { DatabaseService } from './infrastructure/database/database.service.js';
import { DeliveryEngineService } from './infrastructure/queues/delivery-engine.service.js';

export { AppModule } from './app.module.js';
export {
  attachApiNotFoundFallback,
  configureNestApp,
  createNestTestingApp,
  type NestTestingHandle,
} from './app.bootstrap.js';
export { RealtimeBusService } from './common/realtime-bus.service.js';
export { AppConfigService } from './config/app-config.service.js';
export { DatabaseService } from './infrastructure/database/database.service.js';
export { DeliveryEngineService } from './infrastructure/queues/delivery-engine.service.js';
export { RateLimiterService } from './infrastructure/rate-limit/rate-limiter.service.js';
export { AccountDeletionService } from './modules/auth/account-deletion.service.js';

export interface RoleProcessHandle {
  app: INestApplicationContext;
  healthServer: http.Server;
  close: () => Promise<void>;
}

export async function bootstrapHeadlessRoleProcess(options: {
  role: 'worker' | 'outbox';
  forceRoleEnv?: boolean;
}): Promise<RoleProcessHandle> {
  if (options.forceRoleEnv !== false) {
    process.env.PROCESS_ROLE = options.role;
    process.env.ENABLE_HTTP = 'false';
    process.env.ENABLE_WORKER = options.role === 'worker' ? 'true' : 'false';
    process.env.ENABLE_OUTBOX = options.role === 'outbox' ? 'true' : 'false';
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  app.enableShutdownHooks();

  const config = app.get(AppConfigService);
  const db = app.get(DatabaseService);
  const deliveryEngine = app.get(DeliveryEngineService);

  const healthPort =
    options.role === 'worker' ? config.workerHealthPort : config.outboxHealthPort;
  const serviceName =
    options.role === 'worker' ? 'zenvoket-worker' : 'zenvoket-outbox-dispatcher';

  const healthServer = http.createServer(async (_req, res) => {
    try {
      const dbReady = db.isHealthy();
      const roleActive =
        options.role === 'worker'
          ? deliveryEngine.isWorkerActive()
          : deliveryEngine.isOutboxActive();
      const healthy = dbReady && roleActive;
      const queue = await deliveryEngine.getQueueMetrics();
      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'ok' : 'degraded',
          service: serviceName,
          role: config.serviceRole,
          instanceId: deliveryEngine.getInstanceId(),
          database: {
            healthy: dbReady,
            ...db.getRuntimeInfo(),
          },
          queue,
          timestamp: new Date().toISOString(),
        })
      );
    } catch (err) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'degraded',
          service: serviceName,
          error: (err as Error).message,
        })
      );
    }
  });

  await new Promise<void>((resolve, reject) => {
    healthServer.once('error', reject);
    healthServer.listen(healthPort, '0.0.0.0', () => resolve());
  });

  config.logger.info(
    {
      service: serviceName,
      role: config.serviceRole,
      healthPort,
      instanceId: deliveryEngine.getInstanceId(),
      store: db.getRuntimeInfo(),
    },
    `${serviceName} NestJS role process started`
  );

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await new Promise<void>((resolve) => {
      healthServer.close(() => resolve());
    }).catch(() => undefined);
    await app.close();
  };

  const handleSignal = async (signal: string) => {
    config.logger.info({ signal, service: serviceName }, 'Graceful role shutdown initiated');
    const forceTimer = setTimeout(() => {
      config.logger.error({ service: serviceName }, 'Forced role shutdown timeout reached');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await close();
      process.exit(0);
    } catch (err) {
      config.logger.error(
        { service: serviceName, err: (err as Error).message },
        'Error during role shutdown'
      );
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));

  return { app, healthServer, close };
}
