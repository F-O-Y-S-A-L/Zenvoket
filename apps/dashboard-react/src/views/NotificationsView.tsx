import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Check, CheckCheck, Plus, RefreshCw, Sliders } from 'lucide-react';
import { apiRequest, subscribeWorkspaceStream } from '../api';
import {
  ActionMenu,
  type ActionMenuItem,
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  EmptyState,
  FieldLabel,
  formatFullTimestamp,
  formatRelativeTime,
  inputBaseClass,
  Modal,
  PageHeader,
  SkeletonRows,
  StatusText,
  ToggleSwitch,
} from '../components/UiPrimitives';
import type {
  AlertRuleItem,
  AlertRuleType,
  EndpointItem,
  NotificationItem,
  NotificationPreference,
  Workspace,
} from '../types';

const RULE_TYPE_LABELS: Record<AlertRuleType, string> = {
  retry_exhausted: 'Retry exhausted (DLQ)',
  delivery_failed: 'Delivery failure',
  endpoint_failing: 'Endpoint failing threshold',
  endpoint_recovered: 'Endpoint recovered',
};

export function NotificationsCenterView({
  workspace,
  onSelectDelivery,
  onSelectEndpoint,
  onUnreadCountChange,
  onNotify,
}: {
  workspace: Workspace;
  onSelectDelivery: (deliveryId: string) => void;
  onSelectEndpoint: (endpointId: string) => void;
  onUnreadCountChange: (count: number) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [tab, setTab] = useState<'inbox' | 'rules' | 'preferences'>('inbox');

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState<string | null>(null);

  const [rules, setRules] = useState<AlertRuleItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AlertRuleItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AlertRuleItem | null>(null);

  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<AlertRuleType>('endpoint_failing');
  const [ruleEndpointId, setRuleEndpointId] = useState('');
  const [ruleFailuresThreshold, setRuleFailuresThreshold] = useState('3');
  const [ruleFailureRate, setRuleFailureRate] = useState('');
  const [ruleWindowMin, setRuleWindowMin] = useState('15');
  const [ruleCooldownMin, setRuleCooldownMin] = useState('15');
  const [ruleInApp, setRuleInApp] = useState(true);
  const [ruleEmail, setRuleEmail] = useState(true);
  const [ruleSaving, setRuleSaving] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreference | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);

  const canManageRules =
    workspace.role === 'Owner' || workspace.role === 'Admin' || workspace.role === 'Developer';

  const loadInbox = useCallback(
    async (cursor?: string) => {
      if (!cursor) setInboxLoading(true);
      setInboxError(null);
      try {
        const params = new URLSearchParams({ limit: '30' });
        if (unreadOnly) params.set('unreadOnly', 'true');
        if (categoryFilter) params.set('category', categoryFilter);
        if (severityFilter) params.set('severity', severityFilter);
        if (cursor) params.set('cursor', cursor);

        const res = await apiRequest<{
          items: NotificationItem[];
          nextCursor: string | null;
          unreadCount: number;
        }>(`/notifications?${params.toString()}`);

        setNotifications((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        setUnreadCount(res.unreadCount);
        onUnreadCountChange(res.unreadCount);
      } catch (err) {
        setInboxError((err as Error).message);
      } finally {
        setInboxLoading(false);
      }
    },
    [unreadOnly, categoryFilter, severityFilter, onUnreadCountChange]
  );

  const loadRulesAndEndpoints = useCallback(async () => {
    setRulesLoading(true);
    try {
      const [rulesRes, epRes] = await Promise.all([
        apiRequest<{ items: AlertRuleItem[] }>('/notifications/rules'),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
      ]);
      setRules(rulesRes.items);
      setEndpoints(epRes.items);
    } catch (err) {
      onNotify('error', 'Failed to load alert rules', (err as Error).message);
    } finally {
      setRulesLoading(false);
    }
  }, [onNotify]);

  const loadPreferences = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const res = await apiRequest<{ preferences: NotificationPreference }>(
        '/notifications/preferences'
      );
      setPrefs(res.preferences);
    } catch (err) {
      onNotify('error', 'Failed to load preferences', (err as Error).message);
    } finally {
      setPrefsLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadInbox();
    void loadRulesAndEndpoints();
    void loadPreferences();
  }, [loadInbox, loadRulesAndEndpoints, loadPreferences, workspace.id]);

  useEffect(() => {
    return subscribeWorkspaceStream({
      workspaceId: workspace.id,
      onMessage: (msg) => {
        if (msg.kind === 'notification.created') {
          setNotifications((prev) => {
            if (prev.some((n) => n.id === msg.notification.id)) return prev;
            if (categoryFilter && msg.notification.category !== categoryFilter) return prev;
            if (severityFilter && msg.notification.severity !== severityFilter) return prev;
            return [msg.notification, ...prev];
          });
          setUnreadCount((c) => {
            const next = c + 1;
            onUnreadCountChange(next);
            return next;
          });
        }
      },
    });
  }, [workspace.id, categoryFilter, severityFilter, onUnreadCountChange]);

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  const handleMarkRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    try {
      const res = await apiRequest<{ notification: NotificationItem }>(
        `/notifications/${item.id}/read`,
        { method: 'POST' }
      );
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? res.notification : n)));
      setUnreadCount((c) => {
        const next = Math.max(0, c - 1);
        onUnreadCountChange(next);
        return next;
      });
    } catch (err) {
      onNotify('error', 'Failed to mark read', (err as Error).message);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await apiRequest<{ markedCount: number }>('/notifications/read-all', {
        method: 'POST',
      });
      const now = new Date().toISOString();
      setNotifications((prev) =>
        unreadOnly ? [] : prev.map((n) => (n.readAt ? n : { ...n, readAt: now }))
      );
      setUnreadCount(0);
      onUnreadCountChange(0);
      onNotify('success', 'All marked read', `${res.markedCount} updated`);
    } catch (err) {
      onNotify('error', 'Failed to mark all read', (err as Error).message);
    }
  };

  const openCreateRule = () => {
    setEditingRule(null);
    setRuleName('');
    setRuleType('endpoint_failing');
    setRuleEndpointId('');
    setRuleFailuresThreshold('3');
    setRuleFailureRate('');
    setRuleWindowMin('15');
    setRuleCooldownMin('15');
    setRuleInApp(true);
    setRuleEmail(true);
    setRuleFormOpen(true);
  };

  const openEditRule = (rule: AlertRuleItem) => {
    setEditingRule(rule);
    setRuleName(rule.name);
    setRuleType(rule.ruleType);
    setRuleEndpointId(rule.endpointId || '');
    setRuleFailuresThreshold(String(rule.consecutiveFailuresThreshold));
    setRuleFailureRate(
      rule.failureRateThresholdPercent != null ? String(rule.failureRateThresholdPercent) : ''
    );
    setRuleWindowMin(String(rule.windowMinutes));
    setRuleCooldownMin(String(rule.cooldownMinutes));
    setRuleInApp(rule.channels.inApp);
    setRuleEmail(rule.channels.email);
    setRuleFormOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setRuleSaving(true);
    try {
      const failureRateVal =
        ruleType === 'endpoint_failing' && ruleFailureRate.trim()
          ? Number(ruleFailureRate)
          : null;
      const body = {
        name: ruleName.trim(),
        ...(editingRule ? {} : { ruleType }),
        endpointId: ruleEndpointId || null,
        consecutiveFailuresThreshold:
          ruleType === 'endpoint_failing' ? Math.max(1, Number(ruleFailuresThreshold) || 1) : 1,
        failureRateThresholdPercent: failureRateVal,
        windowMinutes: Math.max(1, Number(ruleWindowMin) || 15),
        cooldownMinutes: Math.max(0, Number(ruleCooldownMin) || 0),
        channels: { inApp: ruleInApp, email: ruleEmail },
      };
      if (editingRule) {
        await apiRequest(`/notifications/rules/${editingRule.id}`, {
          method: 'PATCH',
          body,
        });
        onNotify('success', 'Alert rule updated');
      } else {
        await apiRequest('/notifications/rules', {
          method: 'POST',
          body: { ...body, enabled: true },
        });
        onNotify('success', 'Alert rule created');
      }
      setRuleFormOpen(false);
      setEditingRule(null);
      await loadRulesAndEndpoints();
    } catch (err) {
      onNotify('error', 'Failed to save rule', (err as Error).message);
    } finally {
      setRuleSaving(false);
    }
  };

  const handleToggleRule = async (rule: AlertRuleItem) => {
    try {
      await apiRequest(`/notifications/rules/${rule.id}`, {
        method: 'PATCH',
        body: { enabled: !rule.enabled },
      });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)));
      onNotify('info', `Rule ${!rule.enabled ? 'enabled' : 'paused'}`, rule.name);
    } catch (err) {
      onNotify('error', 'Failed to update rule', (err as Error).message);
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/notifications/rules/${deleteTarget.id}`, { method: 'DELETE' });
      setRules((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setDeleteTarget(null);
      onNotify('success', 'Alert rule deleted');
    } catch (err) {
      onNotify('error', 'Failed to delete rule', (err as Error).message);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefs) return;
    setPrefsSaving(true);
    try {
      const res = await apiRequest<{ preferences: NotificationPreference }>(
        '/notifications/preferences',
        {
          method: 'PUT',
          body: {
            inAppEnabled: prefs.inAppEnabled,
            emailEnabled: prefs.emailEnabled,
            notifyOnDeliveryFailed: prefs.notifyOnDeliveryFailed,
            notifyOnRetryExhausted: prefs.notifyOnRetryExhausted,
            notifyOnEndpointFailing: prefs.notifyOnEndpointFailing,
            notifyOnEndpointRecovered: prefs.notifyOnEndpointRecovered,
          },
        }
      );
      setPrefs(res.preferences);
      onNotify('success', 'Preferences saved');
    } catch (err) {
      onNotify('error', 'Failed to save preferences', (err as Error).message);
    } finally {
      setPrefsSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Alerts"
        description="Delivery notifications, threshold rules, and personal channel preferences."
        actions={
          <>
            {tab === 'inbox' && unreadCount > 0 && (
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </Button>
            )}
            {tab === 'rules' && canManageRules && (
              <Button type="button" variant="primary" size="sm" onClick={openCreateRule}>
                <Plus className="w-3.5 h-3.5" />
                New rule
              </Button>
            )}
          </>
        }
      />

      {/* Underline tabs */}
      <div className="flex items-center gap-1 border-b border-[#E4E4E7] dark:border-[#27272A]">
        {(
          [
            { id: 'inbox', label: `Inbox (${unreadCount})` },
            { id: 'rules', label: `Rules (${rules.length})` },
            { id: 'preferences', label: 'Preferences' },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-[#09090B] dark:border-[#FAFAFA] text-[#09090B] dark:text-[#FAFAFA]'
                  : 'border-transparent text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'inbox' && (
        <div className="space-y-4">
          {inboxError && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3"
            >
              <span>Unable to load notifications: {inboxError}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadInbox()}>
                Retry
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={unreadOnly ? 'unread' : 'all'}
              onChange={(e) => setUnreadOnly(e.target.value === 'unread')}
              aria-label="Filter read status"
              className={`${inputBaseClass} w-36 py-1.5 text-xs`}
            >
              <option value="all">All alerts</option>
              <option value="unread">Unread only</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
              className={`${inputBaseClass} w-48 py-1.5 text-xs`}
            >
              <option value="">All categories</option>
              <option value="retry_exhausted">Retry exhausted (DLQ)</option>
              <option value="delivery_failed">Delivery failed</option>
              <option value="endpoint_failing">Endpoint failing</option>
              <option value="endpoint_recovered">Endpoint recovered</option>
            </select>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              aria-label="Filter by severity"
              className={`${inputBaseClass} w-36 py-1.5 text-xs`}
            >
              <option value="">All severities</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh notifications"
              onClick={() => void loadInbox()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${inboxLoading ? 'animate-spin' : ''}`} />
            </Button>
          </div>

          <Card className="overflow-hidden">
            {inboxLoading ? (
              <SkeletonRows rows={5} cols={3} />
            ) : notifications.length === 0 ? (
              <EmptyState
                icon={Bell}
                title={unreadOnly ? 'All caught up' : 'No alerts yet'}
                description="Alerts appear when deliveries fail, exhaust retries, or recover."
              />
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {notifications.map((n) => {
                  const isUnread = !n.readAt;
                  return (
                    <div
                      key={n.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <StatusText status={n.severity} />
                          <span
                            className={`text-sm truncate ${
                              isUnread
                                ? 'font-semibold text-[#09090B] dark:text-[#FAFAFA]'
                                : 'font-medium text-[#52525B] dark:text-[#A1A1AA]'
                            }`}
                          >
                            {n.title}
                          </span>
                          <span
                            className="text-[11px] font-mono text-[#71717A]"
                            title={formatFullTimestamp(n.createdAt)}
                          >
                            {formatRelativeTime(n.createdAt)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-[#71717A]">
                          <span className="truncate max-w-2xl">{n.message}</span>
                          {n.deliveryId && (
                            <button
                              type="button"
                              onClick={() => onSelectDelivery(n.deliveryId!)}
                              className="font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline shrink-0 cursor-pointer"
                            >
                              Inspect delivery
                            </button>
                          )}
                          {n.endpointId && (
                            <button
                              type="button"
                              onClick={() => onSelectEndpoint(n.endpointId!)}
                              className="font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline shrink-0 cursor-pointer"
                            >
                              View endpoint
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isUnread ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleMarkRead(n)}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Mark read
                          </Button>
                        ) : (
                          <span className="text-[11px] text-[#71717A] px-2">Read</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {nextCursor && (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadInbox(nextCursor)}
              >
                Load older alerts
              </Button>
            </div>
          )}
        </div>
      )}

      {tab === 'rules' && (
        <Card className="overflow-hidden">
          <CardHeader title="Alert rules" />
          {rulesLoading ? (
            <SkeletonRows rows={4} cols={4} />
          ) : rules.length === 0 ? (
            <EmptyState
              icon={Sliders}
              title="No alert rules"
              description="Create a rule to get notified when deliveries fail or endpoints recover."
              actionLabel={canManageRules ? 'New rule' : undefined}
              onAction={canManageRules ? openCreateRule : undefined}
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {rules.map((rule) => {
                const menuItems: ActionMenuItem[] = canManageRules
                  ? [
                      {
                        label: rule.enabled ? 'Pause rule' : 'Enable rule',
                        onClick: () => void handleToggleRule(rule),
                      },
                      { label: 'Edit rule', onClick: () => openEditRule(rule) },
                      {
                        label: 'Delete rule',
                        danger: true,
                        onClick: () => setDeleteTarget(rule),
                      },
                    ]
                  : [];

                return (
                  <div
                    key={rule.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                          {rule.name}
                        </span>
                        <StatusText status={rule.enabled ? 'enabled' : 'disabled'} />
                      </div>
                      <p className="text-xs text-[#71717A] truncate">
                        {RULE_TYPE_LABELS[rule.ruleType]} ·{' '}
                        {rule.endpointId
                          ? endpointUrlById.get(rule.endpointId) || rule.endpointId
                          : 'All endpoints'}
                        {rule.ruleType === 'endpoint_failing' &&
                          ` · ≥ ${rule.consecutiveFailuresThreshold} consecutive`}
                        {` · ${rule.cooldownMinutes}m cooldown`}
                      </p>
                    </div>
                    <ActionMenu items={menuItems} />
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {tab === 'preferences' && (
        <Card className="max-w-2xl overflow-hidden">
          <CardHeader
            title="Notification preferences"
            description={`Channel and category settings for ${workspace.name}.`}
          />
          {prefsLoading || !prefs ? (
            <SkeletonRows rows={4} cols={2} />
          ) : (
            <form onSubmit={(e) => void handleSavePrefs(e)} className="px-5 py-2 space-y-2">
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                <ToggleSwitch
                  checked={prefs.inAppEnabled}
                  onChange={(next) => setPrefs({ ...prefs, inAppEnabled: next })}
                  label="In-app notifications"
                  description="Show real-time alerts and unread counts in the dashboard."
                />
                <ToggleSwitch
                  checked={prefs.emailEnabled}
                  onChange={(next) => setPrefs({ ...prefs, emailEnabled: next })}
                  label="Email alerts"
                  description="Send email notices for critical failures and recoveries."
                />
                <ToggleSwitch
                  checked={prefs.notifyOnRetryExhausted}
                  onChange={(next) => setPrefs({ ...prefs, notifyOnRetryExhausted: next })}
                  label="Retry exhaustion (DLQ)"
                  description="Alert when a delivery exhausts retries or hits a permanent error."
                />
                <ToggleSwitch
                  checked={prefs.notifyOnDeliveryFailed}
                  onChange={(next) => setPrefs({ ...prefs, notifyOnDeliveryFailed: next })}
                  label="Delivery failures"
                  description="Alert on retryable delivery failures."
                />
                <ToggleSwitch
                  checked={prefs.notifyOnEndpointFailing}
                  onChange={(next) => setPrefs({ ...prefs, notifyOnEndpointFailing: next })}
                  label="Endpoint failing"
                  description="Alert when an endpoint crosses a failure threshold."
                />
                <ToggleSwitch
                  checked={prefs.notifyOnEndpointRecovered}
                  onChange={(next) => setPrefs({ ...prefs, notifyOnEndpointRecovered: next })}
                  label="Endpoint recovery"
                  description="Alert when a failing endpoint returns HTTP 2xx."
                />
              </div>

              <div className="pt-4 pb-3 border-t border-[#E4E4E7] dark:border-[#27272A] flex justify-end">
                <Button type="submit" variant="primary" disabled={prefsSaving}>
                  {prefsSaving ? 'Saving...' : 'Save preferences'}
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {/* Alert Rule Modal */}
      <Modal
        open={ruleFormOpen}
        title={editingRule ? 'Edit alert rule' : 'Create alert rule'}
        description="Configure triggers, cooldown, and notification channels."
        onClose={() => {
          setRuleFormOpen(false);
          setEditingRule(null);
        }}
      >
        <form onSubmit={(e) => void handleSaveRule(e)} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="rule-name">Rule name</FieldLabel>
              <input
                id="rule-name"
                type="text"
                required
                minLength={2}
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Billing endpoint outage"
                className={inputBaseClass}
              />
            </div>
            <div>
              <FieldLabel htmlFor="rule-type">Trigger</FieldLabel>
              <select
                id="rule-type"
                value={ruleType}
                disabled={Boolean(editingRule)}
                onChange={(e) => setRuleType(e.target.value as AlertRuleType)}
                className={inputBaseClass}
              >
                <option value="endpoint_failing">Endpoint failing threshold</option>
                <option value="retry_exhausted">Retry exhausted (DLQ)</option>
                <option value="delivery_failed">Delivery failure</option>
                <option value="endpoint_recovered">Endpoint recovered</option>
              </select>
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="rule-ep">Endpoint scope</FieldLabel>
            <select
              id="rule-ep"
              value={ruleEndpointId}
              onChange={(e) => setRuleEndpointId(e.target.value)}
              className={inputBaseClass}
            >
              <option value="">All workspace endpoints</option>
              {endpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.url}
                </option>
              ))}
            </select>
          </div>

          {ruleType === 'endpoint_failing' && (
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="rule-consec">Consecutive failures</FieldLabel>
                <input
                  id="rule-consec"
                  type="number"
                  min={1}
                  max={100}
                  value={ruleFailuresThreshold}
                  onChange={(e) => setRuleFailuresThreshold(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <FieldLabel htmlFor="rule-rate">Failure rate % (optional)</FieldLabel>
                <input
                  id="rule-rate"
                  type="number"
                  min={1}
                  max={100}
                  placeholder="e.g. 50"
                  value={ruleFailureRate}
                  onChange={(e) => setRuleFailureRate(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="rule-window">Window (minutes)</FieldLabel>
              <input
                id="rule-window"
                type="number"
                min={1}
                max={1440}
                value={ruleWindowMin}
                onChange={(e) => setRuleWindowMin(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="rule-cooldown">Cooldown (minutes)</FieldLabel>
              <input
                id="rule-cooldown"
                type="number"
                min={0}
                max={1440}
                value={ruleCooldownMin}
                onChange={(e) => setRuleCooldownMin(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
          </div>

          <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] border-t border-[#E4E4E7] dark:border-[#27272A]">
            <ToggleSwitch
              checked={ruleInApp}
              onChange={setRuleInApp}
              label="In-app inbox"
            />
            <ToggleSwitch
              checked={ruleEmail}
              onChange={setRuleEmail}
              label="Email"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setRuleFormOpen(false);
                setEditingRule(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={ruleSaving}>
              {ruleSaving ? 'Saving...' : editingRule ? 'Save rule' : 'Create rule'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete alert rule?"
        description={`Delete "${deleteTarget?.name || ''}"? Past notifications stay in your inbox.`}
        confirmLabel="Delete rule"
        danger
        onConfirm={() => void handleDeleteRule()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
