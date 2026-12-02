import { Inject, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../infrastructure/database/database.service.js';

@Injectable()
export class AnalyticsService {
  constructor(@Inject(DatabaseService) private readonly db: DatabaseService) {}

  async getOverview(params: {
    workspaceId: string;
    fromIso?: string;
    toIso?: string;
    endpointId?: string;
    eventType?: string;
  }) {
    return this.db.getWorkspaceAnalytics(params);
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
  }) {
    const data = await this.db.getWorkspaceAnalytics(params);
    return {
      overview: data.overview,
      series: data.series,
      endpointHealth: data.endpointHealth,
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
