import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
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
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import { createApiKeySchema, type CreateApiKeyDto } from './dto/workspaces.dto.js';
import { WorkspacesService } from './workspaces.service.js';

@Controller('api-keys')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class ApiKeysController {
  constructor(@Inject(WorkspacesService) private readonly workspacesService: WorkspacesService) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async listKeys(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.workspacesService.listApiKeys(access.workspaceId);
  }

  @Post()
  @HttpCode(201)
  @MinWorkspaceRole('Admin')
  async createKey(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(createApiKeySchema)) dto: CreateApiKeyDto
  ) {
    return this.workspacesService.createApiKey(
      access.workspaceId,
      auth.user!,
      dto,
      req.correlationId || ''
    );
  }

  @Delete(':id')
  @MinWorkspaceRole('Admin')
  async revokeKey(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') keyId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const result = await this.workspacesService.revokeApiKey(
      access.workspaceId,
      auth.user!,
      keyId,
      req.correlationId || ''
    );
    if (!result) {
      res.status(404);
      return { error: 'NotFound', message: 'API key not found or already revoked' };
    }
    return result;
  }

  @Post(':id/rotate')
  @HttpCode(200)
  @MinWorkspaceRole('Admin')
  async rotateKey(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') keyId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const result = await this.workspacesService.rotateApiKey(
      access.workspaceId,
      auth.user!,
      keyId,
      req.correlationId || ''
    );
    if (!result) {
      res.status(404);
      return { error: 'NotFound', message: 'API key not found' };
    }
    return result;
  }
}
