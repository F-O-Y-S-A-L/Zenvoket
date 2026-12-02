import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  FileText,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { apiRequest } from "../api";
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
} from "../components/UiPrimitives";
import type {
  AnalyticsData,
  AuditLogItem,
  EndpointItem,
  TestReceiverCapture,
  Workspace,
} from "../types";

export function AnalyticsView({ workspace }: { workspace: Workspace }) {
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
  const failureRatePercent =
    ov && ov.totalDeliveries > 0
      ? Number(Math.max(0, 100 - ov.successRatePercent).toFixed(1))
      : 0;

  return (
    <div className="space-y-6">
      {loadError && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
          <span>Unable to load analytics metrics: {loadError}</span>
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
        title="Analytics & Telemetry"
        description="Real-time metrics computed directly from MongoDB transactional delivery and attempt records"
        actions={
          <>
            <SegmentedControl
              value={range}
              onChange={(value) => {
                if (value === "24h" || value === "7d" || value === "30d") {
                  setRange(value);
                }
              }}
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
          </>
        }
      />

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        {[
          {
            label: "Total Events",
            val: ov?.totalEvents ?? 0,
            tone: "text-[#09090B] dark:text-[#FAFAFA]",
          },
          {
            label: "Total Deliveries",
            val: ov?.totalDeliveries ?? 0,
            tone: "text-[#09090B] dark:text-[#FAFAFA]",
          },
          {
            label: "Success Rate",
            val: `${ov?.successRatePercent ?? 100}%`,
            tone: "text-[#10B981]",
          },
          {
            label: "Failure Rate",
            val: `${failureRatePercent}%`,
            tone:
              failureRatePercent > 0
                ? "text-[#EF4444]"
                : "text-[#09090B] dark:text-[#FAFAFA]",
          },
          {
            label: "Avg Latency",
            val: `${ov?.avgLatencyMs ?? 0} ms`,
            tone: "text-[#09090B] dark:text-[#FAFAFA]",
          },
          {
            label: "P95 Latency",
            val: `${ov?.p95LatencyMs ?? 0} ms`,
            tone: "text-[#09090B] dark:text-[#FAFAFA]",
          },
        ].map((card) => (
          <Card key={card.label} className="p-4">
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              {card.label}
            </p>
            <p
              className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${card.tone}`}
            >
              {loading ? "—" : card.val}
            </p>
          </Card>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Ingested Event Volume
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Window total:{" "}
              <span className="font-mono">{ov?.totalEvents ?? 0}</span> events
            </p>
          </div>
          <EventVolumeChart series={data?.series || []} />
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Delivery Outcomes & Retries
            </h2>
            <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] mt-0.5">
              Success rate:{" "}
              <span className="font-mono">
                {ov?.successRatePercent ?? 100}%
              </span>{" "}
              · Total retries:{" "}
              <span className="font-mono">{ov?.retryCount ?? 0}</span>
            </p>
          </div>
          <ThroughputChart series={data?.series || []} />
        </Card>
      </div>

      {/* Endpoint Performance Matrix */}
      <Card className="overflow-hidden">
        <CardHeader
          title="Endpoint Performance Matrix"
          description="Delivery health, circuit breaker state, and mean response latency per endpoint"
        />
        {loading ? (
          <SkeletonRows rows={4} cols={7} />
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
                  <th className="py-2.5 px-4 font-medium text-right">
                    Deliveries
                  </th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Succeeded
                  </th>
                  <th className="py-2.5 px-4 font-medium text-right">Failed</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Success Rate
                  </th>
                  <th className="py-2.5 px-5 font-medium text-right">
                    Avg Latency
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {data?.endpointHealth.map((ep) => (
                  <tr
                    key={ep.endpointId}
                    className="hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs text-[#09090B] dark:text-[#FAFAFA] max-w-sm truncate">
                      {ep.url}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={ep.circuitState} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
                      {ep.total}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#10B981]">
                      {ep.succeeded}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#EF4444]">
                      {ep.failed}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-[#09090B] dark:text-[#FAFAFA]">
                      {ep.successRatePercent}%
                    </td>
                    <td className="py-3 px-5 font-mono text-xs tabular-nums text-right text-[#52525B] dark:text-[#A1A1AA]">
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

export function AuditLogsView({ workspace }: { workspace: Workspace }) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState("");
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
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between gap-3">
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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load(nextCursor)}
          >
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
      onNotify("success", "Test receiver endpoint created");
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
        "Test receiver response policy updated",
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
      onNotify(
        "success",
        "Test webhook emitted",
        "Inspecting capture shortly...",
      );
      setTimeout(() => void load(), 450);
    } catch (err) {
      onNotify("error", "Failed to send test", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Controlled Test Receiver"
        description="Inspect signed deliveries, verify HMAC-SHA256 headers, and simulate 429/500 failure retries safely"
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
              onClick={() => void handleQuickCreate()}
            >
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
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSendTest()}
                >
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
                  <FieldLabel htmlFor="sim-status">
                    Simulated HTTP Status
                  </FieldLabel>
                  <select
                    id="sim-status"
                    value={simStatus}
                    onChange={(e) => setSimStatus(e.target.value)}
                    className={`${inputBaseClass} font-mono text-xs`}
                  >
                    <option value="200">200 OK (Succeed)</option>
                    <option value="429">429 Too Many Requests (Retry)</option>
                    <option value="500">
                      500 Internal Server Error (Retry → DLQ)
                    </option>
                    <option value="503">503 Service Unavailable (Retry)</option>
                    <option value="400">400 Bad Request (Immediate DLQ)</option>
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="sim-delay">
                    Artificial Delay (ms)
                  </FieldLabel>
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

export function ApiDocumentationView({ workspace }: { workspace: Workspace }) {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3000";

  const curlSnippet = `curl -X POST ${origin}/api/v1/events \\
  -H "Authorization: Bearer hr_live_YOUR_API_KEY" \\
  -H "Idempotency-Key: order-created-ord_123" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "order.created",
    "data": { "orderId": "ord_123", "amount": 1500, "currency": "BDT" },
    "metadata": { "workspaceSlug": "${workspace.slug}" }
  }'`;

  const sdkSnippet = `import { constructEvent, WebhookVerificationError } from '@hookrelay/sdk-node';

export function webhookHandler(req, res) {
  try {
    const event = constructEvent({
      rawBody: req.rawBody, // exact UTF-8 payload string
      headers: req.headers,
      secrets: [process.env.WEBHOOK_SECRET!, process.env.WEBHOOK_PREVIOUS_SECRET!].filter(Boolean),
      toleranceSeconds: 300,
    });
    // Process idempotently using event.id
    res.status(200).json({ ok: true, id: event.id });
  } catch (err) {
    if (err instanceof WebhookVerificationError) {
      return res.status(400).json({ error: err.message });
    }
    throw err;
  }
}`;

  const canonicalMessage = `\${timestamp}.\${eventId}.\${eventType}.\${rawJsonBody}`;

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="API & SDK Documentation"
        description="Versioned REST API v1, canonical HMAC-SHA256 verification, and @hookrelay/sdk-node"
      />

      <Card>
        <CardHeader
          title="1. Ingest Event with API Key & Idempotency"
          description="Send events atomically with Idempotency-Key deduplication"
          actions={<CopyButton value={curlSnippet} label="Copy cURL" />}
        />
        <div className="p-5">
          <pre className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-4 text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] overflow-x-auto leading-relaxed">
            {curlSnippet}
          </pre>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="2. Canonical Webhook Signature Format (HMAC-SHA256)"
          description="Verify signed deliveries using @hookrelay/sdk-node with dual-secret rotation grace window"
          actions={<CopyButton value={sdkSnippet} label="Copy TypeScript" />}
        />
        <div className="p-5 space-y-4">
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
            Every outbound POST includes{" "}
            <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
              X-HookRelay-Event-Id
            </code>
            ,{" "}
            <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
              X-HookRelay-Event-Type
            </code>
            ,{" "}
            <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
              X-HookRelay-Timestamp
            </code>
            , and{" "}
            <code className="font-mono text-[#09090B] dark:text-[#FAFAFA]">
              X-HookRelay-Signature
            </code>{" "}
            (<code className="font-mono">t=&lt;ts&gt;,v1=&lt;hex&gt;</code>).
            The canonical signed message is:
          </p>
          <pre className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-3 text-xs font-mono text-[#8B5CF6]">
            {canonicalMessage}
          </pre>
          <pre className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-4 text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] overflow-x-auto leading-relaxed">
            {sdkSnippet}
          </pre>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="3. Core REST API Endpoints (/api/v1)"
          description="All tenant routes enforce workspace isolation and role-based access control"
          actions={<ShieldCheck className="w-4 h-4 text-[#10B981]" />}
        />
        <div className="p-5 grid sm:grid-cols-2 gap-2.5 text-xs font-mono text-[#52525B] dark:text-[#A1A1AA]">
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /api/v1/auth/register
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /api/v1/auth/login
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /api/v1/auth/refresh
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /api/v1/auth/logout
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /api/v1/auth/account/deletion-preflight
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            DELETE /api/v1/auth/account
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /api/v1/workspaces
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /api/v1/api-keys
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /api/v1/endpoints
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST /api/v1/endpoints/:id/rotate-secret
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            POST/GET /api/v1/events
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /api/v1/deliveries/:id/attempts
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET/POST /api/v1/dlq &amp; /dlq/bulk-replay
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /api/v1/analytics/overview
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /api/v1/audit-logs
          </div>
          <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            GET /api/v1/health/ready
          </div>
        </div>
      </Card>
    </div>
  );
}
