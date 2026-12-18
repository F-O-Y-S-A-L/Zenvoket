import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentAuth,
  CurrentWorkspaceAccess,
  MinWorkspaceRole,
} from '../../common/decorators/auth.decorators.js';
import { ConflictError, NotFoundError } from '../../common/errors.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import { DeliveriesService } from './deliveries.service.js';
import {
  bulkReplayDlqSchema,
  dlqCleanupSchema,
  dlqRetentionSchema,
  type BulkReplayDlqDto,
  type DlqCleanupDto,
  type DlqRetentionDto,
} from './dto/deliveries.dto.js';

const VALID_RECOVERY_STATUSES = new Set([
  'all',
  'in_dlq',
  'replaying',
  'recovered',
  're_failed',
]);

@Controller('dlq')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class DlqController {
  constructor(@Inject(DeliveriesService) private readonly deliveriesService: DeliveriesService) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async list(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('endpointId') endpointId?: string,
    @Query('eventId') eventId?: string,
    @Query('eventType') eventType?: string,
    @Query('search') search?: string,
    @Query('recoveryStatus') recoveryStatus?: string,
    @Query('from') from?: unknown,
    @Query('to') to?: unknown,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    const normalizedRecovery =
      typeof recoveryStatus === 'string' && VALID_RECOVERY_STATUSES.has(recoveryStatus)
        ? (recoveryStatus as 'all' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed')
        : 'in_dlq';

    return this.deliveriesService.listDlq({
      workspaceId: access.workspaceId,
      endpointId: typeof endpointId === 'string' && endpointId ? endpointId : undefined,
      eventId: typeof eventId === 'string' && eventId ? eventId : undefined,
      eventType: typeof eventType === 'string' && eventType ? eventType : undefined,
      search: typeof search === 'string' && search.trim() ? search.trim() : undefined,
      recoveryStatus: normalizedRecovery,
      fromIso: parseOptionalIsoParam(from, 'from'),
      toIso: parseOptionalIsoParam(to, 'to'),
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 50, 200),
    });
  }

  @Get('retention')
  @MinWorkspaceRole('Viewer')
  async getRetention(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.deliveriesService.getDlqRetention(access.workspaceId);
  }

  @Patch('retention')
  @MinWorkspaceRole('Admin')
  async updateRetention(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(dlqRetentionSchema)) dto: DlqRetentionDto
  ) {
    return this.deliveriesService.updateDlqRetention(
      access.workspaceId,
      auth.user!,
      dto.retentionDays,
      req.correlationId || ''
    );
  }

  @Post('cleanup')
  @HttpCode(200)
  @MinWorkspaceRole('Admin')
  async cleanup(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body() rawBody: unknown
  ) {
    const dto: DlqCleanupDto = new ZodValidationPipe(dlqCleanupSchema).transform(rawBody || {});
    return this.deliveriesService.cleanupDlq(
      access.workspaceId,
      auth.user!,
      dto.olderThanDays,
      req.correlationId || ''
    );
  }

  @Post('bulk-replay')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async bulkReplay(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body() rawBody: unknown
  ) {
    const dto: BulkReplayDlqDto = new ZodValidationPipe(bulkReplayDlqSchema).transform(rawBody || {});
    return this.deliveriesService.bulkReplayDlq(
      access.workspaceId,
      auth.user!,
      dto,
      req.correlationId || ''
    );
  }

  @Post(':id/replay')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async replayOne(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.replayDlqItem(
        access.workspaceId,
        auth.user!,
        deliveryId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'DLQ delivery not found' };
      }
      if (err instanceof ConflictError) {
        res.status(409);
        return { error: 'Conflict', message: err.message };
      }
      throw err;
    }
  }
}
