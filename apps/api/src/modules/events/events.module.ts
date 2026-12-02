import crypto from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  Headers,
  Module,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectConnection, InjectModel, MongooseModule } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { ClientSession, Connection, Model } from 'mongoose';
import {
  EventIngestorGuard,
  getApiConfig,
  JwtAuthGuard,
  parseIsoDateOrThrow,
  parsePositiveIntOrDefault,
  RequireWorkspaceRole,
  SecurityModelsImport,
  WorkspaceRoleGuard,
  type AuthedRequest,
} from '../../common/security.js';
import {
  ApiKeySchema,
  DeliverySchema,
  EndpointSchema,
  EventSchema,
  OutboxRecordSchema,
} from '../../schemas/index.js';

export class IngestEventDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message: 'Event type may contain letters, numbers, dots, underscores, and hyphens',
  })
  type!: string;

  @IsObject()
  data!: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

function matchesSubscription(subscriptions: string[], eventType: string): boolean {
  for (const pattern of subscriptions) {
    if (pattern === '*' || pattern === eventType) return true;
    if (pattern.endsWith('.*') && eventType.startsWith(pattern.slice(0, -1))) return true;
  }
  return false;
}

@ApiTags('events')
@Controller('events')
export class EventsController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel('Endpoint') private readonly endpointModel: Model<Record<string, unknown>>,
    @InjectModel('Event') private readonly eventModel: Model<Record<string, unknown>>,
    @InjectModel('Delivery') private readonly deliveryModel: Model<Record<string, unknown>>,
    @InjectModel('OutboxRecord') private readonly outboxModel: Model<Record<string, unknown>>
  ) {}

  @Post()
  @UseGuards(EventIngestorGuard)
  async ingest(
    @Req() req: AuthedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: IngestEventDto
  ) {
    const cfg = getApiConfig();
    const workspaceId = req.auth!.workspaceId!;
    const rawJson = JSON.stringify(body.data);
    const payloadSizeBytes = Buffer.byteLength(rawJson, 'utf8');
    if (payloadSizeBytes > cfg.maxPayloadBytes) {
      throw new PayloadTooLargeException(
        `Payload size ${payloadSizeBytes} exceeds limit ${cfg.maxPayloadBytes}`
      );
    }

    const cleanIdempotencyKey = idempotencyKey?.trim() || null;

    let supportsTransactions = false;
    if (this.connection.db) {
      const hello = await this.connection.db.admin().command({ hello: 1 }).catch(() => null);
      supportsTransactions = Boolean(hello?.setName);
    }

    const executeIngest = async (session: ClientSession | null) => {
      if (cleanIdempotencyKey) {
        const q = this.eventModel.findOne({ workspaceId, idempotencyKey: cleanIdempotencyKey });
        if (session) q.session(session);
        const existing = (await q.lean()) as unknown as { id: string } | null;
        if (existing) {
          return { eventId: existing.id, deduplicated: true };
        }
      }

      const eq = this.endpointModel.find({ workspaceId, status: 'enabled' });
      if (session) eq.session(session);
      const endpoints = (await eq.lean()) as unknown as Array<{
        id: string;
        subscribedEventTypes: string[];
      }>;
      const matched = endpoints.filter((e) => matchesSubscription(e.subscribedEventTypes || ['*'], body.type));

      const eventId = `evt_${crypto.randomUUID().slice(0, 18)}`;
      const eventRecord = {
        id: eventId,
        workspaceId,
        type: body.type,
        data: body.data,
        metadata: body.metadata || {},
        idempotencyKey: cleanIdempotencyKey,
        payloadSizeBytes,
        status: matched.length > 0 ? 'processing' : 'delivered',
      };

      const deliveries = matched.map((ep) => ({
        id: `del_${crypto.randomUUID().slice(0, 18)}`,
        workspaceId,
        eventId,
        endpointId: ep.id,
        eventType: body.type,
        status: 'queued',
        maxAttempts: cfg.maxAttempts,
      }));

      const outbox = deliveries.map((d) => ({
        id: `out_${crypto.randomUUID().slice(0, 18)}`,
        workspaceId,
        eventId,
        deliveryId: d.id,
        topic: 'webhook.delivery',
        payload: { deliveryId: d.id, workspaceId, eventId, endpointId: d.endpointId },
        status: 'pending',
      }));

      if (session) {
        await this.eventModel.create([eventRecord], { session });
        if (deliveries.length > 0) {
          await this.deliveryModel.insertMany(deliveries, { session });
          await this.outboxModel.insertMany(outbox, { session });
        }
      } else {
        await this.eventModel.create(eventRecord);
        if (deliveries.length > 0) {
          await this.deliveryModel.insertMany(deliveries);
          await this.outboxModel.insertMany(outbox);
        }
      }

      return { eventId, deduplicated: false, scheduledDeliveries: deliveries.length };
    };

    const session = supportsTransactions ? await this.connection.startSession() : null;
    try {
      if (session) {
        let response: Record<string, unknown> = {};
        await session.withTransaction(async () => {
          response = await executeIngest(session);
        });
        return response;
      }
      return await executeIngest(null);
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000 && cleanIdempotencyKey) {
        const existing = (await this.eventModel
          .findOne({ workspaceId, idempotencyKey: cleanIdempotencyKey })
          .lean()) as unknown as { id: string } | null;
        if (existing) {
          return { eventId: existing.id, deduplicated: true };
        }
      }
      throw err;
    } finally {
      if (session) await session.endSession();
    }
  }

  @Get()
  @UseGuards(JwtAuthGuard, WorkspaceRoleGuard)
  @RequireWorkspaceRole('Viewer')
  async list(
    @Req() req: AuthedRequest,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string
  ) {
    const workspaceId = req.auth!.workspaceId!;
    const limit = parsePositiveIntOrDefault(limitRaw, 25, 100);
    const cursorDate = parseIsoDateOrThrow(cursor, 'cursor');
    const query: Record<string, unknown> = { workspaceId };
    if (type) query.type = type;
    if (status) query.status = status;
    if (cursorDate) query.createdAt = { $lt: cursorDate };

    const rows = await this.eventModel
      .find(query, { _id: 0 })
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .lean();
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit) as Array<{ createdAt?: Date | string }>;
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last?.createdAt
        ? last.createdAt instanceof Date
          ? last.createdAt.toISOString()
          : String(last.createdAt)
        : null;
    return { items, nextCursor };
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, WorkspaceRoleGuard)
  @RequireWorkspaceRole('Viewer')
  async getOne(@Req() req: AuthedRequest, @Param('id') id: string) {
    const event = await this.eventModel.findOne({ id, workspaceId: req.auth!.workspaceId! }, { _id: 0 }).lean();
    if (!event) throw new NotFoundException('Event not found');
    const deliveries = await this.deliveryModel
      .find({ workspaceId: req.auth!.workspaceId!, eventId: id }, { _id: 0 })
      .lean();
    return { event, deliveries };
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: 'ApiKey', schema: ApiKeySchema },
      { name: 'Endpoint', schema: EndpointSchema },
      { name: 'Event', schema: EventSchema },
      { name: 'Delivery', schema: DeliverySchema },
      { name: 'OutboxRecord', schema: OutboxRecordSchema },
    ]),
  ],
  controllers: [EventsController],
  providers: [JwtAuthGuard, WorkspaceRoleGuard, EventIngestorGuard],
})
export class EventsModule {}
