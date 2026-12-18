import 'dotenv/config';
import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response } from 'express';
import { loadConfig } from '../../../packages/config/dist/index.js';
import { attachApiNotFoundFallback, configureNestApp } from './app.bootstrap.js';
import { AppModule } from './app.module.js';
import { bootstrapHeadlessRoleProcess } from './index.js';
import { DatabaseService } from './infrastructure/database/database.service.js';
import { DeliveryEngineService } from './infrastructure/queues/delivery-engine.service.js';
import { AccountDeletionService } from './modules/auth/account-deletion.service.js';

interface ViteDevServerLike {
  middlewares: express.RequestHandler;
  close: () => Promise<void>;
}

interface ViteModuleLike {
  createServer: (opts: {
    server: { middlewareMode: boolean };
    appType: 'spa';
  }) => Promise<ViteDevServerLike>;
}

async function bootstrap(): Promise<void> {
  const preConfig = loadConfig(process.env);
  if (!preConfig.enableHttp) {
    const headlessRole: 'worker' | 'outbox' =
      preConfig.serviceRole === 'outbox' || (preConfig.enableOutbox && !preConfig.enableWorker)
        ? 'outbox'
        : 'worker';
    await bootstrapHeadlessRoleProcess({
      role: headlessRole,
      forceRoleEnv: false,
    });
    return;
  }

  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  app.enableShutdownHooks();

  const { config, expressApp } = configureNestApp(app);

  let viteServer: ViteDevServerLike | null = null;
  if (config.serveFrontend) {
    if (!config.isProd) {
      const vite = (await import('vite')) as unknown as ViteModuleLike;
      viteServer = await vite.createServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      const viteMiddlewares = viteServer.middlewares;
      expressApp.use((req: Request, res: Response, next) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) {
          next();
          return;
        }
        viteMiddlewares(req, res, next);
      });
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (fs.existsSync(distDir)) {
        const staticMiddleware = express.static(distDir);
        expressApp.use((req: Request, res: Response, next) => {
          if (req.path === '/api' || req.path.startsWith('/api/')) {
            next();
            return;
          }
          staticMiddleware(req, res, (err?: unknown) => {
            if (err) {
              next(err);
              return;
            }
            if (req.method === 'GET' || req.method === 'HEAD') {
              res.sendFile(path.join(distDir, 'index.html'));
              return;
            }
            next();
          });
        });
      }
    }
  }

  await app.init();

  const db = app.get(DatabaseService);
  const deliveryEngine = app.get(DeliveryEngineService);
  const accountDeletionService = app.get(AccountDeletionService);
  await accountDeletionService.recoverPendingDeletions().catch(() => undefined);

  attachApiNotFoundFallback(expressApp);

  await app.listen(config.port, '0.0.0.0');
  config.logger.info(
    {
      port: config.port,
      role: config.serviceRole,
      rolesActive: {
        http: config.enableHttp,
        worker: deliveryEngine.isWorkerActive(),
        outbox: deliveryEngine.isOutboxActive(),
      },
      serveFrontend: config.serveFrontend,
      store: db.getRuntimeInfo(),
    },
    'Zenvoket NestJS server listening'
  );

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    config.logger.info({ signal }, 'Graceful shutdown initiated');
    const forceTimer = setTimeout(() => {
      config.logger.error('Forced shutdown timeout reached');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      if (viteServer) {
        await viteServer.close().catch(() => undefined);
      }
      await app.close();
      config.logger.info('Zenvoket NestJS shutdown complete');
      process.exit(0);
    } catch (err) {
      config.logger.error({ err: (err as Error).message }, 'Error during NestJS shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Failed to start Zenvoket NestJS server:', (err as Error).message);
  process.exit(1);
});
