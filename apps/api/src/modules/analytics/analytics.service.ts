import { Inject, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
  ) {}

  async getOverview(params: {
    workspaceId: string;
    fromIso?: string;
    toIso?: string;
    endpointId?: string;
    eventType?: string;
  }) {
    const [data, queue, dlqRes] = await Promise.all([
      this.db.getWorkspaceAnalytics(params),
      this.deliveryEngine.getQueueMetrics(),
      this.db.listDlqDeliveries({ workspaceId: params.workspaceId, limit: 1 }),
    ]);
    return {
      ...data,
      queue,
      dlqSummary: dlqRes.summary,
    };
  }

  async getEventsAnalytics(params: {
    workspaceId: string;
    fromIso?: string;
    toIso?: string;
    eventType?: string;
  }) {
    const data = await this.db.getWorkspaceAnalytics(params);
    return { totalEvents: data.overview.totalEvents, series: data.series };
  }

  async getDeliveriesAnalytics(params: {
    workspaceId: string;
    fromIso?: string;
    toIso?: string;
    endpointId?: string;
    eventType?: string;
  }) {
    const [data, queue] = await Promise.all([
      this.db.getWorkspaceAnalytics(params),
      this.deliveryEngine.getQueueMetrics(),
    ]);
    return {
      overview: data.overview,
      series: data.series,
      endpointHealth: data.endpointHealth,
      queue,
    };
  }

  async listAuditLogs(params: {
    workspaceId: string;
    action?: string;
    cursor?: string;
    limit: number;
  }) {
    return this.db.listAuditLogs(params);
  }
}
