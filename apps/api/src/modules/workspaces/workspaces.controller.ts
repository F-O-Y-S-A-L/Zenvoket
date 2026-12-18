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
import {
  acceptInvitationSchema,
  createInvitationSchema,
  createWorkspaceSchema,
  transferOwnershipSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
  type AcceptInvitationDto,
  type CreateInvitationDto,
  type CreateWorkspaceDto,
  type TransferOwnershipDto,
  type UpdateMemberRoleDto,
  type UpdateWorkspaceDto,
} from './dto/workspaces.dto.js';
import { WorkspacesService } from './workspaces.service.js';

@Controller('workspaces')
@UseGuards(UserAuthGuard)
export class WorkspacesController {
  constructor(@Inject(WorkspacesService) private readonly workspacesService: WorkspacesService) {}

  @Get()
  async listWorkspaces(@CurrentAuth() auth: AuthContext) {
    const items = await this.workspacesService.listForUser(auth.user!.id);
    return { items };
  }

  @Post()
  @HttpCode(201)
  async createWorkspace(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createWorkspaceSchema)) dto: CreateWorkspaceDto
  ) {
    return this.workspacesService.createWorkspace(auth.user!, dto, req.correlationId || '');
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async acceptInvitation(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(acceptInvitationSchema, () => 'Invitation token required'))
    dto: AcceptInvitationDto
  ) {
    return this.workspacesService.acceptInvitation(auth.user!, dto.token, req.correlationId || '');
  }

  @Get(':id')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Viewer', { useParamId: true })
  async getWorkspace(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.workspacesService.getWorkspaceDetails(access.workspaceId, access.role);
  }

  @Patch(':id')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Admin', { useParamId: true })
  async updateWorkspace(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(updateWorkspaceSchema)) dto: UpdateWorkspaceDto
  ) {
    return this.workspacesService.updateWorkspace(
      access.workspaceId,
      auth.user!,
      { name: dto.name, dlqRetentionDays: dto.dlqRetentionDays },
      req.correlationId || ''
    );
  }

  @Delete(':id')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Owner', { useParamId: true })
  async deleteWorkspace(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.workspacesService.deleteWorkspace(access.workspaceId);
  }

  @Get(':id/members')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Viewer', { useParamId: true })
  async listMembers(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.workspacesService.listMembersAndInvitations(access.workspaceId);
  }

  @Post(':id/invitations')
  @HttpCode(201)
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Admin', { useParamId: true })
  async createInvitation(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(createInvitationSchema)) dto: CreateInvitationDto
  ) {
    return this.workspacesService.createInvitation(
      access.workspaceId,
      auth.user!,
      dto,
      req.correlationId || ''
    );
  }

  @Patch(':id/members/:userId/role')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Admin', { useParamId: true })
  async updateMemberRole(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('userId') targetUserId: string,
    @Body(new ZodValidationPipe(updateMemberRoleSchema)) dto: UpdateMemberRoleDto
  ) {
    return this.workspacesService.updateMemberRole(
      access.workspaceId,
      auth.user!,
      targetUserId,
      dto.role,
      req.correlationId || ''
    );
  }

  @Delete(':id/members/:userId')
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Admin', { useParamId: true })
  async removeMember(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('userId') targetUserId: string
  ) {
    return this.workspacesService.removeMember(
      access.workspaceId,
      auth.user!,
      targetUserId,
      req.correlationId || ''
    );
  }

  @Post(':id/transfer-ownership')
  @HttpCode(200)
  @UseGuards(WorkspaceAccessGuard)
  @MinWorkspaceRole('Owner', { useParamId: true })
  async transferOwnership(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(transferOwnershipSchema, () => 'newOwnerUserId required'))
    dto: TransferOwnershipDto,
    @Res({ passthrough: true }) _res: Response
  ) {
    return this.workspacesService.transferOwnership(
      access.workspaceId,
      auth.user!,
      dto.newOwnerUserId,
      req.correlationId || ''
    );
  }
}
