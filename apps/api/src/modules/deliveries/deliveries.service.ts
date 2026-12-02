import { Inject, Injectable } from '@nestjs/common';
import { ApiDomainError, NotFoundError } from '../../common/errors.js';
import { sanitizeEndpoint } from '../../common/http-helpers.js';
import type { DeliveryDoc, UserDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type { BulkReplayDlqDto } from './dto/deliveries.dto.js';

@Injectable()
export class DeliveriesService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
  ) {}

  async listDeliveries(params: {
    workspaceId: string;
    endpointId?: string;
    eventId?: string;
    status?: string;
    cursor?: string;
    limit: number;
  }) {
    return this.db.listDeliveries(params);
  }

  async getDeliveryDetails(workspaceId: string, deliveryId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }
    const [attempts, event, endpoint] = await Promise.all([
      this.db.listDeliveryAttempts(workspaceId, delivery.id),
      this.db.findEventById(workspaceId, delivery.eventId),
      this.db.findEndpointById(workspaceId, delivery.endpointId),
    ]);
    return {
      delivery,
      attempts,
      event,
      endpoint: endpoint ? sanitizeEndpoint(endpoint) : null,
    };
  }

  async getDeliveryAttempts(workspaceId: string, deliveryId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }
    const items = await this.db.listDeliveryAttempts(workspaceId, delivery.id);
    return { items };
  }

  async retryDelivery(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }
    this.deliveryEngine.cancelLocalScheduled(delivery.id);
    await this.db.enqueueOutboxForReplay(delivery);
    this.deliveryEngine.triggerOutboxSoon();
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'delivery.manual_retry',
      resourceType: 'delivery',
      resourceId: delivery.id,
      correlationId,
      metadata: { previousStatus: delivery.status },
    });
    return { ok: true, status: 'queued' };
  }

  async replayDelivery(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }
    this.deliveryEngine.cancelLocalScheduled(delivery.id);
    await this.db.updateDelivery(delivery.id, {
      maxAttempts: delivery.attemptCount + this.config.maxAttempts,
    });
    await this.db.enqueueOutboxForReplay(delivery);
    this.deliveryEngine.triggerOutboxSoon();
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'delivery.replayed',
      resourceType: 'delivery',
      resourceId: delivery.id,
      correlationId,
      metadata: { previousStatus: delivery.status },
    });
    return { ok: true, status: 'queued' };
  }

  async cancelDelivery(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }
    if (delivery.status !== 'queued' && delivery.status !== 'retrying') {
      throw new ApiDomainError(
        400,
        'InvalidState',
        `Cannot cancel delivery in status "${delivery.status}"`
      );
    }
    this.deliveryEngine.cancelLocalScheduled(delivery.id);
    const updated = await this.db.updateDelivery(delivery.id, {
      status: 'cancelled',
      completedAt: new Date().toISOString(),
      nextAttemptAt: null,
      lastError: `Cancelled by ${user.email}`,
    });
    await this.db.updateEventStatus(workspaceId, delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'delivery.cancelled',
      resourceType: 'delivery',
      resourceId: delivery.id,
      correlationId,
      metadata: {},
    });
    return { delivery: updated };
  }

  async listDlq(params: {
    workspaceId: string;
    endpointId?: string;
    eventId?: string;
    cursor?: string;
    limit: number;
  }) {
    return this.db.listDeliveries({
      ...params,
      status: 'dlq',
    });
  }

  async replayDlqItem(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery || delivery.status !== 'dlq') {
      throw new NotFoundError('DLQ delivery not found');
    }
    await this.db.updateDelivery(delivery.id, {
      maxAttempts: delivery.attemptCount + this.config.maxAttempts,
    });
    await this.db.enqueueOutboxForReplay(delivery);
    this.deliveryEngine.triggerOutboxSoon();
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'dlq.replayed',
      resourceType: 'delivery',
      resourceId: delivery.id,
      correlationId,
      metadata: { endpointId: delivery.endpointId, eventId: delivery.eventId },
    });
    return { ok: true, deliveryId: delivery.id };
  }

  async bulkReplayDlq(
    workspaceId: string,
    user: UserDoc,
    dto: BulkReplayDlqDto,
    correlationId: string
  ) {
    let targets: DeliveryDoc[];
    if (dto.deliveryIds && dto.deliveryIds.length > 0) {
      const fetched = await Promise.all(
        dto.deliveryIds.map((id) => this.db.findDeliveryById(workspaceId, id))
      );
      targets = fetched.filter((d): d is DeliveryDoc => Boolean(d && d.status === 'dlq'));
    } else {
      const list = await this.db.listDeliveries({
        workspaceId,
        endpointId: dto.endpointId,
        status: 'dlq',
        limit: 50,
      });
      targets = list.items;
    }

    for (const del of targets) {
      await this.db.updateDelivery(del.id, {
        maxAttempts: del.attemptCount + this.config.maxAttempts,
      });
      await this.db.enqueueOutboxForReplay(del);
    }
    if (targets.length > 0) {
      this.deliveryEngine.triggerOutboxSoon();
    }

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'dlq.bulk_replayed',
      resourceType: 'dlq',
      resourceId: workspaceId,
      correlationId,
      metadata: { count: targets.length, endpointId: dto.endpointId || null },
    });

    return { ok: true, replayedCount: targets.length };
  }
}
