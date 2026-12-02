import crypto from 'node:crypto';
import { Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { AppConfigService } from '../../config/app-config.service.js';
import type { RequestWithContext } from '../types.js';

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const cid = req.get('x-request-id') || crypto.randomUUID();
    req.correlationId = cid;
    res.setHeader('X-Request-Id', cid);

    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        this.config.logger.info({
          correlationId: cid,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        });
      }
    });

    next();
  }
}
