import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { CurrentWorkspaceAccess, MinWorkspaceRole } from '../../common/decorators/auth.decorators.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import type { WorkspaceAccessContext } from '../../common/types.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('audit-logs')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class AuditLogsController {
  constructor(@Inject(AnalyticsService) private readonly analyticsService: AnalyticsService) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async list(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('action') action?: string,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    return this.analyticsService.listAuditLogs({
      workspaceId: access.workspaceId,
      action: typeof action === 'string' ? action : undefined,
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 40, 100),
    });
  }
}
