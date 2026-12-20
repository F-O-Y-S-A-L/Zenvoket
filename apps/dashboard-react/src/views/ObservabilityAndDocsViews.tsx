import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Play,
  Plus,
  Radio,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { apiRequest, apiUrl, getAccessToken } from "../api";
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  EmptyState,
  EventVolumeChart,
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
  ThroughputChart,
  truncateId,
} from "../components/UiPrimitives";
import type {
  AnalyticsData,
  AuditLogItem,
  EndpointItem,
  RouteId,
  TestReceiverCapture,
  Workspace,
} from "../types";

export function AnalyticsView({
  workspace,
  onSelectEndpoint,
}: {
  workspace: Workspace;
  onSelectEndpoint?: (endpointId: string) => void;
}) {
  const [range, setRange] = useState<"24h" | "7d" | "30d">("7d");
  const [endpointId, setEndpointId] = useState("");
  const [eventType, setEventType] = useState("");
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
      const hours = range === "24h" ? 24 : range === "7d" ? 24 * 7 : 24 * 30;
      const from = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const params = new URLSearchParams({ from });
      if (endpointId) params.set("endpointId", endpointId);
      if (eventType.trim()) params.set("eventType", eventType.trim());
      const [analyticsRes, epRes] = await Promise.all([
        apiRequest<AnalyticsData>(`/analytics/overview?${params.toString()}`),
        apiRequest<{ items: EndpointItem[] }>("/endpoints"),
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
    const timer = setTimeout(
      () => {
        void load();
      },
      eventType ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [load, workspace.id, eventType]);

  const ov = data?.overview;
  const totalDeliveries = ov?.totalDeliveries ?? 0;
  const successRatePercent = ov?.successRatePercent ?? 100;
  const failureRatePercent =
    ov?.failureRatePercent ??
    (totalDeliveries > 0
      ? Number(Math.max(0, 100 - successRatePercent).toFixed(1))
      : 0);
  const firstAttemptRatePercent = ov?.firstAttemptSuccessRatePercent ?? 100;
  const hasFilters =
    range !== "7d" || endpointId !== "" || eventType.trim() !== "";

  const successTone =
    totalDeliveries === 0
      ? "text-[#09090B] dark:text-[#FAFAFA]"
      : successRatePercent < 90
        ? "text-[#DC2626] dark:text-[#F87171]"
        : successRatePercent < 98
          ? "text-[#B45309] dark:text-[#FBBF24]"
          : "text-[#09090B] dark:text-[#FAFAFA]";

  const failureTone =
    failureRatePercent > 0
      ? "text-[#DC2626] dark:text-[#F87171]"
      : "text-[#09090B] dark:text-[#FAFAFA]";

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3">
          <span>Unable to load analytics: {loadError}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load()}
          >
            Retry
          </Button>
        </div>
      )}

      <PageHeader
        title="Analytics"
        description="Delivery reliability, latency percentiles, and endpoint health across the selected window."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="Refresh analytics"
            onClick={() => void load()}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
          </Button>
        }
      />

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <SegmentedControl
          value={range}
          onChange={setRange}
          options={[
            { value: "24h", label: "24h" },
            { value: "7d", label: "7d" },
            { value: "30d", label: "30d" },
          ]}
        />
        <select
          value={endpointId}
          onChange={(e) => setEndpointId(e.target.value)}
          aria-label="Filter analytics by endpoint"
          className={`${inputBaseClass} w-full sm:w-56 py-1.5 text-xs`}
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
          value={eventType}
          onChange={(e) => setEventType(e.target.value)}
          placeholder="Filter event type..."
          aria-label="Filter analytics by event type"
          className={`${inputBaseClass} font-mono text-xs w-full sm:w-44 py-1.5`}
        />
        {hasFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setRange("7d");
              setEndpointId("");
              setEventType("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">Events</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
            {loading ? "—" : (ov?.totalEvents ?? 0)}
          </p>
          <p className="mt-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA] truncate">
            {loading
              ? "..."
              : `${totalDeliveries} deliveries · ${ov?.pendingDeliveries ?? 0} pending`}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            Success rate
          </p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${successTone}`}
          >
            {loading ? "—" : `${successRatePercent}%`}
          </p>
          <p className="mt-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA] truncate">
            {loading ? "..." : `${ov?.succeededDeliveries ?? 0} succeeded`}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            Failure rate
          </p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${failureTone}`}
          >
            {loading ? "—" : `${failureRatePercent}%`}
          </p>
          <p className="mt-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA] truncate">
            {loading
              ? "..."
              : `${ov?.dlqDeliveries ?? 0} in DLQ · ${ov?.retryCount ?? 0} retries`}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
            1st-attempt success
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
            {loading ? "—" : `${firstAttemptRatePercent}%`}
          </p>
          <p className="mt-1 text-xs font-mono text-[#71717A] dark:text-[#A1A1AA] truncate">
            {loading ? "..." : `${ov?.totalAttempts ?? 0} total attempts`}
          </p>
        </Card>
      </div>

      {/* Unified Latency Strip */}
      <Card className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E4E7] dark:divide-[#27272A]">
        {[
          { label: "P50 latency", val: `${ov?.p50LatencyMs ?? 0} ms` },
          { label: "P95 latency", val: `${ov?.p95LatencyMs ?? 0} ms` },
          { label: "P99 latency", val: `${ov?.p99LatencyMs ?? 0} ms` },
          { label: "Mean latency", val: `${ov?.avgLatencyMs ?? 0} ms` },
        ].map((item) => (
          <div
            key={item.label}
            className="px-5 py-3.5 flex items-baseline justify-between gap-2"
          >
            <span className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              {item.label}
            </span>
            <span className="text-sm font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
              {loading ? "—" : item.val}
            </span>
          </div>
        ))}
      </Card>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Event volume
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Window total:{" "}
              <span className="font-mono tabular-nums">
                {ov?.totalEvents ?? 0}
              </span>{" "}
              events
            </p>
          </div>
          <EventVolumeChart series={data?.series || []} />
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Delivery outcomes
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Success{" "}
              <span className="font-mono tabular-nums">
                {successRatePercent}%
              </span>{" "}
              · Retries{" "}
              <span className="font-mono tabular-nums">
                {ov?.retryCount ?? 0}
              </span>
            </p>
          </div>
          <ThroughputChart series={data?.series || []} />
        </Card>
      </div>

      {/* Endpoint Health Table */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Endpoint health"
          description="Per-endpoint delivery rate, latency, DLQ count, and latest 12 delivery outcomes"
        />
        {loading ? (
          <SkeletonRows rows={4} cols={7} />
        ) : (data?.endpointHealth.length || 0) === 0 ? (
          <EmptyState
            title="No endpoint metrics yet"
            description="Endpoint health metrics appear once events are delivered to active endpoints."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Circuit</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Deliveries
                  </th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Success
                  </th>
                  <th className="py-2.5 px-4 font-medium text-right">DLQ</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Avg / P95
                  </th>
                  <th className="py-2.5 px-5 font-medium">Recent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {data?.endpointHealth.map((ep) => {
                  const lastTs =
                    ep.lastSuccessfulDeliveryAt || ep.lastFailedDeliveryAt;
                  const lastPrefix = ep.lastSuccessfulDeliveryAt
                    ? "Last OK"
                    : "Last fail";
                  return (
                    <tr
                      key={ep.endpointId}
                      onClick={
                        onSelectEndpoint
                          ? () => onSelectEndpoint(ep.endpointId)
                          : undefined
                      }
                      className={`hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B]/70 transition-colors ${
                        onSelectEndpoint ? "cursor-pointer" : ""
                      }`}
                    >
                      <td className="py-3 px-5 max-w-xs">
                        <p className="font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] truncate">
                          {ep.url}
                        </p>
                        <p
                          className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] mt-0.5"
                          title={
                            lastTs ? formatFullTimestamp(lastTs) : undefined
                          }
                        >
                          {lastTs
                            ? `${lastPrefix} ${formatRelativeTime(lastTs)}`
                            : "No deliveries yet"}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={ep.circuitState} />
                        {(ep.consecutiveFailures ?? 0) > 0 && (
                          <p className="text-[11px] font-mono text-[#DC2626] dark:text-[#F87171] mt-0.5">
                            {ep.consecutiveFailures} streak
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {ep.total} ({ep.succeeded}/{ep.failed})
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#09090B] dark:text-[#FAFAFA]">
                        {ep.successRatePercent}%
                      </td>
                      <td
                        className={`py-3 px-4 font-mono text-xs tabular-nums text-right ${
                          (ep.dlqCount ?? 0) > 0
                            ? "text-[#DC2626] dark:text-[#F87171] font-medium"
                            : "text-[#71717A]"
                        }`}
                      >
                        {ep.dlqCount ?? 0}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {ep.avgLatencyMs} / {ep.p95LatencyMs ?? ep.avgLatencyMs}{" "}
                        ms
                      </td>
                      <td className="py-3 px-5">
                        {ep.recentHistory && ep.recentHistory.length > 0 ? (
                          <div
                            className="flex items-center gap-1"
                            title="Latest 12 delivery outcomes"
                          >
                            {ep.recentHistory.map((h, idx) => {
                              const isSuccess =
                                h.failed === 0 && h.succeeded > 0;
                              const isFailure =
                                h.failed > 0 && h.succeeded === 0;

                              const barColor = isSuccess
                                ? "bg-[#16A34A] dark:bg-[#22C55E]"
                                : isFailure
                                  ? "bg-[#DC2626] dark:bg-[#EF4444]"
                                  : "bg-[#D97706] dark:bg-[#F59E0B]";

                              const tooltip = `${h.bucket}: ${h.succeeded} succeeded, ${h.failed} failed (${h.total} total)`;

                              return (
                                <span
                                  key={`${h.bucket}-${idx}`}
                                  title={tooltip}
                                  className={`w-2 h-4 rounded-xs ${barColor}`}
                                />
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs font-mono text-[#71717A]">
                            —
                          </span>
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
    </div>
  );
}

export function AuditLogsView({ workspace }: { workspace: Workspace }) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const seq = ++requestSeqRef.current;
      if (!cursor) setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ limit: "40" });
        if (actionFilter.trim()) params.set("action", actionFilter.trim());
        if (cursor) params.set("cursor", cursor);
        const res = await apiRequest<{
          items: AuditLogItem[];
          nextCursor: string | null;
        }>(`/audit-logs?${params.toString()}`);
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
    [actionFilter],
  );

  useEffect(() => {
    const timer = setTimeout(
      () => {
        void load();
      },
      actionFilter ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [load, workspace.id, actionFilter]);

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171] flex items-center justify-between gap-3">
          <span>Unable to load audit logs: {loadError}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load()}
          >
            Retry
          </Button>
        </div>
      )}

      <PageHeader
        title="Audit Logs"
        description="Immutable record of workspace changes, key rotations, endpoint updates, and replays."
        actions={
          <>
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Filter action..."
              aria-label="Filter audit logs by action"
              className={`${inputBaseClass} font-mono text-xs w-52 py-1.5`}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Refresh audit logs"
              onClick={() => void load()}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} cols={5} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No audit records matched"
            description="Workspace mutations, key operations, and replays are recorded here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">When</th>
                  <th className="py-2.5 px-4 font-medium">Action</th>
                  <th className="py-2.5 px-4 font-medium">Actor</th>
                  <th className="py-2.5 px-4 font-medium">Resource</th>
                  <th className="py-2.5 px-5 font-medium">Correlation ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B]/70 transition-colors cursor-pointer"
                  >
                    <td
                      className="py-3 px-5 text-xs text-[#71717A] dark:text-[#A1A1AA] whitespace-nowrap"
                      title={formatFullTimestamp(log.createdAt)}
                    >
                      {formatRelativeTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {log.actorLabel}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                      {log.resourceType}:{truncateId(log.resourceId, 8, 4)}
                    </td>
                    <td
                      className="py-3 px-5 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-2">
                        <span
                          className="font-mono text-xs text-[#71717A] dark:text-[#A1A1AA]"
                          title={log.correlationId}
                        >
                          {truncateId(log.correlationId, 8, 4)}
                        </span>
                        <CopyButton value={log.correlationId} label="Copy" />
                      </div>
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
            Load older logs
          </Button>
        </div>
      )}

      <Modal
        open={selectedLog !== null}
        title={selectedLog?.action || "Audit record"}
        description={
          selectedLog ? formatFullTimestamp(selectedLog.createdAt) : undefined
        }
        maxWidthClass="max-w-xl"
        onClose={() => setSelectedLog(null)}
      >
        {selectedLog && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] px-3.5 py-2.5">
                <p className="text-[#71717A] dark:text-[#A1A1AA]">Actor</p>
                <p className="mt-1 font-medium text-[#09090B] dark:text-[#FAFAFA] break-words">
                  {selectedLog.actorLabel}
                </p>
              </div>
              <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] px-3.5 py-2.5">
                <p className="text-[#71717A] dark:text-[#A1A1AA]">Resource</p>
                <p className="mt-1 font-mono text-[#09090B] dark:text-[#FAFAFA] break-all">
                  {selectedLog.resourceType}:{selectedLog.resourceId}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
                  Correlation ID
                </p>
                <p className="mt-1 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] break-all">
                  {selectedLog.correlationId}
                </p>
              </div>
              <CopyButton value={selectedLog.correlationId} label="Copy" />
            </div>

            <JsonViewer
              title="metadata"
              maxHeightClass="max-h-72"
              data={selectedLog.metadata}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

export function TestReceiverInspectorView({
  workspace,
  onNotify,
}: {
  workspace: Workspace;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [captures, setCaptures] = useState<TestReceiverCapture[]>([]);
  const [receivers, setReceivers] = useState<
    Array<{
      endpointId: string;
      url: string;
      token: string;
      config: {
        responseStatus: number;
        delayMs: number;
        responseBody: string;
      } | null;
    }>
  >([]);
  const [selectedToken, setSelectedToken] = useState("");
  const [simStatus, setSimStatus] = useState("200");
  const [simDelay, setSimDelay] = useState("25");
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        captures: TestReceiverCapture[];
        receivers: typeof receivers;
      }>("/test-receiver/captures");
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
      onNotify(
        "error",
        "Failed to load test receivers",
        (err as Error).message,
      );
    } finally {
      setLoading(false);
    }
  }, [selectedToken, onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const handleSelectReceiver = (token: string) => {
    setSelectedToken(token);
    const match = receivers.find((r) => r.token === token);
    if (match?.config) {
      setSimStatus(String(match.config.responseStatus));
      setSimDelay(String(match.config.delayMs));
    }
  };

  const handleQuickCreate = async () => {
    try {
      const res = await apiRequest<{ endpoint: EndpointItem }>("/endpoints", {
        method: "POST",
        body: {
          description: "Built-in Controlled Test Receiver",
          subscribedEventTypes: ["*"],
          isBuiltInTestReceiver: true,
        },
      });
      setSelectedToken(res.endpoint.testReceiverToken || "");
      onNotify("success", "Test receiver created");
      await load();
    } catch (err) {
      onNotify(
        "error",
        "Failed to create test receiver",
        (err as Error).message,
      );
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedToken) return;
    try {
      await apiRequest("/test-receiver/config", {
        method: "PUT",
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
      onNotify(
        "success",
        "Response policy updated",
        `Returning HTTP ${simStatus}`,
      );
      await load();
    } catch (err) {
      onNotify("error", "Update failed", (err as Error).message);
    }
  };

  const handleSendTest = async () => {
    const active =
      receivers.find((r) => r.token === selectedToken) || receivers[0];
    if (!active) return;
    try {
      await apiRequest(`/endpoints/${active.endpointId}/test`, {
        method: "POST",
      });
      onNotify("success", "Test event sent", "Refreshing captures shortly.");
      setTimeout(() => void load(), 450);
    } catch (err) {
      onNotify("error", "Failed to send test", (err as Error).message);
    }
  };

  const activeReceiver =
    receivers.find((r) => r.token === selectedToken) || receivers[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Receiver"
        description="Inspect signed webhook deliveries, verify HMAC-SHA256 headers, and simulate error responses."
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Refresh test receiver"
              onClick={() => void load()}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleQuickCreate()}
            >
              <Plus className="w-3.5 h-3.5" />
              New receiver
            </Button>
          </>
        }
      />

      {receivers.length === 0 ? (
        <Card>
          <EmptyState
            icon={Radio}
            title="No test receiver in this workspace"
            description="Create a built-in test receiver endpoint to inspect signed deliveries and test retries safely."
            actionLabel="Create test receiver"
            onAction={() => void handleQuickCreate()}
          />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader
              title="Simulator policy"
              description={activeReceiver?.url}
              actions={
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSendTest()}
                >
                  <Radio className="w-3.5 h-3.5" />
                  Send test event
                </Button>
              }
            />
            <form onSubmit={handleSaveConfig} className="p-5 space-y-4">
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="sim-receiver">Receiver</FieldLabel>
                  <select
                    id="sim-receiver"
                    value={selectedToken}
                    onChange={(e) => handleSelectReceiver(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  >
                    {receivers.map((r) => (
                      <option key={r.token} value={r.token}>
                        Receiver · {truncateId(r.endpointId, 8, 4)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="sim-status">
                    Simulated HTTP status
                  </FieldLabel>
                  <select
                    id="sim-status"
                    value={simStatus}
                    onChange={(e) => setSimStatus(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  >
                    <option value="200">200 OK (Succeed)</option>
                    <option value="429">429 Too Many Requests (Retry)</option>
                    <option value="500">500 Server Error (Retry → DLQ)</option>
                    <option value="503">503 Service Unavailable (Retry)</option>
                    <option value="400">400 Bad Request (Immediate DLQ)</option>
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="sim-delay">Delay (ms)</FieldLabel>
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
              <Button type="submit" variant="secondary" size="sm">
                Apply policy
              </Button>
            </form>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader
              title={`Captured requests (${captures.length})`}
              description="Click any row to inspect headers and payload body."
            />
            {loading ? (
              <SkeletonRows rows={3} cols={4} />
            ) : captures.length === 0 ? (
              <EmptyState
                title="No captured deliveries yet"
                description="Click Send test event above to verify end-to-end delivery and HMAC signatures."
              />
            ) : (
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {captures.map((cap) => {
                  const isOpen = expandedId === cap.id;
                  return (
                    <div key={cap.id}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedId(isOpen ? null : cap.id)}
                        className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-[#F4F4F5]/70 dark:hover:bg-[#18181B]/70 transition-colors cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-3 min-w-0">
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-[#71717A] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
                          )}
                          <span
                            className="font-mono text-xs font-medium text-[#09090B] dark:text-[#FAFAFA]"
                            title={cap.id}
                          >
                            {truncateId(cap.id, 10, 4)}
                          </span>
                          {cap.signatureValid ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-[#16A34A] dark:text-[#22C55E]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Verified
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs text-[#DC2626] dark:text-[#F87171]">
                              <XCircle className="w-3.5 h-3.5" />
                              Invalid signature
                              {cap.signatureError
                                ? `: ${cap.signatureError}`
                                : ""}
                            </span>
                          )}
                          <span className="font-mono text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            HTTP {cap.simulatedStatus}
                          </span>
                        </div>
                        <span
                          className="text-xs text-[#71717A] dark:text-[#A1A1AA] shrink-0"
                          title={formatFullTimestamp(cap.receivedAt)}
                        >
                          {formatRelativeTime(cap.receivedAt)}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="px-5 pb-5 pt-1 space-y-3 bg-[#FAFAFA]/60 dark:bg-[#09090B]/40">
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
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

const API_ROUTE_GROUPS: Array<{
  group: string;
  routes: Array<{ method: string; path: string; note: string }>;
}> = [
  {
    group: "Authentication",
    routes: [
      {
        method: "POST",
        path: "/auth/register, /verify-otp, /resend-otp",
        note: "Email signup & OTP",
      },
      {
        method: "POST",
        path: "/auth/login, /refresh, /logout",
        note: "Session lifecycle",
      },
      {
        method: "POST",
        path: "/auth/forgot-password, /reset-password",
        note: "Password recovery",
      },
      {
        method: "GET",
        path: "/auth/me, /auth/sessions",
        note: "Profile & active sessions",
      },
      {
        method: "DELETE",
        path: "/auth/account",
        note: "Verified account deletion",
      },
      {
        method: "GET/POST",
        path: "/auth/oauth/:provider/url, /oauth/exchange",
        note: "OAuth sign-in",
      },
    ],
  },
  {
    group: "Workspaces & Keys",
    routes: [
      {
        method: "GET/POST",
        path: "/workspaces",
        note: "List or create workspaces",
      },
      {
        method: "POST",
        path: "/workspaces/:id/invitations, /transfer-ownership",
        note: "Team management",
      },
      {
        method: "GET/POST",
        path: "/api-keys",
        note: "List or create ingestion keys",
      },
      {
        method: "POST/DELETE",
        path: "/api-keys/:id/rotate, /api-keys/:id",
        note: "Rotate or revoke keys",
      },
    ],
  },
  {
    group: "Endpoints & Events",
    routes: [
      { method: "GET/POST", path: "/endpoints", note: "Manage destinations" },
      {
        method: "POST",
        path: "/endpoints/test-connection, /:id/test",
        note: "Test delivery",
      },
      {
        method: "POST",
        path: "/endpoints/:id/rotate-secret, /rotate-agent-token",
        note: "Credential rotation",
      },
      {
        method: "POST",
        path: "/events",
        note: "Ingest event (201 / 200 dedup)",
      },
      {
        method: "GET",
        path: "/events, /events/:id, /events/stream",
        note: "Query or stream (SSE)",
      },
    ],
  },
  {
    group: "Deliveries & DLQ",
    routes: [
      {
        method: "GET",
        path: "/deliveries, /:id, /:id/attempts",
        note: "Delivery history & logs",
      },
      {
        method: "POST",
        path: "/deliveries/:id/retry, /replay, /cancel",
        note: "Manual delivery control",
      },
      {
        method: "GET/PATCH",
        path: "/dlq, /dlq/retention",
        note: "Dead letter queue & policy",
      },
      {
        method: "POST",
        path: "/dlq/:id/replay, /dlq/bulk-replay",
        note: "Recover failed deliveries",
      },
    ],
  },
  {
    group: "Alerts, Agent & Observability",
    routes: [
      {
        method: "GET/PUT",
        path: "/notifications, /preferences, /rules",
        note: "Inbox & alert rules",
      },
      {
        method: "POST",
        path: "/local-agent/heartbeat, /poll, /ack",
        note: "Local Agent (hra_...)",
      },
      {
        method: "GET",
        path: "/analytics/overview, /events, /deliveries",
        note: "Aggregated metrics",
      },
      { method: "GET", path: "/audit-logs", note: "Workspace audit trail" },
      {
        method: "GET/PUT",
        path: "/test-receiver/captures, /config",
        note: "Built-in test receiver",
      },
    ],
  },
];

export function ApiDocumentationView({
  workspace,
  onNavigate,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onNotify?: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const [activeTab, setActiveTab] = useState<
    "quickstart" | "code" | "reference"
  >("quickstart");
  const [codeTab, setCodeTab] = useState<"curl" | "js" | "node" | "verify">(
    "curl",
  );
  const [eventType, setEventType] = useState("order.created");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [sessionApiKey, setSessionApiKey] = useState("");
  const [payloadText, setPayloadText] = useState(
    JSON.stringify(
      {
        orderId: "ord_live_1042",
        amount: 2490,
        currency: "USD",
        customerEmail: "buyer@example.com",
      },
      null,
      2,
    ),
  );
  const [sendingEvent, setSendingEvent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendResult, setSendResult] = useState<{
    status: number;
    latencyMs: number;
    body: unknown;
  } | null>(null);

  const samplePresets: Array<{
    type: "order.created" | "order.updated" | "order.deleted";
    idempotency: string;
    data: Record<string, unknown>;
  }> = [
    {
      type: "order.created",
      idempotency: "order-created-ord_live_1042",
      data: {
        orderId: "ord_live_1042",
        amount: 2490,
        currency: "USD",
        customerEmail: "buyer@example.com",
      },
    },
    {
      type: "order.updated",
      idempotency: "order-updated-ord_live_1042-paid",
      data: {
        orderId: "ord_live_1042",
        previousStatus: "pending",
        status: "paid",
        paidAt: "2026-12-18T12:00:00Z",
      },
    },
    {
      type: "order.deleted",
      idempotency: "order-deleted-ord_live_1042",
      data: {
        orderId: "ord_live_1042",
        reason: "customer_cancelled",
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

  const handleSendQuickstartEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendError(null);
    setSendResult(null);

    const trimmedType = eventType.trim();
    if (!trimmedType) {
      setSendError("Event type is required (for example: order.created).");
      return;
    }

    let parsedData: unknown;
    try {
      parsedData = JSON.parse(payloadText);
      if (
        !parsedData ||
        typeof parsedData !== "object" ||
        Array.isArray(parsedData)
      ) {
        setSendError("Event data payload must be a JSON object.");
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
          sentFrom: "docs-quickstart",
        },
      };

      const customKey = sessionApiKey.trim();
      const accessToken = getAccessToken();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Workspace-Id": workspace.id,
        "X-Requested-With": "Zenvoket",
      };
      if (customKey) {
        headers.Authorization = `Bearer ${customKey}`;
      } else if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      if (idempotencyKey.trim()) {
        headers["Idempotency-Key"] = idempotencyKey.trim();
      }

      const res = await fetch(apiUrl("/events"), {
        method: "POST",
        credentials: customKey ? "omit" : "include",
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
        onNotify?.("error", "Quickstart ingestion failed", errMsg);
      } else {
        const dedupLabel =
          res.status === 200 ? "Idempotent replay (200 OK)" : "Created (201)";
        onNotify?.(
          "success",
          "Event ingested",
          `${dedupLabel} in ${latencyMs} ms`,
        );
      }
    } catch (err) {
      const msg = (err as Error).message;
      setSendError(msg);
      onNotify?.("error", "Quickstart ingestion failed", msg);
    } finally {
      setSendingEvent(false);
    }
  };

  const activeEventType = eventType.trim() || "order.created";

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
      status: "200 / 201",
      code: "Ingested / Deduplicated",
      cause:
        "201 Created on new events, or 200 OK with deduplicated: true when replaying an Idempotency-Key.",
      fix: "Check scheduling.matchedEndpoints if no deliveries were queued.",
    },
    {
      status: "400",
      code: "ValidationError / SsrfBlockedError",
      cause:
        "Malformed JSON, non-HTTPS URL, embedded credentials, or blocked private IP target.",
      fix: "Use a public HTTPS endpoint, Local Agent for localhost, or the built-in Test Receiver.",
    },
    {
      status: "401",
      code: "Unauthorized / InvalidCredentials",
      cause:
        "Missing/expired JWT, revoked API key, or using an API key on a management route.",
      fix: "Use a user JWT for management routes and an hr_live_ key (or JWT) for POST /api/v1/events.",
    },
    {
      status: "403",
      code: "Forbidden / QuotaExceeded",
      cause:
        "Missing events:write scope, insufficient workspace role, or endpoint quota reached.",
      fix: "Verify key scopes and role (Developer/Admin/Owner), or remove unused endpoints.",
    },
    {
      status: "404",
      code: "NotFoundError",
      cause: "Resource ID does not exist in the active X-Workspace-Id.",
      fix: "Verify the ID and active workspace header.",
    },
    {
      status: "409",
      code: "ConflictError / PendingVerificationExists",
      cause:
        "Duplicate slug, invalid delivery transition, or pending email verification.",
      fix: "Use a fresh identifier or complete verification before retrying.",
    },
    {
      status: "413",
      code: "PayloadTooLarge",
      cause:
        "Payload exceeds the workspace maxPayloadBytes quota (default 256 KB).",
      fix: "Send compact IDs and fetch larger objects from your API.",
    },
    {
      status: "429",
      code: "RateLimitExceeded / QuotaExceeded",
      cause:
        "Rate limit window exceeded (e.g. 600 req/min) or monthly quota exhausted.",
      fix: "Honor Retry-After and apply exponential backoff.",
    },
    {
      status: "503",
      code: "NotReady",
      cause:
        "Database or worker readiness check failed on GET /api/v1/health/ready.",
      fix: "Retry shortly or verify service health.",
    },
  ];

  const activeCode =
    codeTab === "curl"
      ? curlSnippet
      : codeTab === "js"
        ? jsFetchSnippet
        : codeTab === "node"
          ? nodeSdkSnippet
          : verifySdkSnippet;
  const activeCopyLabel =
    codeTab === "curl"
      ? "Copy cURL"
      : codeTab === "js"
        ? "Copy JS"
        : codeTab === "node"
          ? "Copy Node SDK"
          : "Copy Verify";

  const tabs: Array<{
    id: "quickstart" | "code" | "reference";
    label: string;
  }> = [
    { id: "quickstart", label: "Quickstart" },
    { id: "code", label: "Code & Signatures" },
    { id: "reference", label: "API & Errors" },
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="API Docs"
        description="Send events to /api/v1/events, verify signed outbound webhooks, and browse REST endpoints."
      />

      {/* Underline Tab Bar */}
      <div
        role="tablist"
        aria-label="Documentation sections"
        className="flex items-center gap-6 border-b border-[#E4E4E7] dark:border-[#27272A]"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`pb-2.5 text-sm font-medium border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? "border-[#09090B] dark:border-[#FAFAFA] text-[#09090B] dark:text-[#FAFAFA]"
                  : "border-transparent text-[#71717A] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "quickstart" && (
        <div className="space-y-6">
          {/* Two-column Flow Explainer */}
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="p-4 space-y-1.5">
              <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                1. Event ingestion (your app → Zenvoket)
              </p>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Send{" "}
                <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
                  POST /api/v1/events
                </code>{" "}
                with a JSON{" "}
                <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
                  type
                </code>{" "}
                such as <code className="font-mono">order.created</code>,{" "}
                <code className="font-mono">order.updated</code>, or{" "}
                <code className="font-mono">order.deleted</code>. New events
                return <code className="font-mono">201 Created</code>;
                idempotent replays return{" "}
                <code className="font-mono">200 OK</code>.
              </p>
            </Card>
            <Card className="p-4 space-y-1.5">
              <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                2. Outbound delivery (Zenvoket → endpoints)
              </p>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Each accepted event fans out to every enabled endpoint
                subscribed to its <code className="font-mono">type</code> (or
                wildcards like <code className="font-mono">order.*</code> /{" "}
                <code className="font-mono">*</code>) as a signed{" "}
                <code className="font-mono">POST</code> with retries and DLQ
                capture.
              </p>
            </Card>
          </div>

          {/* Interactive Event Sender */}
          <Card>
            <CardHeader
              title="Send a live event"
              description="POST directly to /api/v1/events and inspect the scheduling response."
              actions={
                onNavigate ? (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onNavigate("events")}
                    >
                      Events
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onNavigate("deliveries")}
                    >
                      Deliveries
                    </Button>
                  </div>
                ) : undefined
              }
            />
            <form
              onSubmit={(e) => void handleSendQuickstartEvent(e)}
              className="p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#71717A] dark:text-[#A1A1AA]">
                  Preset:
                </span>
                {samplePresets.map((preset) => (
                  <button
                    key={preset.type}
                    type="button"
                    onClick={() => applySamplePreset(preset)}
                    className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
                      eventType === preset.type
                        ? "border-[#09090B] dark:border-[#FAFAFA] bg-[#F4F4F5] dark:bg-[#18181B] text-[#09090B] dark:text-[#FAFAFA]"
                        : "border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]"
                    }`}
                  >
                    {preset.type}
                  </button>
                ))}
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="qs-event-type">Event type</FieldLabel>
                  <input
                    id="qs-event-type"
                    type="text"
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                    placeholder="order.created"
                    className={`${inputBaseClass} font-mono text-xs`}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="qs-idempotency">
                    Idempotency-Key (optional)
                  </FieldLabel>
                  <input
                    id="qs-idempotency"
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    placeholder="order-ord_live_1042"
                    className={`${inputBaseClass} font-mono text-xs`}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="qs-api-key">
                    API key override (session only)
                  </FieldLabel>
                  <input
                    id="qs-api-key"
                    type="password"
                    autoComplete="off"
                    value={sessionApiKey}
                    onChange={(e) => setSessionApiKey(e.target.value)}
                    placeholder="Blank = active session"
                    className={`${inputBaseClass} font-mono text-xs`}
                  />
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="qs-payload">Event data JSON</FieldLabel>
                <textarea
                  id="qs-payload"
                  rows={5}
                  value={payloadText}
                  onChange={(e) => setPayloadText(e.target.value)}
                  className={`${inputBaseClass} font-mono text-xs leading-relaxed`}
                />
              </div>

              {sendError && (
                <div className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#F87171]">
                  {sendError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
                  Fans out to matching endpoints in{" "}
                  <span className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
                    {workspace.slug}
                  </span>
                  .
                </p>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={sendingEvent}
                >
                  <Play className="w-3.5 h-3.5" />
                  {sendingEvent ? "Sending..." : "Send test event"}
                </Button>
              </div>

              {sendResult && (
                <div className="pt-3 space-y-2 border-t border-[#E4E4E7] dark:border-[#27272A]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-[#09090B] dark:text-[#FAFAFA]">
                      HTTP {sendResult.status}{" "}
                      {sendResult.status === 201
                        ? "(Created)"
                        : sendResult.status === 200
                          ? "(Deduplicated)"
                          : ""}{" "}
                      · {sendResult.latencyMs} ms
                    </span>
                    <StatusText
                      status={sendResult.status < 300 ? "succeeded" : "failed"}
                    />
                  </div>
                  <JsonViewer
                    title="POST /api/v1/events response"
                    maxHeightClass="max-h-56"
                    data={sendResult.body}
                  />
                </div>
              )}
            </form>
          </Card>
        </div>
      )}

      {activeTab === "code" && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Integration snippets"
              description="Copy-ready cURL, JavaScript Fetch, Node.js SDK (@zenvoket/sdk-node), and webhook verification."
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl
                    value={codeTab}
                    onChange={setCodeTab}
                    options={[
                      { value: "curl", label: "cURL" },
                      { value: "js", label: "JS Fetch" },
                      { value: "node", label: "Node SDK" },
                      { value: "verify", label: "Verify" },
                    ]}
                  />
                  <CopyButton value={activeCode} label={activeCopyLabel} />
                </div>
              }
            />
            <div className="p-5">
              <pre className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-4 text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] overflow-x-auto leading-relaxed">
                {activeCode}
              </pre>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Canonical signature &amp; headers
              </h2>
              <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
                Sign the exact UTF-8 request body using HMAC-SHA256 and compare
                in constant time.
              </p>
            </div>
            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <code className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] overflow-x-auto">
                {canonicalMessage}
              </code>
              <CopyButton value={canonicalMessage} label="Copy" />
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
              <span>X-Zenvoket-Event-Id</span>
              <span>X-Zenvoket-Event-Type</span>
              <span>X-Zenvoket-Delivery-Id</span>
              <span>X-Zenvoket-Timestamp</span>
              <span className="sm:col-span-2">
                X-Zenvoket-Signature (t=&lt;ts&gt;,v1=&lt;hex&gt;)
              </span>
            </div>
          </Card>
        </div>
      )}

      {activeTab === "reference" && (
        <div className="space-y-6">
          {/* Concise Rules Strip */}
          <Card className="grid sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E4E7] dark:divide-[#27272A] text-xs">
            <div className="p-4">
              <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Auth rules
              </p>
              <p className="mt-1 text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                Use <code className="font-mono">hr_live_...</code> keys (or JWT)
                on <code className="font-mono">POST /api/v1/events</code>.
                Management routes require a user JWT +{" "}
                <code className="font-mono">X-Workspace-Id</code>.
              </p>
            </div>
            <div className="p-4">
              <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Cursor pagination
              </p>
              <p className="mt-1 text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                List endpoints accept{" "}
                <code className="font-mono">?limit=25</code> (max 100) and
                return <code className="font-mono">nextCursor</code> to fetch
                older pages.
              </p>
            </div>
            <div className="p-4">
              <p className="font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Retry backoff &amp; DLQ
              </p>
              <p className="mt-1 text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                5xx, 408, 429, and network errors retry with exponential backoff
                before entering the DLQ. Other 4xx responses are permanent.
              </p>
            </div>
          </Card>

          {/* Error Reference */}
          <Card className="overflow-hidden">
            <CardHeader
              title="HTTP status & error reference"
              description="Standard status codes returned by Zenvoket API routes."
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[#71717A] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">HTTP</th>
                    <th className="py-2.5 px-4 font-medium">Code</th>
                    <th className="py-2.5 px-4 font-medium">Cause</th>
                    <th className="py-2.5 px-5 font-medium">Resolution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] text-[#52525B] dark:text-[#A1A1AA]">
                  {errorReferenceRows.map((row) => (
                    <tr key={row.status}>
                      <td className="py-3 px-5 font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                        {row.status}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#09090B] dark:text-[#E4E4E7] whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="py-3 px-4">{row.cause}</td>
                      <td className="py-3 px-5 text-[#09090B] dark:text-[#FAFAFA]">
                        {row.fix}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Grouped REST Routes */}
          <Card className="overflow-hidden">
            <CardHeader
              title="REST endpoints (/api/v1)"
              description="All tenant routes enforce workspace isolation and role-based access."
            />
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {API_ROUTE_GROUPS.map((section) => (
                <div key={section.group}>
                  <div className="px-5 py-2 bg-[#FAFAFA] dark:bg-[#09090B]/60 text-[11px] font-medium uppercase tracking-wider text-[#71717A] dark:text-[#A1A1AA]">
                    {section.group}
                  </div>
                  <div className="divide-y divide-[#E4E4E7]/70 dark:divide-[#27272A]/70">
                    {section.routes.map((r) => (
                      <div
                        key={r.path}
                        className="px-5 py-2.5 grid grid-cols-1 sm:grid-cols-[110px_1fr_180px] gap-1 sm:gap-4 items-baseline text-xs"
                      >
                        <span className="font-mono font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                          {r.method}
                        </span>
                        <span className="font-mono text-[#09090B] dark:text-[#FAFAFA] break-all">
                          {r.path}
                        </span>
                        <span className="text-[#71717A] dark:text-[#A1A1AA] sm:text-right">
                          {r.note}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
