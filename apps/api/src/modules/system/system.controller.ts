import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CryptoService } from '../../common/crypto.service.js';
import { getClientIp } from '../../common/http-helpers.js';
import type { RequestWithContext } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { RateLimiterService } from '../../infrastructure/rate-limit/rate-limiter.service.js';
import { SystemService } from './system.service.js';

@Controller('system')
export class SystemController {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(SystemService) private readonly systemService: SystemService
  ) {}

  @Get('export-zip')
  async exportZip(@Req() req: RequestWithContext, @Res() res: Response): Promise<void> {
    if (
      !(await this.rateLimiter.applyRateLimit(req, res, `sys:export:${getClientIp(req)}`, 10, 60_000))
    ) {
      return;
    }

    if (this.config.isProd) {
      const authHeader = req.get('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Unauthorized', message: 'Bearer access token required' });
        return;
      }
      const token = authHeader.slice(7).trim();
      if (token.startsWith('hr_live_')) {
        res.status(401).json({ error: 'Unauthorized', message: 'User JWT required for this route' });
        return;
      }
      try {
        const payload = this.cryptoService.verifyAccessToken(token);
        if (this.db.isUserRevokedOrDeleting(payload.sub)) {
          res.status(401).json({ error: 'Unauthorized', message: 'User account has been deleted' });
          return;
        }
        const user = await this.db.findUserById(payload.sub);
        if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
          res.status(401).json({ error: 'Unauthorized', message: 'User account not found' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired access token' });
        return;
      }
    }

    const buffer = await this.systemService.buildExportZipBuffer();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="zenvoket-platform.zip"');
    res.send(buffer);
  }
}
