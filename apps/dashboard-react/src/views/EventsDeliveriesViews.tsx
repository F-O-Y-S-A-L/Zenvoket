import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  Eye,
  Lightbulb,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest, subscribeWorkspaceStream } from '../api';
import {
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  CopyButton,
  EmptyState,
  FieldLabel,
  inputBaseClass,
  JsonViewer,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
} from '../components/UiPrimitives';
import type {
  DeliveryAttemptItem,
  DeliveryItem,
  EndpointItem,
  EventItem,
  Workspace,
} from '../types';

type DateRangeOption = 'all' | '24h' | '7d' | '30d';

function isWithinRange(iso: string, range: DateRangeOption): boolean {
  if (range === 'all') return true;
  const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
  return Date.now() - new Date(iso).getTime() <= hours * 60 * 60 * 1000;
}

function formatCountdown(targetIso: string | null | undefined, nowMs: number): string | null {
  if (!targetIso) return null;
  const diffSec = Math.ceil((Date.parse(targetIso) - nowMs) / 1000);
  if (Number.isNaN(diffSec)) return null;
  if (diffSec <= 0) return 'due now';
  if (diffSec < 60) return `in ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `in ${mins}m ${secs}s`;
}

function diagnoseDeliveryFailure(params: {
  delivery: DeliveryItem;
  latestAttempt?: DeliveryAttemptItem;
  endpoint: EndpointItem | null;
}): { title: string; cause: string; solutions: string[] } | null {
  const { delivery, latestAttempt, endpoint } = params;
  const err = (latestAttempt?.errorMessage || delivery.lastError || delivery.dlqReason || '').trim();
  const status = latestAttempt?.httpStatus ?? delivery.lastHttpStatus ?? null;
  if (!err && (delivery.status === 'succeeded' || delivery.status === 'queued')) {
    return null;
  }
  if (!err && status && status >= 200 && status < 300) {
    return null;
  }

  const lower = err.toLowerCase();

  if (lower.includes('local development agent is offline')) {
    return {
      title: 'Local Development Agent Offline',
      cause: 'This endpoint uses Local Agent mode, and no authenticated agent heartbeat was received in the last 30 seconds.',
      solutions: [
        'Start the Zenvoket Local Agent CLI (`node scripts/local-agent.mjs --token hra_... --target http://localhost:4000/webhooks`).',
        'Verify your local dev server is listening on the configured localhost port.',
        'Once the agent connects, click Retry Now or Replay Delivery.',
      ],
    };
  }

  if (lower.includes('ssrf') || lower.includes('blocked') || lower.includes('redirect')) {
    return {
      title: 'Blocked by SSRF Outbound Policy',
      cause: err || 'Destination resolved to a private/loopback IP or attempted an HTTP redirect.',
      solutions: [
        'Ensure the destination uses HTTPS and resolves to a public IP address.',
        'Do not return 3xx redirects from webhook receivers — return 2xx directly.',
        'For localhost testing, switch to a Local Agent endpoint or HTTPS tunnel.',
      ],
    };
  }

  if (lower.includes('circuit breaker')) {
    return {
      title: 'Endpoint Circuit Breaker Open',
      cause: err,
      solutions: [
        'This endpoint accumulated 5+ consecutive failures and is temporarily paused to protect your worker pool.',
        'Fix the downstream error shown in previous attempts.',
        'Wait for the half-open probe window or use Replay Delivery once the receiver is healthy.',
      ],
    };
  }

  if (status === 401 || status === 403) {
    return {
      title: `Authorization Rejected (HTTP ${status})`,
      cause: err || 'The destination server rejected the webhook request as unauthorized.',
      solutions: [
        'Verify your receiver uses `@zenvoket/sdk-node` `constructEvent()` with the endpoint `whsec_...` secret.',
        'If you rotated the signing secret recently, pass `[primarySecret, previousSecret]` during the grace window.',
      ],
    };
  }

  if (status === 404 || status === 405) {
    return {
      title: `Route or Method Mismatch (HTTP ${status})`,
      cause: err || 'The destination path does not exist or does not accept HTTP POST requests.',
      solutions: [
        `Confirm "${endpoint?.url || 'your endpoint URL'}" matches your application's POST webhook route.`,
        'Use Test Connection in Endpoint Settings to confirm route reachability.',
      ],
    };
  }

  if (status === 408 || lower.includes('timed out') || lower.includes('timeout')) {
    return {
      title: 'Request Timeout Exceeded',
      cause: err || `Receiver did not respond within ${endpoint?.timeoutMs ?? 5000}ms.`,
      solutions: [
        'Return HTTP 200/202 immediately upon validating the signature and enqueue heavy work asynchronously.',
        `Or increase the endpoint timeout (currently ${endpoint?.timeoutMs ?? 5000}ms) in Endpoint Settings.`,
      ],
    };
  }

  if (status === 429 || lower.includes('rate limit')) {
    return {
      title: 'Rate Limit Throttled (HTTP 429)',
      cause: err || 'Receiver or endpoint rate limit prevented delivery.',
      solutions: [
        'Lower the endpoint Rate Limit (/min) or Max Concurrency in Endpoint Configuration.',
        'Automatic exponential backoff with jitter will retry when the cooldown ends.',
      ],
    };
  }

  if (status !== null && status >= 500) {
    return {
      title: `Downstream Server Error (HTTP ${status})`,
      cause: err || `Receiver returned HTTP ${status}.`,
      solutions: [
        'Inspect the Response Body preview below for stack traces or validation messages from your receiver.',
        'Fix the handler bug and click Retry Now or Replay Delivery.',
      ],
    };
  }

  if (err) {
    return {
      title: 'Delivery Failure',
      cause: err,
      solutions: [
        'Inspect the attempt details and response headers/body below.',
        'Verify your destination server is reachable over HTTPS and returns HTTP 2xx.',
      ],
    };
  }

  return null;
}

