import crypto from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Model } from 'mongoose';
import {
  getApiConfig,
  JwtAuthGuard,
  RequireWorkspaceRole,
  SecurityModelsImport,
  WorkspaceRoleGuard,
  type AuthedRequest,
} from '../../common/security.js';
import { ApiKeySchema, AuditLogSchema, MembershipSchema, WorkspaceSchema } from '../../schemas/index.js';

export class CreateWorkspaceDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;
}

export class CreateApiKeyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsIn(['*', 'events:write', 'events:read', 'endpoints:read', 'endpoints:write'], { each: true })
  scopes!: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number;
}

@ApiTags('workspaces')
@Controller()
@UseGuards(JwtAuthGuard)
export class WorkspacesController {
  constructor(
    @InjectModel('Workspace') private readonly wsModel: Model<Record<string, unknown>>,
    @InjectModel('Membership') private readonly memModel: Model<Record<string, unknown>>,
    @InjectModel('ApiKey') private readonly keyModel: Model<Record<string, unknown>>,
    @InjectModel('AuditLog') private readonly auditModel: Model<Record<string, unknown>>
  ) {}

  @Get('workspaces')
  async list(@Req() req: AuthedRequest) {
    const userId = req.auth!.userId!;
    const memberships = (await this.memModel
      .find({ userId })
      .lean()) as unknown as Array<{ workspaceId: string; role: string }>;
    const workspaces = await this.wsModel
      .find({ id: { $in: memberships.map((m) => m.workspaceId) } }, { _id: 0 })
      .lean();
    return { items: workspaces };
  }

  @Post('workspaces')
  async create(@Req() req: AuthedRequest, @Body() dto: CreateWorkspaceDto) {
    const userId = req.auth!.userId!;
    const id = `ws_${crypto.randomUUID().slice(0, 16)}`;
    const ws = await this.wsModel.create({
      id,
      name: dto.name.trim(),
      slug: `ws-${crypto.randomBytes(3).toString('hex')}`,
      ownerId: userId,
    });
    await this.memModel.create({
      id: `mem_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId: id,
      userId,
      role: 'Owner',
    });
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId: id,
      actorId: userId,
      action: 'workspace.created',
      resourceType: 'workspace',
      resourceId: id,
    });
    return { workspace: ws };
  }

  @Get('api-keys')
  @UseGuards(WorkspaceRoleGuard)
  @RequireWorkspaceRole('Viewer')
  async listKeys(@Req() req: AuthedRequest) {
    const items = await this.keyModel
      .find({ workspaceId: req.auth!.workspaceId! }, { keyHash: 0, _id: 0 })
      .lean();
    return { items };
  }

  @Post('api-keys')
  @UseGuards(WorkspaceRoleGuard)
  @RequireWorkspaceRole('Admin')
  async createKey(@Req() req: AuthedRequest, @Body() body: CreateApiKeyDto) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    const userId = req.auth!.userId!;
    const rawKey = `hr_live_${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = crypto.createHmac('sha256', cfg.apiKeyPepper).update(rawKey).digest('hex');
    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;
    const doc = await this.keyModel.create({
      id: `key_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      name: body.name.trim(),
      keyPrefix: rawKey.slice(0, 15),
      keyHash,
      scopes: body.scopes,
      createdByUserId: userId,
      expiresAt,
    });
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: userId,
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: doc.id,
    });
    return { id: doc.id, keyPrefix: doc.keyPrefix, expiresAt, rawKey };
  }

  @Delete('api-keys/:id')
  @UseGuards(WorkspaceRoleGuard)
  @RequireWorkspaceRole('Admin')
  async revokeKey(@Req() req: AuthedRequest, @Param('id') id: string) {
    const workspaceId = req.auth!.workspaceId!;
    const userId = req.auth!.userId!;
    const result = await this.keyModel.updateOne(
      { id, workspaceId, revokedAt: null },
      { $set: { revokedAt: new Date().toISOString() } }
    );
    if (result.matchedCount === 0) {
      throw new NotFoundException('API key not found or already revoked');
    }
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: userId,
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: id,
    });
    return { ok: true };
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: 'Workspace', schema: WorkspaceSchema },
      { name: 'Membership', schema: MembershipSchema },
      { name: 'ApiKey', schema: ApiKeySchema },
      { name: 'AuditLog', schema: AuditLogSchema },
    ]),
  ],
  controllers: [WorkspacesController],
  providers: [JwtAuthGuard, WorkspaceRoleGuard],
})
export class WorkspacesModule {}
