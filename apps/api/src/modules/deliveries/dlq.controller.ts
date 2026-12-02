import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentAuth,
  CurrentWorkspaceAccess,
  MinWorkspaceRole,
} from '../../common/decorators/auth.decorators.js';
import { NotFoundError } from '../../common/errors.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import { DeliveriesService } from './deliveries.service.js';
import { bulkReplayDlqSchema, type BulkReplayDlqDto } from './dto/deliveries.dto.js';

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
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    return this.deliveriesService.listDlq({
      workspaceId: access.workspaceId,
      endpointId: typeof endpointId === 'string' ? endpointId : undefined,
      eventId: typeof eventId === 'string' ? eventId : undefined,
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 50, 200),
    });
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
      throw err;
    }
  }
}