export function EventsExplorerView({
  workspace,
  onSelectEvent,
  onSelectDelivery,
  onNotify,
}: {
  workspace: Workspace;
  onSelectEvent: (eventId: string) => void;
  onSelectDelivery?: (deliveryId: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeOption>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [liveEnabled, setLiveEnabled] = useState(true);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [bufferedEvents, setBufferedEvents] = useState<EventItem[]>([]);

  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedDeliveries, setInspectedDeliveries] = useState<DeliveryItem[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);

  const [composerOpen, setComposerOpen] = useState(false);
  const [evType, setEvType] = useState('order.created');
  const [idempKey, setIdempKey] = useState('');
  const [evData, setEvData] = useState(
    '{\n  "orderId": "ord_123",\n  "amount": 1500,\n  "currency": "BDT"\n}'
  );
  const [composerError, setComposerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const requestSeqRef = useRef(0);
  const liveEnabledRef = useRef(liveEnabled);
  liveEnabledRef.current = liveEnabled;
  const inspectedIdRef = useRef(inspectedId);
  inspectedIdRef.current = inspectedId;

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  const load = useCallback(
    async (cursor?: string, silent = false) => {
      const seq = ++requestSeqRef.current;
      if (!cursor && !silent) setLoading(true);
      if (!silent) setLoadError(null);
      try {
        const params = new URLSearchParams({ limit: '25' });
        if (search.trim()) params.set('search', search.trim());
        if (statusFilter) params.set('status', statusFilter);
        if (typeFilter.trim()) params.set('type', typeFilter.trim());
        if (cursor) params.set('cursor', cursor);

        const [res, epRes] = await Promise.all([
          apiRequest<{ items: EventItem[]; nextCursor: string | null }>(`/events?${params.toString()}`),
          cursor || silent ? Promise.resolve(null) : apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        ]);
        if (seq !== requestSeqRef.current) return;
        setEvents((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        if (epRes) setEndpoints(epRes.items);
      } catch (err) {
        if (seq === requestSeqRef.current) {
          const msg = (err as Error).message;
          setLoadError(msg);
          if (!silent) onNotify('error', 'Failed to load events', msg);
        }
      } finally {
        if (seq === requestSeqRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [search, statusFilter, typeFilter, onNotify]
  );

  const loadInspectedDeliveries = useCallback(async (eventId: string) => {
    setInspectLoading(true);
    try {
      const res = await apiRequest<{ event: EventItem; deliveries: DeliveryItem[] }>(
        `/events/${eventId}`
      );
      if (inspectedIdRef.current === eventId) {
        setInspectedDeliveries(res.deliveries);
        setEvents((prev) => prev.map((e) => (e.id === res.event.id ? res.event : e)));
      }
    } catch {
      // keep existing UI state on transient inspect error
    } finally {
      if (inspectedIdRef.current === eventId) {
        setInspectLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, search || typeFilter ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, workspace.id, search, typeFilter]);

  useEffect(() => {
    if (inspectedId) {
      void loadInspectedDeliveries(inspectedId);
    } else {
      setInspectedDeliveries([]);
    }
  }, [inspectedId, loadInspectedDeliveries]);

  const matchesActiveFilters = useCallback(
    (ev: EventItem) => {
      if (statusFilter && ev.status !== statusFilter) return false;
      if (typeFilter.trim() && ev.type !== typeFilter.trim()) return false;
      if (!isWithinRange(ev.createdAt, dateRange)) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const raw = JSON.stringify(ev.data).toLowerCase();
        if (
          !ev.id.toLowerCase().includes(q) &&
          !ev.type.toLowerCase().includes(q) &&
          !(ev.idempotencyKey || '').toLowerCase().includes(q) &&
          !raw.includes(q)
        ) {
          return false;
        }
      }
      return true;
    },
    [statusFilter, typeFilter, dateRange, search]
  );

  useEffect(() => {
    const unsubscribe = subscribeWorkspaceStream({
      workspaceId: workspace.id,
      onStatusChange: (st) => setStreamStatus(st),
      onMessage: (msg) => {
        if (msg.kind === 'event.created') {
          if (!matchesActiveFilters(msg.event)) return;
          if (!liveEnabledRef.current) {
            setBufferedEvents((prev) =>
              prev.some((e) => e.id === msg.event.id) ? prev : [msg.event, ...prev]
            );
            return;
          }
          setEvents((prev) => {
            if (prev.some((e) => e.id === msg.event.id)) {
              return prev.map((e) => (e.id === msg.event.id ? msg.event : e));
            }
            return [msg.event, ...prev];
          });
        } else if (msg.kind === 'event.updated') {
          setEvents((prev) => prev.map((e) => (e.id === msg.event.id ? msg.event : e)));
        } else if (msg.kind === 'delivery.updated') {
          if (inspectedIdRef.current && msg.delivery.eventId === inspectedIdRef.current) {
            setInspectedDeliveries((prev) => {
              const exists = prev.some((d) => d.id === msg.delivery.id);
              return exists
                ? prev.map((d) => (d.id === msg.delivery.id ? msg.delivery : d))
                : [msg.delivery, ...prev];
            });
          }
        }
      },
    });
    return unsubscribe;
  }, [workspace.id, matchesActiveFilters]);

  // Fallback periodic sync ONLY while SSE stream is disconnected and Live is enabled
  useEffect(() => {
    if (!liveEnabled || streamStatus !== 'disconnected') return;
    const timer = setInterval(() => {
      void load(undefined, true);
    }, 5000);
    return () => clearInterval(timer);
  }, [liveEnabled, streamStatus, load]);

  const handleToggleLive = () => {
    if (!liveEnabled && bufferedEvents.length > 0) {
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const incoming = bufferedEvents.filter((e) => !seen.has(e.id));
        return [...incoming, ...prev];
      });
      setBufferedEvents([]);
    }
    setLiveEnabled((v) => !v);
  };

  const filteredEvents = useMemo(
    () => events.filter((ev) => isWithinRange(ev.createdAt, dateRange)),
    [events, dateRange]
  );

  const selectedEvent = useMemo(
    () => filteredEvents.find((e) => e.id === inspectedId) || events.find((e) => e.id === inspectedId) || null,
    [filteredEvents, events, inspectedId]
  );

  const hasActiveFilters = Boolean(search.trim() || statusFilter || typeFilter.trim() || dateRange !== 'all');

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setTypeFilter('');
    setDateRange('all');
  };

  const EVENT_PRESETS: Array<{ type: string; idemp: string; data: Record<string, unknown> }> = [
    {
      type: 'order.created',
      idemp: 'ord_123_created',
      data: { orderId: 'ord_123', customerId: 'cust_42', amount: 1500, currency: 'BDT', status: 'pending' },
    },
    {
      type: 'order.updated',
      idemp: 'ord_123_updated_v2',
      data: {
        orderId: 'ord_123',
        previousStatus: 'pending',
        status: 'confirmed',
        updatedAt: '2026-12-18T12:00:00Z',
      },
    },
    {
      type: 'order.deleted',
      idemp: 'ord_123_deleted',
      data: { orderId: 'ord_123', reason: 'customer_cancelled', refunded: true },
    },
  ];

  const applyEventPreset = (preset: (typeof EVENT_PRESETS)[number]) => {
    setEvType(preset.type);
    setIdempKey(preset.idemp);
    setEvData(JSON.stringify(preset.data, null, 2));
    setComposerError(null);
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    setComposerError(null);
    let parsedData: Record<string, unknown>;
    try {
      parsedData = JSON.parse(evData);
      if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
        setComposerError('JSON Data must be a JSON object (e.g. {"orderId": "ord_123"}).');
        return;
      }
    } catch {
      setComposerError('Invalid JSON syntax in Event Data.');
      onNotify('error', 'Invalid JSON payload');
      return;
    }
    setSubmitting(true);
    try {
      const headers: Record<string, string> = {};
      if (idempKey.trim()) headers['Idempotency-Key'] = idempKey.trim();
      const res = await apiRequest<{
        eventId: string;
        deduplicated: boolean;
        event?: EventItem;
        scheduling: { matchedEndpoints: number };
      }>('/events', {
        method: 'POST',
        headers,
        body: { type: evType.trim(), data: parsedData },
      });
      if (res.scheduling.matchedEndpoints === 0) {
        onNotify(
          'info',
          res.deduplicated ? 'Idempotent replay returned (0 endpoints matched)' : 'Event recorded (0 endpoints matched)',
          `Event ${res.eventId} was saved, but no enabled endpoint subscribes to "${evType.trim()}" or "*".`
        );
      } else {
        onNotify(
          res.deduplicated ? 'info' : 'success',
          res.deduplicated ? 'Idempotent replay returned' : 'Event ingested atomically',
          `Event ${res.eventId} · ${res.scheduling.matchedEndpoints} endpoint(s) scheduled`
        );
      }
      setComposerOpen(false);
      setInspectedId(res.eventId);
      await load(undefined, true);
    } catch (err) {
      const msg = (err as Error).message;
      setComposerError(msg);
      onNotify('error', 'Event ingestion failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Live Event Explorer"
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Real-time event log with payload inspection and endpoint delivery tracking</span>
            <span aria-hidden="true">·</span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-xs ${
                !liveEnabled
                  ? 'text-[#71717A]'
                  : streamStatus === 'connected'
                    ? 'text-[#059669] dark:text-[#10B981]'
                    : 'text-[#D97706] dark:text-[#F59E0B]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              {!liveEnabled
                ? 'Stream Paused'
                : streamStatus === 'connected'
                  ? 'Live Stream Connected'
                  : streamStatus === 'connecting'
                    ? 'Connecting Stream...'
                    : 'Reconnecting (Syncing)...'}
            </span>
          </span>
        }
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={handleToggleLive}>
              {liveEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {liveEnabled
                ? 'Pause Live'
                : bufferedEvents.length > 0
                  ? `Resume (${bufferedEvents.length} new)`
                  : 'Resume Live'}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setComposerOpen((v) => !v)}
            >
              <Plus className="w-3.5 h-3.5" />
              {composerOpen ? 'Close Composer' : 'Ingest Event'}
            </Button>
          </>
        }
      />

      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to load workspace events: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {!liveEnabled && bufferedEvents.length > 0 && (
        <div className="rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 px-4 py-2 text-xs text-[#09090B] dark:text-[#FAFAFA] flex items-center justify-between gap-3">
          <span>
            {bufferedEvents.length} new event{bufferedEvents.length === 1 ? '' : 's'} received while stream was paused.
          </span>
          <Button type="button" variant="primary" size="sm" onClick={handleToggleLive}>
            Flush & Resume Live
          </Button>
        </div>
      )}

      {composerOpen && (
        <Card className="border-[#8B5CF6]/40">
          <CardHeader
            title="Manual Event Composer"
            description="Sends a POST /api/v1/events ingestion request; Zenvoket fans out signed webhooks to matching enabled endpoints"
            actions={
              <span className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
                POST /api/v1/events
              </span>
            }
          />
          <form onSubmit={handleIngest} className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#71717A] dark:text-[#A1A1AA]">Sample payloads:</span>
              {EVENT_PRESETS.map((preset) => (
                <button
                  key={preset.type}
                  type="button"
                  onClick={() => applyEventPreset(preset)}
                  className={`px-2.5 py-1 rounded-md border font-mono transition-colors cursor-pointer ${
                    evType === preset.type
                      ? 'border-[#8B5CF6] bg-[#8B5CF6]/10 text-[#8B5CF6]'
                      : 'border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
                  }`}
                >
                  {preset.type}
                </button>
              ))}
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="composer-type">Event Type</FieldLabel>
                <input
                  id="composer-type"
                  type="text"
                  required
                  value={evType}
                  onChange={(e) => setEvType(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <FieldLabel htmlFor="composer-idemp">Idempotency-Key (Optional)</FieldLabel>
                <input
                  id="composer-idemp"
                  type="text"
                  value={idempKey}
                  onChange={(e) => setIdempKey(e.target.value)}
                  placeholder="ord_123_created"
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
            </div>
            <div>
              <FieldLabel htmlFor="composer-json">JSON Data</FieldLabel>
              <textarea
                id="composer-json"
                rows={5}
                value={evData}
                onChange={(e) => {
                  setEvData(e.target.value);
                  if (composerError) setComposerError(null);
                }}
                className={`${inputBaseClass} font-mono text-xs`}
              />
            </div>
            {composerError && (
              <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2 text-xs text-[#DC2626] dark:text-[#EF4444]">
                {composerError}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                {endpoints.filter((ep) => ep.status === 'enabled').length} enabled endpoint(s) in workspace.
              </p>
              <div className="flex items-center gap-3">
                <Button type="button" variant="ghost" onClick={() => setComposerOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={submitting}>
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? 'Ingesting...' : 'Send Event'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search event ID, type, idempotency key, or payload..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <input
          type="text"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          placeholder="Exact type filter..."
          className={`${inputBaseClass} font-mono w-full sm:w-44`}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by event status"
          className={`${inputBaseClass} w-full sm:w-40`}
        >
          <option value="">All Statuses</option>
          <option value="accepted">Accepted</option>
          <option value="processing">Processing</option>
          <option value="delivered">Delivered</option>
          <option value="partial_failure">Partial Failure</option>
          <option value="failed">Failed</option>
        </select>
        <SegmentedControl
          value={dateRange}
          onChange={setDateRange}
          options={[
            { value: 'all', label: 'All' },
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
            { value: '30d', label: '30d' },
          ]}
        />
        {hasActiveFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            Clear
          </Button>
        )}
      </div>

      {/* Main Table + Live Inspector Split View */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        <div className={selectedEvent ? 'xl:col-span-7 min-w-0' : 'xl:col-span-12 min-w-0'}>
          <Card className="overflow-hidden">
            {loading ? (
              <SkeletonRows rows={6} cols={5} />
            ) : filteredEvents.length === 0 ? (
              <EmptyState
                icon={Send}
                title={hasActiveFilters ? 'No events match your filters' : 'No events recorded yet'}
                description={
                  hasActiveFilters
                    ? 'Adjust your search query, status filter, or date window.'
                    : 'Ingest an event from your application API key or click Ingest Event above to test live streaming.'
                }
                actionLabel={hasActiveFilters ? 'Clear Filters' : 'Open Composer'}
                onAction={hasActiveFilters ? clearFilters : () => setComposerOpen(true)}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Event ID</th>
                      <th className="py-2.5 px-4 font-medium">Event Type</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">Size</th>
                      <th className="py-2.5 px-4 font-medium text-right">Timestamp</th>
                      <th className="py-2.5 px-4 font-medium text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                    {filteredEvents.map((ev) => {
                      const active = inspectedId === ev.id;
                      return (
                        <tr
                          key={ev.id}
                          onClick={() => setInspectedId(active ? null : ev.id)}
                          className={`cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#8B5CF6]/10'
                              : 'hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60'
                          }`}
                        >
                          <td className="py-3 px-4 font-mono text-xs text-[#8B5CF6] whitespace-nowrap">
                            {ev.id}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                            <div>{ev.type}</div>
                            {ev.idempotencyKey && (
                              <div className="text-[11px] text-[#71717A] truncate max-w-[160px]">
                                key: {ev.idempotencyKey}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <StatusText status={ev.status} />
                          </td>
                          <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] text-right whitespace-nowrap">
                            {ev.payloadSizeBytes} B
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] text-right whitespace-nowrap">
                            {new Date(ev.createdAt).toLocaleTimeString()}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectEvent(ev.id);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#8B5CF6] hover:text-[#7C3AED] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Details
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {nextCursor && (
            <div className="mt-4 flex justify-center">
              <Button type="button" variant="secondary" size="sm" onClick={() => void load(nextCursor)}>
                Load Older Events
              </Button>
            </div>
          )}
        </div>

        {selectedEvent && (
          <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                      {selectedEvent.type}
                    </h2>
                    <StatusText status={selectedEvent.status} />
                  </div>
                  <p className="text-xs font-mono text-[#71717A] mt-1 break-all">
                    {selectedEvent.id} · {new Date(selectedEvent.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onSelectEvent(selectedEvent.id)}
                  >
                    Full Page
                  </Button>
                  <button
                    type="button"
                    onClick={() => setInspectedId(null)}
                    className="p-1.5 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
                    aria-label="Close inspector"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <JsonViewer
                title="event.payload"
                maxHeightClass="max-h-64"
                data={{
                  id: selectedEvent.id,
                  type: selectedEvent.type,
                  data: selectedEvent.data,
                  metadata: selectedEvent.metadata,
                }}
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    Associated Endpoint Deliveries ({inspectedDeliveries.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadInspectedDeliveries(selectedEvent.id)}
                    className="text-[11px] text-[#8B5CF6] hover:underline cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>
                {inspectLoading && inspectedDeliveries.length === 0 ? (
                  <p className="text-xs text-[#71717A]">Loading deliveries...</p>
                ) : inspectedDeliveries.length === 0 ? (
                  <p className="text-xs text-[#71717A]">
                    No enabled endpoint matched this event type.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] rounded-lg border border-[#E4E4E7] dark:border-[#27272A]">
                    {inspectedDeliveries.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() =>
                          onSelectDelivery ? onSelectDelivery(d.id) : onSelectEvent(selectedEvent.id)
                        }
                        className="w-full text-left px-3 py-2.5 hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                            {endpointUrlById.get(d.endpointId) || d.endpointId}
                          </p>
                          <p className="text-[11px] font-mono text-[#71717A] mt-0.5">
                            {d.id} · Attempts {d.attemptCount}/{d.maxAttempts}
                            {d.lastHttpStatus ? ` · HTTP ${d.lastHttpStatus}` : ''}
                          </p>
                        </div>
                        <StatusText status={d.status} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

export function EventDetailView({
  eventId,
  onBack,
  onSelectDelivery,
}: {
  eventId: string;
  onBack: () => void;
  onSelectDelivery: (deliveryId: string) => void;
}) {
  const [event, setEvent] = useState<EventItem | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, epRes] = await Promise.all([
        apiRequest<{ event: EventItem; deliveries: DeliveryItem[] }>(`/events/${eventId}`),
        apiRequest<{ items: EndpointItem[] }>('/endpoints'),
      ]);
      setEvent(res.event);
      setDeliveries(res.deliveries);
      setEndpoints(epRes.items);
    } catch (err) {
      setEvent(null);
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!event?.workspaceId) return;
    return subscribeWorkspaceStream({
      workspaceId: event.workspaceId,
      onMessage: (msg) => {
        if (msg.kind === 'event.updated' && msg.event.id === eventId) {
          setEvent(msg.event);
        } else if (msg.kind === 'delivery.updated' && msg.delivery.eventId === eventId) {
          setDeliveries((prev) => {
            const exists = prev.some((d) => d.id === msg.delivery.id);
            return exists
              ? prev.map((d) => (d.id === msg.delivery.id ? msg.delivery : d))
              : [msg.delivery, ...prev];
          });
        }
      },
    });
  }, [event?.workspaceId, eventId]);

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  if (loading) {
    return (
      <Card>
        <SkeletonRows rows={5} cols={3} />
      </Card>
    );
  }

  if (loadError || !event) {
    return (
      <div className="space-y-4 max-w-3xl">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Events
        </button>
        <Card>
          <EmptyState
            icon={AlertOctagon}
            title="Unable to load event"
            description={loadError || 'This event could not be found in the active workspace.'}
            actionLabel="Retry"
            onAction={() => void load()}
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Events
        </button>
        <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </Button>
      </div>

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-lg font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
                {event.type}
              </h1>
              <StatusText status={event.status} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
              <span>ID: {event.id}</span>
              <span>Size: {event.payloadSizeBytes} bytes</span>
              <span>Idempotency: {event.idempotencyKey || 'none'}</span>
              <span>Created: {new Date(event.createdAt).toLocaleString()}</span>
            </div>
          </div>
          <CopyButton value={event.id} label="Copy Event ID" />
        </div>

        <JsonViewer
          title="event.payload"
          data={{ id: event.id, type: event.type, data: event.data, metadata: event.metadata }}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title={`Associated Endpoint Deliveries (${deliveries.length})`}
          description="Click any delivery row to open the interactive Delivery Debugger and attempt history"
        />
        {deliveries.length === 0 ? (
          <EmptyState
            title="No subscribed endpoints matched"
            description="No enabled endpoint in this workspace was subscribed to this event type when ingested."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Delivery ID</th>
                  <th className="py-2.5 px-4 font-medium">Destination</th>
                  <th className="py-2.5 px-4 font-medium">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">HTTP</th>
                  <th className="py-2.5 px-4 font-medium">Last Error</th>
                  <th className="py-2.5 px-5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {deliveries.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => onSelectDelivery(d.id)}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#8B5CF6] whitespace-nowrap">
                      {d.id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-xs truncate">
                      {endpointUrlById.get(d.endpointId) || d.endpointId}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {d.attemptCount}/{d.maxAttempts}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {d.lastHttpStatus || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#EF4444] max-w-[200px] truncate">
                      {d.lastError || '—'}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <StatusText status={d.status} />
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

export function DeliveriesListView({
  workspace,
  onSelectDelivery,
  onNotify,
}: {
  workspace: Workspace;
  onSelectDelivery: (deliveryId: string, subView?: 'delivery-detail' | 'delivery-attempts') => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [endpointFilter, setEndpointFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeOption>('all');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmAction, setConfirmAction] = useState<{
    id: string;
    action: 'cancel' | 'replay';
    status: string;
    eventType: string;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      if (!cursor) setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ limit: '25' });
        if (statusFilter) params.set('status', statusFilter);
        if (endpointFilter) params.set('endpointId', endpointFilter);
        if (cursor) params.set('cursor', cursor);

        const [delRes, epRes] = await Promise.all([
          apiRequest<{ items: DeliveryItem[]; nextCursor: string | null }>(
            `/deliveries?${params.toString()}`
          ),
          cursor ? Promise.resolve(null) : apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        ]);
        setDeliveries((prev) => (cursor ? [...prev, ...delRes.items] : delRes.items));
        setNextCursor(delRes.nextCursor);
        if (epRes) setEndpoints(epRes.items);
      } catch (err) {
        const msg = (err as Error).message;
        setLoadError(msg);
        onNotify('error', 'Failed to load deliveries', msg);
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, endpointFilter, onNotify]
  );

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  useEffect(() => {
    return subscribeWorkspaceStream({
      workspaceId: workspace.id,
      onMessage: (msg) => {
        if (msg.kind !== 'delivery.updated') return;
        const incoming = msg.delivery;
        if (statusFilter && incoming.status !== statusFilter) {
          setDeliveries((prev) => prev.filter((d) => d.id !== incoming.id));
          return;
        }
        if (endpointFilter && incoming.endpointId !== endpointFilter) return;
        setDeliveries((prev) => {
          const exists = prev.some((d) => d.id === incoming.id);
          return exists
            ? prev.map((d) => (d.id === incoming.id ? incoming : d))
            : [incoming, ...prev];
        });
      },
    });
  }, [workspace.id, statusFilter, endpointFilter]);

  const hasRetrying = useMemo(
    () => deliveries.some((d) => d.status === 'retrying' && Boolean(d.nextAttemptAt)),
    [deliveries]
  );

  useEffect(() => {
    if (!hasRetrying) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRetrying]);

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  const filteredDeliveries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deliveries.filter((d) => {
      if (!isWithinRange(d.createdAt, dateRange)) return false;
      if (!q) return true;
      const url = (endpointUrlById.get(d.endpointId) || d.endpointId).toLowerCase();
      return (
        d.id.toLowerCase().includes(q) ||
        d.eventType.toLowerCase().includes(q) ||
        d.eventId.toLowerCase().includes(q) ||
        url.includes(q)
      );
    });
  }, [deliveries, dateRange, search, endpointUrlById]);

  const hasActiveFilters = Boolean(search.trim() || endpointFilter || statusFilter || dateRange !== 'all');

  const handleAction = async (id: string, action: 'retry' | 'replay' | 'cancel') => {
    setActionBusy(true);
    try {
      await apiRequest(`/deliveries/${id}/${action}`, { method: 'POST' });
      setConfirmAction(null);
      onNotify('success', `Delivery ${action} requested`);
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify('error', `Action ${action} failed`, (err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhook Deliveries"
        description="Live delivery queue, retry countdowns, attempt history, and failure debugging"
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to load deliveries: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search delivery ID, event type, or endpoint URL..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <select
          value={endpointFilter}
          onChange={(e) => setEndpointFilter(e.target.value)}
          aria-label="Filter by endpoint"
          className={`${inputBaseClass} w-full sm:w-56`}
        >
          <option value="">All Endpoints</option>
          {endpoints.map((ep) => (
            <option key={ep.id} value={ep.id}>
              {ep.url}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by delivery status"
          className={`${inputBaseClass} w-full sm:w-44`}
        >
          <option value="">All Statuses</option>
          <option value="queued">Queued</option>
          <option value="processing">Processing</option>
          <option value="retrying">Retrying</option>
          <option value="succeeded">Succeeded</option>
          <option value="failed">Failed</option>
          <option value="dlq">DLQ</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <SegmentedControl
          value={dateRange}
          onChange={setDateRange}
          options={[
            { value: 'all', label: 'All' },
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
            { value: '30d', label: '30d' },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} cols={7} />
        ) : filteredDeliveries.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={hasActiveFilters ? 'No deliveries match filters' : 'No deliveries scheduled yet'}
            description={
              hasActiveFilters
                ? 'Clear your filters to inspect all deliveries in this workspace.'
                : 'Deliveries appear automatically when ingested events match a configured endpoint.'
            }
            actionLabel={hasActiveFilters ? 'Clear Filters' : undefined}
            onAction={
              hasActiveFilters
                ? () => {
                    setSearch('');
                    setEndpointFilter('');
                    setStatusFilter('');
                    setDateRange('all');
                  }
                : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Delivery ID</th>
                  <th className="py-2.5 px-4 font-medium">Event Type</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">HTTP</th>
                  <th className="py-2.5 px-4 font-medium">Status &amp; Retry</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filteredDeliveries.map((d) => {
                  const countdown = d.status === 'retrying' ? formatCountdown(d.nextAttemptAt, nowMs) : null;
                  return (
                    <tr
                      key={d.id}
                      onClick={() => onSelectDelivery(d.id, 'delivery-detail')}
                      className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-5 whitespace-nowrap">
                        <span className="font-mono text-xs text-[#8B5CF6] hover:underline">
                          {d.id}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                        {d.eventType}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[220px] truncate">
                        {endpointUrlById.get(d.endpointId) || d.endpointId}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {d.attemptCount}/{d.maxAttempts}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {d.lastHttpStatus || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={d.status} />
                        {countdown && (
                          <div className="text-[11px] font-mono tabular-nums text-[#D97706] dark:text-[#F59E0B] mt-0.5">
                            next {countdown}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                        {new Date(d.createdAt).toLocaleString()}
                      </td>
                      <td
                        className="py-3 px-5 text-right space-x-3 whitespace-nowrap text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectDelivery(d.id, 'delivery-attempts')}
                          className="text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                        >
                          Debug
                        </button>
                        {(d.status === 'queued' || d.status === 'retrying') && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                id: d.id,
                                action: 'cancel',
                                status: d.status,
                                eventType: d.eventType,
                              })
                            }
                            className="text-[#EF4444] hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                        {(d.status === 'failed' ||
                          d.status === 'dlq' ||
                          d.status === 'succeeded' ||
                          d.status === 'retrying') && (
                          <button
                            type="button"
                            onClick={() => {
                              if (d.status === 'succeeded') {
                                setConfirmAction({
                                  id: d.id,
                                  action: 'replay',
                                  status: d.status,
                                  eventType: d.eventType,
                                });
                              } else {
                                void handleAction(d.id, 'replay');
                              }
                            }}
                            className="text-[#8B5CF6] hover:underline cursor-pointer"
                          >
                            Replay
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {nextCursor && (
        <div className="flex justify-center">
          <Button type="button" variant="secondary" size="sm" onClick={() => void load(nextCursor)}>
            Load Older Deliveries
          </Button>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.action === 'cancel'
            ? 'Cancel pending delivery?'
            : 'Replay an already succeeded delivery?'
        }
        description={
          confirmAction?.action === 'cancel'
            ? `Cancelling ${confirmAction.id} (${confirmAction.eventType}) stops all upcoming retry attempts permanently.`
            : `Delivery ${confirmAction?.id} (${confirmAction?.eventType}) already returned HTTP 2xx. Replaying it sends a duplicate webhook request to the endpoint with a new job generation.`
        }
        confirmLabel={confirmAction?.action === 'cancel' ? 'Cancel Delivery' : 'Confirm Replay'}
        danger={confirmAction?.action === 'cancel'}
        busy={actionBusy}
        onConfirm={() => {
          if (confirmAction) void handleAction(confirmAction.id, confirmAction.action);
        }}
        onCancel={() => {
          if (!actionBusy) setConfirmAction(null);
        }}
      />
    </div>
  );
}

export function DeliveryDetailAndAttemptsView({
  deliveryId,
  mode,
  onBack,
  onSwitchMode,
  onNotify,
}: {
  deliveryId: string;
  mode: 'delivery-detail' | 'delivery-attempts';
  onBack: () => void;
  onSwitchMode: (mode: 'delivery-detail' | 'delivery-attempts') => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [delivery, setDelivery] = useState<DeliveryItem | null>(null);
  const [attempts, setAttempts] = useState<DeliveryAttemptItem[]>([]);
  const [event, setEvent] = useState<EventItem | null>(null);
  const [endpoint, setEndpoint] = useState<EndpointItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmAction, setConfirmAction] = useState<'cancel' | 'replay' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiRequest<{
          delivery: DeliveryItem;
          attempts: DeliveryAttemptItem[];
          event: EventItem | null;
          endpoint: EndpointItem | null;
        }>(`/deliveries/${deliveryId}`);
        setDelivery(res.delivery);
        setAttempts(res.attempts);
        setEvent(res.event);
        setEndpoint(res.endpoint);
      } catch (err) {
        if (!silent) {
          setDelivery(null);
          onNotify('error', 'Failed to load delivery', (err as Error).message);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [deliveryId, onNotify]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!delivery?.workspaceId) return;
    return subscribeWorkspaceStream({
      workspaceId: delivery.workspaceId,
      onMessage: (msg) => {
        if (msg.kind === 'delivery.updated' && msg.delivery.id === deliveryId) {
          void load(true);
        }
      },
    });
  }, [delivery?.workspaceId, deliveryId, load]);

  useEffect(() => {
    if (delivery?.status !== 'retrying' || !delivery.nextAttemptAt) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [delivery?.status, delivery?.nextAttemptAt]);

  const handleAction = async (action: 'retry' | 'replay' | 'cancel') => {
    setActionBusy(true);
    try {
      await apiRequest(`/deliveries/${deliveryId}/${action}`, { method: 'POST' });
      setConfirmAction(null);
      onNotify('success', `Delivery ${action} executed`);
      setTimeout(() => void load(true), 250);
    } catch (err) {
      onNotify('error', `Failed to ${action}`, (err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <SkeletonRows rows={5} cols={3} />
      </Card>
    );
  }

  if (!delivery) {
    return (
      <div className="space-y-4 max-w-3xl">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Deliveries
        </button>
        <Card>
          <EmptyState
            icon={AlertOctagon}
            title="Delivery unavailable"
            description="This delivery record could not be loaded."
            actionLabel="Retry"
            onAction={() => void load()}
          />
        </Card>
      </div>
    );
  }

  const latestAttempt = attempts[attempts.length - 1];
  const diagnosis = diagnoseDeliveryFailure({ delivery, latestAttempt, endpoint });
  const retryCountdown =
    delivery.status === 'retrying' ? formatCountdown(delivery.nextAttemptAt, nowMs) : null;

  const lifecycleSteps: Array<{
    key: string;
    label: string;
    detail: string;
    timestamp: string | null;
    tone: 'neutral' | 'success' | 'warning' | 'danger';
  }> = [
    {
      key: 'queued',
      label: 'Queued in Outbox',
      detail: `Event ${delivery.eventType}`,
      timestamp: delivery.createdAt,
      tone: 'neutral',
    },
    ...attempts.map((att) => ({
      key: att.id,
      label: `Attempt #${att.attemptNumber}`,
      detail: att.success
        ? `HTTP ${att.httpStatus ?? 200} · ${att.durationMs}ms`
        : `${att.errorMessage || `HTTP ${att.httpStatus ?? 'error'}`} · ${att.durationMs}ms`,
      timestamp: att.responseTimestamp || att.requestTimestamp,
      tone: (att.success ? 'success' : att.willRetry ? 'warning' : 'danger') as
        | 'success'
        | 'warning'
        | 'danger',
    })),
  ];

  if (delivery.status === 'processing') {
    lifecycleSteps.push({
      key: 'processing-now',
      label: `Processing Attempt #${delivery.attemptCount}`,
      detail: 'Awaiting destination response',
      timestamp: delivery.lastAttemptAt || delivery.updatedAt,
      tone: 'warning',
    });
  } else if (delivery.status === 'retrying') {
    lifecycleSteps.push({
      key: 'retrying-next',
      label: 'Retry Scheduled',
      detail: retryCountdown ? `Next attempt ${retryCountdown}` : 'Exponential backoff pending',
      timestamp: delivery.nextAttemptAt || null,
      tone: 'warning',
    });
  } else if (delivery.status === 'dlq') {
    lifecycleSteps.push({
      key: 'dlq-terminal',
      label: 'Moved to Dead Letter Queue',
      detail: delivery.dlqReason || delivery.lastError || 'Exhausted attempts',
      timestamp: delivery.dlqEnteredAt || delivery.completedAt || null,
      tone: 'danger',
    });
  } else if (delivery.status === 'cancelled') {
    lifecycleSteps.push({
      key: 'cancelled-terminal',
      label: 'Cancelled',
      detail: delivery.lastError || 'Cancelled before completion',
      timestamp: delivery.completedAt || null,
      tone: 'neutral',
    });
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Deliveries
        </button>

        <SegmentedControl
          value={mode}
          onChange={onSwitchMode}
          options={[
            { value: 'delivery-detail', label: 'Delivery Debugger' },
            { value: 'delivery-attempts', label: `Attempt Logs (${attempts.length})` },
          ]}
        />
      </div>

      {/* Header Summary */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-base font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
                {delivery.id}
              </h1>
              <StatusText status={delivery.status} />
              {retryCountdown && (
                <span className="text-xs font-mono tabular-nums text-[#D97706] dark:text-[#F59E0B]">
                  Next retry {retryCountdown}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
              <span>Event: {delivery.eventType} ({delivery.eventId})</span>
              <span>Endpoint: {endpoint?.url || delivery.endpointId}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(delivery.status === 'queued' || delivery.status === 'retrying') && (
              <Button type="button" variant="danger" size="sm" onClick={() => setConfirmAction('cancel')}>
                <Ban className="w-3.5 h-3.5" />
                Cancel
              </Button>
            )}
            {(delivery.status === 'failed' ||
              delivery.status === 'dlq' ||
              delivery.status === 'retrying') && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                title="Schedules an immediate retry attempt for a pending or failed delivery"
                onClick={() => void handleAction('retry')}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Now
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              title="Creates a fresh dispatch generation (even if the delivery previously succeeded)"
              onClick={() => {
                if (delivery.status === 'succeeded') {
                  setConfirmAction('replay');
                } else {
                  void handleAction('replay');
                }
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay Delivery
            </Button>
          </div>
        </div>

        <p className="text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
          <strong className="font-medium text-[#52525B] dark:text-[#D4D4D8]">Retry Now</strong> accelerates a failed/retrying delivery, while{' '}
          <strong className="font-medium text-[#52525B] dark:text-[#D4D4D8]">Replay Delivery</strong> starts a fresh monotonic job dispatch (use caution on previously succeeded deliveries).
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-[#E4E4E7] dark:border-[#27272A]">
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Attempts</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.attemptCount} / {delivery.maxAttempts}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Last HTTP Status</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.lastHttpStatus ?? '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Last Latency</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {latestAttempt ? `${latestAttempt.durationMs} ms` : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Next / Completed At</p>
            <p className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] mt-1">
              {delivery.nextAttemptAt
                ? new Date(delivery.nextAttemptAt).toLocaleTimeString()
                : delivery.completedAt
                  ? new Date(delivery.completedAt).toLocaleTimeString()
                  : delivery.lastAttemptAt
                    ? new Date(delivery.lastAttemptAt).toLocaleTimeString()
                    : '—'}
            </p>
          </div>
        </div>
      </Card>

      {/* Visual Delivery Lifecycle Timeline */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            Delivery Lifecycle Timeline
          </h2>
          <span className="text-xs font-mono text-[#71717A]">
            {lifecycleSteps.length} milestone{lifecycleSteps.length === 1 ? '' : 's'}
          </span>
        </div>
        <ol className="relative space-y-3 pl-5 border-l border-[#E4E4E7] dark:border-[#27272A]">
          {lifecycleSteps.map((step) => {
            const dotClass =
              step.tone === 'success'
                ? 'bg-[#10B981]'
                : step.tone === 'warning'
                  ? 'bg-[#F59E0B]'
                  : step.tone === 'danger'
                    ? 'bg-[#EF4444]'
                    : 'bg-[#8B5CF6]';
            return (
              <li key={step.key} className="relative">
                <span
                  className={`absolute -left-[25px] top-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-white dark:ring-[#15151A] ${dotClass}`}
                />
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    {step.label}
                  </p>
                  {step.timestamp && (
                    <span className="text-[11px] font-mono text-[#71717A] tabular-nums">
                      {new Date(step.timestamp).toLocaleString()}
                    </span>
                  )}
                </div>
                <p className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA] mt-0.5 break-words">
                  {step.detail}
                </p>
              </li>
            );
          })}
        </ol>
      </Card>

      {/* Failure Diagnosis & Suggested Solutions */}
      {diagnosis && (
        <Card className="p-5 border-[#F59E0B]/40 bg-[#F59E0B]/5 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97706] dark:text-[#F59E0B] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Failure Diagnosis: {diagnosis.title}
              </h2>
              <p className="text-xs font-mono text-[#DC2626] dark:text-[#EF4444] mt-1 break-words">
                {diagnosis.cause}
              </p>
            </div>
          </div>
          <div className="pl-6 space-y-1.5">
            <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-[#8B5CF6]" />
              Suggested Solutions
            </p>
            <ul className="list-disc pl-4 space-y-1 text-xs text-[#52525B] dark:text-[#D4D4D8] leading-relaxed">
              {diagnosis.solutions.map((sol, idx) => (
                <li key={idx}>{sol}</li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {mode === 'delivery-detail' && event && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
            Signed Payload Snapshot
          </h2>
          <JsonViewer
            title="webhook.payload"
            data={{
              id: event.id,
              type: event.type,
              createdAt: event.createdAt,
              data: event.data,
              metadata: event.metadata,
            }}
          />
        </Card>
      )}

      {/* Immutable Attempts Inspector */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Attempt Response Inspector"
          description="Immutable log of outbound delivery attempts, HTTP status codes, redacted headers, and response previews"
          actions={
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
          }
        />
        {attempts.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="No HTTP attempts executed yet"
            description="Once the outbox dispatcher and worker process this job, each HTTP attempt is recorded immutably here."
          />
        ) : (
          <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
            {attempts.map((att) => (
              <div key={att.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                      {att.success ? (
                        <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                      ) : (
                        <XCircle className="w-4 h-4 text-[#EF4444]" />
                      )}
                      Attempt #{att.attemptNumber}
                    </span>
                    <StatusText status={att.success ? 'succeeded' : 'failed'} />
                    <span className="text-[#52525B] dark:text-[#A1A1AA]">
                      HTTP {att.httpStatus ?? 'N/A'}
                    </span>
                    <span className="tabular-nums text-[#71717A] dark:text-[#A1A1AA]">
                      {att.durationMs} ms
                    </span>
                  </div>
                  <span className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
                    {new Date(att.requestTimestamp).toLocaleString()}
                  </span>
                </div>

                {att.errorMessage && (
                  <p className="text-xs font-mono text-[#EF4444]">
                    Error ({att.willRetry ? 'Retryable' : 'Permanent / Stopped'}): {att.errorMessage}
                    {att.willRetry && att.nextRetryAt
                      ? ` · Next retry at ${new Date(att.nextRetryAt).toLocaleTimeString()}`
                      : ''}
                  </p>
                )}

                {att.responseHeadersPreview && Object.keys(att.responseHeadersPreview).length > 0 && (
                  <JsonViewer
                    title="response.headers (redacted)"
                    maxHeightClass="max-h-48"
                    data={att.responseHeadersPreview}
                  />
                )}

                {att.responseBodyPreview && (
                  <JsonViewer
                    title="response.body"
                    maxHeightClass="max-h-56"
                    data={att.responseBodyPreview}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction === 'cancel'
            ? 'Cancel pending delivery?'
            : 'Replay an already succeeded delivery?'
        }
        description={
          confirmAction === 'cancel'
            ? `Cancelling ${delivery.id} stops all remaining scheduled retries permanently.`
            : `Delivery ${delivery.id} already succeeded (HTTP ${delivery.lastHttpStatus ?? 200}). Replaying dispatches a duplicate webhook request with a new job generation.`
        }
        confirmLabel={confirmAction === 'cancel' ? 'Cancel Delivery' : 'Confirm Replay'}
        danger={confirmAction === 'cancel'}
        busy={actionBusy}
        onConfirm={() => {
          if (confirmAction) void handleAction(confirmAction);
        }}
        onCancel={() => {
          if (!actionBusy) setConfirmAction(null);
        }}
      />
    </div>
  );
}

export function DeadLetterQueueView({
  workspace,
  onSelectDelivery,
  onNotify,
}: {
  workspace: Workspace;
  onSelectDelivery: (deliveryId: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [items, setItems] = useState<DeliveryItem[]>([]);
  const [summary, setSummary] = useState<{
    inDlqCount: number;
    replayingCount: number;
    recoveredCount: number;
    reFailedCount: number;
    retentionDays: number;
  }>({
    inDlqCount: 0,
    replayingCount: 0,
    recoveredCount: 0,
    reFailedCount: 0,
    retentionDays: workspace.dlqRetentionDays ?? 30,
  });
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [endpointFilter, setEndpointFilter] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('');
  const [recoveryFilter, setRecoveryFilter] = useState<
    'in_dlq' | 'replaying' | 'recovered' | 're_failed' | 'all'
  >('in_dlq');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [retentionInput, setRetentionInput] = useState(String(workspace.dlqRetentionDays ?? 30));
  const [savingRetention, setSavingRetention] = useState(false);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const canManagePolicy = workspace.role === 'Owner' || workspace.role === 'Admin';
  const canReplay = canManagePolicy || workspace.role === 'Developer';

  const load = useCallback(
    async (cursor?: string) => {
      if (!cursor) setLoading(true);
      try {
        const params = new URLSearchParams({
          recoveryStatus: recoveryFilter,
          limit: '50',
        });
        if (search.trim()) params.set('search', search.trim());
        if (endpointFilter) params.set('endpointId', endpointFilter);
        if (eventTypeFilter.trim()) params.set('eventType', eventTypeFilter.trim());
        if (cursor) params.set('cursor', cursor);

        const [dlqRes, epRes] = await Promise.all([
          apiRequest<{
            items: DeliveryItem[];
            nextCursor: string | null;
            summary: typeof summary;
          }>(`/dlq?${params.toString()}`),
          cursor ? Promise.resolve(null) : apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        ]);
        setItems((prev) => (cursor ? [...prev, ...dlqRes.items] : dlqRes.items));
        setNextCursor(dlqRes.nextCursor);
        if (dlqRes.summary) {
          setSummary(dlqRes.summary);
          setRetentionInput(String(dlqRes.summary.retentionDays));
        }
        if (epRes) setEndpoints(epRes.items);
        if (!cursor) setSelected([]);
      } catch (err) {
        onNotify('error', 'Failed to load Dead Letter Queue', (err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [recoveryFilter, search, endpointFilter, eventTypeFilter, onNotify]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, search || eventTypeFilter ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, workspace.id, search, eventTypeFilter]);

  useEffect(() => {
    return subscribeWorkspaceStream({
      workspaceId: workspace.id,
      onMessage: (msg) => {
        if (msg.kind === 'delivery.updated') {
          if (
            msg.delivery.status === 'dlq' ||
            (msg.delivery.dlqReplayCount || 0) > 0 ||
            msg.delivery.dlqRecoveryStatus !== 'none'
          ) {
            void load();
          }
        }
      },
    });
  }, [workspace.id, load]);

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  const replayableItems = useMemo(
    () => items.filter((i) => i.status === 'dlq'),
    [items]
  );

  const toggleSelect = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSingleReplay = async (id: string) => {
    try {
      await apiRequest(`/dlq/${id}/replay`, { method: 'POST' });
      onNotify('success', 'DLQ delivery replayed', `Re-queued ${id}`);
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify('error', 'Replay rejected', (err as Error).message);
      void load();
    }
  };

  const handleBulkReplay = async () => {
    try {
      const res = await apiRequest<{
        replayedCount: number;
        skippedConflictCount?: number;
      }>('/dlq/bulk-replay', {
        method: 'POST',
        body:
          selected.length > 0
            ? { deliveryIds: selected }
            : {
                endpointId: endpointFilter || undefined,
                eventType: eventTypeFilter.trim() || undefined,
              },
      });
      setBulkConfirmOpen(false);
      onNotify(
        'success',
        'Bulk DLQ replay started',
        `Re-queued ${res.replayedCount} deliveries${
          res.skippedConflictCount ? ` (${res.skippedConflictCount} skipped due to concurrent state change)` : ''
        }`
      );
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify('error', 'Bulk replay failed', (err as Error).message);
    }
  };

  const handleSaveRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    const days = Number(retentionInput);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      onNotify('error', 'Retention must be between 1 and 365 days');
      return;
    }
    setSavingRetention(true);
    try {
      const res = await apiRequest<{ retentionDays: number }>('/dlq/retention', {
        method: 'PATCH',
        body: { retentionDays: days },
      });
      setSummary((s) => ({ ...s, retentionDays: res.retentionDays }));
      onNotify('success', 'DLQ retention updated', `Retaining DLQ items for ${res.retentionDays} days`);
    } catch (err) {
      onNotify('error', 'Failed to update retention', (err as Error).message);
    } finally {
      setSavingRetention(false);
    }
  };

  const handleRunCleanup = async () => {
    setCleaningUp(true);
    try {
      const res = await apiRequest<{ deletedCount: number; retentionDays: number }>('/dlq/cleanup', {
        method: 'POST',
        body: {},
      });
      setCleanupConfirmOpen(false);
      onNotify(
        'success',
        'DLQ cleanup finished',
        `Removed ${res.deletedCount} expired DLQ deliveries older than ${res.retentionDays} days`
      );
      await load();
    } catch (err) {
      onNotify('error', 'DLQ cleanup failed', (err as Error).message);
    } finally {
      setCleaningUp(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dead Letter Queue (DLQ)"
        description="Searchable failed-delivery vault with atomic replay conflict protection, recovery lifecycle tracking, and retention cleanup"
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            {canReplay && replayableItems.length > 0 && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setBulkConfirmOpen(true)}
              >
                <Play className="w-3.5 h-3.5" />
                {selected.length > 0
                  ? `Replay Selected (${selected.length})`
                  : 'Replay Filtered (Max 50)'}
              </Button>
            )}
          </>
        }
      />

      {/* DLQ Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Active in DLQ</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#EF4444]">
            {loading ? '—' : summary.inDlqCount}
          </p>
          <p className="mt-1 text-[11px] font-mono text-[#71717A]">
            {summary.reFailedCount} re-failed after replay
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Replaying Now</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#F59E0B]">
            {loading ? '—' : summary.replayingCount}
          </p>
          <p className="mt-1 text-[11px] font-mono text-[#71717A]">
            {selected.length} selected locally
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Recovered from DLQ</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#10B981]">
            {loading ? '—' : summary.recoveredCount}
          </p>
          <p className="mt-1 text-[11px] font-mono text-[#71717A]">Succeeded via replay</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Retention Window</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
            {summary.retentionDays}d
          </p>
          <p className="mt-1 text-[11px] font-mono text-[#71717A]">Safe automatic pruning</p>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search delivery ID, event ID, type, or failure reason..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <select
          value={endpointFilter}
          onChange={(e) => setEndpointFilter(e.target.value)}
          aria-label="Filter DLQ by endpoint"
          className={`${inputBaseClass} w-full sm:w-52`}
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
          value={eventTypeFilter}
          onChange={(e) => setEventTypeFilter(e.target.value)}
          placeholder="Event type..."
          className={`${inputBaseClass} font-mono w-full sm:w-40`}
        />
        <SegmentedControl
          value={recoveryFilter}
          onChange={setRecoveryFilter}
          options={[
            { value: 'in_dlq', label: 'In DLQ' },
            { value: 'replaying', label: 'Replaying' },
            { value: 'recovered', label: 'Recovered' },
            { value: 're_failed', label: 'Re-Failed' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={4} cols={7} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={AlertOctagon}
            title={recoveryFilter === 'in_dlq' ? 'Dead Letter Queue is clear' : 'No matching DLQ history'}
            description="Deliveries that exhaust retries or encounter permanent errors appear here with full recovery tracking."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all DLQ deliveries"
                      checked={
                        replayableItems.length > 0 && selected.length === replayableItems.length
                      }
                      onChange={(e) =>
                        setSelected(e.target.checked ? replayableItems.map((i) => i.id) : [])
                      }
                      className="accent-[#8B5CF6]"
                    />
                  </th>
                  <th className="py-2.5 px-4 font-medium">Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Event Type</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Failure Reason</th>
                  <th className="py-2.5 px-4 font-medium">Recovery State</th>
                  <th className="py-2.5 px-4 font-medium text-right">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">Updated</th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {items.map((item) => {
                  const recStatus =
                    item.dlqRecoveryStatus && item.dlqRecoveryStatus !== 'none'
                      ? item.dlqRecoveryStatus
                      : item.status === 'dlq'
                        ? 'in_dlq'
                        : item.status;
                  const canReplayRow = canReplay && item.status === 'dlq';
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors"
                    >
                      <td className="py-3 px-5">
                        <input
                          type="checkbox"
                          disabled={!canReplayRow}
                          aria-label={`Select delivery ${item.id}`}
                          checked={selected.includes(item.id)}
                          onChange={() => toggleSelect(item.id)}
                          className="accent-[#8B5CF6] disabled:opacity-40"
                        />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectDelivery(item.id)}
                          className="font-mono text-xs text-[#8B5CF6] hover:underline cursor-pointer"
                        >
                          {item.id}
                        </button>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                        {item.eventType}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[180px] truncate">
                        {endpointUrlById.get(item.endpointId) || item.endpointId}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#EF4444] max-w-[220px] truncate">
                        {item.dlqReason || item.lastError || 'Exhausted retries'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusText status={recStatus} />
                        {(item.dlqReplayCount || 0) > 0 && (
                          <div className="text-[11px] font-mono text-[#71717A] mt-0.5">
                            Replays: {item.dlqReplayCount}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
                        {item.attemptCount}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                        {new Date(
                          item.dlqRecoveredAt || item.dlqEnteredAt || item.updatedAt
                        ).toLocaleString()}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {canReplayRow ? (
                          <button
                            type="button"
                            onClick={() => void handleSingleReplay(item.id)}
                            className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                          >
                            Replay
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectDelivery(item.id)}
                            className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:underline cursor-pointer"
                          >
                            Inspect
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {nextCursor && (
        <div className="flex justify-center">
          <Button type="button" variant="secondary" size="sm" onClick={() => void load(nextCursor)}>
            Load More DLQ Entries
          </Button>
        </div>
      )}

      {/* DLQ Retention & Safe Cleanup */}
      <Card>
        <CardHeader
          title="DLQ Retention & Expiration Cleanup"
          description="Prunes only expired unresolved DLQ deliveries older than your retention window while preserving events and recovered deliveries"
        />
        <div className="p-5 flex flex-wrap items-end justify-between gap-4">
          <form onSubmit={(e) => void handleSaveRetention(e)} className="flex flex-wrap items-end gap-3">
            <div>
              <FieldLabel htmlFor="dlq-retention-days">Retention Period (Days)</FieldLabel>
              <input
                id="dlq-retention-days"
                type="number"
                min={1}
                max={365}
                disabled={!canManagePolicy || savingRetention}
                value={retentionInput}
                onChange={(e) => setRetentionInput(e.target.value)}
                className={`${inputBaseClass} font-mono w-32`}
              />
            </div>
            {canManagePolicy && (
              <Button type="submit" variant="secondary" disabled={savingRetention}>
                {savingRetention ? 'Saving...' : 'Save Retention'}
              </Button>
            )}
          </form>

          {canManagePolicy && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => setCleanupConfirmOpen(true)}
            >
              Purge Expired DLQ (&gt;{summary.retentionDays}d)
            </Button>
          )}
        </div>
      </Card>

      <ConfirmModal
        open={bulkConfirmOpen}
        title="Confirm bulk DLQ replay?"
        description={`This will atomically claim and re-queue ${
          selected.length > 0 ? selected.length : Math.min(50, replayableItems.length)
        } DLQ deliveries through the outbox and create an audit log entry.`}
        confirmLabel="Replay Deliveries"
        onConfirm={() => void handleBulkReplay()}
        onCancel={() => setBulkConfirmOpen(false)}
      />

      <ConfirmModal
        open={cleanupConfirmOpen}
        title="Purge expired DLQ deliveries?"
        description={`Only unresolved DLQ entries older than ${summary.retentionDays} days (plus their attempt logs) will be deleted. Events and recovered deliveries are preserved.`}
        confirmLabel="Run Safe Cleanup"
        danger
        busy={cleaningUp}
        onConfirm={() => void handleRunCleanup()}
        onCancel={() => setCleanupConfirmOpen(false)}
      />
    </div>
  );
}
