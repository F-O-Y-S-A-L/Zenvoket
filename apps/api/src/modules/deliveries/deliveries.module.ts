import crypto from 'node:crypto';
import {
  Controller,
  Get,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import type { Model } from 'mongoose';
import {
  getApiConfig,
  JwtAuthGuard,
  parseIsoDateOrThrow,
  parsePositiveIntOrDefault,
  RequireWorkspaceRole,
  SecurityModelsImport,
  WorkspaceRoleGuard,
  type AuthedRequest,
} from '../../common/security.js';
import { AuditLogSchema, DeliveryAttemptSchema, DeliverySchema, OutboxRecordSchema } from '../../schemas/index.js';

@ApiTags('deliveries')
@Controller()
@UseGuards(JwtAuthGuard, WorkspaceRoleGuard)
export class DeliveriesController {
  constructor(
    @InjectModel('Delivery') private readonly deliveryModel: Model<Record<string, unknown>>,
    @InjectModel('DeliveryAttempt') private readonly attemptModel: Model<Record<string, unknown>>,
    @InjectModel('OutboxRecord') private readonly outboxModel: Model<Record<string, unknown>>,
    @InjectModel('AuditLog') private readonly auditModel: Model<Record<string, unknown>>
  ) {}

  @Get('deliveries')
  @RequireWorkspaceRole('Viewer')
  async list(
    @Req() req: AuthedRequest,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string
  ) {
    const query: Record<string, unknown> = { workspaceId: req.auth!.workspaceId! };
    if (status) query.status = status;
    const cursorDate = parseIsoDateOrThrow(cursor, 'cursor');
    if (cursorDate) query.createdAt = { $lt: cursorDate };
    const limit = parsePositiveIntOrDefault(limitRaw, 25, 200);
    const items = await this.deliveryModel
      .find(query, { _id: 0 })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return { items };
  }

  @Get('deliveries/:id/attempts')
  @RequireWorkspaceRole('Viewer')
  async attempts(@Req() req: AuthedRequest, @Param('id') id: string) {
    const items = await this.attemptModel
      .find({ workspaceId: req.auth!.workspaceId!, deliveryId: id }, { _id: 0 })
      .sort({ attemptNumber: 1 })
      .lean();
    return { items };
  }

  @Get('dlq')
  @RequireWorkspaceRole('Viewer')
  async listDlq(@Req() req: AuthedRequest, @Query('limit') limitRaw?: string) {
    const limit = parsePositiveIntOrDefault(limitRaw, 50, 200);
    const items = await this.deliveryModel
      .find({ workspaceId: req.auth!.workspaceId!, status: 'dlq' }, { _id: 0 })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return { items };
  }

  @Post('dlq/:id/replay')
  @RequireWorkspaceRole('Developer')
  async replayDlq(@Req() req: AuthedRequest, @Param('id') id: string) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    const del = (await this.deliveryModel
      .findOne({ id, workspaceId, status: 'dlq' })
      .lean()) as unknown as { id: string; eventId: string; endpointId: string; attemptCount?: number } | null;
    if (!del) throw new NotFoundException('DLQ delivery not found');

    await this.deliveryModel.updateOne(
      { id, workspaceId },
      {
        $set: {
          status: 'queued',
          maxAttempts: (del.attemptCount || 0) + cfg.maxAttempts,
          dlqReason: null,
          dlqEnteredAt: null,
          completedAt: null,
          nextAttemptAt: new Date().toISOString(),
        },
      }
    );
    await this.outboxModel.create({
      id: `out_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      eventId: del.eventId,
      deliveryId: del.id,
      topic: 'webhook.delivery',
      payload: { deliveryId: del.id, workspaceId, eventId: del.eventId, endpointId: del.endpointId },
      status: 'pending',
    });
    await this.auditModel.create({
      id: `aud_${crypto.randomUUID().slice(0, 16)}`,
      workspaceId,
      actorId: req.auth!.userId!,
      action: 'dlq.replayed',
      resourceType: 'delivery',
      resourceId: del.id,
    });
    return { ok: true };
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: 'Delivery', schema: DeliverySchema },
      { name: 'DeliveryAttempt', schema: DeliveryAttemptSchema },
      { name: 'OutboxRecord', schema: OutboxRecordSchema },
      { name: 'AuditLog', schema: AuditLogSchema },
    ]),
  ],
  controllers: [DeliveriesController],
  providers: [JwtAuthGuard, WorkspaceRoleGuard],
})
export class DeliveriesModule {}
