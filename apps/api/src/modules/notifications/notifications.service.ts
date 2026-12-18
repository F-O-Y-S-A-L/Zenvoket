import { Inject, Injectable } from '@nestjs/common';
import { NotFoundError } from '../../common/errors.js';
import { RealtimeBusService } from '../../common/realtime-bus.service.js';
import type {
  AlertRuleDoc,
  AlertRuleType,
  DeliveryDoc,
  EndpointDoc,
  NotificationDoc,
  NotificationPreferenceDoc,
  NotificationSeverity,
  UserDoc,
} from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { EmailService } from '../../infrastructure/mail/email.service.js';
import type {
  CreateAlertRuleDto,
  UpdateAlertRuleDto,
  UpdateNotificationPreferencesDto,
} from './dto/notifications.dto.js';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(EmailService) private readonly emailService: EmailService,
    @Inject(RealtimeBusService) private readonly realtimeBus: RealtimeBusService
  ) {}

  async listNotifications(params: {
    workspaceId: string;
    userId: string;
    unreadOnly?: boolean;
    category?: string;
    severity?: string;
    cursor?: string;
    limit?: number;
  }) {
    return this.db.listNotifications(params);
  }

  async getUnreadCount(workspaceId: string, userId: string): Promise<{ unreadCount: number }> {
    const unreadCount = await this.db.countUnreadNotifications(workspaceId, userId);
    return { unreadCount };
  }

  async markRead(workspaceId: string, userId: string, notificationId: string) {
    const updated = await this.db.markNotificationRead(workspaceId, userId, notificationId);
    if (!updated) {
      throw new NotFoundError('Notification not found');
    }
    return { notification: updated };
  }

  async markAllRead(workspaceId: string, userId: string) {
    const markedCount = await this.db.markAllNotificationsRead(workspaceId, userId);
    return { ok: true, markedCount };
  }

  async getPreferences(workspaceId: string, userId: string) {
    const preferences = await this.db.getNotificationPreferences(workspaceId, userId);
    return { preferences };
  }

  async updatePreferences(
    workspaceId: string,
    userId: string,
    dto: UpdateNotificationPreferencesDto
  ) {
    const preferences = await this.db.upsertNotificationPreferences(workspaceId, userId, dto);
    return { preferences };
  }

  async listRules(workspaceId: string) {
    const items = await this.db.listAlertRules(workspaceId);
    return { items };
  }

  async createRule(
    workspaceId: string,
    user: UserDoc,
    dto: CreateAlertRuleDto,
    correlationId: string
  ) {
    if (dto.endpointId) {
      const ep = await this.db.findEndpointById(workspaceId, dto.endpointId);
      if (!ep) {
        throw new NotFoundError('Endpoint not found in this workspace');
      }
    }

    const rule = await this.db.createAlertRule({
      workspaceId,
      name: dto.name.trim(),
      ruleType: dto.ruleType,
      enabled: dto.enabled ?? true,
      endpointId: dto.endpointId ?? null,
      consecutiveFailuresThreshold: dto.consecutiveFailuresThreshold ?? 3,
      failureRateThresholdPercent: dto.failureRateThresholdPercent ?? null,
      windowMinutes: dto.windowMinutes ?? 15,
      cooldownMinutes: dto.cooldownMinutes ?? 15,
      channels: {
        inApp: dto.channels?.inApp ?? true,
        email: dto.channels?.email ?? true,
      },
      createdByUserId: user.id,
    });

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'alert_rule.created',
      resourceType: 'alert_rule',
      resourceId: rule.id,
      correlationId,
      metadata: { name: rule.name, ruleType: rule.ruleType, endpointId: rule.endpointId || null },
    });

    return { rule };
  }

  async updateRule(
    workspaceId: string,
    user: UserDoc,
    ruleId: string,
    dto: UpdateAlertRuleDto,
    correlationId: string
  ) {
    if (dto.endpointId) {
      const ep = await this.db.findEndpointById(workspaceId, dto.endpointId);
      if (!ep) {
        throw new NotFoundError('Endpoint not found in this workspace');
      }
    }

    const patch: Partial<AlertRuleDoc> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.enabled !== undefined) patch.enabled = dto.enabled;
    if (dto.endpointId !== undefined) patch.endpointId = dto.endpointId;
    if (dto.consecutiveFailuresThreshold !== undefined) {
      patch.consecutiveFailuresThreshold = dto.consecutiveFailuresThreshold;
    }
    if (dto.failureRateThresholdPercent !== undefined) {
      patch.failureRateThresholdPercent = dto.failureRateThresholdPercent;
    }
    if (dto.windowMinutes !== undefined) patch.windowMinutes = dto.windowMinutes;
    if (dto.cooldownMinutes !== undefined) patch.cooldownMinutes = dto.cooldownMinutes;
    if (dto.channels !== undefined) patch.channels = dto.channels;

    const updated = await this.db.updateAlertRule(workspaceId, ruleId, patch);
    if (!updated) {
      throw new NotFoundError('Alert rule not found');
    }

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'alert_rule.updated',
      resourceType: 'alert_rule',
      resourceId: updated.id,
      correlationId,
      metadata: { enabled: updated.enabled, name: updated.name },
    });

    return { rule: updated };
  }

  async deleteRule(
    workspaceId: string,
    user: UserDoc,
    ruleId: string,
    correlationId: string
  ) {
    const deleted = await this.db.deleteAlertRule(workspaceId, ruleId);
    if (!deleted) {
      throw new NotFoundError('Alert rule not found');
    }

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'alert_rule.deleted',
      resourceType: 'alert_rule',
      resourceId: ruleId,
      correlationId,
      metadata: {},
    });

    return { ok: true };
  }

  private prefAllowsCategory(
    pref: NotificationPreferenceDoc,
    category: AlertRuleType
  ): boolean {
    switch (category) {
      case 'delivery_failed':
        return pref.notifyOnDeliveryFailed;
      case 'retry_exhausted':
        return pref.notifyOnRetryExhausted;
      case 'endpoint_failing':
        return pref.notifyOnEndpointFailing;
      case 'endpoint_recovered':
        return pref.notifyOnEndpointRecovered;
    }
  }

  private async dispatchRuleAlert(params: {
    workspaceId: string;
    workspaceName: string;
    rule: AlertRuleDoc;
    category: AlertRuleType;
    severity: NotificationSeverity;
    title: string;
    message: string;
    dedupeKey: string;
    ttlMinutes: number;
    endpoint: EndpointDoc;
    delivery?: DeliveryDoc;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    if (!params.rule.channels.inApp && !params.rule.channels.email) {
      return;
    }

    const acquired = await this.db.tryAcquireAlertDedupe({
      workspaceId: params.workspaceId,
      dedupeKey: params.dedupeKey,
      category: params.category,
      ttlMinutes: params.ttlMinutes,
    });
    if (!acquired) {
      return;
    }

    const members = await this.db.listWorkspaceMembers(params.workspaceId);
    if (members.length === 0) return;

    const now = new Date().toISOString();
    const inAppInputs: Array<Omit<NotificationDoc, 'id' | 'createdAt'>> = [];
    const emailRecipients: Array<{ email: string; name: string }> = [];

    for (const member of members) {
      const pref = await this.db.getNotificationPreferences(params.workspaceId, member.userId);
      if (!this.prefAllowsCategory(pref, params.category)) {
        continue;
      }
      const wantsInApp = params.rule.channels.inApp && pref.inAppEnabled;
      const wantsEmail = params.rule.channels.email && pref.emailEnabled && Boolean(member.user.email);

      if (wantsEmail) {
        emailRecipients.push({ email: member.user.email, name: member.user.name });
      }
      if (wantsInApp || wantsEmail) {
        inAppInputs.push({
          workspaceId: params.workspaceId,
          userId: member.userId,
          ruleId: params.rule.id,
          category: params.category,
          severity: params.severity,
          title: params.title,
          message: params.message,
          dedupeKey: params.dedupeKey,
          endpointId: params.endpoint.id,
          deliveryId: params.delivery?.id ?? null,
          eventId: params.delivery?.eventId ?? null,
          metadata: params.metadata,
          readAt: wantsInApp ? null : now,
          emailSent: wantsEmail,
        });
      }
    }

    if (inAppInputs.length > 0) {
      const created = await this.db.createNotifications(inAppInputs);
      for (const notif of created) {
        if (!notif.readAt) {
          this.realtimeBus.publish({
            kind: 'notification.created',
            workspaceId: params.workspaceId,
            userId: notif.userId,
            notification: notif,
            timestamp: notif.createdAt,
          });
        }
      }
    }

    for (const recipient of emailRecipients) {
      try {
        await this.emailService.sendAlertNotificationEmail({
          to: recipient.email,
          recipientName: recipient.name,
          workspaceName: params.workspaceName,
          severity: params.severity,
          title: params.title,
          message: params.message,
          endpointUrl: params.endpoint.url,
          deliveryId: params.delivery?.id ?? null,
          eventType: params.delivery?.eventType ?? null,
          httpStatus:
            typeof params.metadata.httpStatus === 'number' ? params.metadata.httpStatus : null,
          errorDetail:
            typeof params.metadata.errorMessage === 'string'
              ? params.metadata.errorMessage
              : typeof params.metadata.reason === 'string'
                ? params.metadata.reason
                : null,
          dashboardUrl: `${this.config.appUrl.replace(/\/$/, '')}`,
        });
      } catch (err) {
        this.config.logger.warn(
          {
            err: (err as Error).message,
            workspaceId: params.workspaceId,
            category: params.category,
          },
          'Alert notification email send failed'
        );
      }
    }

    await this.db.updateAlertRule(params.workspaceId, params.rule.id, {
      lastTriggeredAt: now,
    });
  }

  private async evaluateEndpointFailingRules(params: {
    workspaceId: string;
    workspaceName: string;
    rules: AlertRuleDoc[];
    endpoint: EndpointDoc;
    delivery: DeliveryDoc;
    consecutiveFailures: number;
    errorMessage: string;
    httpStatus: number | null;
  }): Promise<void> {
    const failingRules = params.rules.filter(
      (r) =>
        r.enabled &&
        r.ruleType === 'endpoint_failing' &&
        (!r.endpointId || r.endpointId === params.endpoint.id)
    );
    if (failingRules.length === 0) return;

    for (const rule of failingRules) {
      let triggered = params.consecutiveFailures >= rule.consecutiveFailuresThreshold;
      let failureRatePercent: number | null = null;

      if (!triggered && rule.failureRateThresholdPercent != null && rule.failureRateThresholdPercent > 0) {
        const sinceIso = new Date(
          Date.now() - Math.max(1, rule.windowMinutes) * 60_000
        ).toISOString();
        const outcomes = await this.db.countRecentEndpointDeliveryOutcomes(
          params.workspaceId,
          params.endpoint.id,
          sinceIso
        );
        if (outcomes.total >= Math.max(1, rule.consecutiveFailuresThreshold)) {
          failureRatePercent = Number(((outcomes.failed / outcomes.total) * 100).toFixed(1));
          if (failureRatePercent >= rule.failureRateThresholdPercent) {
            triggered = true;
          }
        }
      }

      if (!triggered) continue;

      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const dedupeKey =
        rule.cooldownMinutes > 0
          ? `endpoint_failing:${rule.id}:${params.endpoint.id}`
          : `endpoint_failing:${rule.id}:${params.endpoint.id}:${params.endpoint.lastSuccessfulDeliveryAt || 'init'}`;
      const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 60;

      await this.dispatchRuleAlert({
        workspaceId: params.workspaceId,
        workspaceName: params.workspaceName,
        rule,
        category: 'endpoint_failing',
        severity: 'critical',
        title: `Endpoint failing: ${endpointLabel}`,
        message:
          failureRatePercent !== null
            ? `Endpoint ${endpointLabel} exceeded failure rate threshold (${failureRatePercent}% over ${rule.windowMinutes}m). Latest error: ${params.errorMessage}`
            : `Endpoint ${endpointLabel} recorded ${params.consecutiveFailures} consecutive delivery failures. Latest error: ${params.errorMessage}`,
        dedupeKey,
        ttlMinutes,
        endpoint: params.endpoint,
        delivery: params.delivery,
        metadata: {
          endpointUrl: params.endpoint.url,
          consecutiveFailures: params.consecutiveFailures,
          failureRatePercent,
          httpStatus: params.httpStatus,
          errorMessage: params.errorMessage,
        },
      });
    }
  }

  async handleDeliveryAttemptFailed(params: {
    workspaceId: string;
    endpoint: EndpointDoc;
    delivery: DeliveryDoc;
    attemptNumber: number;
    consecutiveFailures: number;
    errorMessage: string;
    httpStatus: number | null;
  }): Promise<void> {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      if (rules.length === 0) return;

      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const deliveryFailedRules = rules.filter(
        (r) =>
          r.enabled &&
          r.ruleType === 'delivery_failed' &&
          (!r.endpointId || r.endpointId === params.endpoint.id)
      );

      for (const rule of deliveryFailedRules) {
        const dedupeKey =
          rule.cooldownMinutes > 0
            ? `delivery_failed:${rule.id}:${params.endpoint.id}`
            : `delivery_failed:${rule.id}:${params.delivery.id}:r${params.delivery.dlqReplayCount || 0}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 60;

        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: 'delivery_failed',
          severity: 'warning',
          title: `Delivery failed for ${params.delivery.eventType}`,
          message: `Attempt ${params.attemptNumber}/${params.delivery.maxAttempts} to ${endpointLabel} failed (${params.httpStatus ? `HTTP ${params.httpStatus}` : 'network/runtime error'}): ${params.errorMessage}`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            eventType: params.delivery.eventType,
            attemptNumber: params.attemptNumber,
            maxAttempts: params.delivery.maxAttempts,
            httpStatus: params.httpStatus,
            errorMessage: params.errorMessage,
          },
        });
      }

      await this.evaluateEndpointFailingRules({
        workspaceId: params.workspaceId,
        workspaceName: workspace.name,
        rules,
        endpoint: params.endpoint,
        delivery: params.delivery,
        consecutiveFailures: params.consecutiveFailures,
        errorMessage: params.errorMessage,
        httpStatus: params.httpStatus,
      });
    } catch (err) {
      this.config.logger.warn(
        { err: (err as Error).message, workspaceId: params.workspaceId },
        'handleDeliveryAttemptFailed notification evaluation failed'
      );
    }
  }

  async handleDeliveryExhausted(params: {
    workspaceId: string;
    endpoint: EndpointDoc;
    delivery: DeliveryDoc;
    consecutiveFailures: number;
    reason: string;
    httpStatus: number | null;
  }): Promise<void> {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      if (rules.length === 0) return;

      const endpointLabel = params.endpoint.description || params.endpoint.url;
      const exhaustedRules = rules.filter(
        (r) =>
          r.enabled &&
          r.ruleType === 'retry_exhausted' &&
          (!r.endpointId || r.endpointId === params.endpoint.id)
      );

      for (const rule of exhaustedRules) {
        const dedupeKey =
          rule.cooldownMinutes > 0
            ? `retry_exhausted:${rule.id}:${params.endpoint.id}`
            : `retry_exhausted:${rule.id}:${params.delivery.id}:r${params.delivery.dlqReplayCount || 0}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 1440;

        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: 'retry_exhausted',
          severity: 'critical',
          title: `Retries exhausted: ${params.delivery.eventType} moved to DLQ`,
          message: `Delivery ${params.delivery.id} to ${endpointLabel} exhausted ${params.delivery.attemptCount} attempts and moved to the Dead Letter Queue. Reason: ${params.reason}`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            eventType: params.delivery.eventType,
            attemptCount: params.delivery.attemptCount,
            httpStatus: params.httpStatus,
            reason: params.reason,
          },
        });
      }

      await this.evaluateEndpointFailingRules({
        workspaceId: params.workspaceId,
        workspaceName: workspace.name,
        rules,
        endpoint: params.endpoint,
        delivery: params.delivery,
        consecutiveFailures: params.consecutiveFailures,
        errorMessage: params.reason,
        httpStatus: params.httpStatus,
      });
    } catch (err) {
      this.config.logger.warn(
        { err: (err as Error).message, workspaceId: params.workspaceId },
        'handleDeliveryExhausted notification evaluation failed'
      );
    }
  }

  async handleEndpointRecovered(params: {
    workspaceId: string;
    endpoint: EndpointDoc;
    delivery: DeliveryDoc;
    httpStatus: number;
    previousConsecutiveFailures: number;
    lastFailedAt: string | null;
  }): Promise<void> {
    try {
      const workspace = await this.db.getWorkspaceById(params.workspaceId);
      if (!workspace) return;
      const rules = await this.db.listAlertRules(params.workspaceId);
      const recoveryRules = rules.filter(
        (r) =>
          r.enabled &&
          r.ruleType === 'endpoint_recovered' &&
          (!r.endpointId || r.endpointId === params.endpoint.id)
      );
      if (recoveryRules.length === 0) return;

      const endpointLabel = params.endpoint.description || params.endpoint.url;
      for (const rule of recoveryRules) {
        const dedupeKey =
          rule.cooldownMinutes > 0
            ? `endpoint_recovered:${rule.id}:${params.endpoint.id}`
            : `endpoint_recovered:${rule.id}:${params.endpoint.id}:${params.lastFailedAt || 'recover'}`;
        const ttlMinutes = rule.cooldownMinutes > 0 ? rule.cooldownMinutes : 5;

        await this.dispatchRuleAlert({
          workspaceId: params.workspaceId,
          workspaceName: workspace.name,
          rule,
          category: 'endpoint_recovered',
          severity: 'info',
          title: `Endpoint recovered: ${endpointLabel}`,
          message: `Endpoint ${endpointLabel} is healthy again (HTTP ${params.httpStatus}) after ${Math.max(1, params.previousConsecutiveFailures)} prior failure(s).`,
          dedupeKey,
          ttlMinutes,
          endpoint: params.endpoint,
          delivery: params.delivery,
          metadata: {
            endpointUrl: params.endpoint.url,
            httpStatus: params.httpStatus,
            previousConsecutiveFailures: params.previousConsecutiveFailures,
            lastFailedAt: params.lastFailedAt,
          },
        });
      }
    } catch (err) {
      this.config.logger.warn(
        { err: (err as Error).message, workspaceId: params.workspaceId },
        'handleEndpointRecovered notification evaluation failed'
      );
    }
  }
}
