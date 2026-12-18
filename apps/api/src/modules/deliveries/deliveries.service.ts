import { Inject, Injectable } from '@nestjs/common';
import { ApiDomainError, ConflictError, NotFoundError } from '../../common/errors.js';
import { sanitizeEndpoint } from '../../common/http-helpers.js';
import { RealtimeBusService } from '../../common/realtime-bus.service.js';
import type { UserDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type { BulkReplayDlqDto } from './dto/deliveries.dto.js';

@Injectable()
export class DeliveriesService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService
  ) {}

  private async publishDeliveryAndEvent(workspaceId: string, deliveryId: string, eventId: string) {
    const now = new Date().toISOString();
    const [latestDelivery, updatedEvent] = await Promise.all([
      this.db.findDeliveryById(workspaceId, deliveryId),
      this.db.updateEventStatus(workspaceId, eventId),
    ]);
    if (latestDelivery) {
      this.realtimeBus.publish({
        kind: 'delivery.updated',
        workspaceId,
        delivery: latestDelivery,
        timestamp: now,
      });
    }
    if (updatedEvent) {
      this.realtimeBus.publish({
        kind: 'event.updated',
        workspaceId,
        event: updatedEvent,
        timestamp: now,
      });
    }
  }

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
    const existing = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!existing) {
      throw new NotFoundError('Delivery not found');
    }

    const claim = await this.db.claimDeliveryForManualRetryOrReplay(workspaceId, deliveryId, {
      allowedStatuses: ['failed', 'cancelled', 'retrying', 'dlq'],
    });
    if (claim.state === 'not_found') {
      throw new NotFoundError('Delivery not found');
    }
    if (claim.state === 'conflict') {
      throw new ConflictError(
        `Delivery is currently "${claim.currentStatus}" and cannot be retried concurrently`
      );
    }

    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'delivery.manual_retry',
      resourceType: 'delivery',
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        previousStatus: existing.status,
        jobGeneration: claim.delivery.jobGeneration ?? 0,
      },
    });
    return { ok: true, status: 'queued', delivery: claim.delivery };
  }

  async replayDelivery(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const delivery = await this.db.findDeliveryById(workspaceId, deliveryId);
    if (!delivery) {
      throw new NotFoundError('Delivery not found');
    }

    if (delivery.status === 'dlq') {
      const claim = await this.db.claimDlqDeliveryForReplay(
        workspaceId,
        delivery.id,
        this.config.maxAttempts
      );
      if (claim.state === 'not_found') {
        throw new NotFoundError('Delivery not found');
      }
      if (claim.state === 'conflict') {
        throw new ConflictError(
          `Delivery is already in "${claim.currentStatus}" state and cannot be replayed concurrently`
        );
      }
      this.deliveryEngine.triggerOutboxSoon();
      await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
      await this.db.appendAuditLog({
        workspaceId,
        actorId: user.id,
        actorType: 'user',
        actorLabel: user.email,
        action: 'delivery.replayed',
        resourceType: 'delivery',
        resourceId: claim.delivery.id,
        correlationId,
        metadata: {
          previousStatus: delivery.status,
          dlqReplayCount: claim.delivery.dlqReplayCount,
          jobGeneration: claim.delivery.jobGeneration ?? 0,
        },
      });
      return { ok: true, status: 'queued', delivery: claim.delivery };
    }

    const claim = await this.db.claimDeliveryForManualRetryOrReplay(workspaceId, delivery.id, {
      additionalAttempts: this.config.maxAttempts,
    });
    if (claim.state === 'not_found') {
      throw new NotFoundError('Delivery not found');
    }
    if (claim.state === 'conflict') {
      throw new ConflictError(
        `Delivery is currently "${claim.currentStatus}" and cannot be replayed concurrently`
      );
    }

    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'delivery.replayed',
      resourceType: 'delivery',
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        previousStatus: delivery.status,
        jobGeneration: claim.delivery.jobGeneration ?? 0,
      },
    });
    return { ok: true, status: 'queued', delivery: claim.delivery };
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
    await this.deliveryEngine.cancelScheduledDelivery(delivery.id);
    const updated = await this.db.updateDelivery(delivery.id, {
      status: 'cancelled',
      completedAt: new Date().toISOString(),
      nextAttemptAt: null,
      lastError: `Cancelled by ${user.email}`,
    });
    await this.publishDeliveryAndEvent(workspaceId, delivery.id, delivery.eventId);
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
    eventType?: string;
    search?: string;
    recoveryStatus?: 'all' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed';
    fromIso?: string;
    toIso?: string;
    cursor?: string;
    limit: number;
  }) {
    return this.db.listDlqDeliveries(params);
  }

  async replayDlqItem(workspaceId: string, user: UserDoc, deliveryId: string, correlationId: string) {
    const claim = await this.db.claimDlqDeliveryForReplay(
      workspaceId,
      deliveryId,
      this.config.maxAttempts
    );
    if (claim.state === 'not_found') {
      throw new NotFoundError('DLQ delivery not found');
    }
    if (claim.state === 'conflict') {
      throw new ConflictError(
        `DLQ delivery is already in "${claim.currentStatus}" state and cannot be replayed concurrently`
      );
    }

    this.deliveryEngine.triggerOutboxSoon();
    await this.publishDeliveryAndEvent(workspaceId, claim.delivery.id, claim.delivery.eventId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'dlq.replayed',
      resourceType: 'delivery',
      resourceId: claim.delivery.id,
      correlationId,
      metadata: {
        endpointId: claim.delivery.endpointId,
        eventId: claim.delivery.eventId,
        dlqReplayCount: claim.delivery.dlqReplayCount || 1,
        jobGeneration: claim.delivery.jobGeneration ?? 0,
      },
    });
    return { ok: true, deliveryId: claim.delivery.id, delivery: claim.delivery };
  }

  async bulkReplayDlq(
    workspaceId: string,
    user: UserDoc,
    dto: BulkReplayDlqDto,
    correlationId: string
  ) {
    let candidateIds: string[];
    if (dto.deliveryIds && dto.deliveryIds.length > 0) {
      candidateIds = Array.from(new Set(dto.deliveryIds));
    } else {
      const list = await this.db.listDlqDeliveries({
        workspaceId,
        endpointId: dto.endpointId,
        eventType: dto.eventType,
        recoveryStatus: dto.recoveryStatus || 'in_dlq',
        limit: 50,
      });
      candidateIds = list.items.map((d) => d.id);
    }

    const replayedIds: string[] = [];
    let skippedConflictCount = 0;

    for (const delId of candidateIds) {
      const claim = await this.db.claimDlqDeliveryForReplay(
        workspaceId,
        delId,
        this.config.maxAttempts
      );
      if (claim.state === 'claimed') {
        replayedIds.push(delId);
        await this.publishDeliveryAndEvent(workspaceId, delId, claim.delivery.eventId);
      } else if (claim.state === 'conflict') {
        skippedConflictCount++;
      }
    }

    if (replayedIds.length > 0) {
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
      metadata: {
        count: replayedIds.length,
        skippedConflictCount,
        endpointId: dto.endpointId || null,
        eventType: dto.eventType || null,
      },
    });

    return {
      ok: true,
      replayedCount: replayedIds.length,
      skippedConflictCount,
      deliveryIds: replayedIds,
    };
  }

  async getDlqRetention(workspaceId: string) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    if (!ws) throw new NotFoundError('Workspace not found');
    return { retentionDays: ws.dlqRetentionDays ?? 30 };
  }

  async updateDlqRetention(
    workspaceId: string,
    user: UserDoc,
    retentionDays: number,
    correlationId: string
  ) {
    const updated = await this.db.updateWorkspace(workspaceId, { dlqRetentionDays: retentionDays });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'dlq.retention_updated',
      resourceType: 'workspace',
      resourceId: workspaceId,
      correlationId,
      metadata: { retentionDays: updated.dlqRetentionDays ?? retentionDays },
    });
    return { retentionDays: updated.dlqRetentionDays ?? retentionDays };
  }

  async cleanupDlq(
    workspaceId: string,
    user: UserDoc,
    olderThanDays: number | undefined,
    correlationId: string
  ) {
    const result = await this.db.cleanupExpiredDlq(workspaceId, olderThanDays);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'dlq.cleaned_up',
      resourceType: 'dlq',
      resourceId: workspaceId,
      correlationId,
      metadata: {
        deletedCount: result.deletedCount,
        retentionDays: result.retentionDays,
        cutoffIso: result.cutoffIso,
      },
    });
    return {
      ok: true,
      ...result,
    };
  }
}
