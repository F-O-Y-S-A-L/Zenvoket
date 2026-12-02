import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Model } from 'mongoose';
import { assertSafeDestinationUrl, encryptSecret, SsrfValidationError, type EncryptedSecret } from '@hookrelay/shared';
import {
  getApiConfig,
  JwtAuthGuard,
  RequireWorkspaceRole,
  SecurityModelsImport,
  WorkspaceRoleGuard,
  type AuthedRequest,
} from '../../common/security.js';
import { AuditLogSchema, EndpointSchema, MembershipSchema } from '../../schemas/index.js';

export class CreateEndpointDto {
  @IsString()
  @MinLength(8)
  @MaxLength(2048)
  url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  subscribedEventTypes?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  rateLimitPerMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(30000)
  timeoutMs?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxConcurrency?: number;
}

export class UpdateEndpointDto {
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(2048)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsIn(['enabled', 'disabled'])
  status?: 'enabled' | 'disabled';

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  subscribedEventTypes?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  rateLimitPerMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(30000)
  timeoutMs?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxConcurrency?: number;
}

@ApiTags('endpoints')
@Controller('endpoints')
@UseGuards(JwtAuthGuard, WorkspaceRoleGuard)
export class EndpointsController {
  constructor(
    @InjectModel('Endpoint') private readonly endpointModel: Model<Record<string, unknown>>,
    @InjectModel('AuditLog') private readonly auditModel: Model<Record<string, unknown>>
  ) {}

  @Get()
  @RequireWorkspaceRole('Viewer')
  async list(@Req() req: AuthedRequest) {
    const items = await this.endpointModel
      .find({ workspaceId: req.auth!.workspaceId! }, { encryptedSecret: 0, previousEncryptedSecret: 0, _id: 0 })
      .lean();
    return { items };
  }

  @Post()
  @RequireWorkspaceRole('Developer')
  async create(@Req() req: AuthedRequest, @Body() body: CreateEndpointDto) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    try {
      await assertSafeDestinationUrl(body.url, cfg.allowHttpWebhooks);
    } catch (err: unknown) {
      if (err instanceof SsrfValidationError) throw new BadRequestException(err.message);
      throw err;
    }

    const rawSecret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
    const encryptedSecret = encryptSecret(rawSecret, cfg.signingMasterKey, cfg.signingKeyVersion);
    const created = await this.endpointModel.create({
      id: `ep_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      url: body.url.trim(),
      description: body.description?.trim() || '',
      subscribedEventTypes: body.subscribedEventTypes || ['*'],
      rateLimitPerMinute: body.rateLimitPerMinute ?? 120,
      timeoutMs: body.timeoutMs ?? cfg.defaultTimeoutMs,
      maxConcurrency: body.maxConcurrency ?? 5,
      encryptedSecret,
    });
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: req.auth!.userId!,
      action: 'endpoint.created',
      resourceType: 'endpoint',
      resourceId: created.id,
    });
    return { id: created.id, url: created.url, signingSecret: rawSecret };
  }

  @Patch(':id')
  @RequireWorkspaceRole('Developer')
  async update(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: UpdateEndpointDto) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    if (dto.url) {
      try {
        await assertSafeDestinationUrl(dto.url, cfg.allowHttpWebhooks);
      } catch (err: unknown) {
        if (err instanceof SsrfValidationError) throw new BadRequestException(err.message);
        throw err;
      }
    }

    const safeUpdate: Record<string, unknown> = {};
    if (dto.url !== undefined) safeUpdate.url = dto.url.trim();
    if (dto.description !== undefined) safeUpdate.description = dto.description.trim();
    if (dto.status !== undefined) safeUpdate.status = dto.status;
    if (dto.subscribedEventTypes !== undefined) safeUpdate.subscribedEventTypes = dto.subscribedEventTypes;
    if (dto.rateLimitPerMinute !== undefined) safeUpdate.rateLimitPerMinute = dto.rateLimitPerMinute;
    if (dto.timeoutMs !== undefined) safeUpdate.timeoutMs = dto.timeoutMs;
    if (dto.maxConcurrency !== undefined) safeUpdate.maxConcurrency = dto.maxConcurrency;

    if (Object.keys(safeUpdate).length === 0) {
      throw new BadRequestException('No updatable endpoint fields provided');
    }

    const res = await this.endpointModel.updateOne({ id, workspaceId }, { $set: safeUpdate });
    if (res.matchedCount === 0) {
      throw new NotFoundException('Endpoint not found');
    }
    return { ok: true };
  }

  @Post(':id/rotate-secret')
  @RequireWorkspaceRole('Admin')
  async rotateSecret(@Req() req: AuthedRequest, @Param('id') id: string) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    const existing = (await this.endpointModel
      .findOne({ id, workspaceId })
      .lean()) as unknown as { id: string; encryptedSecret: EncryptedSecret } | null;
    if (!existing) throw new NotFoundException('Endpoint not found');

    const newSecret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
    const newEncrypted = encryptSecret(newSecret, cfg.signingMasterKey, cfg.signingKeyVersion);
    await this.endpointModel.updateOne(
      { id, workspaceId },
      {
        $set: {
          previousEncryptedSecret: existing.encryptedSecret,
          encryptedSecret: newEncrypted,
          secretRotatedAt: new Date().toISOString(),
        },
      }
    );
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: req.auth!.userId!,
      action: 'endpoint.secret_rotated',
      resourceType: 'endpoint',
      resourceId: id,
    });
    return { ok: true, signingSecret: newSecret };
  }

  @Delete(':id')
  @RequireWorkspaceRole('Admin')
  async remove(@Req() req: AuthedRequest, @Param('id') id: string) {
    const workspaceId = req.auth!.workspaceId!;
    const res = await this.endpointModel.deleteOne({ id, workspaceId });
    if (res.deletedCount === 0) {
      throw new NotFoundException('Endpoint not found');
    }
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: req.auth!.userId!,
      action: 'endpoint.deleted',
      resourceType: 'endpoint',
      resourceId: id,
    });
    return { ok: true };
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: 'Endpoint', schema: EndpointSchema },
      { name: 'Membership', schema: MembershipSchema },
      { name: 'AuditLog', schema: AuditLogSchema },
    ]),
  ],
  controllers: [EndpointsController],
  providers: [JwtAuthGuard, WorkspaceRoleGuard],
})
export class EndpointsModule {}
