import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentAuth,
  CurrentWorkspaceAccess,
  MinWorkspaceRole,
} from '../../common/decorators/auth.decorators.js';
import { NotFoundError } from '../../common/errors.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import { DeliveriesService } from './deliveries.service.js';

@Controller('deliveries')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class DeliveriesController {
  constructor(@Inject(DeliveriesService) private readonly deliveriesService: DeliveriesService) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async list(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('endpointId') endpointId?: string,
    @Query('eventId') eventId?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    return this.deliveriesService.listDeliveries({
      workspaceId: access.workspaceId,
      endpointId: typeof endpointId === 'string' ? endpointId : undefined,
      eventId: typeof eventId === 'string' ? eventId : undefined,
      status: typeof status === 'string' ? status : undefined,
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 25, 200),
    });
  }

  @Get(':id')
  @MinWorkspaceRole('Viewer')
  async getOne(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.getDeliveryDetails(access.workspaceId, deliveryId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Delivery not found' };
      }
      throw err;
    }
  }

  @Get(':id/attempts')
  @MinWorkspaceRole('Viewer')
  async getAttempts(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.getDeliveryAttempts(access.workspaceId, deliveryId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Delivery not found' };
      }
      throw err;
    }
  }

  @Post(':id/retry')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async retry(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.retryDelivery(
        access.workspaceId,
        auth.user!,
        deliveryId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Delivery not found' };
      }
      throw err;
    }
  }

  @Post(':id/replay')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async replay(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.replayDelivery(
        access.workspaceId,
        auth.user!,
        deliveryId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Delivery not found' };
      }
      throw err;
    }
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async cancel(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') deliveryId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.deliveriesService.cancelDelivery(
        access.workspaceId,
        auth.user!,
        deliveryId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Delivery not found' };
      }
      throw err;
    }
  }
}
