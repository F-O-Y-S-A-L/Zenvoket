import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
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
import { NotFoundError } from '../../common/errors.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { parseOptionalIsoParam, parsePositiveLimitParam } from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import {
  createAlertRuleSchema,
  updateAlertRuleSchema,
  updateNotificationPreferencesSchema,
  type CreateAlertRuleDto,
  type UpdateAlertRuleDto,
  type UpdateNotificationPreferencesDto,
} from './dto/notifications.dto.js';
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService
  ) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async list(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('severity') severity?: string,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown
  ) {
    return this.notificationsService.listNotifications({
      workspaceId: access.workspaceId,
      userId: auth.user!.id,
      unreadOnly: unreadOnly === 'true' || unreadOnly === '1',
      category: typeof category === 'string' && category ? category : undefined,
      severity: typeof severity === 'string' && severity ? severity : undefined,
      cursor: parseOptionalIsoParam(cursor, 'cursor'),
      limit: parsePositiveLimitParam(limit, 30, 100),
    });
  }

  @Get('unread-count')
  @MinWorkspaceRole('Viewer')
  async unreadCount(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext
  ) {
    return this.notificationsService.getUnreadCount(access.workspaceId, auth.user!.id);
  }

  @Post('read-all')
  @HttpCode(200)
  @MinWorkspaceRole('Viewer')
  async markAllRead(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext
  ) {
    return this.notificationsService.markAllRead(access.workspaceId, auth.user!.id);
  }

  @Get('preferences')
  @MinWorkspaceRole('Viewer')
  async getPreferences(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext
  ) {
    return this.notificationsService.getPreferences(access.workspaceId, auth.user!.id);
  }

  @Put('preferences')
  @MinWorkspaceRole('Viewer')
  async updatePreferences(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(updateNotificationPreferencesSchema))
    dto: UpdateNotificationPreferencesDto
  ) {
    return this.notificationsService.updatePreferences(access.workspaceId, auth.user!.id, dto);
  }

  @Get('rules')
  @MinWorkspaceRole('Viewer')
  async listRules(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.notificationsService.listRules(access.workspaceId);
  }

  @Post('rules')
  @HttpCode(201)
  @MinWorkspaceRole('Developer')
  async createRule(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(createAlertRuleSchema)) dto: CreateAlertRuleDto
  ) {
    return this.notificationsService.createRule(
      access.workspaceId,
      auth.user!,
      dto,
      req.correlationId || ''
    );
  }

  @Patch('rules/:id')
  @MinWorkspaceRole('Developer')
  async updateRule(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') ruleId: string,
    @Body(new ZodValidationPipe(updateAlertRuleSchema)) dto: UpdateAlertRuleDto,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.notificationsService.updateRule(
        access.workspaceId,
        auth.user!,
        ruleId,
        dto,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: err.message };
      }
      throw err;
    }
  }

  @Delete('rules/:id')
  @MinWorkspaceRole('Developer')
  async deleteRule(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') ruleId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.notificationsService.deleteRule(
        access.workspaceId,
        auth.user!,
        ruleId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: err.message };
      }
      throw err;
    }
  }

  @Post(':id/read')
  @HttpCode(200)
  @MinWorkspaceRole('Viewer')
  async markRead(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') notificationId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.notificationsService.markRead(
        access.workspaceId,
        auth.user!.id,
        notificationId
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Notification not found' };
      }
      throw err;
    }
  }
}
