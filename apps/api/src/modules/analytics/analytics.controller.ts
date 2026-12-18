import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { CurrentWorkspaceAccess, MinWorkspaceRole } from '../../common/decorators/auth.decorators.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam } from '../../common/http-helpers.js';
import type { WorkspaceAccessContext } from '../../common/types.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('analytics')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analyticsService: AnalyticsService) {}

  @Get('overview')
  @MinWorkspaceRole('Viewer')
  async overview(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('from') from?: unknown,
    @Query('to') to?: unknown,
    @Query('endpointId') endpointId?: string,
    @Query('eventType') eventType?: string
  ) {
    return this.analyticsService.getOverview({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, 'from'),
      toIso: parseOptionalIsoParam(to, 'to'),
      endpointId: typeof endpointId === 'string' ? endpointId : undefined,
      eventType: typeof eventType === 'string' ? eventType : undefined,
    });
  }

  @Get('events')
  @MinWorkspaceRole('Viewer')
  async events(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('from') from?: unknown,
    @Query('to') to?: unknown,
    @Query('eventType') eventType?: string
  ) {
    return this.analyticsService.getEventsAnalytics({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, 'from'),
      toIso: parseOptionalIsoParam(to, 'to'),
      eventType: typeof eventType === 'string' ? eventType : undefined,
    });
  }

  @Get('deliveries')
  @MinWorkspaceRole('Viewer')
  async deliveries(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('from') from?: unknown,
    @Query('to') to?: unknown,
    @Query('endpointId') endpointId?: string,
    @Query('eventType') eventType?: string
  ) {
    return this.analyticsService.getDeliveriesAnalytics({
      workspaceId: access.workspaceId,
      fromIso: parseOptionalIsoParam(from, 'from'),
      toIso: parseOptionalIsoParam(to, 'to'),
      endpointId: typeof endpointId === 'string' ? endpointId : undefined,
      eventType: typeof eventType === 'string' ? eventType : undefined,
    });
  }
}
