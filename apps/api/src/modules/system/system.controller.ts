import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { constantTimeEqual } from '../../common/crypto.service.js';
import { getClientIp } from '../../common/http-helpers.js';
import type { RequestWithContext } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { RateLimiterService } from '../../infrastructure/rate-limit/rate-limiter.service.js';
import { SystemService } from './system.service.js';

@Controller('system')
export class SystemController {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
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
      res.status(404).json({ error: 'NotFound', message: 'Not found' });
      return;
    }

    const expectedToken = this.config.sourceExportToken;
    const providedToken = (req.get('x-source-export-token') || '').trim();
    if (
      !this.config.enableSourceExport ||
      expectedToken.length < 16 ||
      !providedToken ||
      !constantTimeEqual(providedToken, expectedToken)
    ) {
      res.status(403).json({
        error: 'SourceExportDisabled',
        message: 'Source code export is disabled.',
      });
      return;
    }

    const buffer = await this.systemService.buildExportZipBuffer();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="zenvoket-platform.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  }
}
