import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { apiRequest, subscribeWorkspaceStream } from '../api';
import {
  ActionMenu,
  type ActionMenuItem,
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  CopyButton,
  EmptyState,
  FieldLabel,
  formatFullTimestamp,
  formatRelativeTime,
  inputBaseClass,
  JsonViewer,
  Modal,
  PageHeader,
  SegmentedControl,
  SkeletonRows,
  StatusText,
  truncateId,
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
      title: 'Local agent offline',
      cause: 'No authenticated agent heartbeat was received in the last 30 seconds.',
      solutions: [
        'Start the Local Agent CLI pointing at your local server.',
        'Verify your local server is listening on the configured port.',
        'Once connected, click Retry now or Replay.',
      ],
    };
  }

  if (lower.includes('ssrf') || lower.includes('blocked') || lower.includes('redirect')) {
    return {
      title: 'Blocked by outbound policy',
      cause: err || 'Destination resolved to a private IP or returned a redirect.',
      solutions: [
        'Ensure the destination uses HTTPS and resolves to a public IP.',
        'Return HTTP 2xx directly instead of 3xx redirects.',
        'For localhost testing, use Local Agent mode or an HTTPS tunnel.',
      ],
    };
  }

  if (lower.includes('circuit breaker')) {
    return {
      title: 'Circuit breaker open',
      cause: err,
      solutions: [
        'This endpoint accumulated 5+ consecutive failures and is temporarily paused.',
        'Fix the downstream error shown in recent attempts.',
        'Wait for the probe window or click Replay once the receiver is healthy.',
      ],
    };
  }

  if (status === 401 || status === 403) {
    return {
      title: `Authorization rejected (HTTP ${status})`,
      cause: err || 'The destination rejected the webhook request as unauthorized.',
      solutions: [
        'Verify your receiver checks signatures using the endpoint signing secret.',
        'During secret rotation, accept both current and previous secrets.',
      ],
    };
  }

  if (status === 404 || status === 405) {
    return {
      title: `Route or method mismatch (HTTP ${status})`,
      cause: err || 'The destination path does not exist or rejects HTTP POST.',
      solutions: [
        `Confirm "${endpoint?.url || 'your endpoint URL'}" matches your POST webhook route.`,
        'Use Send Test from the endpoint page to verify reachability.',
      ],
    };
  }

  if (status === 408 || lower.includes('timed out') || lower.includes('timeout')) {
    return {
      title: 'Request timeout',
      cause: err || `Receiver did not respond within ${endpoint?.timeoutMs ?? 5000}ms.`,
      solutions: [
        'Return HTTP 200/202 immediately after signature validation and process asynchronously.',
        `Increase the endpoint timeout (currently ${endpoint?.timeoutMs ?? 5000}ms) in settings.`,
      ],
    };
  }

  if (status === 429 || lower.includes('rate limit')) {
    return {
      title: 'Rate limited (HTTP 429)',
      cause: err || 'Receiver or endpoint rate limit prevented delivery.',
      solutions: [
        'Lower the endpoint rate limit or max concurrency in endpoint settings.',
        'Automatic backoff will retry after the cooldown.',
      ],
    };
  }

  if (status !== null && status >= 500) {
    return {
      title: `Downstream server error (HTTP ${status})`,
      cause: err || `Receiver returned HTTP ${status}.`,
      solutions: [
        'Inspect the response body in Attempt Logs for details.',
        'Fix the handler error and click Retry now or Replay.',
      ],
    };
  }

  if (err) {
    return {
      title: 'Delivery failure',
      cause: err,
      solutions: [
        'Inspect the attempt details in Attempt Logs.',
        'Verify the destination is reachable over HTTPS and returns HTTP 2xx.',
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
    '{\n  "orderId": "ord_123",\n  "amount": 1500,\n  "currency": "USD"\n}'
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
      data: { orderId: 'ord_123', customerId: 'cust_42', amount: 1500, currency: 'USD', status: 'pending' },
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
        setComposerError('Payload must be a JSON object (e.g. {"orderId": "ord_123"}).');
        return;
      }
    } catch {
      setComposerError('Invalid JSON syntax.');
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
          res.deduplicated ? 'Idempotent replay (0 endpoints matched)' : 'Event saved (0 endpoints matched)',
          `No enabled endpoint subscribes to "${evType.trim()}".`
        );
      } else {
        onNotify(
          res.deduplicated ? 'info' : 'success',
          res.deduplicated ? 'Idempotent replay returned' : 'Event ingested',
          `${res.scheduling.matchedEndpoints} endpoint(s) scheduled`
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

  const liveDotClass = !liveEnabled
    ? 'bg-[#A1A1AA]'
    : streamStatus === 'connected'
      ? 'bg-[#16A34A] dark:bg-[#22C55E]'
      : 'bg-[#D97706] dark:bg-[#F59E0B]';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Events"
        description="Inspect ingested payloads and their outbound webhook deliveries."
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleToggleLive}
              title={
                !liveEnabled
                  ? 'Live stream paused'
                  : streamStatus === 'connected'
                    ? 'Live stream connected'
                    : streamStatus === 'connecting'
                      ? 'Connecting...'
                      : 'Reconnecting...'
              }
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${liveDotClass}`} aria-hidden="true" />
              {liveEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {liveEnabled
                ? 'Pause live'
                : bufferedEvents.length > 0
                  ? `Resume (${bufferedEvents.length})`
                  : 'Resume'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh events"
              onClick={() => void load()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setComposerError(null);
                setComposerOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Send event
            </Button>
          </>
        }
      />

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3"
        >
          <span>Unable to load events: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {!liveEnabled && bufferedEvents.length > 0 && (
        <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#18181B] px-4 py-2 text-xs text-[#09090B] dark:text-[#FAFAFA] flex items-center justify-between gap-3">
          <span>
            {bufferedEvents.length} new event{bufferedEvents.length === 1 ? '' : 's'} received while paused.
          </span>
          <Button type="button" variant="primary" size="sm" onClick={handleToggleLive}>
            Show new events
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, type, idempotency key, or payload..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by event status"
          className={`${inputBaseClass} w-full sm:w-40`}
        >
          <option value="">All statuses</option>
          <option value="accepted">Accepted</option>
          <option value="processing">Processing</option>
          <option value="delivered">Delivered</option>
          <option value="partial_failure">Partial failure</option>
          <option value="failed">Failed</option>
        </select>
        <input
          type="text"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          placeholder="Event type"
          aria-label="Filter by exact event type"
          className={`${inputBaseClass} font-mono w-full sm:w-40`}
        />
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

      {/* Main Table + Split Inspector */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        <div className={selectedEvent ? 'xl:col-span-7 min-w-0' : 'xl:col-span-12 min-w-0'}>
          <Card className="overflow-hidden">
            {loading ? (
              <SkeletonRows rows={6} cols={5} />
            ) : filteredEvents.length === 0 ? (
              <EmptyState
                icon={Send}
                title={hasActiveFilters ? 'No matching events' : 'No events yet'}
                description={
                  hasActiveFilters
                    ? 'Adjust your search, status filter, or time range.'
                    : 'Send an event via API key or click Send event above.'
                }
                actionLabel={hasActiveFilters ? 'Clear filters' : 'Send event'}
                onAction={hasActiveFilters ? clearFilters : () => setComposerOpen(true)}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                    <tr>
                      <th className="py-2.5 px-5 font-medium">Event ID</th>
                      <th className="py-2.5 px-4 font-medium">Type</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">Size</th>
                      <th className="py-2.5 px-5 font-medium text-right">Time</th>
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
                              ? 'bg-[#F4F4F5] dark:bg-[#18181B]'
                              : 'hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B]/60'
                          }`}
                        >
                          <td
                            className="py-3 px-5 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap"
                            title={ev.id}
                          >
                            {truncateId(ev.id)}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                            <div>{ev.type}</div>
                            {ev.idempotencyKey && (
                              <div className="text-[11px] text-[#71717A] truncate max-w-[180px]">
                                {ev.idempotencyKey}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <StatusText status={ev.status} />
                          </td>
                          <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#71717A] text-right whitespace-nowrap">
                            {ev.payloadSizeBytes} B
                          </td>
                          <td
                            className="py-3 px-5 font-mono text-xs text-[#71717A] text-right whitespace-nowrap"
                            title={formatFullTimestamp(ev.createdAt)}
                          >
                            {formatRelativeTime(ev.createdAt)}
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
                Load older events
              </Button>
            </div>
          )}
        </div>

        {selectedEvent && (
          <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-sm font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                      {selectedEvent.type}
                    </h2>
                    <StatusText status={selectedEvent.status} />
                  </div>
                  <p
                    className="text-xs font-mono text-[#71717A] mt-1 truncate"
                    title={formatFullTimestamp(selectedEvent.createdAt)}
                  >
                    {truncateId(selectedEvent.id)} · {formatRelativeTime(selectedEvent.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onSelectEvent(selectedEvent.id)}
                  >
                    Open details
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
                    Deliveries ({inspectedDeliveries.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadInspectedDeliveries(selectedEvent.id)}
                    className="text-[11px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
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
                        className="w-full text-left px-3 py-2.5 hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] truncate">
                            {endpointUrlById.get(d.endpointId) || d.endpointId}
                          </p>
                          <p className="text-[11px] font-mono text-[#71717A] mt-0.5">
                            {truncateId(d.id)} · {d.attemptCount}/{d.maxAttempts} attempts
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

      {/* Send Event Modal */}
      <Modal
        open={composerOpen}
        title="Send event"
        description="Posts an event to POST /api/v1/events and dispatches signed webhooks to matching endpoints."
        maxWidthClass="max-w-xl"
        onClose={() => setComposerOpen(false)}
      >
        <form onSubmit={handleIngest} className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[#71717A] mr-1">Presets:</span>
            {EVENT_PRESETS.map((preset) => (
              <button
                key={preset.type}
                type="button"
                onClick={() => applyEventPreset(preset)}
                className={`px-2.5 py-1 rounded-md border font-mono transition-colors cursor-pointer ${
                  evType === preset.type
                    ? 'border-[#09090B] dark:border-[#FAFAFA] bg-[#F4F4F5] dark:bg-[#18181B] text-[#09090B] dark:text-[#FAFAFA]'
                    : 'border-[#E4E4E7] dark:border-[#27272A] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
                }`}
              >
                {preset.type}
              </button>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="composer-type">Event type</FieldLabel>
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
              <FieldLabel htmlFor="composer-idemp">Idempotency key (optional)</FieldLabel>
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
            <FieldLabel htmlFor="composer-json">JSON payload</FieldLabel>
            <textarea
              id="composer-json"
              rows={6}
              value={evData}
              onChange={(e) => {
                setEvData(e.target.value);
                if (composerError) setComposerError(null);
              }}
              className={`${inputBaseClass} font-mono text-xs`}
            />
          </div>
          {composerError && (
            <p role="alert" className="text-xs text-[#DC2626] dark:text-[#F87171]">
              {composerError}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-[#71717A]">
              {endpoints.filter((ep) => ep.status === 'enabled').length} enabled endpoint(s)
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => setComposerOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={submitting}>
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Sending...' : 'Send event'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>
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
          Back to events
        </button>
        <Card>
          <EmptyState
            icon={AlertOctagon}
            title="Unable to load event"
            description={loadError || 'This event could not be found.'}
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
          Back to events
        </button>
        <Button type="button" variant="ghost" size="sm" aria-label="Refresh event" onClick={() => void load()}>
          <RefreshCw className="w-3.5 h-3.5" />
        </Button>
      </div>

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h1 className="text-lg font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
              {event.type}
            </h1>
            <StatusText status={event.status} />
          </div>
          <CopyButton value={event.id} label="Copy ID" />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3.5 border-y border-[#E4E4E7] dark:border-[#27272A] text-xs">
          <div>
            <p className="text-[#71717A]">Event ID</p>
            <p className="font-mono text-[#09090B] dark:text-[#FAFAFA] mt-0.5 truncate" title={event.id}>
              {truncateId(event.id)}
            </p>
          </div>
          <div>
            <p className="text-[#71717A]">Idempotency key</p>
            <p className="font-mono text-[#09090B] dark:text-[#FAFAFA] mt-0.5 truncate">
              {event.idempotencyKey || '—'}
            </p>
          </div>
          <div>
            <p className="text-[#71717A]">Payload size</p>
            <p className="font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {event.payloadSizeBytes} bytes
            </p>
          </div>
          <div>
            <p className="text-[#71717A]">Created</p>
            <p
              className="font-mono text-[#09090B] dark:text-[#FAFAFA] mt-0.5"
              title={formatFullTimestamp(event.createdAt)}
            >
              {formatRelativeTime(event.createdAt)}
            </p>
          </div>
        </div>

        <JsonViewer
          title="event.payload"
          data={{ id: event.id, type: event.type, data: event.data, metadata: event.metadata }}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title={`Deliveries (${deliveries.length})`}
          description="Select a delivery to inspect attempts and response payloads."
        />
        {deliveries.length === 0 ? (
          <EmptyState
            title="No subscribed endpoints matched"
            description="No enabled endpoint subscribed to this event type when it was ingested."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Destination</th>
                  <th className="py-2.5 px-4 font-medium">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">HTTP</th>
                  <th className="py-2.5 px-4 font-medium">Error</th>
                  <th className="py-2.5 px-5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {deliveries.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => onSelectDelivery(d.id)}
                    className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap" title={d.id}>
                      {truncateId(d.id)}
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
                    <td className="py-3 px-4 text-xs text-[#DC2626] dark:text-[#F87171] max-w-[200px] truncate">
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
    <div className="space-y-5">
      <PageHeader
        title="Deliveries"
        description="Outbound webhook attempts, retries, and response logs."
        actions={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Refresh deliveries"
            onClick={() => void load()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        }
      />

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3"
        >
          <span>Unable to load deliveries: {loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, event type, or endpoint..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <select
          value={endpointFilter}
          onChange={(e) => setEndpointFilter(e.target.value)}
          aria-label="Filter by endpoint"
          className={`${inputBaseClass} w-full sm:w-52`}
        >
          <option value="">All endpoints</option>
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
          className={`${inputBaseClass} w-full sm:w-40`}
        >
          <option value="">All statuses</option>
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
          <SkeletonRows rows={6} cols={6} />
        ) : filteredDeliveries.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={hasActiveFilters ? 'No matching deliveries' : 'No deliveries yet'}
            description={
              hasActiveFilters
                ? 'Clear your filters to view all deliveries.'
                : 'Deliveries appear when events match an enabled endpoint.'
            }
            actionLabel={hasActiveFilters ? 'Clear filters' : undefined}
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
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">HTTP</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Created</th>
                  <th className="py-2.5 px-5 font-medium text-right w-12">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filteredDeliveries.map((d) => {
                  const countdown = d.status === 'retrying' ? formatCountdown(d.nextAttemptAt, nowMs) : null;
                  const menuItems: ActionMenuItem[] = [
                    {
                      label: 'View attempt logs',
                      onClick: () => onSelectDelivery(d.id, 'delivery-attempts'),
                    },
                  ];
                  if (
                    d.status === 'failed' ||
                    d.status === 'dlq' ||
                    d.status === 'succeeded' ||
                    d.status === 'retrying'
                  ) {
                    menuItems.push({
                      label: 'Replay',
                      onClick: () => {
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
                      },
                    });
                  }
                  if (d.status === 'queued' || d.status === 'retrying') {
                    menuItems.push({
                      label: 'Cancel',
                      danger: true,
                      onClick: () =>
                        setConfirmAction({
                          id: d.id,
                          action: 'cancel',
                          status: d.status,
                          eventType: d.eventType,
                        }),
                    });
                  }

                  return (
                    <tr
                      key={d.id}
                      onClick={() => onSelectDelivery(d.id, 'delivery-detail')}
                      className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-5 whitespace-nowrap">
                        <div className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA]">
                          {d.eventType}
                        </div>
                        <div className="font-mono text-[11px] text-[#71717A]" title={d.id}>
                          {truncateId(d.id)}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[240px] truncate">
                        {endpointUrlById.get(d.endpointId) || d.endpointId}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {d.attemptCount}/{d.maxAttempts}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {d.lastHttpStatus || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusText status={d.status} />
                        {countdown && (
                          <div className="text-[11px] font-mono tabular-nums text-[#B45309] dark:text-[#FBBF24] mt-0.5">
                            next {countdown}
                          </div>
                        )}
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs text-[#71717A] text-right whitespace-nowrap"
                        title={formatFullTimestamp(d.createdAt)}
                      >
                        {formatRelativeTime(d.createdAt)}
                      </td>
                      <td className="py-3 px-5 text-right" onClick={(e) => e.stopPropagation()}>
                        <ActionMenu items={menuItems} />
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
            Load older deliveries
          </Button>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.action === 'cancel'
            ? 'Cancel pending delivery?'
            : 'Replay succeeded delivery?'
        }
        description={
          confirmAction?.action === 'cancel'
            ? `Cancelling ${truncateId(confirmAction.id)} (${confirmAction.eventType}) stops all upcoming retries.`
            : `Delivery ${truncateId(confirmAction?.id)} (${confirmAction?.eventType}) already succeeded. Replaying sends a duplicate webhook request.`
        }
        confirmLabel={confirmAction?.action === 'cancel' ? 'Cancel delivery' : 'Replay'}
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmAction, setConfirmAction] = useState<'cancel' | 'replay' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setLoadError(null);
      }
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
          const msg = (err as Error).message;
          setDelivery(null);
          setLoadError(msg);
          onNotify('error', 'Failed to load delivery', msg);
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

  if (!delivery || loadError) {
    return (
      <div className="space-y-4 max-w-3xl">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to deliveries
        </button>
        <Card>
          <EmptyState
            icon={AlertOctagon}
            title="Delivery unavailable"
            description={loadError || 'This delivery record could not be loaded.'}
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
      label: 'Queued',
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
      label: `Attempt #${delivery.attemptCount} in progress`,
      detail: 'Waiting for response',
      timestamp: delivery.lastAttemptAt || delivery.updatedAt,
      tone: 'warning',
    });
  } else if (delivery.status === 'retrying') {
    lifecycleSteps.push({
      key: 'retrying-next',
      label: 'Retry scheduled',
      detail: retryCountdown ? `Next attempt ${retryCountdown}` : 'Backoff pending',
      timestamp: delivery.nextAttemptAt || null,
      tone: 'warning',
    });
  } else if (delivery.status === 'dlq') {
    lifecycleSteps.push({
      key: 'dlq-terminal',
      label: 'Moved to DLQ',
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
          Back to deliveries
        </button>

        <SegmentedControl
          value={mode}
          onChange={onSwitchMode}
          options={[
            { value: 'delivery-detail', label: 'Summary' },
            { value: 'delivery-attempts', label: `Attempt logs (${attempts.length})` },
          ]}
        />
      </div>

      {/* Header Summary */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-base font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]" title={delivery.id}>
                {truncateId(delivery.id, 14, 6)}
              </h1>
              <CopyButton value={delivery.id} label="Copy ID" />
              <StatusText status={delivery.status} />
              {retryCountdown && (
                <span className="text-xs font-mono tabular-nums text-[#B45309] dark:text-[#FBBF24]">
                  next {retryCountdown}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-xs font-mono text-[#71717A] truncate">
              {delivery.eventType} → {endpoint?.url || delivery.endpointId}
            </p>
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
                title="Run the next retry attempt immediately"
                onClick={() => void handleAction('retry')}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry now
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              title="Send this webhook again as a fresh delivery"
              onClick={() => {
                if (delivery.status === 'succeeded') {
                  setConfirmAction('replay');
                } else {
                  void handleAction('replay');
                }
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3.5 border-t border-[#E4E4E7] dark:border-[#27272A]">
          <div>
            <p className="text-xs text-[#71717A]">Attempts</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.attemptCount} / {delivery.maxAttempts}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A]">HTTP status</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.lastHttpStatus ?? '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A]">Latency</p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {latestAttempt ? `${latestAttempt.durationMs} ms` : '—'}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A]">
              {delivery.nextAttemptAt ? 'Next attempt' : 'Last updated'}
            </p>
            <p
              className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] mt-1"
              title={formatFullTimestamp(
                delivery.nextAttemptAt || delivery.completedAt || delivery.lastAttemptAt
              )}
            >
              {formatRelativeTime(
                delivery.nextAttemptAt || delivery.completedAt || delivery.lastAttemptAt
              )}
            </p>
          </div>
        </div>
      </Card>

      {mode === 'delivery-detail' ? (
        <>
          {/* Failure Diagnosis */}
          {diagnosis && (
            <Card className="p-5 border-[#D97706]/30 bg-[#D97706]/[0.04] space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#D97706] dark:text-[#F59E0B] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    {diagnosis.title}
                  </h2>
                  <p className="text-xs font-mono text-[#52525B] dark:text-[#A1A1AA] mt-0.5 break-words">
                    {diagnosis.cause}
                  </p>
                </div>
              </div>
              <ul className="pl-6 list-disc space-y-1 text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                {diagnosis.solutions.map((sol, idx) => (
                  <li key={idx}>{sol}</li>
                ))}
              </ul>
            </Card>
          )}

          {/* Lifecycle Timeline */}
          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">Timeline</h2>
            <ol className="relative space-y-3 pl-5 border-l border-[#E4E4E7] dark:border-[#27272A]">
              {lifecycleSteps.map((step) => {
                const dotClass =
                  step.tone === 'success'
                    ? 'bg-[#16A34A] dark:bg-[#22C55E]'
                    : step.tone === 'warning'
                      ? 'bg-[#D97706] dark:bg-[#F59E0B]'
                      : step.tone === 'danger'
                        ? 'bg-[#DC2626] dark:bg-[#EF4444]'
                        : 'bg-[#71717A]';
                return (
                  <li key={step.key} className="relative">
                    <span
                      className={`absolute -left-[25px] top-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-white dark:ring-[#111114] ${dotClass}`}
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                        {step.label}
                      </p>
                      {step.timestamp && (
                        <span
                          className="text-[11px] font-mono text-[#71717A] tabular-nums"
                          title={formatFullTimestamp(step.timestamp)}
                        >
                          {formatRelativeTime(step.timestamp)}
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

          {/* Payload Snapshot */}
          {event && (
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Signed payload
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
        </>
      ) : (
        /* Attempt Logs Tab */
        <Card className="overflow-hidden">
          <CardHeader
            title="Attempt logs"
            description="HTTP status codes, headers, and response previews for each attempt."
            actions={
              <Button type="button" variant="ghost" size="sm" aria-label="Refresh attempts" onClick={() => void load()}>
                <RefreshCw className="w-3.5 h-3.5" />
              </Button>
            }
          />
          {attempts.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No attempts yet"
              description="Each outbound HTTP request and response will appear here."
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {attempts.map((att) => (
                <div key={att.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                      <span className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                        Attempt #{att.attemptNumber}
                      </span>
                      <StatusText status={att.success ? 'succeeded' : 'failed'} />
                      <span className="text-[#52525B] dark:text-[#A1A1AA]">
                        HTTP {att.httpStatus ?? 'N/A'}
                      </span>
                      <span className="tabular-nums text-[#71717A]">{att.durationMs} ms</span>
                    </div>
                    <span
                      className="text-xs font-mono text-[#71717A]"
                      title={formatFullTimestamp(att.requestTimestamp)}
                    >
                      {formatRelativeTime(att.requestTimestamp)}
                    </span>
                  </div>

                  {att.errorMessage && (
                    <p className="text-xs font-mono text-[#DC2626] dark:text-[#F87171]">
                      {att.willRetry ? 'Retryable error: ' : 'Error: '}
                      {att.errorMessage}
                      {att.willRetry && att.nextRetryAt
                        ? ` · next retry ${formatRelativeTime(att.nextRetryAt)}`
                        : ''}
                    </p>
                  )}

                  {att.responseHeadersPreview && Object.keys(att.responseHeadersPreview).length > 0 && (
                    <JsonViewer
                      title="response.headers"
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
      )}

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction === 'cancel' ? 'Cancel pending delivery?' : 'Replay succeeded delivery?'
        }
        description={
          confirmAction === 'cancel'
            ? `Cancelling ${truncateId(delivery.id)} stops all remaining retries.`
            : `Delivery ${truncateId(delivery.id)} already succeeded (HTTP ${delivery.lastHttpStatus ?? 200}). Replaying sends a duplicate request.`
        }
        confirmLabel={confirmAction === 'cancel' ? 'Cancel delivery' : 'Replay'}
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
  const [retentionModalOpen, setRetentionModalOpen] = useState(false);
  const [retentionInput, setRetentionInput] = useState(String(workspace.dlqRetentionDays ?? 30));
  const [savingRetention, setSavingRetention] = useState(false);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const canManagePolicy = workspace.role === 'Owner' || workspace.role === 'Admin';
  const canReplay = canManagePolicy || workspace.role === 'Developer';

  const load = useCallback(
    async (cursor?: string, silent = false) => {
      if (!cursor && !silent) setLoading(true);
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
          cursor || silent ? Promise.resolve(null) : apiRequest<{ items: EndpointItem[] }>('/endpoints'),
        ]);
        setItems((prev) => (cursor ? [...prev, ...dlqRes.items] : dlqRes.items));
        setNextCursor(dlqRes.nextCursor);
        if (dlqRes.summary) {
          setSummary(dlqRes.summary);
          setRetentionInput(String(dlqRes.summary.retentionDays));
        }
        if (epRes) setEndpoints(epRes.items);
        if (!cursor && !silent) setSelected([]);
      } catch (err) {
        if (!silent) {
          onNotify('error', 'Failed to load DLQ', (err as Error).message);
        }
      } finally {
        if (!silent) setLoading(false);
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
            void load(undefined, true);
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

  const replayableItems = useMemo(() => items.filter((i) => i.status === 'dlq'), [items]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSingleReplay = async (id: string) => {
    try {
      await apiRequest(`/dlq/${id}/replay`, { method: 'POST' });
      onNotify('success', 'DLQ delivery replayed', `Re-queued ${truncateId(id)}`);
      setTimeout(() => void load(undefined, true), 300);
    } catch (err) {
      onNotify('error', 'Replay rejected', (err as Error).message);
      void load(undefined, true);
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
        'Bulk replay started',
        `Re-queued ${res.replayedCount} deliveries${
          res.skippedConflictCount ? ` (${res.skippedConflictCount} skipped)` : ''
        }`
      );
      setSelected([]);
      setTimeout(() => void load(undefined, true), 300);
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
      onNotify('success', 'Retention updated', `${res.retentionDays} days`);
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
      setRetentionModalOpen(false);
      onNotify('success', 'Cleanup finished', `Removed ${res.deletedCount} expired entries.`);
      await load();
    } catch (err) {
      onNotify('error', 'Cleanup failed', (err as Error).message);
    } finally {
      setCleaningUp(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dead Letter Queue"
        description="Failed deliveries that exhausted retries and are ready for replay."
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRetentionModalOpen(true)}
            >
              Retention policy ({summary.retentionDays}d)
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh DLQ"
              onClick={() => void load()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            {canReplay && replayableItems.length > 0 && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setBulkConfirmOpen(true)}
              >
                <Play className="w-3.5 h-3.5" />
                {selected.length > 0 ? `Replay selected (${selected.length})` : 'Replay filtered'}
              </Button>
            )}
          </>
        }
      />

      {/* 3 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <p className="text-xs text-[#71717A]">In DLQ</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              summary.inDlqCount > 0
                ? 'text-[#DC2626] dark:text-[#F87171]'
                : 'text-[#09090B] dark:text-[#FAFAFA]'
            }`}
          >
            {loading ? '—' : summary.inDlqCount}
          </p>
          <p className="mt-0.5 text-xs text-[#71717A]">{summary.reFailedCount} re-failed</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A]">Replaying</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              summary.replayingCount > 0
                ? 'text-[#D97706] dark:text-[#FBBF24]'
                : 'text-[#09090B] dark:text-[#FAFAFA]'
            }`}
          >
            {loading ? '—' : summary.replayingCount}
          </p>
          <p className="mt-0.5 text-xs text-[#71717A]">{selected.length} selected</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A]">Recovered</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
            {loading ? '—' : summary.recoveredCount}
          </p>
          <p className="mt-0.5 text-xs text-[#71717A]">Succeeded via replay</p>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, type, or failure reason..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <select
          value={endpointFilter}
          onChange={(e) => setEndpointFilter(e.target.value)}
          aria-label="Filter DLQ by endpoint"
          className={`${inputBaseClass} w-full sm:w-48`}
        >
          <option value="">All endpoints</option>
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
          placeholder="Event type"
          className={`${inputBaseClass} font-mono w-full sm:w-36`}
        />
        <SegmentedControl
          value={recoveryFilter}
          onChange={setRecoveryFilter}
          options={[
            { value: 'in_dlq', label: 'In DLQ' },
            { value: 'replaying', label: 'Replaying' },
            { value: 'recovered', label: 'Recovered' },
            { value: 're_failed', label: 'Re-failed' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={4} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={AlertOctagon}
            title={recoveryFilter === 'in_dlq' ? 'DLQ is clear' : 'No matching entries'}
            description="Deliveries that exhaust retries or hit permanent errors appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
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
                      className="accent-[#09090B] dark:accent-[#FAFAFA]"
                    />
                  </th>
                  <th className="py-2.5 px-4 font-medium">Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Failure reason</th>
                  <th className="py-2.5 px-4 font-medium">State</th>
                  <th className="py-2.5 px-4 font-medium text-right">Updated</th>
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
                  const updatedAt = item.dlqRecoveredAt || item.dlqEnteredAt || item.updatedAt;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectDelivery(item.id)}
                      className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          disabled={!canReplayRow}
                          aria-label={`Select delivery ${item.id}`}
                          checked={selected.includes(item.id)}
                          onChange={() => toggleSelect(item.id)}
                          className="accent-[#09090B] dark:accent-[#FAFAFA] disabled:opacity-40"
                        />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA]">
                          {item.eventType}
                        </div>
                        <div className="font-mono text-[11px] text-[#71717A]" title={item.id}>
                          {truncateId(item.id)}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[190px] truncate">
                        {endpointUrlById.get(item.endpointId) || item.endpointId}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#DC2626] dark:text-[#F87171] max-w-[220px] truncate">
                        {item.dlqReason || item.lastError || 'Exhausted retries'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusText status={recStatus} />
                        <div className="text-[11px] font-mono text-[#71717A] mt-0.5">
                          {item.attemptCount} att{(item.dlqReplayCount || 0) > 0 ? ` · ${item.dlqReplayCount} replay` : ''}
                        </div>
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs text-[#71717A] text-right whitespace-nowrap"
                        title={formatFullTimestamp(updatedAt)}
                      >
                        {formatRelativeTime(updatedAt)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {canReplayRow ? (
                          <button
                            type="button"
                            onClick={() => void handleSingleReplay(item.id)}
                            className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] hover:underline cursor-pointer"
                          >
                            Replay
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectDelivery(item.id)}
                            className="text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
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
            Load more
          </Button>
        </div>
      )}

      {/* Retention Policy Modal */}
      <Modal
        open={retentionModalOpen}
        title="DLQ retention policy"
        description="Unresolved DLQ entries older than the retention window can be purged without affecting events or recovered deliveries."
        onClose={() => setRetentionModalOpen(false)}
      >
        <div className="space-y-5">
          <form onSubmit={(e) => void handleSaveRetention(e)} className="flex items-end gap-3">
            <div className="flex-1">
              <FieldLabel htmlFor="dlq-retention-days">Retention period (days)</FieldLabel>
              <input
                id="dlq-retention-days"
                type="number"
                min={1}
                max={365}
                disabled={!canManagePolicy || savingRetention}
                value={retentionInput}
                onChange={(e) => setRetentionInput(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            {canManagePolicy && (
              <Button type="submit" variant="primary" disabled={savingRetention}>
                {savingRetention ? 'Saving...' : 'Save'}
              </Button>
            )}
          </form>

          {canManagePolicy && (
            <div className="pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between gap-4">
              <p className="text-xs text-[#71717A]">
                Remove expired unresolved items older than {summary.retentionDays} days.
              </p>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setCleanupConfirmOpen(true)}
              >
                Purge expired
              </Button>
            </div>
        )}
        </div>
      </Modal>

      <ConfirmModal
        open={bulkConfirmOpen}
        title="Replay DLQ deliveries?"
        description={`Re-queue ${
          selected.length > 0 ? selected.length : Math.min(50, replayableItems.length)
        } DLQ deliveries for delivery?`}
        confirmLabel="Replay"
        onConfirm={() => void handleBulkReplay()}
        onCancel={() => setBulkConfirmOpen(false)}
      />

      <ConfirmModal
        open={cleanupConfirmOpen}
        title="Purge expired DLQ deliveries?"
        description={`Only unresolved DLQ entries older than ${summary.retentionDays} days will be deleted. Events and recovered deliveries are preserved.`}
        confirmLabel="Purge expired"
        danger
        busy={cleaningUp}
        onConfirm={() => void handleRunCleanup()}
        onCancel={() => setCleanupConfirmOpen(false)}
      />
    </div>
  );
}
