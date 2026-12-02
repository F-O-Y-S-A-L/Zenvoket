import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertOctagon,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Eye,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  XCircle,
} from "lucide-react";
import { apiRequest } from "../api";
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
} from "../components/UiPrimitives";
import type {
  DeliveryAttemptItem,
  DeliveryItem,
  EndpointItem,
  EventItem,
  Workspace,
} from "../types";

type DateRangeOption = "all" | "24h" | "7d" | "30d";

function isWithinRange(iso: string, range: DateRangeOption): boolean {
  if (range === "all") return true;
  const hours = range === "24h" ? 24 : range === "7d" ? 24 * 7 : 24 * 30;
  return Date.now() - new Date(iso).getTime() <= hours * 60 * 60 * 1000;
}

export function EventsExplorerView({
  workspace,
  onSelectEvent,
  onNotify,
}: {
  workspace: Workspace;
  onSelectEvent: (eventId: string) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [dateRange, setDateRange] = useState<DateRangeOption>("all");
  const [loading, setLoading] = useState(true);
  const [composerOpen, setComposerOpen] = useState(false);
  const [evType, setEvType] = useState("order.created");
  const [idempKey, setIdempKey] = useState("");
  const [evData, setEvData] = useState(
    '{\n  "orderId": "ord_123",\n  "amount": 1500,\n  "currency": "BDT"\n}',
  );
  const [submitting, setSubmitting] = useState(false);

  const requestSeqRef = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const seq = ++requestSeqRef.current;
      if (!cursor) setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "25" });
        if (search.trim()) params.set("search", search.trim());
        if (statusFilter) params.set("status", statusFilter);
        if (typeFilter.trim()) params.set("type", typeFilter.trim());
        if (cursor) params.set("cursor", cursor);
        const res = await apiRequest<{
          items: EventItem[];
          nextCursor: string | null;
        }>(`/events?${params.toString()}`);
        if (seq !== requestSeqRef.current) return;
        setEvents((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (seq === requestSeqRef.current) {
          onNotify("error", "Failed to load events", (err as Error).message);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [search, statusFilter, typeFilter, onNotify],
  );

  useEffect(() => {
    const timer = setTimeout(
      () => {
        void load();
      },
      search || typeFilter ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [load, workspace.id, search, typeFilter]);

  const filteredEvents = useMemo(
    () => events.filter((ev) => isWithinRange(ev.createdAt, dateRange)),
    [events, dateRange],
  );

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedData: Record<string, unknown>;
    try {
      parsedData = JSON.parse(evData);
    } catch {
      onNotify("error", "Invalid JSON payload");
      return;
    }
    setSubmitting(true);
    try {
      const headers: Record<string, string> = {};
      if (idempKey.trim()) headers["Idempotency-Key"] = idempKey.trim();
      const res = await apiRequest<{
        eventId: string;
        deduplicated: boolean;
        scheduling: { matchedEndpoints: number };
      }>("/events", {
        method: "POST",
        headers,
        body: { type: evType.trim(), data: parsedData },
      });
      onNotify(
        res.deduplicated ? "info" : "success",
        res.deduplicated
          ? "Idempotent replay returned"
          : "Event ingested atomically",
        `Event ${res.eventId} · ${res.scheduling.matchedEndpoints} endpoint(s) scheduled`,
      );
      setComposerOpen(false);
      await load();
    } catch (err) {
      onNotify("error", "Event ingestion failed", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Events Explorer"
        description="Cursor-paginated event log with idempotency deduplication and atomic outbox commits"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void load()}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setComposerOpen((v) => !v)}
            >
              <Plus className="w-3.5 h-3.5" />
              {composerOpen ? "Close Composer" : "Ingest Event"}
            </Button>
          </>
        }
      />

      {composerOpen && (
        <Card className="border-[#8B5CF6]/40">
          <CardHeader
            title="Manual Event Composer"
            description="Commits event, delivery rows, and outbox entries inside one transaction"
            actions={
              <span className="text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
                POST /api/v1/events
              </span>
            }
          />
          <form onSubmit={handleIngest} className="p-5 space-y-4">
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
                <FieldLabel htmlFor="composer-idemp">
                  Idempotency-Key (Optional)
                </FieldLabel>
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
                rows={6}
                value={evData}
                onChange={(e) => setEvData(e.target.value)}
                className={`${inputBaseClass} font-mono text-xs`}
              />
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={submitting}>
                <Send className="w-3.5 h-3.5" />
                {submitting ? "Ingesting..." : "Send Event"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setComposerOpen(false)}
              >
                Cancel
              </Button>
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
          className={`${inputBaseClass} font-mono w-full sm:w-48`}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by event status"
          className={`${inputBaseClass} w-full sm:w-44`}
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
          onChange={(value) => {
            if (
              value === "all" ||
              value === "24h" ||
              value === "7d" ||
              value === "30d"
            ) {
              setDateRange(value);
            }
          }}
          options={[
            { value: "all", label: "All" },
            { value: "24h", label: "24h" },
            { value: "7d", label: "7d" },
            { value: "30d", label: "30d" },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} cols={6} />
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            icon={Send}
            title="No matching events"
            description="Ingest an event from your application API key or use the manual composer above."
            actionLabel="Open Composer"
            onAction={() => setComposerOpen(true)}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#101014]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Event ID</th>
                  <th className="py-2.5 px-4 font-medium">Event Type</th>
                  <th className="py-2.5 px-4 font-medium">Idempotency Key</th>
                  <th className="py-2.5 px-4 font-medium text-right">Size</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Created At
                  </th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filteredEvents.map((ev) => (
                  <tr
                    key={ev.id}
                    onClick={() => onSelectEvent(ev.id)}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#8B5CF6] whitespace-nowrap">
                      {ev.id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                      {ev.type}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] max-w-[180px] truncate">
                      {ev.idempotencyKey || "—"}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA] text-right whitespace-nowrap">
                      {ev.payloadSizeBytes} B
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={ev.status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] text-right whitespace-nowrap">
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEvent(ev.id);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#8B5CF6] hover:text-[#7C3AED] cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </button>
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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load(nextCursor)}
          >
            Load Older Events
          </Button>
        </div>
      )}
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
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void apiRequest<{ event: EventItem; deliveries: DeliveryItem[] }>(
      `/events/${eventId}`,
    )
      .then((res) => {
        if (cancelled) return;
        setEvent(res.event);
        setDeliveries(res.deliveries);
      })
      .catch((err) => {
        if (cancelled) return;
        setEvent(null);
        setLoadError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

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
            description={
              loadError ||
              "This event could not be found in the active workspace."
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Events
      </button>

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
              <span>Idempotency: {event.idempotencyKey || "none"}</span>
              <span>Created: {new Date(event.createdAt).toLocaleString()}</span>
            </div>
          </div>
          <CopyButton value={event.id} label="Copy Event ID" />
        </div>

        <JsonViewer
          title="event.payload"
          data={{
            id: event.id,
            type: event.type,
            data: event.data,
            metadata: event.metadata,
          }}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title={`Associated Deliveries (${deliveries.length})`}
          description="Deliveries fan-out generated when this event matched workspace endpoints"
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
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">HTTP</th>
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
                    <td className="py-3 px-5 font-mono text-xs text-[#8B5CF6]">
                      {d.id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      {d.endpointId}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                      {d.attemptCount}/{d.maxAttempts}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                      {d.lastHttpStatus || "—"}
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
  onSelectDelivery: (
    deliveryId: string,
    subView?: "delivery-detail" | "delivery-attempts",
  ) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [endpointFilter, setEndpointFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [dateRange, setDateRange] = useState<DateRangeOption>("all");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (cursor?: string) => {
      if (!cursor) setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "25" });
        if (statusFilter) params.set("status", statusFilter);
        if (endpointFilter) params.set("endpointId", endpointFilter);
        if (cursor) params.set("cursor", cursor);

        const [delRes, epRes] = await Promise.all([
          apiRequest<{ items: DeliveryItem[]; nextCursor: string | null }>(
            `/deliveries?${params.toString()}`,
          ),
          cursor
            ? Promise.resolve(null)
            : apiRequest<{ items: EndpointItem[] }>("/endpoints"),
        ]);
        setDeliveries((prev) =>
          cursor ? [...prev, ...delRes.items] : delRes.items,
        );
        setNextCursor(delRes.nextCursor);
        if (epRes) setEndpoints(epRes.items);
      } catch (err) {
        onNotify("error", "Failed to load deliveries", (err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, endpointFilter, onNotify],
  );

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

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
      const url = (
        endpointUrlById.get(d.endpointId) || d.endpointId
      ).toLowerCase();
      return (
        d.id.toLowerCase().includes(q) ||
        d.eventType.toLowerCase().includes(q) ||
        d.eventId.toLowerCase().includes(q) ||
        url.includes(q)
      );
    });
  }, [deliveries, dateRange, search, endpointUrlById]);

  const handleAction = async (
    id: string,
    action: "retry" | "replay" | "cancel",
  ) => {
    try {
      await apiRequest(`/deliveries/${id}/${action}`, { method: "POST" });
      onNotify("success", `Delivery ${action} requested`);
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify("error", `Action ${action} failed`, (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deliveries"
        description="At-least-once delivery lifecycle with exponential backoff, jitter, and immutable attempt logs"
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load()}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        }
      />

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
          onChange={(value) => {
            if (
              value === "all" ||
              value === "24h" ||
              value === "7d" ||
              value === "30d"
            ) {
              setDateRange(value);
            }
          }}
          options={[
            { value: "all", label: "All" },
            { value: "24h", label: "24h" },
            { value: "7d", label: "7d" },
            { value: "30d", label: "30d" },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} cols={7} />
        ) : filteredDeliveries.length === 0 ? (
          <EmptyState
            title="No deliveries found"
            description="Deliveries are scheduled automatically when ingested events match subscribed endpoints."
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
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-5 font-medium text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filteredDeliveries.map((d) => (
                  <tr
                    key={d.id}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors"
                  >
                    <td className="py-3 px-5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectDelivery(d.id, "delivery-detail")
                        }
                        className="font-mono text-xs text-[#8B5CF6] hover:underline cursor-pointer"
                      >
                        {d.id}
                      </button>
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
                      {d.lastHttpStatus || "—"}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={d.status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                      {new Date(d.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-5 text-right space-x-3 whitespace-nowrap text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectDelivery(d.id, "delivery-attempts")
                        }
                        className="text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                      >
                        Attempts
                      </button>
                      {(d.status === "queued" || d.status === "retrying") && (
                        <button
                          type="button"
                          onClick={() => void handleAction(d.id, "cancel")}
                          className="text-[#EF4444] hover:underline cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      {(d.status === "failed" ||
                        d.status === "dlq" ||
                        d.status === "succeeded" ||
                        d.status === "retrying") && (
                        <button
                          type="button"
                          onClick={() => void handleAction(d.id, "replay")}
                          className="text-[#8B5CF6] hover:underline cursor-pointer"
                        >
                          Replay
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

      {nextCursor && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load(nextCursor)}
          >
            Load Older Deliveries
          </Button>
        </div>
      )}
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
  mode: "delivery-detail" | "delivery-attempts";
  onBack: () => void;
  onSwitchMode: (mode: "delivery-detail" | "delivery-attempts") => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [delivery, setDelivery] = useState<DeliveryItem | null>(null);
  const [attempts, setAttempts] = useState<DeliveryAttemptItem[]>([]);
  const [event, setEvent] = useState<EventItem | null>(null);
  const [endpoint, setEndpoint] = useState<EndpointItem | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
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
      setDelivery(null);
      onNotify("error", "Failed to load delivery", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [deliveryId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAction = async (action: "retry" | "replay" | "cancel") => {
    try {
      await apiRequest(`/deliveries/${deliveryId}/${action}`, {
        method: "POST",
      });
      onNotify("success", `Delivery ${action} executed`);
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify("error", `Failed to ${action}`, (err as Error).message);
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
            { value: "delivery-detail", label: "Delivery Summary" },
            {
              value: "delivery-attempts",
              label: `Attempt History (${attempts.length})`,
            },
          ]}
        />
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-base font-semibold font-mono text-[#09090B] dark:text-[#FAFAFA]">
                {delivery.id}
              </h1>
              <StatusText status={delivery.status} />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA]">
              <span>
                Event: {delivery.eventType} ({delivery.eventId})
              </span>
              <span>Endpoint: {endpoint?.url || delivery.endpointId}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(delivery.status === "queued" ||
              delivery.status === "retrying") && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => void handleAction("cancel")}
              >
                <Ban className="w-3.5 h-3.5" />
                Cancel
              </Button>
            )}
            {(delivery.status === "failed" ||
              delivery.status === "dlq" ||
              delivery.status === "retrying") && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleAction("retry")}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Now
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleAction("replay")}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay Delivery
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-[#E4E4E7] dark:border-[#27272A]">
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Attempts
            </p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.attemptCount} / {delivery.maxAttempts}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Last HTTP Status
            </p>
            <p className="text-sm font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA] mt-0.5">
              {delivery.lastHttpStatus ?? "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Created
            </p>
            <p className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] mt-1">
              {new Date(delivery.createdAt).toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              Next / Last Attempt
            </p>
            <p className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] mt-1">
              {delivery.nextAttemptAt
                ? new Date(delivery.nextAttemptAt).toLocaleTimeString()
                : delivery.lastAttemptAt
                  ? new Date(delivery.lastAttemptAt).toLocaleTimeString()
                  : "—"}
            </p>
          </div>
        </div>
      </Card>

      {mode === "delivery-detail" && event && (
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

      {/* Immutable Attempts Timeline */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Attempt History Timeline"
          description="Immutable log of outbound HTTP delivery attempts, headers, and response previews"
          actions={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void load()}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
          }
        />
        {attempts.length === 0 ? (
          <EmptyState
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
                    <StatusText status={att.success ? "succeeded" : "failed"} />
                    <span className="text-[#52525B] dark:text-[#A1A1AA]">
                      HTTP {att.httpStatus ?? "N/A"}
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
                    Error: {att.errorMessage}
                    {att.willRetry && att.nextRetryAt
                      ? ` · Next retry at ${new Date(att.nextRetryAt).toLocaleTimeString()}`
                      : ""}
                  </p>
                )}

                {att.responseHeadersPreview &&
                  Object.keys(att.responseHeadersPreview).length > 0 && (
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
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [items, setItems] = useState<DeliveryItem[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dlqRes, epRes] = await Promise.all([
        apiRequest<{ items: DeliveryItem[] }>("/dlq"),
        apiRequest<{ items: EndpointItem[] }>("/endpoints"),
      ]);
      setItems(dlqRes.items);
      setEndpoints(epRes.items);
      setSelected([]);
    } catch (err) {
      onNotify(
        "error",
        "Failed to load Dead Letter Queue",
        (err as Error).message,
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const endpointUrlById = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.forEach((ep) => map.set(ep.id, ep.url));
    return map;
  }, [endpoints]);

  const toggleSelect = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSingleReplay = async (id: string) => {
    try {
      await apiRequest(`/dlq/${id}/replay`, { method: "POST" });
      onNotify("success", "DLQ delivery replayed", `Re-queued ${id}`);
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify("error", "Replay failed", (err as Error).message);
    }
  };

  const handleBulkReplay = async () => {
    try {
      const res = await apiRequest<{ replayedCount: number }>(
        "/dlq/bulk-replay",
        {
          method: "POST",
          body: selected.length > 0 ? { deliveryIds: selected } : {},
        },
      );
      setBulkConfirmOpen(false);
      onNotify(
        "success",
        "Bulk DLQ replay started",
        `Re-queued ${res.replayedCount} deliveries`,
      );
      setTimeout(() => void load(), 300);
    } catch (err) {
      onNotify("error", "Bulk replay failed", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dead Letter Queue (DLQ)"
        description="Permanently failed deliveries persisted in MongoDB for inspection and audited replay"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void load()}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            {items.length > 0 && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setBulkConfirmOpen(true)}
              >
                <Play className="w-3.5 h-3.5" />
                {selected.length > 0
                  ? `Replay Selected (${selected.length})`
                  : "Replay All (Max 50)"}
              </Button>
            )}
          </>
        }
      />

      {/* DLQ Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            Failed Deliveries in DLQ
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#EF4444]">
            {loading ? "—" : items.length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            Selected for Replay
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
            {selected.length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            Latest DLQ Entry
          </p>
          <p className="mt-2 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
            {items[0]?.dlqEnteredAt || items[0]?.lastAttemptAt
              ? new Date(
                  items[0].dlqEnteredAt || items[0].lastAttemptAt!,
                ).toLocaleString()
              : "None"}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={4} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={AlertOctagon}
            title="Dead Letter Queue is empty"
            description="Deliveries that exhaust all retry attempts or encounter permanent client/SSRF failures appear here."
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
                        selected.length === items.length && items.length > 0
                      }
                      onChange={(e) =>
                        setSelected(
                          e.target.checked ? items.map((i) => i.id) : [],
                        )
                      }
                      className="accent-[#8B5CF6]"
                    />
                  </th>
                  <th className="py-2.5 px-4 font-medium">Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Event Type</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Failure Reason</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Attempts
                  </th>
                  <th className="py-2.5 px-4 font-medium">Last Attempt</th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors"
                  >
                    <td className="py-3 px-5">
                      <input
                        type="checkbox"
                        aria-label={`Select delivery ${item.id}`}
                        checked={selected.includes(item.id)}
                        onChange={() => toggleSelect(item.id)}
                        className="accent-[#8B5CF6]"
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
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[200px] truncate">
                      {endpointUrlById.get(item.endpointId) || item.endpointId}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#EF4444] max-w-xs truncate">
                      {item.dlqReason || item.lastError || "Exhausted retries"}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
                      {item.attemptCount}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap">
                      {item.lastAttemptAt
                        ? new Date(item.lastAttemptAt).toLocaleString()
                        : "—"}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleSingleReplay(item.id)}
                        className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                      >
                        Replay
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmModal
        open={bulkConfirmOpen}
        title="Confirm bulk DLQ replay?"
        description={`This will re-queue ${
          selected.length > 0 ? selected.length : Math.min(50, items.length)
        } DLQ deliveries through the outbox and create an audit log entry.`}
        confirmLabel="Replay Deliveries"
        onConfirm={() => void handleBulkReplay()}
        onCancel={() => setBulkConfirmOpen(false)}
      />
    </div>
  );
}
