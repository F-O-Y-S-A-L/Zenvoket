import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FileText,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { apiRequest, apiUrl, getAccessToken } from '../api';
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  EmptyState,
  EventVolumeChart,
  FieldLabel,
  inputBaseClass,
  JsonViewer,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
  ThroughputChart,
} from '../components/UiPrimitives';
import type {
  AnalyticsData,
  ApiKeyItem,
  AuditLogItem,
  EndpointItem,
  HealthReadyInfo,
  RouteId,
  TestReceiverCapture,
  Workspace,
} from '../types';

export function AnalyticsView({
  workspace,
  onSelectEndpoint,
}: {
  workspace: Workspace;
  onSelectEndpoint?: (endpointId: string) => void;
}) {
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [endpointId, setEndpointId] = useState('');
  const [eventType, setEventType] = useState('');
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
      const from = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const params = new URLSearchParams({ from });
      if (endpointId) params.set('endpointId', endpointId);
      if (eventType.trim()) params.set('eventType', eventType.trim());
      const [analyticsRes, epRes] = await Promise.all([
        apiRequest<AnalyticsData>(`/analytics/overview?${params.toString()}`),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
      ]);
      if (seq !== requestSeqRef.current) return;
      setData(analyticsRes);
      setEndpoints(epRes.items);
    } catch (err) {
      if (seq === requestSeqRef.current) {
        setLoadError((err as Error).message);
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [range, endpointId, eventType]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, eventType ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, workspace.id, eventType]);

  const ov = data?.overview;
  const failureRatePercent =
    ov?.failureRatePercent ??
    (ov && ov.totalDeliveries > 0
      ? Number(Math.max(0, 100 - ov.successRatePercent).toFixed(1))
      : 0);
  const firstAttemptRatePercent = ov?.firstAttemptSuccessRatePercent ?? 100;
  const q = data?.queue;

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to load analytics metrics: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      <PageHeader
        title="Analytics & Observability"
        description="Real-time delivery telemetry, latency percentiles, first-attempt reliability, endpoint health history, and queue backlog"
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
            <select
              value={endpointId}
              onChange={(e) => setEndpointId(e.target.value)}
              aria-label="Filter analytics by endpoint"
              className={`${inputBaseClass} w-48 py-1.5 text-xs`}
            >
              <option value="">All Endpoints</option>
              {endpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.url}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder="Event type..."
              className={`${inputBaseClass} font-mono text-xs w-36 py-1.5`}
            />
            {(range !== '7d' || endpointId !== '' || eventType.trim() !== '') && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setRange('7d');
                  setEndpointId('');
                  setEventType('');
                }}
              >
                Clear Filters
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </>
        }
      />

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          {
            label: 'Total Events',
            val: ov?.totalEvents ?? 0,
            sub: `${ov?.totalDeliveries ?? 0} total deliveries`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Success Rate',
            val: `${ov?.successRatePercent ?? 100}%`,
            sub: `${ov?.succeededDeliveries ?? 0} succeeded · ${ov?.failedDeliveries ?? 0} failed/DLQ`,
            tone: 'text-[#10B981]',
          },
          {
            label: 'Failure Rate',
            val: `${failureRatePercent}%`,
            sub: `${ov?.dlqDeliveries ?? 0} in DLQ · ${ov?.retryCount ?? 0} retries`,
            tone: failureRatePercent > 0 ? 'text-[#EF4444]' : 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: '1st-Attempt Success',
            val: `${firstAttemptRatePercent}%`,
            sub: `${ov?.totalAttempts ?? 0} total delivery attempts`,
            tone: 'text-[#8B5CF6]',
          },
          {
            label: 'P50 Latency',
            val: `${ov?.p50LatencyMs ?? 0} ms`,
            sub: `Mean ${ov?.avgLatencyMs ?? 0} ms`,
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'P95 Latency',
            val: `${ov?.p95LatencyMs ?? 0} ms`,
            sub: '95th percentile roundtrip',
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'P99 Latency',
            val: `${ov?.p99LatencyMs ?? 0} ms`,
            sub: '99th percentile tail latency',
            tone: 'text-[#09090B] dark:text-[#FAFAFA]',
          },
          {
            label: 'Pending / In-Flight',
            val: ov?.pendingDeliveries ?? 0,
            sub: `${q?.inFlight ?? 0} active · ${q?.outboxBacklog.pending ?? 0} outbox queued`,
            tone: (ov?.pendingDeliveries ?? 0) > 0 ? 'text-[#F59E0B]' : 'text-[#09090B] dark:text-[#FAFAFA]',
          },
        ].map((card) => (
          <Card key={card.label} className="p-4">
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">{card.label}</p>
            <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${card.tone}`}>
              {loading ? '—' : card.val}
            </p>
            <p className="mt-1 text-[11px] font-mono text-[#71717A] dark:text-[#A1A1AA] truncate">
              {loading ? '...' : card.sub}
            </p>
          </Card>
        ))}
      </div>

      {/* Queue Backlog & Processing Metrics */}
      {q && (
        <Card>
          <CardHeader
            title="Queue Backlog & Processing Metrics"
            description="Live worker concurrency, outbox relay queue state, and DLQ recovery status"
            actions={<StatusText status={q.outboxBacklog.stuck > 0 ? 'warning' : 'ready'} />}
          />
          <div className="p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
            <div>
              <p className="text-[#71717A]">Queue Mode</p>
              <p className="mt-1 font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                {q.mode}
              </p>
            </div>
            <div>
              <p className="text-[#71717A]">In-Flight Jobs</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {q.inFlight}
              </p>
            </div>
            <div>
              <p className="text-[#71717A]">Pending Retry Timers</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {q.pendingLocalTimers}
              </p>
            </div>
            <div>
              <p className="text-[#71717A]">Outbox Pending</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {q.outboxBacklog.pending}
              </p>
            </div>
            <div>
              <p className="text-[#71717A]">Outbox Claimed / Stuck</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {q.outboxBacklog.claimed} /{' '}
                <span className={q.outboxBacklog.stuck > 0 ? 'text-[#EF4444]' : ''}>
                  {q.outboxBacklog.stuck}
                </span>
              </p>
            </div>
            <div>
              <p className="text-[#71717A]">DLQ Active / Recovered</p>
              <p className="mt-1 font-mono font-semibold tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                <span className={(data?.dlqSummary?.inDlqCount ?? 0) > 0 ? 'text-[#EF4444]' : ''}>
                  {data?.dlqSummary?.inDlqCount ?? ov?.dlqDeliveries ?? 0}
                </span>{' '}
                /{' '}
                <span className="text-[#10B981]">
                  {data?.dlqSummary?.recoveredCount ?? 0}
                </span>
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Ingested Event Volume
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Window total: <span className="font-mono">{ov?.totalEvents ?? 0}</span> events
            </p>
          </div>
          <EventVolumeChart series={data?.series || []} />
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Delivery Outcomes &amp; Retries
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Success rate: <span className="font-mono">{ov?.successRatePercent ?? 100}%</span> · 1st-attempt:{' '}
              <span className="font-mono">{firstAttemptRatePercent}%</span> · Retries:{' '}
              <span className="font-mono">{ov?.retryCount ?? 0}</span>
            </p>
          </div>
          <ThroughputChart series={data?.series || []} />
        </Card>
      </div>

      {/* Endpoint Health Monitoring & History */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Endpoint Health Monitoring & History"
          description="Per-endpoint reliability, first-attempt delivery rate, P95 latency, DLQ backlog, and recent outcome history"
        />
        {loading ? (
          <SkeletonRows rows={4} cols={8} />
        ) : (data?.endpointHealth.length || 0) === 0 ? (
          <EmptyState
            title="No endpoint metrics yet"
            description="Endpoint health rates appear once endpoints receive event deliveries."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Destination URL</th>
                  <th className="py-2.5 px-4 font-medium">Circuit</th>
                  <th className="py-2.5 px-4 font-medium text-right">Deliveries</th>
                  <th className="py-2.5 px-4 font-medium text-right">Success Rate</th>
                  <th className="py-2.5 px-4 font-medium text-right">1st-Attempt</th>
                  <th className="py-2.5 px-4 font-medium text-right">DLQ</th>
                  <th className="py-2.5 px-4 font-medium text-right">Avg / P95</th>
                  <th className="py-2.5 px-5 font-medium">Recent History</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {data?.endpointHealth.map((ep) => (
                  <tr
                    key={ep.endpointId}
                    onClick={onSelectEndpoint ? () => onSelectEndpoint(ep.endpointId) : undefined}
                    className={`hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors ${
                      onSelectEndpoint ? 'cursor-pointer' : ''
                    }`}
                  >
                    <td className="py-3 px-5 max-w-xs">
                      <p className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] truncate">
                        {ep.url}
                      </p>
                      <p className="font-mono text-[11px] text-[#71717A] mt-0.5">
                        {ep.lastSuccessfulDeliveryAt
                          ? `Last OK ${new Date(ep.lastSuccessfulDeliveryAt).toLocaleString()}`
                          : ep.lastFailedDeliveryAt
                            ? `Last fail ${new Date(ep.lastFailedDeliveryAt).toLocaleString()}`
                            : 'No deliveries yet'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={ep.circuitState} />
                      {(ep.consecutiveFailures ?? 0) > 0 && (
                        <p className="text-[11px] font-mono text-[#EF4444] mt-0.5">
                          {ep.consecutiveFailures} streak
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
                      {ep.total} ({ep.succeeded}/{ep.failed})
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#09090B] dark:text-[#FAFAFA]">
                      {ep.successRatePercent}%
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
                      {ep.firstAttemptSuccessRatePercent ?? ep.successRatePercent}%
                    </td>
                    <td
                      className={`py-3 px-4 font-mono text-xs tabular-nums text-right ${
                        (ep.dlqCount ?? 0) > 0 ? 'text-[#EF4444] font-semibold' : 'text-[#71717A]'
                      }`}
                    >
                      {ep.dlqCount ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {ep.avgLatencyMs} / {ep.p95LatencyMs ?? ep.avgLatencyMs} ms
                    </td>
                    <td className="py-3 px-5">
                      {ep.recentHistory && ep.recentHistory.length > 0 ? (
                        <div className="flex items-center gap-1" title="Recent hourly outcome buckets">
                          {ep.recentHistory.map((h) => {
                            const barColor =
                              h.failed === 0
                                ? 'bg-[#10B981]'
                                : h.succeeded === 0
                                  ? 'bg-[#EF4444]'
                                  : 'bg-[#F59E0B]';
                            return (
                              <span
                                key={h.bucket}
                                title={`${h.bucket}: ${h.succeeded} ok, ${h.failed} failed`}
                                className={`w-2 h-4 rounded-xs ${barColor}`}
                              />
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-xs font-mono text-[#71717A]">—</span>
                      )}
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

export function AuditLogsView({ workspace }: { workspace: Workspace }) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const seq = ++requestSeqRef.current;
      if (!cursor) setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ limit: '40' });
        if (actionFilter.trim()) params.set('action', actionFilter.trim());
        if (cursor) params.set('cursor', cursor);
        const res = await apiRequest<{ items: AuditLogItem[]; nextCursor: string | null }>(
          `/audit-logs?${params.toString()}`
        );
        if (seq !== requestSeqRef.current) return;
        setLogs((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (seq === requestSeqRef.current) {
          setLoadError((err as Error).message);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [actionFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, actionFilter ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, workspace.id, actionFilter]);

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to load audit logs: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      <PageHeader
        title="Immutable Audit Logs"
        description="Security, membership, key rotation, endpoint, and replay actions with correlation IDs"
        actions={
          <>
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Filter action (e.g. api_key.created)"
              className={`${inputBaseClass} font-mono text-xs w-64 py-1.5`}
            />
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} cols={6} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No audit records matched"
            description="Workspace mutations, key operations, and DLQ replays are recorded immutably here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Timestamp</th>
                  <th className="py-2.5 px-4 font-medium">Action</th>
                  <th className="py-2.5 px-4 font-medium">Actor</th>
                  <th className="py-2.5 px-4 font-medium">Resource</th>
                  <th className="py-2.5 px-4 font-medium">Correlation ID</th>
                  <th className="py-2.5 px-5 font-medium">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-medium text-[#8B5CF6] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                      {log.actorLabel}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {log.resourceType}:{log.resourceId}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                      {log.correlationId}
                    </td>
                    <td className="py-3 px-5 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-xs truncate">
                      {JSON.stringify(log.metadata)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {nextCursor && (
        <div className="flex justify-center">
          <Button type="button" variant="secondary" size="sm" onClick={() => void load(nextCursor)}>
            Load Older Logs
          </Button>
        </div>
      )}
    </div>
  );
}

export function TestReceiverInspectorView({
  workspace,
  onNotify,
}: {
  workspace: Workspace;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [captures, setCaptures] = useState<TestReceiverCapture[]>([]);
  const [receivers, setReceivers] = useState<
    Array<{
      endpointId: string;
      url: string;
      token: string;
      config: { responseStatus: number; delayMs: number; responseBody: string } | null;
    }>
  >([]);
  const [selectedToken, setSelectedToken] = useState('');
  const [simStatus, setSimStatus] = useState('200');
  const [simDelay, setSimDelay] = useState('25');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ captures: TestReceiverCapture[]; receivers: typeof receivers }>(
        '/test-receiver/captures'
      );
      setCaptures(res.captures);
      setReceivers(res.receivers);
      if (res.receivers[0] && !selectedToken) {
        setSelectedToken(res.receivers[0].token);
        if (res.receivers[0].config) {
          setSimStatus(String(res.receivers[0].config.responseStatus));
          setSimDelay(String(res.receivers[0].config.delayMs));
        }
      }
    } catch (err) {
      onNotify('error', 'Failed to load test receivers', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [selectedToken, onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const handleQuickCreate = async () => {
    try {
      const res = await apiRequest<{ endpoint: EndpointItem }>('/endpoints', {
        method: 'POST',
        body: {
          description: 'Built-in Controlled Test Receiver',
          subscribedEventTypes: ['*'],
          isBuiltInTestReceiver: true,
        },
      });
      setSelectedToken(res.endpoint.testReceiverToken || '');
      onNotify('success', 'Test receiver endpoint created');
      await load();
    } catch (err) {
      onNotify('error', 'Failed to create test receiver', (err as Error).message);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedToken) return;
    try {
      await apiRequest('/test-receiver/config', {
        method: 'PUT',
        body: {
          token: selectedToken,
          responseStatus: Number(simStatus),
          delayMs: Number(simDelay),
          responseBody: JSON.stringify({
            simulatedStatus: Number(simStatus),
            ok: Number(simStatus) < 300,
          }),
        },
      });
      onNotify('success', 'Test receiver response policy updated', `Returning HTTP ${simStatus}`);
      await load();
    } catch (err) {
      onNotify('error', 'Update failed', (err as Error).message);
    }
  };

  const handleSendTest = async () => {
    const active = receivers.find((r) => r.token === selectedToken) || receivers[0];
    if (!active) return;
    try {
      await apiRequest(`/endpoints/${active.endpointId}/test`, { method: 'POST' });
      onNotify('success', 'Test webhook emitted', 'Inspecting capture shortly...');
      setTimeout(() => void load(), 450);
    } catch (err) {
      onNotify('error', 'Failed to send test', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Controlled Test Receiver"
        description="Inspect signed deliveries, verify HMAC-SHA256 headers, and simulate 429/500 failure retries safely"
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => void handleQuickCreate()}>
              <Plus className="w-3.5 h-3.5" />
              New Test Receiver
            </Button>
          </>
        }
      />

      {receivers.length === 0 ? (
        <Card>
          <EmptyState
            icon={Radio}
            title="No test receiver endpoint in this workspace"
            description="Create a controlled test receiver endpoint to test live delivery, HMAC signature verification, and failure retries."
            actionLabel="Create Test Receiver"
            onAction={() => void handleQuickCreate()}
          />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader
              title="Receiver Simulator Controls"
              description="Configure simulated HTTP status codes and artificial latency for test deliveries"
              actions={
                <Button type="button" variant="primary" size="sm" onClick={() => void handleSendTest()}>
                  <Radio className="w-3.5 h-3.5" />
                  Emit Test Event Now
                </Button>
              }
            />
            <form onSubmit={handleSaveConfig} className="p-5 space-y-4">
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="sim-token">Receiver Token</FieldLabel>
                  <select
                    id="sim-token"
                    value={selectedToken}
                    onChange={(e) => setSelectedToken(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  >
                    {receivers.map((r) => (
                      <option key={r.token} value={r.token}>
                        {r.token} ({r.endpointId})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="sim-status">Simulated HTTP Status</FieldLabel>
                  <select
                    id="sim-status"
                    value={simStatus}
                    onChange={(e) => setSimStatus(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  >
                    <option value="200">200 OK (Succeed)</option>
                    <option value="429">429 Too Many Requests (Retry)</option>
                    <option value="500">500 Internal Server Error (Retry → DLQ)</option>
                    <option value="503">503 Service Unavailable (Retry)</option>
                    <option value="400">400 Bad Request (Immediate DLQ)</option>
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="sim-delay">Artificial Delay (ms)</FieldLabel>
                  <input
                    id="sim-delay"
                    type="number"
                    min={0}
                    max={10000}
                    value={simDelay}
                    onChange={(e) => setSimDelay(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  />
                </div>
              </div>
              <Button type="submit" variant="secondary">
                Apply Simulator Policy
              </Button>
            </form>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader
              title={`Captured Webhook Requests (${captures.length})`}
              description="Inbound payloads captured by the controlled test receiver with signature validation"
            />
            {loading ? (
              <SkeletonRows rows={3} cols={4} />
            ) : captures.length === 0 ? (
              <EmptyState
                title="No captured webhook deliveries yet"
                description="Click Emit Test Event Now above to test end-to-end delivery and HMAC verification."
              />
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {captures.map((cap) => (
                  <div key={cap.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                          {cap.id}
                        </span>
                        {cap.signatureValid ? (
                          <span className="inline-flex items-center gap-1.5 text-[#10B981]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            HMAC-SHA256 Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[#EF4444]">
                            <XCircle className="w-3.5 h-3.5" />
                            Signature Invalid: {cap.signatureError}
                          </span>
                        )}
                        <span className="text-[#52525B] dark:text-[#A1A1AA]">
                          Responded HTTP {cap.simulatedStatus}
                        </span>
                      </div>
                      <span className="text-[#71717A] dark:text-[#A1A1AA]">
                        {new Date(cap.receivedAt).toLocaleString()}
                      </span>
                    </div>
                    <JsonViewer
                      title="captured.headers"
                      maxHeightClass="max-h-48"
                      data={cap.headers}
                    />
                    <JsonViewer
                      title="captured.body"
                      maxHeightClass="max-h-60"
                      data={cap.body}
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export function ApiDocumentationView({
  workspace,
  onNavigate,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onNotify?: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthInfo, setHealthInfo] = useState<HealthReadyInfo | null>(null);
  const [endpointCount, setEndpointCount] = useState(0);
  const [enabledEndpointCount, setEnabledEndpointCount] = useState(0);
  const [apiKeyCount, setApiKeyCount] = useState(0);

  const [codeTab, setCodeTab] = useState<'curl' | 'js' | 'node' | 'verify'>('curl');
  const [eventType, setEventType] = useState('order.created');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [sessionApiKey, setSessionApiKey] = useState('');
  const [payloadText, setPayloadText] = useState(
    JSON.stringify(
      {
        orderId: 'ord_live_1042',
        amount: 2490,
        currency: 'USD',
        customerEmail: 'buyer@example.com',
      },
      null,
      2
    )
  );
  const [sendingEvent, setSendingEvent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendResult, setSendResult] = useState<{
    status: number;
    latencyMs: number;
    body: unknown;
  } | null>(null);

  const samplePresets: Array<{
    type: 'order.created' | 'order.updated' | 'order.deleted';
    idempotency: string;
    data: Record<string, unknown>;
  }> = [
    {
      type: 'order.created',
      idempotency: 'order-created-ord_live_1042',
      data: {
        orderId: 'ord_live_1042',
        amount: 2490,
        currency: 'USD',
        customerEmail: 'buyer@example.com',
      },
    },
    {
      type: 'order.updated',
      idempotency: 'order-updated-ord_live_1042-paid',
      data: {
        orderId: 'ord_live_1042',
        previousStatus: 'pending',
        status: 'paid',
        paidAt: '2026-12-18T12:00:00Z',
      },
    },
    {
      type: 'order.deleted',
      idempotency: 'order-deleted-ord_live_1042',
      data: {
        orderId: 'ord_live_1042',
        reason: 'customer_cancelled',
        refunded: true,
      },
    },
  ];

  const applySamplePreset = (preset: (typeof samplePresets)[number]) => {
    setEventType(preset.type);
    setIdempotencyKey(preset.idempotency);
    setPayloadText(JSON.stringify(preset.data, null, 2));
    setSendError(null);
  };

  const runHealthCheck = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const [h, epRes, keyRes] = await Promise.all([
        apiRequest<HealthReadyInfo>('/health/ready'),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        apiRequest<{ items: ApiKeyItem[] }>('/api-keys').catch(() => ({ items: [] as ApiKeyItem[] })),
      ]);
      setHealthInfo(h);
      setEndpointCount(epRes.items.length);
      setEnabledEndpointCount(epRes.items.filter((e) => e.status === 'enabled').length);
      setApiKeyCount(keyRes.items.filter((k) => !k.revokedAt).length);
    } catch (err) {
      setHealthError((err as Error).message);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void runHealthCheck();
  }, [runHealthCheck, workspace.id]);

  const handleSendQuickstartEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendError(null);
    setSendResult(null);

    const trimmedType = eventType.trim();
    if (!trimmedType) {
      setSendError('Event type is required (for example: order.created).');
      return;
    }

    let parsedData: unknown;
    try {
      parsedData = JSON.parse(payloadText);
      if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
        setSendError('Event data payload must be a JSON object.');
        return;
      }
    } catch (err) {
      setSendError(`Invalid JSON payload: ${(err as Error).message}`);
      return;
    }

    setSendingEvent(true);
    const startedAt = performance.now();
    try {
      const bodyPayload = {
        type: trimmedType,
        data: parsedData,
        metadata: {
          workspaceSlug: workspace.slug,
          sentFrom: 'docs-quickstart',
        },
      };

      const customKey = sessionApiKey.trim();
      const accessToken = getAccessToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Workspace-Id': workspace.id,
        'X-Requested-With': 'Zenvoket',
      };
      if (customKey) {
        headers.Authorization = `Bearer ${customKey}`;
      } else if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      if (idempotencyKey.trim()) {
        headers['Idempotency-Key'] = idempotencyKey.trim();
      }

      const res = await fetch(apiUrl('/events'), {
        method: 'POST',
        credentials: customKey ? 'omit' : 'include',
        headers,
        body: JSON.stringify(bodyPayload),
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      const text = await res.text();
      let json: unknown = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }

      setSendResult({ status: res.status, latencyMs, body: json });
      if (!res.ok) {
        const errMsg =
          (json as { message?: string; error?: string })?.message ||
          (json as { error?: string })?.error ||
          `Request failed with HTTP ${res.status}`;
        setSendError(errMsg);
        onNotify?.('error', 'Quickstart ingestion failed', errMsg);
      } else {
        const dedupLabel = res.status === 200 ? 'Idempotent replay (200 OK)' : 'Created (201)';
        onNotify?.('success', 'Event ingested', `${dedupLabel} in ${latencyMs} ms`);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setSendError(msg);
      onNotify?.('error', 'Quickstart ingestion failed', msg);
    } finally {
      setSendingEvent(false);
    }
  };

  const activeEventType = eventType.trim() || 'order.created';

  const curlSnippet = `curl -i -X POST ${origin}/api/v1/events \\
  -H "Authorization: Bearer hr_live_YOUR_API_KEY" \\
  -H "Idempotency-Key: order-created-ord_123" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "${activeEventType}",
    "data": { "orderId": "ord_123", "amount": 1500, "currency": "USD" },
    "metadata": { "workspaceSlug": "${workspace.slug}" }
  }'
# Returns 201 Created when accepted, or 200 OK when Idempotency-Key replays an existing event.`;

  const jsFetchSnippet = `// Works in Node 18+, Edge runtimes, or any JavaScript backend
const response = await fetch('${origin}/api/v1/events', {
  method: 'POST',
  headers: {
    'Authorization': \`Bearer \${process.env.ZENVOKET_API_KEY}\`,
    'Idempotency-Key': '${activeEventType}-ord_123',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    type: '${activeEventType}',
    data: { orderId: 'ord_123', amount: 1500, currency: 'USD' },
    metadata: { workspaceSlug: '${workspace.slug}' },
  }),
});

const body = await response.json();
if (!response.ok) {
  throw new Error(\`[\${body.error}] \${body.message} (HTTP \${response.status})\`);
}
console.log(body.eventId, body.deduplicated, body.scheduling.matchedEndpoints);`;

  const nodeSdkSnippet = `import { ZenvoketClient, ZenvoketApiError } from '@zenvoket/sdk-node';

const zenvoket = new ZenvoketClient({
  apiKey: process.env.ZENVOKET_API_KEY!, // requires events:write or * scope
  baseUrl: '${origin}',
});

try {
  const result = await zenvoket.events.ingest({
    type: '${activeEventType}',
    idempotencyKey: '${activeEventType}-ord_123',
    data: { orderId: 'ord_123', amount: 1500, currency: 'USD' },
    metadata: { workspaceSlug: '${workspace.slug}' },
  });
  console.log({
    statusCode: result.statusCode, // 201 Created or 200 OK (deduplicated)
    eventId: result.eventId,
    matchedEndpoints: result.matchedEndpoints,
  });
} catch (err) {
  if (err instanceof ZenvoketApiError) {
    console.error(err.status, err.code, err.message, err.retryAfterSeconds);
  }
  throw err;
}`;

  const verifySdkSnippet = `import { constructEvent, WebhookVerificationError } from '@zenvoket/sdk-node';

// Mount with raw UTF-8 body middleware (e.g. express.raw({ type: 'application/json' }))
export function webhookHandler(req, res) {
  try {
    const event = constructEvent({
      rawBody: req.rawBody, // exact UTF-8 payload string before JSON.parse
      headers: req.headers,
      secrets: [process.env.WEBHOOK_SECRET!, process.env.WEBHOOK_PREVIOUS_SECRET!].filter(Boolean),
      toleranceSeconds: 300,
    });

    // Acknowledge quickly and process idempotently using event.id
    res.status(200).json({ ok: true, id: event.id, type: event.type });
  } catch (err) {
    if (err instanceof WebhookVerificationError) {
      return res.status(400).json({ error: err.message });
    }
    throw err;
  }
}`;

  const canonicalMessage = `\${timestamp}.\${eventId}.\${eventType}.\${rawJsonBody}`;

  const errorReferenceRows = [
    {
      status: '200 / 201',
      code: 'Ingested / Deduplicated',
      cause: 'POST /api/v1/events returns 201 Created on new events, or 200 OK with deduplicated: true when replaying the same Idempotency-Key.',
      fix: 'Check deduplicated and scheduling.matchedEndpoints; if matchedEndpoints is 0, confirm an endpoint is enabled and subscribed.',
    },
    {
      status: '400',
      code: 'ValidationError / SsrfBlockedError',
      cause: 'Malformed JSON body, invalid URL scheme (HTTP instead of HTTPS), embedded credentials, or blocked private/loopback IP target.',
      fix: 'Use a public HTTPS endpoint, Local Agent CLI for localhost, or Built-in Test Receiver.',
    },
    {
      status: '401',
      code: 'Unauthorized / InvalidCredentials',
      cause: 'Missing/expired JWT, revoked hr_live_... API key, or using an API key against a User-JWT management route.',
      fix: 'Use a User JWT for management endpoints (/endpoints, /api-keys, /deliveries) and an hr_live_ key (or JWT) for POST /api/v1/events.',
    },
    {
      status: '403',
      code: 'Forbidden / QuotaExceeded',
      cause: 'API key missing events:write/* scope, insufficient workspace RBAC role (Viewer cannot mutate), or member/endpoint quota reached.',
      fix: 'Check key scopes and workspace RBAC role (Developer/Admin/Owner), or remove unused endpoints.',
    },
    {
      status: '404',
      code: 'NotFoundError',
      cause: 'Event, delivery, notification, or endpoint ID does not exist in the active X-Workspace-Id.',
      fix: 'Verify resource ID and ensure X-Workspace-Id matches the owning workspace.',
    },
    {
      status: '409',
      code: 'ConflictError / PendingVerificationExists',
      cause: 'Duplicate workspace/member slug, invalid delivery state transition, ownership transfer blocker, or pending OTP registration.',
      fix: 'Use a fresh identifier, complete pending OTP verification, or verify delivery status before retrying/replaying.',
    },
    {
      status: '413',
      code: 'PayloadTooLarge',
      cause: 'Event JSON payload exceeds workspace maxPayloadBytes quota (default 256 KB).',
      fix: 'Send compact identifiers in webhook payloads and fetch large blobs over your API.',
    },
    {
      status: '429',
      code: 'RateLimitExceeded / QuotaExceeded',
      cause: 'Sliding rate limit window exceeded (e.g. 600 req/min on POST /api/v1/events) or monthly workspace event/delivery quota exhausted.',
      fix: 'Honor the Retry-After response header / retryAfterSeconds field and apply exponential backoff.',
    },
    {
      status: '503',
      code: 'NotReady',
      cause: 'Database or process readiness check failed on GET /api/v1/health/ready.',
      fix: 'Confirm MongoDB Replica Set (rs0) connectivity and worker/outbox processes are healthy.',
    },
  ];

  const activeCode =
    codeTab === 'curl'
      ? curlSnippet
      : codeTab === 'js'
        ? jsFetchSnippet
        : codeTab === 'node'
          ? nodeSdkSnippet
          : verifySdkSnippet;
  const activeCopyLabel =
    codeTab === 'curl'
      ? 'Copy cURL'
      : codeTab === 'js'
        ? 'Copy JS'
        : codeTab === 'node'
          ? 'Copy Node SDK'
          : 'Copy Verify';

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="Developer Onboarding, Quickstart & API Reference"
        description="Run live integration diagnostics, emit events into Zenvoket (/api/v1/events), and verify signed webhook deliveries."
      />

      {/* Architecture Explainer */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] p-4 space-y-1.5">
          <p className="text-xs font-semibold text-[#8B5CF6]">1. Event Ingestion (Your App → Zenvoket)</p>
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
            Your backend always sends <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">POST /api/v1/events</code> with a JSON{' '}
            <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">type</code> (such as{' '}
            <code className="font-mono">order.created</code>, <code className="font-mono">order.updated</code>, or{' '}
            <code className="font-mono">order.deleted</code>). New events return <code className="font-mono">201 Created</code>; idempotent replays return{' '}
            <code className="font-mono">200 OK</code> with <code className="font-mono">deduplicated: true</code>.
          </p>
        </div>
        <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] p-4 space-y-1.5">
          <p className="text-xs font-semibold text-[#10B981]">2. Outbound Delivery (Zenvoket → Destination Endpoints)</p>
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
            Within a MongoDB transaction, Zenvoket writes outbox records for every enabled endpoint subscribed to that{' '}
            <code className="font-mono">type</code> (or <code className="font-mono">*</code> / <code className="font-mono">order.*</code>). Workers then send signed{' '}
            <code className="font-mono">POST</code> requests with exponential retries, circuit breaking, and DLQ capture.
          </p>
        </div>
      </div>

      {/* 1. Live Integration Health Check */}
      <Card>
        <CardHeader
          title="1. Live Integration Health Check"
          description="Real-time readiness check across MongoDB Replica Set, durable job queue, active endpoints, and API keys"
          actions={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void runHealthCheck()}
              disabled={healthLoading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
              Run Check
            </Button>
          }
        />
        <div className="p-5 space-y-4">
          {healthError && (
            <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Health diagnostic failed: {healthError}</span>
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#71717A]">
                <span>Database &amp; Storage</span>
                <Activity className="w-3.5 h-3.5" />
              </div>
              <p className="mt-2 text-sm font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
                {healthLoading ? '...' : healthInfo?.database.healthy ? 'Healthy' : 'Degraded'}
              </p>
              <p className="mt-1 text-[11px] font-mono text-[#71717A]">
                {healthInfo?.database.mode || 'checking...'}
              </p>
            </div>

            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#71717A]">
                <span>Delivery Queue</span>
                <Radio className="w-3.5 h-3.5" />
              </div>
              <p className="mt-2 text-sm font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
                {healthLoading ? '...' : healthInfo?.queue.mode || 'unknown'}
              </p>
              <p className="mt-1 text-[11px] font-mono tabular-nums text-[#71717A]">
                Outbox pending: {healthInfo?.queue.outboxBacklog.pending ?? 0}
              </p>
            </div>

            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#71717A]">
                <span>Webhook Endpoints</span>
                {enabledEndpointCount > 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-[#F59E0B]" />
                )}
              </div>
              <p className="mt-2 text-sm font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {healthLoading ? '...' : `${enabledEndpointCount} active`}
              </p>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-[#71717A]">{endpointCount} total</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate(endpointCount === 0 ? 'endpoint-create' : 'endpoints')}
                    className="font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                  >
                    {endpointCount === 0 ? 'Add Endpoint' : 'Manage'}
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#71717A]">
                <span>Workspace API Keys</span>
                {apiKeyCount > 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-[#F59E0B]" />
                )}
              </div>
              <p className="mt-2 text-sm font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                {healthLoading ? '...' : `${apiKeyCount} active`}
              </p>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-[#71717A]">events:write</span>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('api-keys')}
                    className="font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                  >
                    {apiKeyCount === 0 ? 'Create Key' : 'Manage Keys'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* 2. Interactive Event Sending Quickstart */}
      <Card>
        <CardHeader
          title="2. Interactive Event Sending Quickstart"
          description="Send a real webhook event through POST /api/v1/events and inspect the live HTTP status & scheduling result"
          actions={
            onNavigate ? (
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate('events')}>
                  Live Event Explorer
                </Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate('deliveries')}>
                  Deliveries
                </Button>
              </div>
            ) : undefined
          }
        />
        <form onSubmit={(e) => void handleSendQuickstartEvent(e)} className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#71717A] dark:text-[#A1A1AA]">Load sample event:</span>
            {samplePresets.map((preset) => (
              <button
                key={preset.type}
                type="button"
                onClick={() => applySamplePreset(preset)}
                className="px-2.5 py-1 rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] font-mono text-[11px] text-[#09090B] dark:text-[#FAFAFA] hover:border-[#8B5CF6] cursor-pointer transition-colors"
              >
                {preset.type}
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <FieldLabel htmlFor="qs-event-type">Event Type</FieldLabel>
              <input
                id="qs-event-type"
                type="text"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                placeholder="order.created"
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="qs-idempotency">Idempotency-Key (Optional)</FieldLabel>
              <input
                id="qs-idempotency"
                type="text"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="order-ord_live_1042"
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="qs-api-key">API Key Override (Session-Only)</FieldLabel>
              <input
                id="qs-api-key"
                type="password"
                autoComplete="off"
                value={sessionApiKey}
                onChange={(e) => setSessionApiKey(e.target.value)}
                placeholder="Blank = use active login session"
                className={`${inputBaseClass} font-mono`}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="qs-payload">Event Data JSON</FieldLabel>
            <textarea
              id="qs-payload"
              rows={5}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              className={`${inputBaseClass} font-mono text-xs leading-relaxed`}
            />
          </div>

          {sendError && (
            <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444]">
              {sendError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Dispatches to all enabled endpoints in <span className="font-mono">{workspace.slug}</span> matching{' '}
              <span className="font-mono text-[#09090B] dark:text-[#FAFAFA]">{activeEventType}</span>.
            </p>
            <Button type="submit" variant="primary" disabled={sendingEvent}>
              <Play className="w-3.5 h-3.5" />
              {sendingEvent ? 'Sending Event...' : 'Send Live Test Event'}
            </Button>
          </div>

          {sendResult && (
            <div className="pt-2 space-y-2 border-t border-[#E4E4E7] dark:border-[#27272A]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-[#09090B] dark:text-[#FAFAFA]">
                  Response Status: HTTP {sendResult.status}{' '}
                  {sendResult.status === 201 ? '(Created)' : sendResult.status === 200 ? '(Deduplicated)' : ''} ·{' '}
                  {sendResult.latencyMs} ms
                </span>
                <StatusText status={sendResult.status < 300 ? 'succeeded' : 'failed'} />
              </div>
              <JsonViewer title="POST /api/v1/events response" maxHeightClass="max-h-56" data={sendResult.body} />
            </div>
          )}
        </form>
      </Card>

      {/* 3. Code Snippets & Canonical Signature Verification */}
      <Card>
        <CardHeader
          title="3. Integration Code & Signature Verification (@zenvoket/sdk-node)"
          description="Copy-ready cURL, JavaScript, Node.js SDK client (ZenvoketClient), and dual-secret HMAC verification"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                value={codeTab}
                onChange={setCodeTab}
                options={[
                  { value: 'curl', label: 'cURL' },
                  { value: 'js', label: 'JS Fetch' },
                  { value: 'node', label: 'Node SDK' },
                  { value: 'verify', label: 'Verify' },
                ]}
              />
              <CopyButton value={activeCode} label={activeCopyLabel} />
            </div>
          }
        />
        <div className="p-5 space-y-4">
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#09090B] dark:text-[#FAFAFA]">
              <Terminal className="w-3.5 h-3.5 text-[#8B5CF6]" />
              Canonical Signed Message &amp; Outbound Headers
            </div>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
              Every outbound webhook includes{' '}
              <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">X-Zenvoket-Event-Id</code>,{' '}
              <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">X-Zenvoket-Event-Type</code>,{' '}
              <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">X-Zenvoket-Delivery-Id</code>,{' '}
              <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">X-Zenvoket-Timestamp</code>, and{' '}
              <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">X-Zenvoket-Signature</code> (<code className="font-mono">t=&lt;ts&gt;,v1=&lt;hex&gt;</code>).
            </p>
            <pre className="text-xs font-mono text-[#8B5CF6] overflow-x-auto">{canonicalMessage}</pre>
          </div>
          <pre className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-4 text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] overflow-x-auto leading-relaxed">
            {activeCode}
          </pre>
        </div>
      </Card>

      {/* 4. API Error Reference */}
      <Card className="overflow-hidden">
        <CardHeader
          title="4. HTTP Statuses, Error Reference & Retry Semantics"
          description="Actual HTTP status codes returned by Zenvoket API routes and outbound delivery retry behavior"
        />
        <div className="p-5 pb-3 text-xs text-[#52525B] dark:text-[#A1A1AA] grid sm:grid-cols-3 gap-3 border-b border-[#E4E4E7] dark:border-[#27272A]">
          <div>
            <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">Auth Rules</p>
            <p className="mt-1 leading-relaxed">
              Use <code className="font-mono">hr_live_...</code> keys (or User JWT) on{' '}
              <code className="font-mono">POST /api/v1/events</code>. Management routes require a User JWT +{' '}
              <code className="font-mono">X-Workspace-Id</code>. Local Agent uses <code className="font-mono">hra_...</code> tokens.
            </p>
          </div>
          <div>
            <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">Cursor Pagination</p>
            <p className="mt-1 leading-relaxed">
              List endpoints accept <code className="font-mono">?limit=25</code> (max 100) and return{' '}
              <code className="font-mono">nextCursor</code> (ISO timestamp) to fetch older pages.
            </p>
          </div>
          <div>
            <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">Retry Backoff &amp; DLQ</p>
            <p className="mt-1 leading-relaxed">
              5xx, 408, 429, and network errors retry with exponential backoff + jitter up to{' '}
              <code className="font-mono">maxAttempts</code> before moving to the DLQ. Other 4xx responses are permanent.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
              <tr>
                <th className="py-2.5 px-5 font-medium">HTTP</th>
                <th className="py-2.5 px-4 font-medium">Error Code</th>
                <th className="py-2.5 px-4 font-medium">Common Cause</th>
                <th className="py-2.5 px-5 font-medium">Resolution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-[#52525B] dark:text-[#A1A1AA]">
              {errorReferenceRows.map((row) => (
                <tr key={row.status}>
                  <td className="py-3 px-5 font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                    {row.status}
                  </td>
                  <td className="py-3 px-4 font-mono text-[#8B5CF6] whitespace-nowrap">{row.code}</td>
                  <td className="py-3 px-4">{row.cause}</td>
                  <td className="py-3 px-5 text-[#09090B] dark:text-[#FAFAFA]">{row.fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 5. Complete REST API Endpoints */}
      <Card>
        <CardHeader
          title="5. Core REST API Endpoints (/api/v1)"
          description="Synchronized with active NestJS controllers — all tenant routes enforce workspace isolation and RBAC"
          actions={<ShieldCheck className="w-4 h-4 text-[#10B981]" />}
        />
        <div className="p-5 grid sm:grid-cols-2 gap-2.5 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /auth/register, /verify-otp, /resend-otp
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /auth/login, /refresh, /logout, /forgot-password, /reset-password
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /auth/me, /sessions · DELETE /auth/account &amp; /account/deletion-preflight
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /auth/oauth/:provider/url · POST /auth/oauth/exchange
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /workspaces · POST /workspaces/:id/invitations &amp; /transfer-ownership
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /api-keys · POST /api-keys/:id/rotate · DELETE /api-keys/:id
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /endpoints · POST /endpoints/test-connection &amp; /:id/test
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /endpoints/:id/rotate-secret &amp; /rotate-agent-token
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /events (201/200) · GET /events, /:id, /events/stream (SSE)
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /deliveries, /:id, /:id/attempts · POST /:id/retry, /replay, /cancel
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /dlq · GET/PATCH /dlq/retention · POST /dlq/:id/replay &amp; /dlq/bulk-replay
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /notifications · GET/PUT /notifications/preferences · CRUD /notifications/rules
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /local-agent/heartbeat, /poll, /ack (Bearer hra_...)
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /analytics/overview, /events, /deliveries · GET /audit-logs
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /test-receiver/captures · PUT /test-receiver/config · POST /test-receiver/:token
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /health &amp; GET /health/ready
          </div>
        </div>
      </Card>
    </div>
  );
}
