import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Mail,
  Plus,
  RefreshCw,
  Settings2,
  Sliders,
  Trash2,
} from 'lucide-react';
import { apiRequest, subscribeWorkspaceStream } from '../api';
import {
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  EmptyState,
  FieldLabel,
  inputBaseClass,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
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
  retry_exhausted: 'Retry Exhaustion (Moved to DLQ)',
  delivery_failed: 'Delivery Failure',
  endpoint_failing: 'Endpoint Failing Threshold',
  endpoint_recovered: 'Endpoint Recovered',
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

  // Inbox state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState<string | null>(null);

  // Rules state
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

  // Preferences state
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
      onNotify('error', 'Failed to mark notification read', (err as Error).message);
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
      onNotify('success', 'All notifications marked read', `${res.markedCount} updated`);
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
      const failureRateVal = ruleFailureRate.trim() ? Number(ruleFailureRate) : null;
      const body = {
        name: ruleName.trim(),
        ...(editingRule ? {} : { ruleType }),
        endpointId: ruleEndpointId || null,
        consecutiveFailuresThreshold: Math.max(1, Number(ruleFailuresThreshold) || 1),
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
      onNotify('error', 'Failed to save alert rule', (err as Error).message);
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
      onNotify('info', `Alert rule ${!rule.enabled ? 'enabled' : 'paused'}`, rule.name);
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
      onNotify('success', 'Notification preferences saved');
    } catch (err) {
      onNotify('error', 'Failed to save preferences', (err as Error).message);
    } finally {
      setPrefsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alert & Notification Center"
        description="Real-time delivery alerts, endpoint outage/recovery monitoring, deduplication rules, and delivery channels"
        actions={
          <>
            <SegmentedControl
              value={tab}
              onChange={setTab}
              options={[
                { value: 'inbox', label: `Inbox (${unreadCount})` },
                { value: 'rules', label: `Alert Rules (${rules.length})` },
                { value: 'preferences', label: 'Preferences' },
              ]}
            />
            {tab === 'inbox' && unreadCount > 0 && (
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="w-3.5 h-3.5" />
                Mark All Read
              </Button>
            )}
            {tab === 'rules' && canManageRules && (
              <Button type="button" variant="primary" size="sm" onClick={openCreateRule}>
                <Plus className="w-3.5 h-3.5" />
                New Alert Rule
              </Button>
            )}
          </>
        }
      />

      {tab === 'inbox' && (
        <div className="space-y-4">
          {inboxError && (
            <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
              <span>Unable to load notifications: {inboxError}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadInbox()}>
                Retry
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              value={unreadOnly ? 'unread' : 'all'}
              onChange={(v) => setUnreadOnly(v === 'unread')}
              options={[
                { value: 'all', label: 'All History' },
                { value: 'unread', label: `Unread (${unreadCount})` },
              ]}
            />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter notifications by category"
              className={`${inputBaseClass} w-52 py-1.5 text-xs`}
            >
              <option value="">All Categories</option>
              <option value="retry_exhausted">Retry Exhausted (DLQ)</option>
              <option value="delivery_failed">Delivery Failed</option>
              <option value="endpoint_failing">Endpoint Failing</option>
              <option value="endpoint_recovered">Endpoint Recovered</option>
            </select>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              aria-label="Filter notifications by severity"
              className={`${inputBaseClass} w-40 py-1.5 text-xs`}
            >
              <option value="">All Severities</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadInbox()}>
              <RefreshCw className={`w-3.5 h-3.5 ${inboxLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>

          <Card className="overflow-hidden">
            {inboxLoading ? (
              <SkeletonRows rows={5} cols={4} />
            ) : notifications.length === 0 ? (
              <EmptyState
                icon={Bell}
                title={unreadOnly ? 'No unread notifications' : 'No alert notifications yet'}
                description={
                  unreadOnly
                    ? 'You are all caught up in this workspace.'
                    : 'Alerts trigger automatically when webhook deliveries fail, exhaust retries, or endpoints recover.'
                }
              />
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {notifications.map((n) => {
                  const isUnread = !n.readAt;
                  return (
                    <div
                      key={n.id}
                      className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-colors ${
                        isUnread
                          ? 'bg-[#8B5CF6]/[0.04] dark:bg-[#8B5CF6]/[0.07]'
                          : 'hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50'
                      }`}
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {isUnread && (
                            <span
                              className="w-2 h-2 rounded-xs bg-[#8B5CF6] shrink-0"
                              title="Unread"
                            />
                          )}
                          <StatusText status={n.severity} />
                          <span className="font-mono text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                            {RULE_TYPE_LABELS[n.category]}
                          </span>
                          {n.emailSent && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#71717A] dark:text-[#A1A1AA]">
                              <Mail className="w-3 h-3" /> Email sent
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                          {n.title}
                        </p>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                          {n.message}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-mono text-[#71717A]">
                          <span>{new Date(n.createdAt).toLocaleString()}</span>
                          {n.deliveryId && (
                            <button
                              type="button"
                              onClick={() => onSelectDelivery(n.deliveryId!)}
                              className="text-[#8B5CF6] hover:underline cursor-pointer"
                            >
                              Inspect Delivery ({n.deliveryId})
                            </button>
                          )}
                          {n.endpointId && (
                            <button
                              type="button"
                              onClick={() => onSelectEndpoint(n.endpointId!)}
                              className="text-[#8B5CF6] hover:underline cursor-pointer"
                            >
                              View Endpoint
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isUnread ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleMarkRead(n)}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Mark Read
                          </Button>
                        ) : (
                          <span className="text-[11px] font-mono text-[#71717A]">Read</span>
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
                Load Older Notifications
              </Button>
            </div>
          )}
        </div>
      )}

      {tab === 'rules' && (
        <div className="space-y-6">
          {ruleFormOpen && (
            <Card className="border-[#8B5CF6]/40">
              <CardHeader
                title={editingRule ? 'Edit Alert Rule' : 'Create Alert Rule'}
                description="Configure alert thresholds, evaluation windows, cooldown deduplication, and delivery channels"
              />
              <form onSubmit={(e) => void handleSaveRule(e)} className="p-5 space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel htmlFor="rule-name">Rule Name</FieldLabel>
                    <input
                      id="rule-name"
                      type="text"
                      required
                      minLength={2}
                      value={ruleName}
                      onChange={(e) => setRuleName(e.target.value)}
                      placeholder="Critical billing endpoint outage"
                      className={inputBaseClass}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="rule-type">Trigger Condition</FieldLabel>
                    <select
                      id="rule-type"
                      value={ruleType}
                      disabled={Boolean(editingRule)}
                      onChange={(e) => setRuleType(e.target.value as AlertRuleType)}
                      className={inputBaseClass}
                    >
                      <option value="endpoint_failing">Endpoint Failing Threshold</option>
                      <option value="retry_exhausted">Retry Exhausted (Moved to DLQ)</option>
                      <option value="delivery_failed">Delivery Failure</option>
                      <option value="endpoint_recovered">Endpoint Recovered</option>
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-4 gap-4">
                  <div className="sm:col-span-2">
                    <FieldLabel htmlFor="rule-ep">Scope to Endpoint (Optional)</FieldLabel>
                    <select
                      id="rule-ep"
                      value={ruleEndpointId}
                      onChange={(e) => setRuleEndpointId(e.target.value)}
                      className={inputBaseClass}
                    >
                      <option value="">All Workspace Endpoints</option>
                      {endpoints.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.url}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel htmlFor="rule-consec">Consecutive Failures</FieldLabel>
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
                    <FieldLabel htmlFor="rule-rate">Failure Rate % (Opt)</FieldLabel>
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

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel htmlFor="rule-window">Evaluation Window (Minutes)</FieldLabel>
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
                    <FieldLabel htmlFor="rule-cooldown">Deduplication Cooldown (Minutes)</FieldLabel>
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

                <div className="flex flex-wrap items-center gap-6 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[#09090B] dark:text-[#FAFAFA] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleInApp}
                      onChange={(e) => setRuleInApp(e.target.checked)}
                      className="accent-[#8B5CF6]"
                    />
                    In-App Notification Center
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-[#09090B] dark:text-[#FAFAFA] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleEmail}
                      onChange={(e) => setRuleEmail(e.target.checked)}
                      className="accent-[#8B5CF6]"
                    />
                    Email Notifications
                  </label>
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <Button type="submit" variant="primary" disabled={ruleSaving}>
                    {ruleSaving ? 'Saving...' : editingRule ? 'Update Rule' : 'Create Rule'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setRuleFormOpen(false);
                      setEditingRule(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader
              title="Configured Alert Rules"
              description="Workspace alert rules evaluated on every failure, retry exhaustion, and endpoint recovery"
            />
            {rulesLoading ? (
              <SkeletonRows rows={4} cols={5} />
            ) : rules.length === 0 ? (
              <EmptyState
                icon={Sliders}
                title="No alert rules configured"
                description="Create an alert rule to notify workspace members when deliveries fail or endpoints recover."
                actionLabel={canManageRules ? 'New Alert Rule' : undefined}
                onAction={canManageRules ? openCreateRule : undefined}
              />
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                          {rule.name}
                        </span>
                        <StatusText status={rule.enabled ? 'enabled' : 'disabled'} />
                      </div>
                      <p className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
                        {RULE_TYPE_LABELS[rule.ruleType]} ·{' '}
                        {rule.endpointId
                          ? endpointUrlById.get(rule.endpointId) || rule.endpointId
                          : 'All endpoints'}
                      </p>
                      <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#52525B] dark:text-[#A1A1AA]">
                        {rule.ruleType === 'endpoint_failing' && (
                          <span>
                            Threshold: ≥ {rule.consecutiveFailuresThreshold} consecutive
                            {rule.failureRateThresholdPercent != null
                              ? ` or ≥ ${rule.failureRateThresholdPercent}% in ${rule.windowMinutes}m`
                              : ''}
                          </span>
                        )}
                        <span>Cooldown: {rule.cooldownMinutes}m</span>
                        <span>
                          Channels:{' '}
                          {[
                            rule.channels.inApp ? 'In-App' : null,
                            rule.channels.email ? 'Email' : null,
                          ]
                            .filter(Boolean)
                            .join(', ') || 'None'}
                        </span>
                        {rule.lastTriggeredAt && (
                          <span>Last triggered: {new Date(rule.lastTriggeredAt).toLocaleString()}</span>
                        )}
                      </div>
                    </div>

                    {canManageRules && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleToggleRule(rule)}
                        >
                          {rule.enabled ? 'Pause' : 'Enable'}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openEditRule(rule)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteTarget(rule)}
                          aria-label={`Delete rule ${rule.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[#EF4444]" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'preferences' && (
        <Card className="max-w-2xl">
          <CardHeader
            title="Your Notification Preferences"
            description={`Control how you receive alerts for workspace ${workspace.name}`}
          />
          {prefsLoading || !prefs ? (
            <SkeletonRows rows={4} cols={2} />
          ) : (
            <form onSubmit={(e) => void handleSavePrefs(e)} className="p-5 space-y-5">
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                  Delivery Channels
                </h3>
                <label className="flex items-start justify-between gap-4 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] p-3.5 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                      In-App Notification Center
                    </p>
                    <p className="text-xs text-[#71717A] mt-0.5">
                      Show real-time alerts and unread counts in the Zenvoket dashboard
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.inAppEnabled}
                    onChange={(e) => setPrefs({ ...prefs, inAppEnabled: e.target.checked })}
                    className="accent-[#8B5CF6] mt-1"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] p-3.5 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                      Email Alerts
                    </p>
                    <p className="text-xs text-[#71717A] mt-0.5">
                      Receive email notifications when critical delivery failures or recoveries happen
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.emailEnabled}
                    onChange={(e) => setPrefs({ ...prefs, emailEnabled: e.target.checked })}
                    className="accent-[#8B5CF6] mt-1"
                  />
                </label>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                  Alert Categories
                </h3>
                {[
                  {
                    key: 'notifyOnRetryExhausted' as const,
                    label: 'Retry Exhaustion & Dead Letter Queue',
                    desc: 'Alert when a delivery exhausts all retry attempts or hits a permanent error',
                  },
                  {
                    key: 'notifyOnDeliveryFailed' as const,
                    label: 'Delivery Attempt Failures',
                    desc: 'Alert on initial retryable delivery failures (respecting cooldown deduplication)',
                  },
                  {
                    key: 'notifyOnEndpointFailing' as const,
                    label: 'Endpoint Outage / Threshold Breached',
                    desc: 'Alert when consecutive failure count or failure rate crosses rule thresholds',
                  },
                  {
                    key: 'notifyOnEndpointRecovered' as const,
                    label: 'Endpoint Recovery',
                    desc: 'Alert when a previously failing endpoint returns a 2xx success',
                  },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-start justify-between gap-4 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] p-3.5 cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                        {opt.label}
                      </p>
                      <p className="text-xs text-[#71717A] mt-0.5">{opt.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs[opt.key]}
                      onChange={(e) => setPrefs({ ...prefs, [opt.key]: e.target.checked })}
                      className="accent-[#8B5CF6] mt-1"
                    />
                  </label>
                ))}
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled={prefsSaving}>
                  <Settings2 className="w-3.5 h-3.5" />
                  {prefsSaving ? 'Saving...' : 'Save Preferences'}
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete alert rule?"
        description={`Delete "${deleteTarget?.name || ''}"? Historical notifications remain in your inbox.`}
        confirmLabel="Delete Rule"
        danger
        onConfirm={() => void handleDeleteRule()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
