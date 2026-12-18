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
import { NotFoundError } from '../../common/errors.js';
import { UserAuthGuard, WorkspaceAccessGuard } from '../../common/guards/auth.guards.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthContext,
  RequestWithContext,
  WorkspaceAccessContext,
} from '../../common/types.js';
import {
  createEndpointSchema,
  testConnectionSchema,
  updateEndpointSchema,
  type CreateEndpointDto,
  type TestConnectionDto,
  type UpdateEndpointDto,
} from './dto/endpoints.dto.js';
import { EndpointsService } from './endpoints.service.js';

@Controller('endpoints')
@UseGuards(UserAuthGuard, WorkspaceAccessGuard)
export class EndpointsController {
  constructor(@Inject(EndpointsService) private readonly endpointsService: EndpointsService) {}

  @Get()
  @MinWorkspaceRole('Viewer')
  async list(@CurrentWorkspaceAccess() access: WorkspaceAccessContext) {
    return this.endpointsService.listEndpoints(access.workspaceId);
  }

  @Post('test-connection')
  @HttpCode(200)
  @MinWorkspaceRole('Developer')
  async testConnection(@Body(new ZodValidationPipe(testConnectionSchema)) dto: TestConnectionDto) {
    return this.endpointsService.testConnection(dto);
  }

  @Post()
  @HttpCode(201)
  @MinWorkspaceRole('Developer')
  async create(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Body(new ZodValidationPipe(createEndpointSchema)) dto: CreateEndpointDto
  ) {
    return this.endpointsService.createEndpoint(
      access.workspaceId,
      auth.user!,
      dto,
      req.correlationId || ''
    );
  }

  @Get(':id')
  @MinWorkspaceRole('Viewer')
  async getOne(
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.endpointsService.getEndpointDetails(access.workspaceId, endpointId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Endpoint not found' };
      }
      throw err;
    }
  }

  @Patch(':id')
  @MinWorkspaceRole('Developer')
  async update(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string,
    @Body(new ZodValidationPipe(updateEndpointSchema)) dto: UpdateEndpointDto,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.endpointsService.updateEndpoint(
        access.workspaceId,
        auth.user!,
        endpointId,
        dto,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Endpoint not found' };
      }
      throw err;
    }
  }

  @Delete(':id')
  @MinWorkspaceRole('Admin')
  async remove(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string
  ) {
    return this.endpointsService.deleteEndpoint(
      access.workspaceId,
      auth.user!,
      endpointId,
      req.correlationId || ''
    );
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  @MinWorkspaceRole('Admin')
  async rotateSecret(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.endpointsService.rotateSecret(
        access.workspaceId,
        auth.user!,
        endpointId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Endpoint not found' };
      }
      throw err;
    }
  }

  @Post(':id/rotate-agent-token')
  @HttpCode(200)
  @MinWorkspaceRole('Admin')
  async rotateAgentToken(
    @Req() req: RequestWithContext,
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.endpointsService.rotateAgentToken(
        access.workspaceId,
        auth.user!,
        endpointId,
        req.correlationId || ''
      );
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Endpoint not found' };
      }
      throw err;
    }
  }

  @Post(':id/test')
  @HttpCode(201)
  @MinWorkspaceRole('Developer')
  async sendTest(
    @CurrentAuth() auth: AuthContext,
    @CurrentWorkspaceAccess() access: WorkspaceAccessContext,
    @Param('id') endpointId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    try {
      return await this.endpointsService.sendTestPing(access.workspaceId, auth.user!, endpointId);
    } catch (err) {
      if (err instanceof NotFoundError) {
        res.status(404);
        return { error: 'NotFound', message: 'Endpoint not found' };
      }
      throw err;
    }
  }
}
