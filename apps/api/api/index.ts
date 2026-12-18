import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { Express } from 'express';
import {
  attachApiNotFoundFallback,
  configureNestApp,
} from '../src/app.bootstrap.js';

import { AppModule } from '../src/app.module.js';

import {
  AccountDeletionService,
} from '../src/modules/auth/account-deletion.service.js';

let cachedExpressAppPromise: Promise<Express> | null = null;

async function getInitializedExpressApp(): Promise<Express> {
  if (!cachedExpressAppPromise) {
    cachedExpressAppPromise = (async () => {
      const app = await NestFactory.create(AppModule, {
        bodyParser: false,
        logger: ['error', 'warn'],
      });
      const { expressApp } = configureNestApp(app);
      await app.init();
      attachApiNotFoundFallback(expressApp);

      const accountDeletionService = app.get(AccountDeletionService);
      await accountDeletionService.recoverPendingDeletions().catch(() => undefined);

      return expressApp;
    })().catch((err) => {
      cachedExpressAppPromise = null;
      throw err;
    });
  }
  return cachedExpressAppPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const expressApp = await getInitializedExpressApp();
  expressApp(req, res);
}
