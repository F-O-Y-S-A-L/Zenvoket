import { Inject, Injectable } from '@nestjs/common';
import { ApiDomainError, NotFoundError } from '../../common/errors.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type { IngestEventDto } from './dto/events.dto.js';

@Injectable()
export class EventsService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
  ) {}

  async ingestEvent(workspaceId: string, dto: IngestEventDto, idempotencyKey: string | null) {
    const rawJson = JSON.stringify(dto.data);
    const payloadSizeBytes = Buffer.byteLength(rawJson, 'utf8');
    const ws = await this.db.getWorkspaceById(workspaceId);
    if (ws) {
      if (payloadSizeBytes > ws.quotas.maxPayloadBytes) {
        throw new ApiDomainError(
          413,
          'PayloadTooLarge',
          `Payload size ${payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`
        );
      }
      const usage = await this.db.getWorkspaceUsageThisMonth(workspaceId);
      if (usage.eventsThisMonth >= ws.quotas.maxEventsPerMonth) {
        throw new ApiDomainError(429, 'QuotaExceeded', 'Monthly workspace event quota exceeded');
      }
    }

    const result = await this.db.ingestEventAtomic({
      workspaceId,
      type: dto.type,
      data: dto.data,
      metadata: dto.metadata || {},
      idempotencyKey,
      payloadSizeBytes,
      maxAttempts: this.config.maxAttempts,
    });

    if (!result.deduplicated && result.outboxCount > 0) {
      this.deliveryEngine.triggerOutboxSoon();
    }

    return {
      deduplicated: result.deduplicated,
      payload: {
        eventId: result.event.id,
        deduplicated: result.deduplicated,
        event: result.event,
        scheduling: {
          matchedEndpoints: result.deliveries.length,
          deliveries: result.deliveries.map((d) => ({
            id: d.id,
            endpointId: d.endpointId,
            status: d.status,
          })),
        },
      },
    };
  }

  async listEvents(params: {
    workspaceId: string;
    type?: string;
    status?: string;
    search?: string;
    cursor?: string;
    limit: number;
  }) {
    return this.db.listEvents(params);
  }

  async getEventDetails(workspaceId: string, eventId: string) {
    const event = await this.db.findEventById(workspaceId, eventId);
    if (!event) {
      throw new NotFoundError('Event not found');
    }
    const deliveries = await this.db.listDeliveries({
      workspaceId,
      eventId: event.id,
      limit: 100,
    });
    return { event, deliveries: deliveries.items };
  }
}
