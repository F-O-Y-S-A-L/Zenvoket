import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import type { RequestWithContext } from './common/types.js';
import { AppConfigService } from './config/app-config.service.js';
import { DatabaseService } from './infrastructure/database/database.service.js';
import { DeliveryEngineService } from './infrastructure/queues/delivery-engine.service.js';
import { RateLimiterService } from './infrastructure/rate-limit/rate-limiter.service.js';
import { AccountDeletionService } from './modules/auth/account-deletion.service.js';
import { OAuthService } from './modules/oauth/oauth.service.js';

function isCorsOriginAllowed(origin: string, allowedOrigins: string[]): boolean {
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  if (!cleanOrigin || cleanOrigin === '*' || cleanOrigin.includes('*')) {
    return false;
  }
  try {
    const parsedOrigin = new URL(cleanOrigin);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return false;
    }
    return allowedOrigins.includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}

export function configureNestApp(app: INestApplication): {
  config: AppConfigService;
  expressApp: Express;
} {
  const config = app.get(AppConfigService);
  const expressApp = app.getHttpAdapter().getInstance() as Express;

  expressApp.disable('x-powered-by');
  expressApp.set('trust proxy', config.trustProxy);
  expressApp.use(cookieParser());

  expressApp.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    const allowedOrigins = config.corsOrigins;
    if (origin && isCorsOriginAllowed(origin, allowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Workspace-Id,X-API-Key,X-Requested-With,Idempotency-Key,X-Request-Id'
      );
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  expressApp.use(
    express.json({
      limit: '512kb',
      verify: (req, _res, buf) => {
        if (buf.length > 512 * 1024) {
          throw new Error('Payload exceeds maximum 512KB limit');
        }
        (req as RequestWithContext).rawBody = buf.toString('utf8');
      },
    })
  );

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter(config));

  if (config.enableSwagger) {
    try {
      const swaggerConfig = new DocumentBuilder()
        .setTitle('Zenvoket API')
        .setDescription('Multi-tenant Webhook Relay & Delivery Platform')
        .setVersion('1.0')
        .addBearerAuth()
        .build();
      const document = SwaggerModule.createDocument(app, swaggerConfig);
      SwaggerModule.setup('api/docs', app, document);
    } catch (err) {
      config.logger.warn(
        { err: (err as Error).message },
        'Swagger setup skipped because optional swagger UI dependency is unavailable'
      );
    }
  }

  return { config, expressApp };
}

export function attachApiNotFoundFallback(expressApp: Express): void {
  expressApp.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'NotFound', message: 'API route not found' });
  });
}

export interface NestTestingHandle {
  app: INestApplication;
  httpApp: Express;
  config: AppConfigService;
  db: DatabaseService;
  rateLimiter: RateLimiterService;
  deliveryEngine: DeliveryEngineService;
  oauthService: OAuthService;
  accountDeletionService: AccountDeletionService;
  close: () => Promise<void>;
}

export async function createNestTestingApp(): Promise<NestTestingHandle> {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  const { config, expressApp } = configureNestApp(app);
  await app.init();
  attachApiNotFoundFallback(expressApp);

  const db = app.get(DatabaseService);
  const rateLimiter = app.get(RateLimiterService);
  const deliveryEngine = app.get(DeliveryEngineService);
  const oauthService = app.get(OAuthService);
  const accountDeletionService = app.get(AccountDeletionService);
  await accountDeletionService.recoverPendingDeletions().catch(() => undefined);

  return {
    app,
    httpApp: expressApp,
    config,
    db,
    rateLimiter,
    deliveryEngine,
    oauthService,
    accountDeletionService,
    close: async () => {
      await app.close();
    },
  };
}

export interface NestRoleContextHandle {
  config: AppConfigService;
  db: DatabaseService;
  rateLimiter: RateLimiterService;
  deliveryEngine: DeliveryEngineService;
  realtimeBus: import('./common/realtime-bus.service.js').RealtimeBusService;
  close: () => Promise<void>;
}

export async function createNestRoleContext(): Promise<NestRoleContextHandle> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  await app.init();
  const { RealtimeBusService } = await import('./common/realtime-bus.service.js');
  return {
    config: app.get(AppConfigService),
    db: app.get(DatabaseService),
    rateLimiter: app.get(RateLimiterService),
    deliveryEngine: app.get(DeliveryEngineService),
    realtimeBus: app.get(RealtimeBusService),
    close: async () => {
      await app.close();
    },
  };
}
