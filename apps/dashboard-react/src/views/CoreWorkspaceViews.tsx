import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Key,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import { apiRequest, getApiBaseUrl } from '../api';
import {
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  CopyButton,
  EmptyState,
  EventVolumeChart,
  FieldLabel,
  formatFullTimestamp,
  formatRelativeTime,
  inputBaseClass,
  Modal,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
  ThroughputChart,
  truncateId,
} from '../components/UiPrimitives';
import type {
  AccountDeletionPreflight,
  AnalyticsData,
  ApiKeyItem,
  DeliveryItem,
  EndpointItem,
  EventItem,
  RouteId,
  User,
  Workspace,
  WorkspaceRole,
} from '../types';

function parseUserAgent(ua: string | undefined | null): string {
  if (!ua) return 'Unknown device';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/') && !ua.includes('Chromium')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/') && !ua.includes('Chrome/')
          ? 'Safari'
          : ua.includes('curl/')
            ? 'cURL'
            : 'Browser';
  const os = ua.includes('Mac OS X') || ua.includes('Macintosh')
    ? 'macOS'
    : ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : ua.includes('Linux')
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  if (!pw) return { score: 0, label: '', color: 'bg-[#E4E4E7] dark:bg-[#27272A]' };
  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-[#DC2626]' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-[#D97706]' };
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-[#09090B] dark:bg-[#FAFAFA]' };
  return { score: 4, label: 'Strong', color: 'bg-[#16A34A] dark:bg-[#22C55E]' };
}

export function DashboardOverviewView({
  workspace,
  userName,
  onNavigate,
  onSelectEvent,
  onSelectDelivery,
  onSelectEndpoint,
}: {
  workspace: Workspace;
  userName?: string;
  onNavigate: (route: RouteId) => void;
  onSelectEvent: (id: string) => void;
  onSelectDelivery: (id: string) => void;
  onSelectEndpoint?: (id: string) => void;
}) {
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [recentEvents, setRecentEvents] = useState<EventItem[]>([]);
  const [recentDeliveries, setRecentDeliveries] = useState<DeliveryItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checklistOverride, setChecklistOverride] = useState<'expanded' | 'collapsed' | null>(() => {
    try {
      const saved =
        localStorage.getItem(`zenvoket.setupChecklist.${workspace.id}`) ||
        (localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1'
          ? 'collapsed'
          : null);
      return saved === 'expanded' || saved === 'collapsed' ? saved : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      const saved =
        localStorage.getItem(`zenvoket.setupChecklist.${workspace.id}`) ||
        (localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1'
          ? 'collapsed'
          : null);
      setChecklistOverride(saved === 'expanded' || saved === 'collapsed' ? saved : null);
    } catch {
      setChecklistOverride(null);
    }
  }, [workspace.id]);

  const setChecklistState = (state: 'expanded' | 'collapsed') => {
    setChecklistOverride(state);
    try {
      localStorage.setItem(`zenvoket.setupChecklist.${workspace.id}`, state);
    } catch {
      // ignore storage errors
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
      const from = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const [a, ev, del, epRes, keyRes] = await Promise.all([
        apiRequest<AnalyticsData>(`/analytics/overview?from=${encodeURIComponent(from)}`),
        apiRequest<{ items: EventItem[] }>('/events?limit=6'),
        apiRequest<{ items: DeliveryItem[] }>('/deliveries?limit=6'),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        apiRequest<{ items: ApiKeyItem[] }>('/api-keys').catch(() => ({ items: [] as ApiKeyItem[] })),
      ]);
      setAnalytics(a);
      setRecentEvents(ev.items);
      setRecentDeliveries(del.items);
      setEndpoints(epRes.items);
      setApiKeys(keyRes.items);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const ov = analytics?.overview;
  const firstName = userName?.split(' ')[0];

  const activeEndpointsCount = endpoints.filter((e) => e.status === 'enabled').length;
  const activeApiKeysCount = apiKeys.filter((k) => !k.revokedAt).length;
  const hasAnyEndpoint = endpoints.length > 0;
  const hasActiveApiKey = activeApiKeysCount > 0;
  const hasIngestedEvent = (ov?.totalEvents ?? 0) > 0 || recentEvents.length > 0;
  const hasSuccessfulDelivery =
    (ov?.succeededDeliveries ?? 0) > 0 ||
    recentDeliveries.some((d) => d.status === 'succeeded');
  const hasTestReceiver = endpoints.some((e) => e.isBuiltInTestReceiver || e.deliveryMode === 'test_receiver');
  const hasVerifiedDelivery = endpoints.some((e) => e.lastSuccessfulDeliveryAt !== null);

  const setupSteps: Array<{
    id: string;
    title: string;
    detail: string;
    done: boolean;
    ctaLabel: string;
    route: RouteId;
  }> = [
    {
      id: 'endpoint',
      title: 'Add a webhook endpoint',
      detail: hasAnyEndpoint
        ? `${activeEndpointsCount} active of ${endpoints.length}`
        : 'HTTPS URL, Local Agent, or Test Receiver.',
      done: hasAnyEndpoint,
      ctaLabel: hasAnyEndpoint ? 'Manage' : 'Create',
      route: hasAnyEndpoint ? 'endpoints' : 'endpoint-create',
    },
    {
      id: 'apikey',
      title: 'Create an API key',
      detail: hasActiveApiKey
        ? `${activeApiKeysCount} active key${activeApiKeysCount === 1 ? '' : 's'}`
        : 'Authenticate POST /api/v1/events requests.',
      done: hasActiveApiKey,
      ctaLabel: hasActiveApiKey ? 'View' : 'Create',
      route: 'api-keys',
    },
    {
      id: 'event',
      title: 'Send your first event',
      detail: hasIngestedEvent
        ? `${(ov?.totalEvents ?? recentEvents.length).toLocaleString()} ingested`
        : 'Emit an event like order.created.',
      done: hasIngestedEvent,
      ctaLabel: hasIngestedEvent ? 'Explorer' : 'Send',
      route: 'events',
    },
    {
      id: 'delivery',
      title: 'Confirm a 2xx delivery',
      detail: hasSuccessfulDelivery
        ? `${(ov?.succeededDeliveries ?? 1).toLocaleString()} delivered`
        : 'Inspect outbound delivery attempts.',
      done: hasSuccessfulDelivery,
      ctaLabel: 'Deliveries',
      route: 'deliveries',
    },
    {
      id: 'verify',
      title: 'Verify HMAC signatures',
      detail: hasVerifiedDelivery && hasTestReceiver
        ? 'Live signature verification ready.'
        : 'Verify X-Zenvoket-Signature headers.',
      done: hasVerifiedDelivery,
      ctaLabel: hasTestReceiver ? 'Inspector' : 'Docs',
      route: hasTestReceiver ? 'test-receiver' : 'docs',
    },
  ];
  const completedStepsCount = setupSteps.filter((s) => s.done).length;
  const allStepsComplete = completedStepsCount === setupSteps.length;
  const setupProgressPct = Math.round((completedStepsCount / setupSteps.length) * 100);
  const checklistExpanded =
    checklistOverride === 'expanded' ||
    (checklistOverride === null && !loading && !allStepsComplete);

  return (
    <div className="space-y-6">
      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3"
        >
          <span>Unable to refresh metrics: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      <PageHeader
        title={firstName ? `Welcome back, ${firstName}` : workspace.name}
        description={`${workspace.name} · ${workspace.role}`}
        actions={
          <>
            <SegmentedControl
              value={range}
              onChange={setRange}
              options={[
                { value: '24h', label: '24h' },
                { value: '7d', label: '7d' },
                { value: '30d', label: '30d' },
              ]}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh overview"
              onClick={() => void load()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onNavigate('events')}
            >
              <Send className="w-3.5 h-3.5" />
              Send Event
            </Button>
          </>
        }
      />

      {/* Setup Checklist (auto-collapses once completed) */}
      {!loading && (
        !checklistExpanded ? (
          <div className="flex items-center justify-between rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] px-4 py-2.5 text-xs">
            <span className="text-[#52525B] dark:text-[#A1A1AA]">
              Setup guide ·{' '}
              <span className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {completedStepsCount}/{setupSteps.length}
              </span>{' '}
              complete
            </span>
            <button
              type="button"
              onClick={() => setChecklistState('expanded')}
              className="inline-flex items-center gap-1 font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              Show
            </button>
          </div>
        ) : (
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  Getting started
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#71717A]">
                  {completedStepsCount}/{setupSteps.length}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('docs')}
                  className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
                >
                  Docs
                </button>
                <button
                  type="button"
                  onClick={() => setChecklistState('collapsed')}
                  className="inline-flex items-center gap-1 text-xs text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  Hide
                </button>
              </div>
            </div>

            <div className="h-1 w-full rounded-full bg-[#E4E4E7] dark:bg-[#27272A] overflow-hidden mb-4">
              <div
                className="h-full bg-[#09090B] dark:bg-[#FAFAFA] transition-all duration-300"
                style={{ width: `${setupProgressPct}%` }}
              />
            </div>

            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] sm:divide-y-0 sm:grid sm:grid-cols-2 xl:grid-cols-5 sm:gap-x-6 sm:gap-y-4">
              {setupSteps.map((step) => (
                <div key={step.id} className="py-3 sm:py-0 flex items-start gap-2.5">
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#22C55E] shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#A1A1AA] dark:text-[#52525B] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-medium ${
                        step.done
                          ? 'text-[#71717A] line-through decoration-[#A1A1AA]'
                          : 'text-[#09090B] dark:text-[#FAFAFA]'
                      }`}
                    >
                      {step.title}
                    </p>
                    <p className="text-[11px] text-[#71717A] mt-0.5 leading-relaxed">{step.detail}</p>
                    <button
                      type="button"
                      onClick={() => onNavigate(step.route)}
                      className="mt-1 text-[11px] font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline cursor-pointer"
                    >
                      {step.ctaLabel} →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )
      )}

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: `Events (${range})`,
            value: ov ? ov.totalEvents.toLocaleString() : '—',
            sub: `${ov?.totalDeliveries.toLocaleString() ?? 0} deliveries`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Success rate',
            value: ov ? `${ov.successRatePercent}%` : '—',
            sub: `${ov?.succeededDeliveries.toLocaleString() ?? 0} delivered`,
            tone:
              ov && ov.totalDeliveries > 0 && ov.successRatePercent < 95
                ? 'text-[#D97706] dark:text-[#FBBF24]'
                : 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Avg latency',
            value: ov ? `${ov.avgLatencyMs} ms` : '—',
            sub: `P95 ${ov?.p95LatencyMs ?? 0} ms`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Failed / DLQ',
            value: ov ? ov.failedDeliveries.toLocaleString() : '—',
            sub: `${ov?.dlqDeliveries ?? 0} in DLQ`,
            tone:
              (ov?.failedDeliveries ?? 0) > 0
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : 'text-[#09090B] dark:text-[#FAFAFA]',
          },
        ].map((kpi) => (
          <Card key={kpi.label} className="p-5">
            <p className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">{kpi.label}</p>
            <p className={`mt-2 text-2xl font-semibold font-mono tabular-nums tracking-tight ${kpi.tone}`}>
              {loading ? '—' : kpi.value}
            </p>
            <p className="mt-1 text-xs font-mono tabular-nums text-[#71717A]">{kpi.sub}</p>
          </Card>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Event volume
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
            >
              View events
            </button>
          </div>
          <EventVolumeChart series={analytics?.series || []} />
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Delivery outcomes
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
            >
              Full analytics
            </button>
          </div>
          <ThroughputChart series={analytics?.series || []} />
        </Card>
      </div>

      {/* Recent Activity */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <CardHeader
            title="Recent events"
            actions={
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                View all
              </button>
            }
          />
          {loading ? (
            <SkeletonRows rows={4} cols={3} />
          ) : recentEvents.length === 0 ? (
            <EmptyState
              icon={Send}
              title="No events yet"
              description="Send an event via POST /api/v1/events or the event composer."
              actionLabel="Go to Events"
              onAction={() => onNavigate('events')}
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {recentEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  className="w-full text-left px-5 py-3 hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {ev.type}
                    </p>
                    <p
                      className="text-xs font-mono text-[#71717A] mt-0.5 truncate"
                      title={formatFullTimestamp(ev.createdAt)}
                    >
                      {truncateId(ev.id)} · {formatRelativeTime(ev.createdAt)}
                    </p>
                  </div>
                  <StatusText status={ev.status} />
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader
            title="Recent deliveries"
            actions={
              <button
                type="button"
                onClick={() => onNavigate('deliveries')}
                className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                View all
              </button>
            }
          />
          {loading ? (
            <SkeletonRows rows={4} cols={3} />
          ) : recentDeliveries.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No deliveries yet"
              description="Add an endpoint, then send an event to trigger outbound delivery."
              actionLabel="Add endpoint"
              onAction={() => onNavigate('endpoint-create')}
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {recentDeliveries.map((del) => (
                <button
                  key={del.id}
                  type="button"
                  onClick={() => onSelectDelivery(del.id)}
                  className="w-full text-left px-5 py-3 hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {del.eventType}
                    </p>
                    <p className="text-xs font-mono text-[#71717A] mt-0.5 truncate">
                      {truncateId(del.id)} · {del.attemptCount}/{del.maxAttempts} attempts
                      {del.lastHttpStatus ? ` · HTTP ${del.lastHttpStatus}` : ''}
                    </p>
                  </div>
                  <StatusText status={del.status} />
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Endpoint Health */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Endpoint health"
          actions={
            <button
              type="button"
              onClick={() => onNavigate('endpoints')}
              className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
            >
              Manage endpoints
            </button>
          }
        />
        {loading ? (
          <SkeletonRows rows={3} cols={4} />
        ) : !analytics?.endpointHealth.length ? (
          <EmptyState
            icon={Webhook}
            title="No endpoint telemetry yet"
            description="Success rates and latency appear after deliveries run."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Destination</th>
                  <th className="py-2.5 px-4 font-medium">Circuit</th>
                  <th className="py-2.5 px-4 font-medium text-right">Success</th>
                  <th className="py-2.5 px-5 font-medium text-right">Avg latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {analytics.endpointHealth.slice(0, 6).map((ep) => (
                  <tr
                    key={ep.endpointId}
                    onClick={() => onSelectEndpoint?.(ep.endpointId)}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] max-w-md truncate">
                      {ep.url}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={ep.circuitState} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#09090B] dark:text-[#FAFAFA]">
                      {ep.successRatePercent}% ({ep.succeeded}/{ep.total})
                    </td>
                    <td className="py-3 px-5 font-mono text-xs tabular-nums text-right text-[#71717A]">
                      {ep.avgLatencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function SettingsTabsBar({
  activeRoute,
  onNavigate,
  scope,
}: {
  activeRoute: RouteId;
  onNavigate?: (route: RouteId) => void;
  scope?: 'workspace' | 'account';
}) {
  if (!onNavigate) return null;
  const resolvedScope =
    scope ??
    (activeRoute === 'profile' || activeRoute === 'security' ? 'account' : 'workspace');

  const tabs: Array<{ id: RouteId; label: string }> =
    resolvedScope === 'account'
      ? [
          { id: 'profile', label: 'Profile' },
          { id: 'security', label: 'Security & Sessions' },
        ]
      : [
          { id: 'workspace-settings', label: 'General' },
          { id: 'workspace-members', label: 'Members' },
        ];

  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E4E4E7] dark:border-[#27272A]">
      {tabs.map((tab) => {
        const active = activeRoute === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onNavigate(tab.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'border-[#09090B] dark:border-[#FAFAFA] text-[#09090B] dark:text-[#FAFAFA]'
                : 'border-transparent text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function WorkspaceSettingsView({
  workspace,
  onNavigate,
  onWorkspaceUpdated,
  onWorkspaceDeleted,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onWorkspaceUpdated: () => Promise<void>;
  onWorkspaceDeleted: () => Promise<void>;
  onWorkspaceCreated?: (ws: Workspace) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [name, setName] = useState(workspace.name);
  const [usage, setUsage] = useState<{
    endpoints: number;
    members: number;
    eventsThisMonth: number;
    deliveriesThisMonth: number;
    activeProcessing: number;
  } | null>(null);
  const [members, setMembers] = useState<
    Array<{ userId: string; role: WorkspaceRole; user: { name: string; email: string } }>
  >([]);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferConfirmOpen, setTransferConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(workspace.name);
    void (async () => {
      try {
        const [detail, memRes] = await Promise.all([
          apiRequest<{ usage: typeof usage }>(`/workspaces/${workspace.id}`),
          apiRequest<{ members: typeof members }>(`/workspaces/${workspace.id}/members`),
        ]);
        setUsage(detail.usage);
        setMembers(memRes.members);
      } catch {
        // ignore
      }
    })();
  }, [workspace.id, workspace.name]);

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/workspaces/${workspace.id}`, {
        method: 'PATCH',
        body: { name },
      });
      onNotify('success', 'Workspace updated');
      await onWorkspaceUpdated();
    } catch (err) {
      onNotify('error', 'Update failed', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (!transferTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/workspaces/${workspace.id}/transfer-ownership`, {
        method: 'POST',
        body: { newOwnerUserId: transferTarget },
      });
      setTransferConfirmOpen(false);
      setTransferTarget('');
      onNotify('success', 'Ownership transferred');
      await onWorkspaceUpdated();
    } catch (err) {
      onNotify('error', 'Transfer failed', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await apiRequest(`/workspaces/${workspace.id}`, { method: 'DELETE' });
      setDeleteOpen(false);
      onNotify('success', 'Workspace deleted');
      await onWorkspaceDeleted();
    } catch (err) {
      onNotify('error', 'Delete failed', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const eligibleTransferMembers = members.filter((m) => m.role !== 'Owner');

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Workspace settings"
        description={
          <span className="inline-flex flex-wrap items-center gap-2 font-mono text-xs">
            <span>{workspace.slug}</span>
            <span aria-hidden="true">·</span>
            <span title={workspace.id}>{truncateId(workspace.id)}</span>
            <CopyButton value={workspace.id} label="Copy ID" />
          </span>
        }
      />

      <SettingsTabsBar activeRoute="workspace-settings" scope="workspace" onNavigate={onNavigate} />

      <Card className="p-6">
        <form onSubmit={handleRename} className="space-y-4">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">General</h2>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[240px]">
              <FieldLabel htmlFor="ws-name">Workspace name</FieldLabel>
              <input
                id="ws-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={workspace.role !== 'Owner' && workspace.role !== 'Admin'}
                className={inputBaseClass}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || (workspace.role !== 'Owner' && workspace.role !== 'Admin')}
            >
              Save
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6">
        <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
          Monthly usage
        </h2>
        <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-5 text-xs">
          {[
            { label: 'Endpoints', used: usage?.endpoints ?? 0, max: workspace.quotas.maxEndpoints },
            { label: 'Members', used: usage?.members ?? 0, max: workspace.quotas.maxMembers },
            { label: 'Events', used: usage?.eventsThisMonth ?? 0, max: workspace.quotas.maxEventsPerMonth },
            { label: 'Deliveries', used: usage?.deliveriesThisMonth ?? 0, max: workspace.quotas.maxDeliveriesPerMonth },
          ].map((q) => {
            const pct = Math.min(100, q.max > 0 ? Math.round((q.used / q.max) * 100) : 0);
            const barColor =
              pct >= 95
                ? 'bg-[#DC2626] dark:bg-[#EF4444]'
                : pct >= 80
                  ? 'bg-[#D97706] dark:bg-[#F59E0B]'
                  : 'bg-[#09090B] dark:bg-[#FAFAFA]';
            return (
              <div key={q.label}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#71717A] dark:text-[#A1A1AA]">{q.label}</span>
                  <span className="font-mono tabular-nums text-[#71717A]">{pct}%</span>
                </div>
                <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                  {q.used.toLocaleString()}
                  <span className="text-xs font-normal text-[#71717A]"> / {q.max.toLocaleString()}</span>
                </p>
                <div className="mt-2 h-1.5 w-full rounded-full bg-[#E4E4E7] dark:bg-[#27272A] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {workspace.role === 'Owner' && eligibleTransferMembers.length > 0 && (
        <Card className="p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Transfer ownership
            </h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Assign Owner privileges to another member. Your role will change to Admin.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[220px]">
              <FieldLabel htmlFor="transfer-owner">New owner</FieldLabel>
              <select
                id="transfer-owner"
                value={transferTarget}
                onChange={(e) => setTransferTarget(e.target.value)}
                className={inputBaseClass}
              >
                <option value="">Select member...</option>
                {eligibleTransferMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user.name} ({m.user.email})
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setTransferConfirmOpen(true)}
              disabled={!transferTarget || busy}
            >
              Transfer
            </Button>
          </div>
        </Card>
      )}

      {workspace.role === 'Owner' && (
        <Card className="p-6 border-[#DC2626]/30 dark:border-[#DC2626]/35">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
                Delete workspace
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Permanently deletes endpoints, API keys, events, deliveries, and logs.
              </p>
            </div>
            <Button type="button" variant="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete workspace
            </Button>
          </div>
        </Card>
      )}

      <ConfirmModal
        open={transferConfirmOpen}
        title="Transfer workspace ownership?"
        description={`Transfer Owner privileges for "${workspace.name}" to ${
          members.find((m) => m.userId === transferTarget)?.user.name || 'the selected member'
        }? Your own role will become Admin immediately.`}
        confirmLabel="Transfer ownership"
        danger
        busy={busy}
        onConfirm={() => void handleTransfer()}
        onCancel={() => {
          if (!busy) setTransferConfirmOpen(false);
        }}
      />

      <ConfirmModal
        open={deleteOpen}
        title="Delete workspace permanently?"
        description={`This will permanently erase "${workspace.name}" and all associated endpoints, keys, events, and delivery logs.`}
        confirmLabel="Delete workspace"
        danger
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}

export function WorkspaceMembersView({
  workspace,
  currentUser,
  onNavigate,
  onWorkspaceRefresh,
  onNotify,
}: {
  workspace: Workspace;
  currentUser: User;
  onNavigate?: (route: RouteId) => void;
  onWorkspaceRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [members, setMembers] = useState<
    Array<{ id: string; userId: string; role: WorkspaceRole; user: { id: string; email: string; name: string } }>
  >([]);
  const [invitations, setInvitations] = useState<
    Array<{ id: string; email: string; role: WorkspaceRole; status: string; expiresAt: string }>
  >([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'Admin' | 'Developer' | 'Viewer'>('Developer');
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [acceptToken, setAcceptToken] = useState('');
  const [devInviteToken, setDevInviteToken] = useState<string | null>(null);
  const [showMatrix, setShowMatrix] = useState(false);
  const [updatingRoleId, setUpdatingRoleId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ userId: string; name: string; email: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ members: typeof members; invitations: typeof invitations }>(
        `/workspaces/${workspace.id}/members`
      );
      setMembers(res.members);
      setInvitations(res.invitations);
    } catch (err) {
      onNotify('error', 'Failed to load workspace members', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [workspace.id, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const canManage = workspace.role === 'Owner' || workspace.role === 'Admin';

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ inviteToken?: string }>(`/workspaces/${workspace.id}/invitations`, {
        method: 'POST',
        body: { email: inviteEmail, role: inviteRole },
      });
      setInviteEmail('');
      setDevInviteToken(res.inviteToken || null);
      onNotify('success', 'Invitation sent', `Invited ${inviteEmail} as ${inviteRole}`);
      await load();
    } catch (err) {
      onNotify('error', 'Invite failed', (err as Error).message);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/workspaces/invitations/accept', {
        method: 'POST',
        body: { token: acceptToken },
      });
      setAcceptToken('');
      setAcceptOpen(false);
      onNotify('success', 'Invitation accepted');
      await onWorkspaceRefresh();
      await load();
    } catch (err) {
      onNotify('error', 'Accept failed', (err as Error).message);
    }
  };

  const handleRoleChange = async (userId: string, role: WorkspaceRole) => {
    setUpdatingRoleId(userId);
    try {
      await apiRequest(`/workspaces/${workspace.id}/members/${userId}/role`, {
        method: 'PATCH',
        body: { role },
      });
      onNotify('success', 'Role updated');
      await load();
    } catch (err) {
      onNotify('error', 'Role update failed', (err as Error).message);
    } finally {
      setUpdatingRoleId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await apiRequest(`/workspaces/${workspace.id}/members/${removeTarget.userId}`, {
        method: 'DELETE',
      });
      setRemoveTarget(null);
      onNotify('success', 'Member removed');
      await load();
    } catch (err) {
      onNotify('error', 'Remove failed', (err as Error).message);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="Members"
        description={`Manage team access for ${workspace.name}`}
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => setAcceptOpen(true)}>
            Join with token
          </Button>
        }
      />

      <SettingsTabsBar activeRoute="workspace-members" scope="workspace" onNavigate={onNavigate} />

      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleInvite} className="space-y-3">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Invite member
            </h2>
            <div className="flex flex-wrap gap-3">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className={`${inputBaseClass} flex-1 min-w-[220px]`}
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'Admin' | 'Developer' | 'Viewer')}
                className={`${inputBaseClass} w-auto`}
              >
                <option value="Admin">Admin</option>
                <option value="Developer">Developer</option>
                <option value="Viewer">Viewer</option>
              </select>
              <Button type="submit" variant="primary">
                Send invite
              </Button>
            </div>
            {devInviteToken && (
              <div className="text-xs font-mono rounded-lg border border-[#D97706]/30 bg-[#D97706]/5 p-3 text-[#B45309] dark:text-[#FBBF24] break-all">
                Invitation token: {devInviteToken}
              </div>
            )}
          </form>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Active members"
          description={`${members.length} member${members.length === 1 ? '' : 's'}`}
          actions={
            <button
              type="button"
              onClick={() => setShowMatrix((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
            >
              {showMatrix ? 'Hide roles' : 'Compare roles'}
              {showMatrix ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          }
        />

        {showMatrix && (
          <div className="border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#0D0D10] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2 px-5 font-medium">Role</th>
                  <th className="py-2 px-4 font-medium">Read logs &amp; analytics</th>
                  <th className="py-2 px-4 font-medium">Endpoints &amp; replay</th>
                  <th className="py-2 px-4 font-medium">API keys &amp; members</th>
                  <th className="py-2 px-5 font-medium">Delete / transfer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-[#52525B] dark:text-[#A1A1AA]">
                {[
                  { role: 'Owner', read: 'Yes', dev: 'Yes', admin: 'Yes', owner: 'Yes' },
                  { role: 'Admin', read: 'Yes', dev: 'Yes', admin: 'Yes', owner: '—' },
                  { role: 'Developer', read: 'Yes', dev: 'Yes', admin: '—', owner: '—' },
                  { role: 'Viewer', read: 'Yes', dev: '—', admin: '—', owner: '—' },
                ].map((row) => (
                  <tr key={row.role}>
                    <td className="py-2 px-5 font-medium text-[#09090B] dark:text-[#FAFAFA]">{row.role}</td>
                    <td className="py-2 px-4">{row.read}</td>
                    <td className="py-2 px-4">{row.dev}</td>
                    <td className="py-2 px-4">{row.admin}</td>
                    <td className="py-2 px-5">{row.owner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {loading ? (
          <SkeletonRows rows={3} cols={4} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Member</th>
                  <th className="py-2.5 px-4 font-medium">Email</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {members.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B]">
                    <td className="py-3 px-5 font-medium text-[#09090B] dark:text-[#FAFAFA]">
                      {m.user.name}{' '}
                      {m.userId === currentUser.id && (
                        <span className="text-xs text-[#71717A] font-normal">(You)</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      {m.user.email}
                    </td>
                    <td className="py-3 px-4">
                      {canManage && m.role !== 'Owner' ? (
                        <select
                          value={m.role}
                          disabled={updatingRoleId === m.userId}
                          onChange={(e) => void handleRoleChange(m.userId, e.target.value as WorkspaceRole)}
                          className="rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] px-2.5 py-1 text-xs text-[#09090B] dark:text-[#FAFAFA] disabled:opacity-50"
                        >
                          <option value="Admin">Admin</option>
                          <option value="Developer">Developer</option>
                          <option value="Viewer">Viewer</option>
                        </select>
                      ) : (
                        <span className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA]">
                          {m.role}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      {canManage && m.role !== 'Owner' && m.userId !== currentUser.id && (
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveTarget({ userId: m.userId, name: m.user.name, email: m.user.email })
                          }
                          className="text-xs font-medium text-[#DC2626] dark:text-[#F87171] hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {invitations.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader title="Invitations" description={`${invitations.length} total`} />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Email</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Expires</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-2.5 px-5 font-mono text-[#09090B] dark:text-[#FAFAFA]">
                      {inv.email}
                    </td>
                    <td className="py-2.5 px-4 text-[#52525B] dark:text-[#A1A1AA]">{inv.role}</td>
                    <td className="py-2.5 px-4">
                      <StatusText status={inv.status} />
                    </td>
                    <td
                      className="py-2.5 px-5 font-mono text-right text-[#71717A]"
                      title={formatFullTimestamp(inv.expiresAt)}
                    >
                      {formatRelativeTime(inv.expiresAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={acceptOpen}
        title="Join workspace"
        description="Paste an invitation token to join another workspace."
        onClose={() => setAcceptOpen(false)}
      >
        <form onSubmit={handleAcceptInvite} className="space-y-4">
          <div>
            <FieldLabel htmlFor="invite-token-input">Invitation token</FieldLabel>
            <input
              id="invite-token-input"
              type="text"
              required
              autoFocus
              value={acceptToken}
              onChange={(e) => setAcceptToken(e.target.value)}
              placeholder="Paste token"
              className={`${inputBaseClass} font-mono`}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAcceptOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Join workspace
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(removeTarget)}
        title="Remove member?"
        description={`Remove ${removeTarget?.name || 'this member'} (${removeTarget?.email || ''}) from "${workspace.name}"? They will lose access immediately.`}
        confirmLabel="Remove member"
        danger
        busy={removing}
        onConfirm={() => void handleConfirmRemove()}
        onCancel={() => {
          if (!removing) setRemoveTarget(null);
        }}
      />
    </div>
  );
}

export function ProfileView({
  user,
  onNavigate,
  onSwitchWorkspaceRoute,
  onUserUpdated,
  onAccountDeleted,
  onNotify,
}: {
  user: User;
  onNavigate?: (route: RouteId) => void;
  onSwitchWorkspaceRoute?: (workspaceId: string, route: RouteId) => void;
  onUserUpdated: (user: User) => void;
  onAccountDeleted?: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [verifyToken, setVerifyToken] = useState('');
  const [devToken, setDevToken] = useState<string | null>(null);

  const [preflight, setPreflight] = useState<AccountDeletionPreflight | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(true);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [verifyMethod, setVerifyMethod] = useState<'password' | 'email_otp' | 'oauth_reauth'>(
    user.hasPassword === false ? 'email_otp' : 'password'
  );
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteOtp, setDeleteOtp] = useState('');
  const [otpSentInfo, setOtpSentInfo] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [reauthToken, setReauthToken] = useState<string | null>(null);
  const [reauthProvider, setReauthProvider] = useState<'google' | 'github' | null>(null);
  const [reauthBusy, setReauthBusy] = useState<'google' | 'github' | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const reauthPopupRef = useRef<Window | null>(null);
  const reauthWatcherRef = useRef<number | null>(null);
  const reauthCompletedRef = useRef(false);

  const stopReauthWatcher = useCallback(() => {
    if (reauthWatcherRef.current !== null) {
      window.clearInterval(reauthWatcherRef.current);
      reauthWatcherRef.current = null;
    }
  }, []);

  const loadPreflight = useCallback(async () => {
    setPreflightLoading(true);
    setPreflightError(null);
    try {
      const data = await apiRequest<AccountDeletionPreflight>('/auth/account/deletion-preflight');
      setPreflight(data);
      const hasPw = data.authMethods ? data.authMethods.hasPassword : user.hasPassword !== false;
      setVerifyMethod((prev) => {
        if (prev === 'password' && !hasPw) {
          return data.authMethods?.oauthProviders?.length ? 'oauth_reauth' : 'email_otp';
        }
        return prev;
      });
    } catch (err) {
      setPreflightError((err as Error).message);
    } finally {
      setPreflightLoading(false);
    }
  }, [user.hasPassword]);

  useEffect(() => {
    void loadPreflight();
  }, [loadPreflight]);

  const exchangeReauthCode = useCallback(
    async (exchangeCode: string) => {
      reauthCompletedRef.current = true;
      stopReauthWatcher();
      setDeleteError(null);
      try {
        const res = await apiRequest<{
          reauthToken: string;
          provider: 'google' | 'github';
          expiresAt: string;
        }>('/auth/account/delete-reauth/exchange', {
          method: 'POST',
          body: { exchangeCode },
        });
        setReauthToken(res.reauthToken);
        setReauthProvider(res.provider);
        setVerifyMethod('oauth_reauth');
        onNotify(
          'success',
          'Identity verified',
          `${res.provider === 'google' ? 'Google' : 'GitHub'} re-authentication succeeded.`
        );
      } catch (err) {
        const msg = (err as Error).message || 'OAuth re-authentication failed.';
        setDeleteError(msg);
        onNotify('error', 'Re-authentication failed', msg);
      } finally {
        setReauthBusy(null);
      }
    },
    [onNotify, stopReauthWatcher]
  );

  useEffect(() => {
    const configuredTrusted = String(import.meta.env?.VITE_TRUSTED_OAUTH_ORIGINS || '')
      .split(',')
      .map((entry) => entry.trim().replace(/\/+$/, ''))
      .filter((entry) => Boolean(entry) && !entry.includes('*'));

    const isAllowedOrigin = (origin: string) => {
      if (origin === window.location.origin) return true;
      try {
        const normalized = new URL(origin).origin;
        const apiBase = getApiBaseUrl();
        if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
          if (new URL(apiBase).origin === normalized) return true;
        }
        return configuredTrusted.includes(normalized);
      } catch {
        return false;
      }
    };

    const onMessage = (
      event: MessageEvent<{
        type?: string;
        ok?: boolean;
        provider?: 'google' | 'github';
        purpose?: 'login' | 'delete_reauth';
        exchangeCode?: string;
        error?: string;
      }>
    ) => {
      if (!isAllowedOrigin(event.origin)) return;
      if (reauthPopupRef.current && event.source !== reauthPopupRef.current) return;
      const data = event.data;
      if (!data || data.type !== 'Zenvoket_OAUTH_RESULT' || data.purpose !== 'delete_reauth') {
        return;
      }
      reauthCompletedRef.current = true;
      stopReauthWatcher();

      if (!data.ok || !data.exchangeCode) {
        setReauthBusy(null);
        setDeleteError(data.error || 'OAuth re-authentication failed.');
        return;
      }
      void exchangeReauthCode(data.exchangeCode);
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopReauthWatcher();
    };
  }, [exchangeReauthCode, stopReauthWatcher]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reauthCode = params.get('oauth_reauth_code');
    if (!reauthCode) return;
    const providerParam = params.get('oauth_provider');
    setReauthBusy(providerParam === 'github' ? 'github' : 'google');
    window.history.replaceState({}, '', window.location.pathname);
    void exchangeReauthCode(reauthCode);
  }, [exchangeReauthCode]);

  const handleRequestDeletionOtp = async () => {
    setOtpBusy(true);
    setDeleteError(null);
    try {
      const res = await apiRequest<{ message: string; expiresInSeconds: number }>(
        '/auth/account/delete-otp',
        { method: 'POST' }
      );
      setOtpSentInfo(
        `Code sent to ${user.email} (expires in ${Math.round(res.expiresInSeconds / 60)}m).`
      );
      onNotify('info', 'Verification code sent', `Check ${user.email} for your 6-digit code.`);
    } catch (err) {
      const msg = (err as Error).message || 'Failed to send verification code.';
      setDeleteError(msg);
      onNotify('error', 'Unable to send OTP', msg);
    } finally {
      setOtpBusy(false);
    }
  };

  const handleStartOAuthReauth = async (provider: 'google' | 'github') => {
    setDeleteError(null);
    setReauthBusy(provider);
    reauthCompletedRef.current = false;
    stopReauthWatcher();

    const popup = window.open(
      'about:blank',
      'zenvoket_oauth_reauth',
      'width=520,height=640,scrollbars=yes,resizable=yes'
    );
    reauthPopupRef.current = popup;
    if (!popup) {
      setReauthBusy(null);
      setDeleteError('Popup was blocked by your browser. Allow popups and try again.');
      return;
    }

    try {
      const res = await apiRequest<{ url: string; provider: 'google' | 'github'; redirectUri: string }>(
        `/auth/account/delete-reauth/${provider}/url?origin=${encodeURIComponent(window.location.origin)}`,
        { method: 'POST' }
      );
      popup.location.href = res.url;
      reauthWatcherRef.current = window.setInterval(() => {
        try {
          if (popup.closed) {
            stopReauthWatcher();
            if (!reauthCompletedRef.current) {
              setReauthBusy(null);
            }
          }
        } catch {
          stopReauthWatcher();
        }
      }, 400);
    } catch (err) {
      try {
        popup.close();
      } catch {
        // ignore close error
      }
      setReauthBusy(null);
      setDeleteError(
        (err as Error).message ||
          `Unable to start ${provider === 'google' ? 'Google' : 'GitHub'} re-authentication.`
      );
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ user: User }>('/auth/me', {
        method: 'PATCH',
        body: { name },
      });
      onUserUpdated(res.user);
      onNotify('success', 'Profile updated');
    } catch (err) {
      onNotify('error', 'Update failed', (err as Error).message);
    }
  };

  const handleResend = async () => {
    try {
      const res = await apiRequest<{ devVerificationToken?: string }>('/auth/resend-verification', {
        method: 'POST',
      });
      setDevToken(res.devVerificationToken || null);
      onNotify('info', 'Verification email queued');
    } catch (err) {
      onNotify('error', 'Failed to send verification', (err as Error).message);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/auth/verify-email', { method: 'POST', body: { token: verifyToken } });
      onUserUpdated({ ...user, emailVerified: true });
      setVerifyToken('');
      setDevToken(null);
      onNotify('success', 'Email verified');
    } catch (err) {
      onNotify('error', 'Verification failed', (err as Error).message);
    }
  };

  const handleOpenDeleteConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError(null);
    if (preflight && !preflight.canDelete) {
      setDeleteError('Transfer ownership of shared workspace(s) before deleting your account.');
      return;
    }
    if (verifyMethod === 'password' && !deletePassword) {
      setDeleteError('Enter your current password to continue.');
      return;
    }
    if (verifyMethod === 'email_otp' && !/^\d{6}$/.test(deleteOtp.trim())) {
      setDeleteError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    if (verifyMethod === 'oauth_reauth' && !reauthToken) {
      setDeleteError('Complete OAuth re-authentication first.');
      return;
    }
    if (deleteConfirmText.trim() !== 'DELETE') {
      setDeleteError('Type DELETE to confirm.');
      return;
    }
    setDeleteModalOpen(true);
  };

  const handleConfirmPermanentDelete = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const payload: Record<string, string> = {
        confirmationText: deleteConfirmText.trim(),
      };
      if (verifyMethod === 'password') {
        payload.password = deletePassword;
      } else if (verifyMethod === 'email_otp') {
        payload.otp = deleteOtp.trim();
      } else if (verifyMethod === 'oauth_reauth' && reauthToken) {
        payload.reauthToken = reauthToken;
      }

      await apiRequest('/auth/account', {
        method: 'DELETE',
        skipRefresh: true,
        body: payload,
      });
      setDeleteModalOpen(false);
      setDeletePassword('');
      setDeleteOtp('');
      setReauthToken(null);
      setDeleteConfirmText('');
      onNotify('success', 'Account deleted');
      onAccountDeleted?.();
    } catch (err) {
      const message = (err as Error).message || 'Failed to delete account';
      setDeleteError(message);
      setDeleteModalOpen(false);
      onNotify('error', 'Account deletion failed', message);
      void loadPreflight();
    } finally {
      setDeleteBusy(false);
    }
  };

  const hasPassword = preflight?.authMethods
    ? preflight.authMethods.hasPassword
    : user.hasPassword !== false;
  const linkedOAuthProviders = preflight?.authMethods
    ? preflight.authMethods.oauthProviders
    : (user.oauthProviders || []).map((p) => p.provider);
  const canUseEmailOtp = preflight?.authMethods
    ? preflight.authMethods.canUseEmailOtp
    : Boolean(user.emailVerified);
  const blockedByOwnership = Boolean(preflight && !preflight.canDelete);
  const hasValidVerificationInput =
    (verifyMethod === 'password' && deletePassword.length > 0) ||
    (verifyMethod === 'email_otp' && /^\d{6}$/.test(deleteOtp.trim())) ||
    (verifyMethod === 'oauth_reauth' && Boolean(reauthToken));
  const canOpenDeleteModal =
    !preflightLoading &&
    !blockedByOwnership &&
    hasValidVerificationInput &&
    deleteConfirmText.trim() === 'DELETE' &&
    !deleteBusy;

  const verifyOptions: Array<{ value: 'password' | 'email_otp' | 'oauth_reauth'; label: string }> = [
    ...(hasPassword ? [{ value: 'password' as const, label: 'Password' }] : []),
    ...(canUseEmailOtp ? [{ value: 'email_otp' as const, label: 'Email code' }] : []),
    ...(linkedOAuthProviders.length > 0 ? [{ value: 'oauth_reauth' as const, label: 'OAuth' }] : []),
  ];

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Profile"
        description={
          <span className="font-mono text-xs" title={user.id}>
            {truncateId(user.id)}
          </span>
        }
      />

      <SettingsTabsBar activeRoute="profile" scope="account" onNavigate={onNavigate} />

      <Card className="p-6">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <FieldLabel htmlFor="prof-email">Email</FieldLabel>
            <input
              id="prof-email"
              type="text"
              disabled
              value={user.email}
              className={`${inputBaseClass} font-mono`}
            />
          </div>
          <div>
            <FieldLabel htmlFor="prof-name">Display name</FieldLabel>
            <input
              id="prof-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputBaseClass}
            />
          </div>
          <Button type="submit" variant="primary">
            Save profile
          </Button>
        </form>
      </Card>

      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Email verification
            </h2>
            <p className="text-xs text-[#71717A] mt-0.5 flex items-center gap-1.5">
              {user.emailVerified ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#22C55E]" />
                  <span>Verified ({user.email})</span>
                </>
              ) : (
                <span>Unverified — confirm your email to receive security notices.</span>
              )}
            </p>
          </div>
          {!user.emailVerified && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleResend()}>
              Send token
            </Button>
          )}
        </div>
        {!user.emailVerified && (
          <form onSubmit={handleVerify} className="space-y-3">
            {devToken && (
              <p className="text-xs font-mono text-[#B45309] dark:text-[#FBBF24] break-all">
                Token: {devToken}
              </p>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder="Paste verification token"
                className={`${inputBaseClass} font-mono flex-1`}
              />
              <Button type="submit" variant="primary">
                Verify
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Danger Zone: Account Deletion */}
      <Card className="p-6 border-[#DC2626]/30 dark:border-[#DC2626]/35 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
              Delete account
            </h2>
            <p className="text-xs text-[#71717A] mt-1 leading-relaxed">
              Permanently erases your credentials, sessions, and solo workspaces. API keys in shared workspaces transfer to each workspace owner so integrations stay online.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadPreflight()}
            disabled={preflightLoading || deleteBusy}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${preflightLoading ? 'animate-spin' : ''}`} />
            Recheck
          </Button>
        </div>

        {preflightError && (
          <p className="text-xs text-[#DC2626] dark:text-[#F87171]">
            Unable to check workspace ownership: {preflightError}
          </p>
        )}

        {preflight && (
          <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] border-t border-[#E4E4E7] dark:border-[#27272A] text-xs">
            {preflight.blockingOwnedSharedWorkspaces.length > 0 && (
              <div className="py-3.5 space-y-2">
                <p className="font-medium text-[#B45309] dark:text-[#FBBF24]">
                  Transfer ownership before deleting
                </p>
                {preflight.blockingOwnedSharedWorkspaces.map((ws) => (
                  <div key={ws.workspaceId} className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                        {ws.workspaceName} · <span className="text-[#71717A] font-normal">{ws.memberCount} members</span>
                      </p>
                      <p className="text-[11px] text-[#71717A]">
                        Eligible: {ws.eligibleTransferTargets.map((t) => t.name).join(', ')}
                      </p>
                    </div>
                    {onSwitchWorkspaceRoute && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onSwitchWorkspaceRoute(ws.workspaceId, 'workspace-settings')}
                      >
                        Transfer
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {(preflight.affectedSharedWorkspaceApiKeys?.length ?? 0) > 0 && (
              <div className="py-3.5 space-y-1.5">
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Shared API keys to preserve
                </p>
                {preflight.affectedSharedWorkspaceApiKeys!.map((wsGroup) => (
                  <div key={wsGroup.workspaceId} className="text-[#52525B] dark:text-[#A1A1AA]">
                    <span className="text-[#09090B] dark:text-[#FAFAFA] font-medium">
                      {wsGroup.workspaceName}
                    </span>{' '}
                    → {wsGroup.newOwnerName}:{' '}
                    <span className="font-mono text-[11px]">
                      {wsGroup.apiKeys.map((k) => `${k.name} (${k.keyPrefix}…)`).join(', ')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="py-3.5 grid sm:grid-cols-2 gap-4">
              <div>
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Solo workspaces erased ({preflight.soloWorkspacesToDelete.length})
                </p>
                <p className="mt-1 text-[#71717A] font-mono text-[11px]">
                  {preflight.soloWorkspacesToDelete.length === 0
                    ? 'None'
                    : preflight.soloWorkspacesToDelete.map((w) => w.workspaceName).join(', ')}
                </p>
              </div>
              <div>
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Shared workspaces left ({preflight.sharedMemberWorkspacesToLeave.length})
                </p>
                <p className="mt-1 text-[#71717A] font-mono text-[11px]">
                  {preflight.sharedMemberWorkspacesToLeave.length === 0
                    ? 'None'
                    : preflight.sharedMemberWorkspacesToLeave
                        .map((w) => `${w.workspaceName} (${w.role || 'Member'})`)
                        .join(', ')}
                </p>
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleOpenDeleteConfirm} className="space-y-4 border-t border-[#E4E4E7] dark:border-[#27272A] pt-4">
          {deleteError && (
            <p role="alert" className="text-xs text-[#DC2626] dark:text-[#F87171]">
              {deleteError}
            </p>
          )}

          {verifyOptions.length > 1 && (
            <div>
              <FieldLabel>Verification method</FieldLabel>
              <SegmentedControl
                value={verifyMethod}
                onChange={(next) => {
                  setVerifyMethod(next);
                  setDeleteError(null);
                }}
                options={verifyOptions}
              />
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            {verifyMethod === 'password' && (
              <div>
                <FieldLabel htmlFor="delete-account-password">Current password</FieldLabel>
                <input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => {
                    setDeletePassword(e.target.value);
                    if (deleteError) setDeleteError(null);
                  }}
                  disabled={blockedByOwnership || deleteBusy}
                  placeholder="Enter password"
                  className={inputBaseClass}
                />
              </div>
            )}

            {verifyMethod === 'email_otp' && (
              <div className="space-y-1.5">
                <FieldLabel htmlFor="delete-account-otp">6-digit email code</FieldLabel>
                <div className="flex gap-2">
                  <input
                    id="delete-account-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={deleteOtp}
                    onChange={(e) => {
                      setDeleteOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (deleteError) setDeleteError(null);
                    }}
                    disabled={blockedByOwnership || deleteBusy}
                    placeholder="123456"
                    className={`${inputBaseClass} font-mono flex-1`}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={blockedByOwnership || otpBusy || deleteBusy}
                    onClick={() => void handleRequestDeletionOtp()}
                  >
                    {otpBusy ? 'Sending…' : 'Send code'}
                  </Button>
                </div>
                {otpSentInfo && (
                  <p className="text-[11px] text-[#16A34A] dark:text-[#22C55E]">{otpSentInfo}</p>
                )}
              </div>
            )}

            {verifyMethod === 'oauth_reauth' && (
              <div className="space-y-1.5">
                <FieldLabel>OAuth identity</FieldLabel>
                {reauthToken ? (
                  <p className="text-xs text-[#16A34A] dark:text-[#22C55E] flex items-center gap-1.5 h-9">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    Verified via {reauthProvider === 'github' ? 'GitHub' : 'Google'}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {linkedOAuthProviders.map((prov) => (
                      <Button
                        key={prov}
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={blockedByOwnership || Boolean(reauthBusy) || deleteBusy}
                        onClick={() => void handleStartOAuthReauth(prov)}
                      >
                        {reauthBusy === prov
                          ? 'Verifying…'
                          : `Verify with ${prov === 'google' ? 'Google' : 'GitHub'}`}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <FieldLabel htmlFor="delete-account-confirm">
                Type <span className="font-mono font-semibold text-[#DC2626] dark:text-[#F87171]">DELETE</span> to confirm
              </FieldLabel>
              <input
                id="delete-account-confirm"
                type="text"
                autoComplete="off"
                value={deleteConfirmText}
                onChange={(e) => {
                  setDeleteConfirmText(e.target.value);
                  if (deleteError) setDeleteError(null);
                }}
                disabled={blockedByOwnership || deleteBusy}
                placeholder="DELETE"
                className={`${inputBaseClass} font-mono`}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="danger" disabled={!canOpenDeleteModal}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete Account
            </Button>
          </div>
        </form>
      </Card>

      <ConfirmModal
        open={deleteModalOpen}
        title="Delete your account?"
        description={`This immediately revokes all sessions for ${user.email}, deletes ${
          preflight?.soloWorkspacesToDelete.length ?? 0
        } solo workspace(s), removes you from ${
          preflight?.sharedMemberWorkspacesToLeave.length ?? 0
        } shared workspace(s), and transfers ${
          preflight?.affectedSharedWorkspaceApiKeys?.reduce((sum, w) => sum + w.apiKeys.length, 0) ?? 0
        } shared API key(s). This cannot be undone.`}
        confirmLabel="Delete Account"
        danger
        busy={deleteBusy}
        onConfirm={() => void handleConfirmPermanentDelete()}
        onCancel={() => {
          if (!deleteBusy) setDeleteModalOpen(false);
        }}
      />
    </div>
  );
}

export function SecuritySessionsView({
  hasPassword = true,
  onNavigate,
  onLoggedOutAll,
  onNotify,
}: {
  hasPassword?: boolean;
  onNavigate?: (route: RouteId) => void;
  onLoggedOutAll: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [sessions, setSessions] = useState<
    Array<{ id: string; familyId: string; userAgent: string; ipAddress: string; createdAt: string; expiresAt: string }>
  >([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; label: string } | null>(null);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: typeof sessions }>('/auth/sessions');
      setSessions(res.items);
    } catch (err) {
      onNotify('error', 'Failed to load active sessions', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('success', 'Password changed', 'All sessions have been signed out.');
      onLoggedOutAll();
    } catch (err) {
      onNotify('error', 'Password change failed', (err as Error).message);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/auth/sessions/${revokeTarget.id}`, { method: 'DELETE' });
      setRevokeTarget(null);
      onNotify('success', 'Session revoked');
      await loadSessions();
    } catch (err) {
      onNotify('error', 'Failed to revoke session', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmLogoutAll = async () => {
    setBusy(true);
    try {
      await apiRequest('/auth/logout-all', { method: 'POST' });
      setLogoutAllOpen(false);
      onNotify('success', 'Signed out of all devices');
      onLoggedOutAll();
    } catch (err) {
      onNotify('error', 'Failed to sign out all devices', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const strength = getPasswordStrength(newPassword);

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Security & sessions"
        description="Manage your password and devices signed in to your account."
        actions={
          <Button type="button" variant="danger" size="sm" onClick={() => setLogoutAllOpen(true)}>
            Log out all devices
          </Button>
        }
      />

      <SettingsTabsBar activeRoute="security" scope="account" onNavigate={onNavigate} />

      {hasPassword ? (
        <Card className="p-6">
          <form onSubmit={handleChangePassword} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Change password
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="curr-pw">Current password</FieldLabel>
                <input
                  id="curr-pw"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className={inputBaseClass}
                />
              </div>
              <div>
                <FieldLabel htmlFor="new-pw">New password</FieldLabel>
                <input
                  id="new-pw"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 8 chars, upper, lower & digit"
                  className={inputBaseClass}
                />
                {newPassword && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1 rounded-full ${
                            step <= strength.score
                              ? strength.color
                              : 'bg-[#E4E4E7] dark:bg-[#27272A]'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-[#71717A]">
                      Password strength: <span className="font-medium text-[#09090B] dark:text-[#FAFAFA]">{strength.label}</span>
                    </p>
                  </div>
                )}
              </div>
            </div>
            <Button type="submit" variant="primary">
              Update password
            </Button>
          </form>
        </Card>
      ) : (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            Single sign-on account
          </h2>
          <p className="text-xs text-[#71717A] mt-1">
            You sign in with an external OAuth provider, so no password is stored for this account.
          </p>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Active sessions"
          description={`${sessions.length} signed-in device${sessions.length === 1 ? '' : 's'}`}
        />
        {loading ? (
          <SkeletonRows rows={3} cols={3} />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={Key}
            title="No active sessions"
            description="Sign in again to start a new session."
          />
        ) : (
          <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-xs">
            {sessions.map((s) => {
              const deviceLabel = parseUserAgent(s.userAgent);
              return (
                <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {deviceLabel}
                    </p>
                    <p
                      className="text-xs font-mono text-[#71717A] truncate mt-0.5"
                      title={s.userAgent}
                    >
                      {s.ipAddress || 'Unknown IP'} · expires {formatRelativeTime(s.expiresAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevokeTarget({ id: s.id, label: deviceLabel })}
                    className="text-xs font-medium text-[#DC2626] dark:text-[#F87171] hover:underline shrink-0 cursor-pointer"
                  >
                    Revoke
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(revokeTarget)}
        title="Revoke session?"
        description={`Sign out ${revokeTarget?.label || 'this device'}? It will need to sign in again to access Zenvoket.`}
        confirmLabel="Revoke session"
        danger
        busy={busy}
        onConfirm={() => void handleConfirmRevoke()}
        onCancel={() => {
          if (!busy) setRevokeTarget(null);
        }}
      />

      <ConfirmModal
        open={logoutAllOpen}
        title="Log out of all devices?"
        description="This revokes every active session, including this browser. You will need to sign in again."
        confirmLabel="Log out all devices"
        danger
        busy={busy}
        onConfirm={() => void handleConfirmLogoutAll()}
        onCancel={() => {
          if (!busy) setLogoutAllOpen(false);
        }}
      />
    </div>
  );
}
