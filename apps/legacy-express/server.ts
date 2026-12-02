import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { accountDeletionService } from './server/account-deletion.ts';
import { createApiApp } from './server/app.ts';
import { config, logger } from './server/config.ts';
import { deliveryEngine } from './server/delivery-engine.ts';
import { rateLimiter } from './server/rate-limiter.ts';
import { store } from './server/store.ts';

async function bootstrap() {
  await store.init();
  await rateLimiter.init();
  await deliveryEngine.init();
  await accountDeletionService.recoverPendingDeletions().catch(() => undefined);

  const app = createApiApp();

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NotFound', message: 'API route not found' });
  });

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info(
      {
        port: config.port,
        store: store.getRuntimeInfo(),
        bullmq: deliveryEngine.isUsingBullMq(),
      },
      'HookRelay server listening'
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    server.close(async () => {
      await deliveryEngine.close();
      await rateLimiter.close();
      await store.close();
      logger.info('HookRelay shutdown complete');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('Forced shutdown timeout reached');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error({ err: (err as Error).message }, 'Failed to start HookRelay');
  process.exit(1);
});
