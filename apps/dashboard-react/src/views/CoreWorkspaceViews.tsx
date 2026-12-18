import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Key,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  UserPlus,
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
  inputBaseClass,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
  ThroughputChart,
} from '../components/UiPrimitives';
import type {
  AccountDeletionPreflight,
  AnalyticsData,
  ApiKeyItem,
  DeliveryItem,
  EndpointItem,
  EventItem,
  HealthReadyInfo,
  RouteId,
  User,
  Workspace,
  WorkspaceRole,
} from '../types';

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
  const [health, setHealth] = useState<HealthReadyInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checklistHidden, setChecklistHidden] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1' ||
        localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1'
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setChecklistHidden(
        localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1' ||
          localStorage.getItem(`zenvoket.setupChecklistHidden.${workspace.id}`) === '1'
      );
    } catch {
      setChecklistHidden(false);
    }
  }, [workspace.id]);

  const toggleChecklistVisibility = (hidden: boolean) => {
    setChecklistHidden(hidden);
    try {
      if (hidden) {
        localStorage.setItem(`zenvoket.setupChecklistHidden.${workspace.id}`, '1');
      } else {
        localStorage.removeItem(`zenvoket.setupChecklistHidden.${workspace.id}`);
        localStorage.removeItem(`zenvoket.setupChecklistHidden.${workspace.id}`);
      }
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
      const [a, ev, del, h, epRes, keyRes] = await Promise.all([
        apiRequest<AnalyticsData>(`/analytics/overview?from=${encodeURIComponent(from)}`),
        apiRequest<{ items: EventItem[] }>('/events?limit=6'),
        apiRequest<{ items: DeliveryItem[] }>('/deliveries?limit=6'),
        apiRequest<HealthReadyInfo>('/health/ready'),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        apiRequest<{ items: ApiKeyItem[] }>('/api-keys').catch(() => ({ items: [] as ApiKeyItem[] })),
      ]);
      setAnalytics(a);
      setRecentEvents(ev.items);
      setRecentDeliveries(del.items);
      setHealth(h);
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
      title: 'Create a webhook destination',
      detail: hasAnyEndpoint
        ? `${activeEndpointsCount} active of ${endpoints.length} configured endpoint(s)`
        : 'Choose Production HTTPS, Local Agent CLI, or the Built-in Test Receiver.',
      done: hasAnyEndpoint,
      ctaLabel: hasAnyEndpoint ? 'Manage Endpoints' : 'Create Endpoint',
      route: hasAnyEndpoint ? 'endpoints' : 'endpoint-create',
    },
    {
      id: 'apikey',
      title: 'Generate a scoped API key',
      detail: hasActiveApiKey
        ? `${activeApiKeysCount} active workspace key(s) ready for POST /api/v1/events`
        : 'Issue an hr_live_... key with events:write scope to send events from your backend.',
      done: hasActiveApiKey,
      ctaLabel: hasActiveApiKey ? 'View Keys' : 'Create API Key',
      route: 'api-keys',
    },
    {
      id: 'event',
      title: 'Ingest your first webhook event',
      detail: hasIngestedEvent
        ? `${(ov?.totalEvents ?? recentEvents.length).toLocaleString()} event(s) recorded in this workspace`
        : 'POST an event like order.created to Zenvoket or use the Live Event Composer.',
      done: hasIngestedEvent,
      ctaLabel: hasIngestedEvent ? 'Open Live Explorer' : 'Compose Test Event',
      route: 'events',
    },
    {
      id: 'delivery',
      title: 'Confirm an HTTP 2xx delivery',
      detail: hasSuccessfulDelivery
        ? `${(ov?.succeededDeliveries ?? 1).toLocaleString()} delivery succeeded with HMAC-SHA256 signing`
        : 'Inspect outbound delivery attempts, response previews, and retry schedules.',
      done: hasSuccessfulDelivery,
      ctaLabel: 'Inspect Deliveries',
      route: 'deliveries',
    },
    {
      id: 'verify',
      title: 'Verify HMAC signatures in your app',
      detail: hasVerifiedDelivery && hasTestReceiver
        ? 'Inspect live HMAC verification in Test Receiver or wire @zenvoket/sdk-node in production.'
        : 'Use constructEvent() from @zenvoket/sdk-node to verify X-Zenvoket-Signature headers.',
      done: hasVerifiedDelivery,
      ctaLabel: hasTestReceiver ? 'Open Test Receiver' : 'SDK & Verification Docs',
      route: hasTestReceiver ? 'test-receiver' : 'docs',
    },
  ];
  const completedStepsCount = setupSteps.filter((s) => s.done).length;
  const setupProgressPct = Math.round((completedStepsCount / setupSteps.length) * 100);

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to refresh overview metrics: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      <PageHeader
        title={firstName ? `Welcome back, ${firstName}` : workspace.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-[#09090B] dark:text-[#FAFAFA]">{workspace.name}</span>
            <span aria-hidden="true">·</span>
            <span>Role: {workspace.role}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-xs">{workspace.slug}</span>
          </span>
        }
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
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('endpoint-create')}
            >
              <Plus className="w-3.5 h-3.5" />
              New Endpoint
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

      {/* Workspace Setup Checklist (computed from live workspace resources) */}
      {checklistHidden ? (
        <div className="flex items-center justify-between rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#141417] px-4 py-2.5 text-xs">
          <span className="text-[#52525B] dark:text-[#A1A1AA]">
            Workspace Setup Guide ·{' '}
            <span className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
              {completedStepsCount}/{setupSteps.length}
            </span>{' '}
            steps complete
          </span>
          <button
            type="button"
            onClick={() => toggleChecklistVisibility(false)}
            className="inline-flex items-center gap-1 font-medium text-[#8B5CF6] hover:underline cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
            Show Setup Guide
          </button>
        </div>
      ) : (
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  Workspace Integration Checklist
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#8B5CF6]">
                  {completedStepsCount}/{setupSteps.length} complete ({setupProgressPct}%)
                </span>
              </div>
              <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                Progress updates automatically from live endpoints, API keys, events, and deliveries in this workspace.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate('docs')}>
                <BookOpen className="w-3.5 h-3.5" />
                Quickstart &amp; SDK
              </Button>
              <button
                type="button"
                onClick={() => toggleChecklistVisibility(true)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                Collapse
              </button>
            </div>
          </div>

          <div className="h-1.5 w-full rounded-sm bg-[#E4E4E7] dark:bg-[#27272A] overflow-hidden mb-4">
            <div
              className="h-full bg-[#8B5CF6] transition-all duration-300"
              style={{ width: `${setupProgressPct}%` }}
            />
          </div>

          <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3">
            {setupSteps.map((step, idx) => (
              <div
                key={step.id}
                className={`rounded-lg border p-3.5 flex flex-col justify-between gap-3 ${
                  step.done
                    ? 'border-[#10B981]/35 bg-[#10B981]/5'
                    : 'border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B]'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono tabular-nums text-[#71717A]">
                      Step {idx + 1}
                    </span>
                    {step.done ? (
                      <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                    ) : (
                      <Circle className="w-4 h-4 text-[#A1A1AA] shrink-0" />
                    )}
                  </div>
                  <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    {step.title}
                  </p>
                  <p className="text-[11px] leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                    {step.detail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(step.route)}
                  className="text-left text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                >
                  {step.ctaLabel} →
                </button>
              </div>
            ))}
          </div>

          <div className="mt-4 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] grid md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3.5 py-2.5 flex items-start gap-2.5">
              <Send className="w-3.5 h-3.5 text-[#8B5CF6] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  1. Event Ingestion (<code className="font-mono">POST /api/v1/events</code>)
                </p>
                <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                  Your backend sends business events (like <code className="font-mono">order.created</code>) authenticated with a workspace <code className="font-mono">hr_live_...</code> API key.
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3.5 py-2.5 flex items-start gap-2.5">
              <ArrowRight className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  2. Outbound Webhook Delivery (Signed HTTPS POST)
                </p>
                <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                  Zenvoket dispatches signed payloads to matching enabled endpoints with retries, circuit breakers, and Dead Letter Queue replay.
                </p>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* 6 Metric Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {[
          {
            label: `Total Events (${range})`,
            value: ov ? ov.totalEvents.toLocaleString() : '—',
            sub: `${ov?.pendingDeliveries ?? 0} queued/active`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Total Deliveries',
            value: ov ? ov.totalDeliveries.toLocaleString() : '—',
            sub: `${ov?.totalAttempts ?? 0} attempts`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Successful',
            value: ov ? ov.succeededDeliveries.toLocaleString() : '—',
            sub: 'HTTP 2xx delivered',
            tone: 'text-[#059669] dark:text-[#10B981]',
          },
          {
            label: 'Failed / DLQ',
            value: ov ? ov.failedDeliveries.toLocaleString() : '—',
            sub: `${ov?.dlqDeliveries ?? 0} in DLQ`,
            tone: (ov?.failedDeliveries ?? 0) > 0 ? 'text-[#DC2626] dark:text-[#EF4444]' : 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Success Rate',
            value: ov ? `${ov.successRatePercent}%` : '—',
            sub: `${ov?.retryCount ?? 0} retries`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Avg Latency',
            value: ov ? `${ov.avgLatencyMs} ms` : '—',
            sub: `P95 ${ov?.p95LatencyMs ?? 0} ms`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
        ].map((kpi) => (
          <Card key={kpi.label} className="p-4">
            <p className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA] truncate">{kpi.label}</p>
            <p className={`mt-2 text-2xl font-semibold font-mono tabular-nums tracking-tight ${kpi.tone}`}>
              {loading ? '...' : kpi.value}
            </p>
            <p className="mt-1 text-[11px] font-mono tabular-nums text-[#71717A] truncate">{kpi.sub}</p>
          </Card>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Event Volume ({range})
              </h2>
              <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                Ingested events bucketed over time
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="text-xs font-medium text-[#8B5CF6] hover:underline whitespace-nowrap cursor-pointer"
            >
              Events Explorer
            </button>
          </div>
          <EventVolumeChart series={analytics?.series || []} />
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Delivery Outcomes ({range})
              </h2>
              <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                Succeeded, retrying, and failed/DLQ deliveries
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-[#8B5CF6] hover:underline whitespace-nowrap cursor-pointer"
            >
              Full Analytics
            </button>
          </div>
          <ThroughputChart series={analytics?.series || []} />
        </Card>
      </div>

      {/* Recent Activity: Events & Deliveries */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <CardHeader
            title="Recent Events"
            description="Latest ingested webhook events"
            actions={
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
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
              title="No events ingested yet"
              description="Ingest an event via POST /api/v1/events or compose one manually."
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
                  className="w-full text-left px-5 py-3 hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {ev.type}
                    </p>
                    <p className="text-xs font-mono text-[#71717A] mt-0.5 truncate">
                      {ev.id} · {new Date(ev.createdAt).toLocaleString()}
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
            title="Recent Deliveries"
            description="Latest outbound webhook attempts"
            actions={
              <button
                type="button"
                onClick={() => onNavigate('deliveries')}
                className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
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
              title="No deliveries scheduled yet"
              description="Create a webhook endpoint or built-in test receiver, then emit an event."
              actionLabel="Create Endpoint"
              onAction={() => onNavigate('endpoint-create')}
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {recentDeliveries.map((del) => (
                <button
                  key={del.id}
                  type="button"
                  onClick={() => onSelectDelivery(del.id)}
                  className="w-full text-left px-5 py-3 hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {del.eventType}
                    </p>
                    <p className="text-xs font-mono text-[#71717A] mt-0.5 truncate">
                      {del.id} · Attempts {del.attemptCount}/{del.maxAttempts}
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

      {/* Endpoint Health & Runtime Pipeline */}
      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 overflow-hidden">
          <CardHeader
            title="Endpoint Health"
            description="Delivery success rate and average latency by destination"
            actions={
              <button
                type="button"
                onClick={() => onNavigate('endpoints')}
                className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
              >
                Manage Endpoints
              </button>
            }
          />
          {loading ? (
            <SkeletonRows rows={3} cols={4} />
          ) : !analytics?.endpointHealth.length ? (
            <EmptyState
              icon={Webhook}
              title="No endpoint telemetry yet"
              description="Endpoint latency and circuit breaker status appear after deliveries execute."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Destination</th>
                    <th className="py-2.5 px-4 font-medium">Circuit</th>
                    <th className="py-2.5 px-4 font-medium text-right">Success</th>
                    <th className="py-2.5 px-5 font-medium text-right">Avg Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                  {analytics.endpointHealth.slice(0, 5).map((ep) => (
                    <tr
                      key={ep.endpointId}
                      onClick={() => onSelectEndpoint?.(ep.endpointId)}
                      className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-5 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] max-w-xs truncate">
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

        <Card className="p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Queue & Pipeline Status
              </h2>
              {health && <StatusText status={health.status} />}
            </div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Live outbox & worker execution telemetry
            </p>
            {health ? (
              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between py-1.5 border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <dt className="text-[#71717A]">Storage Mode</dt>
                  <dd className="font-mono text-[#09090B] dark:text-[#FAFAFA]">{health.database.mode}</dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <dt className="text-[#71717A]">Queue Engine</dt>
                  <dd className="font-mono text-[#09090B] dark:text-[#FAFAFA]">{health.queue.mode}</dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <dt className="text-[#71717A]">Outbox Pending</dt>
                  <dd className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                    {health.queue.outboxBacklog.pending}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <dt className="text-[#71717A]">Stuck Claims</dt>
                  <dd className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                    {health.queue.outboxBacklog.stuck}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <dt className="text-[#71717A]">In-Flight Workers</dt>
                  <dd className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                    {health.queue.inFlight}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-xs text-[#71717A]">Checking readiness...</p>
            )}
          </div>
          <p className="mt-4 pt-3 border-t border-[#E4E4E7] dark:border-[#27272A] text-[11px] font-mono text-[#71717A]">
            {health?.database.replicaSetTransactions
              ? 'Atomic outbox transactions active'
              : 'Transactions inactive'}
          </p>
        </Card>
      </div>
    </div>
  );
}

export function SettingsTabsBar({
  activeRoute,
  onNavigate,
}: {
  activeRoute: RouteId;
  onNavigate?: (route: RouteId) => void;
}) {
  if (!onNavigate) return null;
  const tabs: Array<{ id: RouteId; label: string }> = [
    { id: 'workspace-settings', label: 'Workspace' },
    { id: 'workspace-members', label: 'Members & Roles' },
    { id: 'api-keys', label: 'API Keys' },
    { id: 'profile', label: 'Profile' },
    { id: 'security', label: 'Security & Sessions' },
  ];

  return (
    <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-[#E4E4E7] dark:border-[#27272A]">
      {tabs.map((tab) => {
        const active = activeRoute === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onNavigate(tab.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'border-[#8B5CF6] text-[#09090B] dark:text-[#FAFAFA]'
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
  onWorkspaceCreated,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onWorkspaceUpdated: () => Promise<void>;
  onWorkspaceDeleted: () => Promise<void>;
  onWorkspaceCreated: (ws: Workspace) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [name, setName] = useState(workspace.name);
  const [newWsName, setNewWsName] = useState('');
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

  const handleCreateNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ workspace: Workspace }>('/workspaces', {
        method: 'POST',
        body: { name: newWsName },
      });
      setNewWsName('');
      onNotify('success', 'Workspace created', res.workspace.name);
      onWorkspaceCreated(res.workspace);
    } catch (err) {
      onNotify('error', 'Failed to create workspace', (err as Error).message);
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

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Workspace Settings"
        description={
          <span className="inline-flex flex-wrap items-center gap-2 font-mono text-xs">
            <span>ID: {workspace.id} · Slug: {workspace.slug}</span>
            <CopyButton value={workspace.id} label="Copy ID" />
          </span>
        }
      />

      <SettingsTabsBar activeRoute="workspace-settings" onNavigate={onNavigate} />

      <Card className="p-6">
        <form onSubmit={handleRename} className="space-y-4">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            General Configuration
          </h2>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[240px]">
              <FieldLabel htmlFor="ws-name">Workspace Name</FieldLabel>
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
              Save Name
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6">
        <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
          Monthly Quotas & Usage
        </h2>
        <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          {[
            { label: 'Endpoints', used: usage?.endpoints ?? 0, max: workspace.quotas.maxEndpoints },
            { label: 'Members', used: usage?.members ?? 0, max: workspace.quotas.maxMembers },
            { label: 'Events (Month)', used: usage?.eventsThisMonth ?? 0, max: workspace.quotas.maxEventsPerMonth },
            { label: 'Deliveries (Month)', used: usage?.deliveriesThisMonth ?? 0, max: workspace.quotas.maxDeliveriesPerMonth },
          ].map((q) => {
            const pct = Math.min(100, q.max > 0 ? Math.round((q.used / q.max) * 100) : 0);
            return (
              <div
                key={q.label}
                className="border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] rounded-lg p-3.5"
              >
                <p className="text-[#71717A] dark:text-[#A1A1AA]">{q.label}</p>
                <p className="mt-1.5 text-base font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                  {q.used.toLocaleString()} / {q.max.toLocaleString()}
                </p>
                <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#E4E4E7] dark:bg-[#27272A] overflow-hidden">
                  <div
                    className="h-full bg-[#8B5CF6] rounded-full transition-all duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-6">
        <form onSubmit={handleCreateNew} className="space-y-4">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            Create Additional Workspace
          </h2>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[240px]">
              <FieldLabel htmlFor="new-ws-name">New Workspace Name</FieldLabel>
              <input
                id="new-ws-name"
                type="text"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="Production EU"
                className={inputBaseClass}
              />
            </div>
            <Button type="submit" variant="secondary" disabled={busy || !newWsName.trim()}>
              Create Workspace
            </Button>
          </div>
        </form>
      </Card>

      {workspace.role === 'Owner' && (
        <Card className="p-6 border-[#EF4444]/30 dark:border-[#EF4444]/30 space-y-5">
          <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#EF4444]">
            Ownership & Danger Zone
          </h2>
          {members.filter((m) => m.role !== 'Owner').length > 0 && (
            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[220px]">
                <FieldLabel htmlFor="transfer-owner">Transfer Ownership to Member</FieldLabel>
                <select
                  id="transfer-owner"
                  value={transferTarget}
                  onChange={(e) => setTransferTarget(e.target.value)}
                  className={inputBaseClass}
                >
                  <option value="">Select member...</option>
                  {members
                    .filter((m) => m.role !== 'Owner')
                    .map((m) => (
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
                Transfer Ownership
              </Button>
            </div>
          )}

          <div className="pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-[#09090B] dark:text-[#FAFAFA]">
                Delete Workspace
              </p>
              <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
                Permanently deletes endpoints, API keys, events, deliveries, and audit logs.
              </p>
            </div>
            <Button type="button" variant="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="w-4 h-4" />
              Delete Workspace
            </Button>
          </div>
        </Card>
      )}

      <ConfirmModal
        open={transferConfirmOpen}
        title="Transfer workspace ownership?"
        description={`Transfer Owner privileges for "${workspace.name}" to ${
          members.find((m) => m.userId === transferTarget)?.user.name || 'the selected member'
        }? Your own role will be downgraded to Admin immediately.`}
        confirmLabel="Confirm Ownership Transfer"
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
        confirmLabel="Delete Workspace"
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
  const [acceptToken, setAcceptToken] = useState('');
  const [devInviteToken, setDevInviteToken] = useState<string | null>(null);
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
      onNotify('success', 'Invitation created', `Invited ${inviteEmail} as ${inviteRole}`);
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
      onNotify('success', 'Invitation accepted');
      await onWorkspaceRefresh();
      await load();
    } catch (err) {
      onNotify('error', 'Accept failed', (err as Error).message);
    }
  };

  const handleRoleChange = async (userId: string, role: WorkspaceRole) => {
    try {
      await apiRequest(`/workspaces/${workspace.id}/members/${userId}/role`, {
        method: 'PATCH',
        body: { role },
      });
      onNotify('success', 'Role updated');
      await load();
    } catch (err) {
      onNotify('error', 'Role update failed', (err as Error).message);
    }
  };

  const handleRemove = async (userId: string) => {
    try {
      await apiRequest(`/workspaces/${workspace.id}/members/${userId}`, { method: 'DELETE' });
      onNotify('success', 'Member removed');
      await load();
    } catch (err) {
      onNotify('error', 'Remove failed', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="Members & Access Control"
        description={`Manage Owner, Admin, Developer, and Viewer permissions for ${workspace.name}`}
      />

      <SettingsTabsBar activeRoute="workspace-members" onNavigate={onNavigate} />

      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleInvite} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#8B5CF6]" />
              Invite Team Member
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
                Send Invite
              </Button>
            </div>
            {devInviteToken && (
              <div className="text-xs font-mono rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-[#D97706] dark:text-[#F59E0B] break-all">
                Dev Invitation Token (share with invited account): {devInviteToken}
              </div>
            )}
          </form>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader title="Active Members" description={`${members.length} team member(s)`} />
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
                  <tr key={m.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50">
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
                          onChange={(e) => void handleRoleChange(m.userId, e.target.value as WorkspaceRole)}
                          className="rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] px-2.5 py-1 text-xs text-[#09090B] dark:text-[#FAFAFA]"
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
                          onClick={() => void handleRemove(m.userId)}
                          className="text-xs font-medium text-[#DC2626] dark:text-[#EF4444] hover:underline cursor-pointer"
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

      {/* Role Permissions Matrix */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Roles & Permissions Matrix"
          description="Server-enforced workspace RBAC capabilities"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Role</th>
                <th className="py-2.5 px-4 font-medium">Read Events, Logs & Analytics</th>
                <th className="py-2.5 px-4 font-medium">Endpoints, Replay & Ingest</th>
                <th className="py-2.5 px-4 font-medium">API Keys & Team Admin</th>
                <th className="py-2.5 px-5 font-medium">Delete / Transfer Ownership</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-[#52525B] dark:text-[#A1A1AA]">
              {[
                { role: 'Owner', read: 'Yes', dev: 'Yes', admin: 'Yes', owner: 'Yes' },
                { role: 'Admin', read: 'Yes', dev: 'Yes', admin: 'Yes', owner: 'No' },
                { role: 'Developer', read: 'Yes', dev: 'Yes', admin: 'No', owner: 'No' },
                { role: 'Viewer', read: 'Yes', dev: 'No', admin: 'No', owner: 'No' },
              ].map((row) => (
                <tr key={row.role}>
                  <td className="py-2.5 px-5 font-semibold text-[#09090B] dark:text-[#FAFAFA]">{row.role}</td>
                  <td className="py-2.5 px-4 font-mono">{row.read}</td>
                  <td className="py-2.5 px-4 font-mono">{row.dev}</td>
                  <td className="py-2.5 px-4 font-mono">{row.admin}</td>
                  <td className="py-2.5 px-5 font-mono">{row.owner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid md:grid-cols-2 gap-6">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] mb-3">
            Pending & Recent Invitations
          </h2>
          {invitations.length === 0 ? (
            <p className="text-xs text-[#71717A]">No invitations sent yet.</p>
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-xs">
              {invitations.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-[#09090B] dark:text-[#FAFAFA]">{inv.email}</span>
                  <span className="text-[#71717A] font-mono">
                    {inv.role} · {inv.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <form onSubmit={handleAcceptInvite} className="space-y-3">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Accept Workspace Invitation
            </h2>
            <input
              type="text"
              required
              value={acceptToken}
              onChange={(e) => setAcceptToken(e.target.value)}
              placeholder="Paste invitation token"
              className={`${inputBaseClass} font-mono`}
            />
            <Button type="submit" variant="secondary" size="sm">
              Join Workspace
            </Button>
          </form>
        </Card>
      </div>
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
        `Verification code sent to ${user.email} (expires in ${Math.round(res.expiresInSeconds / 60)}m).`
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
      setDeleteError('Popup was blocked by your browser. Allow popups for this site and try again.');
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
      setDeleteError(
        'You must transfer ownership of your shared workspace(s) before deleting your account.'
      );
      return;
    }
    if (verifyMethod === 'password' && !deletePassword) {
      setDeleteError('Please enter your current password to continue.');
      return;
    }
    if (verifyMethod === 'email_otp' && !/^\d{6}$/.test(deleteOtp.trim())) {
      setDeleteError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    if (verifyMethod === 'oauth_reauth' && !reauthToken) {
      setDeleteError('Complete OAuth re-authentication before deleting your account.');
      return;
    }
    if (deleteConfirmText.trim() !== 'DELETE') {
      setDeleteError('Type DELETE exactly in the confirmation box to proceed.');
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
      onNotify(
        'success',
        'Account permanently deleted',
        'Your credentials, sessions, and owned solo workspace data have been erased.'
      );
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

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="User Profile & Account Settings"
        description={
          <span className="font-mono text-xs">Account ID: {user.id}</span>
        }
      />

      <SettingsTabsBar activeRoute="profile" onNavigate={onNavigate} />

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
            <FieldLabel htmlFor="prof-name">Display Name</FieldLabel>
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
            Save Profile
          </Button>
        </form>
      </Card>

      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Email Verification &amp; Notifications
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5 flex items-center gap-1.5">
              {user.emailVerified ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                  <span>Verified — account notifications enabled for {user.email}</span>
                </>
              ) : (
                <span>Pending verification — verify your email to receive security notices</span>
              )}
            </p>
          </div>
          {!user.emailVerified && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleResend()}>
              Generate Verification Token
            </Button>
          )}
        </div>
        {!user.emailVerified && (
          <form onSubmit={handleVerify} className="space-y-3">
            {devToken && (
              <p className="text-xs font-mono text-[#D97706] dark:text-[#F59E0B] break-all">
                Dev Verification Token: {devToken}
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

      {/* Danger Zone: Permanent Account Deletion */}
      <Card className="p-6 border-[#EF4444]/40 dark:border-[#EF4444]/35 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-[#EF4444] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#EF4444]">
                Danger Zone — Delete Account
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-1 leading-relaxed">
                Permanently deletes your Zenvoket user account, personal credentials, active sessions, refresh tokens,
                solo workspace API keys, workspace memberships, and any solo workspaces you own (including their endpoints,
                signing secrets, events, deliveries, outbox jobs, and captures). API keys you created inside shared
                workspaces are safely transferred to each workspace owner so team integrations stay online.{' '}
                <strong className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  This action is permanent and cannot be undone.
                </strong>
              </p>
            </div>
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
          <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444]">
            Unable to inspect workspace ownership: {preflightError}
          </div>
        )}

        {preflight && (
          <div className="space-y-3 border-t border-[#E4E4E7] dark:border-[#27272A] pt-4 text-xs">
            {preflight.blockingOwnedSharedWorkspaces.length > 0 && (
              <div className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3.5 space-y-2.5">
                <p className="font-medium text-[#B45309] dark:text-[#F59E0B]">
                  Ownership transfer required before account deletion
                </p>
                <p className="text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  You are the Owner of shared workspace(s) with other active members. Transfer ownership or remove
                  other members first so shared data is not lost:
                </p>
                <div className="divide-y divide-[#F59E0B]/20">
                  {preflight.blockingOwnedSharedWorkspaces.map((ws) => (
                    <div
                      key={ws.workspaceId}
                      className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                          {ws.workspaceName}{' '}
                          <span className="font-mono text-[11px] text-[#71717A]">({ws.workspaceSlug})</span>
                        </p>
                        <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                          {ws.memberCount} members · Eligible targets:{' '}
                          {ws.eligibleTransferTargets.map((t) => t.name).join(', ')}
                        </p>
                      </div>
                      {onSwitchWorkspaceRoute && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onSwitchWorkspaceRoute(ws.workspaceId, 'workspace-settings')}
                        >
                          Transfer Ownership
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(preflight.affectedSharedWorkspaceApiKeys?.length ?? 0) > 0 && (
              <div className="rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 p-3.5 space-y-2">
                <p className="font-medium text-[#6D28D9] dark:text-[#C4B5FD]">
                  Shared Workspace API Keys Protected (Ownership Transfer)
                </p>
                <p className="text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  The following API keys were created by you in shared workspaces. They will NOT be deleted—ownership
                  will automatically transfer to the workspace owner so teammates keep uninterrupted access:
                </p>
                <div className="space-y-1.5">
                  {preflight.affectedSharedWorkspaceApiKeys!.map((wsGroup) => (
                    <div
                      key={wsGroup.workspaceId}
                      className="rounded border border-[#8B5CF6]/25 bg-white/70 dark:bg-[#09090B]/70 px-3 py-2"
                    >
                      <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                        {wsGroup.workspaceName}{' '}
                        <span className="font-normal text-[#71717A] dark:text-[#A1A1AA]">
                          → transferring to {wsGroup.newOwnerName}
                        </span>
                      </p>
                      <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-[#52525B] dark:text-[#A1A1AA]">
                        {wsGroup.apiKeys.map((k) => (
                          <li key={k.id}>
                            {k.name} ({k.keyPrefix}…)
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3">
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Solo Workspaces to Permanently Erase ({preflight.soloWorkspacesToDelete.length})
                </p>
                {preflight.soloWorkspacesToDelete.length === 0 ? (
                  <p className="mt-1 text-[#71717A]">None</p>
                ) : (
                  <ul className="mt-1.5 space-y-1 text-[#52525B] dark:text-[#A1A1AA] font-mono text-[11px]">
                    {preflight.soloWorkspacesToDelete.map((w) => (
                      <li key={w.workspaceId} className="truncate">
                        {w.workspaceName} ({w.workspaceSlug})
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3">
                <p className="font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Shared Workspaces You Will Leave ({preflight.sharedMemberWorkspacesToLeave.length})
                </p>
                {preflight.sharedMemberWorkspacesToLeave.length === 0 ? (
                  <p className="mt-1 text-[#71717A]">None</p>
                ) : (
                  <ul className="mt-1.5 space-y-1 text-[#52525B] dark:text-[#A1A1AA] font-mono text-[11px]">
                    {preflight.sharedMemberWorkspacesToLeave.map((w) => (
                      <li key={w.workspaceId} className="truncate">
                        {w.workspaceName} ({w.role || 'Member'})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleOpenDeleteConfirm} className="space-y-4 border-t border-[#E4E4E7] dark:border-[#27272A] pt-4">
          {deleteError && (
            <div
              role="alert"
              className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444]"
            >
              {deleteError}
            </div>
          )}

          <div className="space-y-2">
            <FieldLabel>Verification Method</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {hasPassword && (
                <Button
                  type="button"
                  size="sm"
                  variant={verifyMethod === 'password' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setVerifyMethod('password');
                    setDeleteError(null);
                  }}
                >
                  Current Password
                </Button>
              )}
              {canUseEmailOtp && (
                <Button
                  type="button"
                  size="sm"
                  variant={verifyMethod === 'email_otp' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setVerifyMethod('email_otp');
                    setDeleteError(null);
                  }}
                >
                  Email Verification Code
                </Button>
              )}
              {linkedOAuthProviders.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant={verifyMethod === 'oauth_reauth' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setVerifyMethod('oauth_reauth');
                    setDeleteError(null);
                  }}
                >
                  OAuth Re-Authentication
                </Button>
              )}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {verifyMethod === 'password' && (
              <div>
                <FieldLabel htmlFor="delete-account-password">Confirm Current Password</FieldLabel>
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
                  placeholder="Enter current password"
                  className={inputBaseClass}
                />
              </div>
            )}

            {verifyMethod === 'email_otp' && (
              <div className="space-y-2">
                <FieldLabel htmlFor="delete-account-otp">6-Digit Email Security Code</FieldLabel>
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
                    {otpBusy ? 'Sending…' : 'Send Code'}
                  </Button>
                </div>
                {otpSentInfo && (
                  <p className="text-[11px] text-[#10B981]">{otpSentInfo}</p>
                )}
              </div>
            )}

            {verifyMethod === 'oauth_reauth' && (
              <div className="space-y-2">
                <FieldLabel>Confirm OAuth Identity</FieldLabel>
                {reauthToken ? (
                  <div className="rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-2 text-xs text-[#10B981] flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Verified via {reauthProvider === 'github' ? 'GitHub' : 'Google'}
                    </span>
                  </div>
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
                          : `Re-authenticate with ${prov === 'google' ? 'Google' : 'GitHub'}`}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div>
              <FieldLabel htmlFor="delete-account-confirm">
                Type <span className="font-mono font-semibold text-[#DC2626] dark:text-[#EF4444]">DELETE</span> to confirm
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
              Your sessions and solo workspace keys stop working immediately; shared workspace keys are preserved for the workspace owner.
            </p>
            <Button type="submit" variant="danger" disabled={!canOpenDeleteModal}>
              <Trash2 className="w-4 h-4" />
              Delete Account Permanently
            </Button>
          </div>
        </form>
      </Card>

      <ConfirmModal
        open={deleteModalOpen}
        title="Permanently delete your Zenvoket account?"
        description={`This immediately revokes all sessions and solo-workspace API keys for ${user.email}, permanently deletes ${
          preflight?.soloWorkspacesToDelete.length ?? 0
        } solo workspace(s) and all webhook data, removes you from ${
          preflight?.sharedMemberWorkspacesToLeave.length ?? 0
        } shared workspace(s), and transfers ownership of ${
          preflight?.affectedSharedWorkspaceApiKeys?.reduce((sum, w) => sum + w.apiKeys.length, 0) ?? 0
        } shared workspace API key(s). This action cannot be reversed.`}
        confirmLabel="Yes, Permanently Delete Account"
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
  onNavigate,
  onLoggedOutAll,
  onNotify,
}: {
  onNavigate?: (route: RouteId) => void;
  onLoggedOutAll: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [sessions, setSessions] = useState<
    Array<{ id: string; familyId: string; userAgent: string; ipAddress: string; createdAt: string; expiresAt: string }>
  >([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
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
      onNotify('success', 'Password changed', 'All sessions have been revoked for security.');
      onLoggedOutAll();
    } catch (err) {
      onNotify('error', 'Password change failed', (err as Error).message);
    }
  };

  const handleRevokeSession = async (id: string) => {
    try {
      await apiRequest(`/auth/sessions/${id}`, { method: 'DELETE' });
      onNotify('success', 'Session revoked');
      await loadSessions();
    } catch (err) {
      onNotify('error', 'Failed to revoke session', (err as Error).message);
    }
  };

  const handleLogoutAll = async () => {
    try {
      await apiRequest('/auth/logout-all', { method: 'POST' });
      onNotify('success', 'Logged out of all devices');
      onLoggedOutAll();
    } catch (err) {
      onNotify('error', 'Failed to log out all devices', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Security & Active Sessions"
        description="Rotating refresh token families with reuse detection and password rotation"
        actions={
          <Button type="button" variant="danger" size="sm" onClick={() => void handleLogoutAll()}>
            <Shield className="w-3.5 h-3.5" />
            Log out all devices
          </Button>
        }
      />

      <SettingsTabsBar activeRoute="security" onNavigate={onNavigate} />

      <Card className="p-6">
        <form onSubmit={handleChangePassword} className="space-y-4">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            Change Password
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
            </div>
          </div>
          <Button type="submit" variant="primary">
            Update Password
          </Button>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Active Refresh Sessions"
          description={`${sessions.length} active token session(s)`}
        />
        {loading ? (
          <SkeletonRows rows={3} cols={4} />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={Key}
            title="No active sessions"
            description="Sign in again to start a new refresh token family."
          />
        ) : (
          <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-xs">
            {sessions.map((s) => (
              <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                    {s.id} · IP {s.ipAddress}
                  </p>
                  <p className="text-[#71717A] dark:text-[#A1A1AA] truncate mt-0.5">
                    {s.userAgent} · Expires {new Date(s.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokeSession(s.id)}
                  className="text-xs font-medium text-[#DC2626] dark:text-[#EF4444] hover:underline shrink-0 cursor-pointer"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {onNavigate && (
        <Card className="p-5 border-[#EF4444]/30 dark:border-[#EF4444]/30 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#EF4444]">
              Permanent Account Deletion
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Review owned workspaces and permanently delete your account from User Settings → Danger Zone.
            </p>
          </div>
          <Button type="button" variant="danger" size="sm" onClick={() => onNavigate('profile')}>
            <Trash2 className="w-3.5 h-3.5" />
            Open Danger Zone
          </Button>
        </Card>
      )}
    </div>
  );
}
