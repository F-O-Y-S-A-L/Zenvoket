import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Key,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Shield,
  Trash2,
  Webhook,
} from "lucide-react";
import { apiRequest } from "../api";
import {
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  EmptyState,
  FieldLabel,
  inputBaseClass,
  PageHeader,
  SecretRevealModal,
  SegmentedControl,
  SkeletonRows,
  StatusText,
} from "../components/UiPrimitives";
import { SettingsTabsBar } from "./CoreWorkspaceViews";
import type {
  ApiKeyItem,
  DeliveryItem,
  EndpointItem,
  RouteId,
  Workspace,
} from "../types";

export function ApiKeysView({
  workspace,
  onNavigate,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([
    "events:write",
    "events:read",
  ]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: ApiKeyItem[] }>("/api-keys");
      setKeys(res.items);
    } catch (err) {
      onNotify("error", "Failed to load API keys", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const canManage = workspace.role === "Owner" || workspace.role === "Admin";

  const toggleScope = (scope: string) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || scopes.length === 0) return;
    try {
      const res = await apiRequest<{ rawKey: string }>("/api-keys", {
        method: "POST",
        body: {
          name,
          scopes,
          expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        },
      });
      setName("");
      setRevealedKey(res.rawKey);
      onNotify(
        "success",
        "API key created",
        "Copy your raw key from the reveal dialog.",
      );
      await load();
    } catch (err) {
      onNotify("error", "Failed to create API key", (err as Error).message);
    }
  };

  const handleRotate = async (keyId: string) => {
    try {
      const res = await apiRequest<{ rawKey: string }>(
        `/api-keys/${keyId}/rotate`,
        {
          method: "POST",
        },
      );
      setRevealedKey(res.rawKey);
      onNotify(
        "success",
        "API key rotated",
        "Previous key revoked immediately.",
      );
      await load();
    } catch (err) {
      onNotify("error", "Rotation failed", (err as Error).message);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    try {
      await apiRequest(`/api-keys/${revokeTarget.id}`, { method: "DELETE" });
      setRevokeTarget(null);
      onNotify("success", "API key revoked");
      await load();
    } catch (err) {
      onNotify("error", "Revoke failed", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeader
        title="Workspace API Keys"
        description="Keys are hashed with a server-side pepper before storage. Raw keys are displayed once at creation."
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

      <SettingsTabsBar activeRoute="api-keys" onNavigate={onNavigate} />

      {canManage && (
        <Card className="p-5">
          <form onSubmit={handleCreate} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-2">
              <Key className="w-4 h-4 text-[#8B5CF6]" />
              Generate New API Key
            </h2>
            <div className="grid sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <FieldLabel htmlFor="key-name">Key Name</FieldLabel>
                <input
                  id="key-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Backend Ingestion Service"
                  className={inputBaseClass}
                />
              </div>
              <div>
                <FieldLabel htmlFor="key-exp">Expires (Days)</FieldLabel>
                <input
                  id="key-exp"
                  type="number"
                  min={1}
                  max={365}
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
            </div>

            <div>
              <FieldLabel>Scopes</FieldLabel>
              <div className="flex flex-wrap gap-2">
                {[
                  "events:write",
                  "events:read",
                  "endpoints:read",
                  "endpoints:write",
                  "*",
                ].map((sc) => {
                  const active = scopes.includes(sc);
                  return (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => toggleScope(sc)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-md border transition-colors duration-150 cursor-pointer ${
                        active
                          ? "bg-[#8B5CF6] border-[#8B5CF6] text-white"
                          : "border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]"
                      }`}
                    >
                      {sc}
                    </button>
                  );
                })}
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={scopes.length === 0}
            >
              Create API Key
            </Button>
          </form>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Issued Keys"
          description={`${keys.length} workspace key(s)`}
        />
        {loading ? (
          <SkeletonRows rows={3} cols={6} />
        ) : keys.length === 0 ? (
          <EmptyState
            icon={Key}
            title="No API keys created"
            description="Create a scoped API key to ingest events via POST /api/v1/events."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Name</th>
                  <th className="py-2.5 px-4 font-medium">Prefix</th>
                  <th className="py-2.5 px-4 font-medium">Scopes</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-4 font-medium">Expires</th>
                  <th className="py-2.5 px-4 font-medium">Last Used</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {keys.map((k) => (
                  <tr
                    key={k.id}
                    className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50"
                  >
                    <td className="py-3 px-5 font-medium text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                      {k.name}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#D4D4D8] whitespace-nowrap">
                      {k.keyPrefix}...
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A]">
                      {k.scopes.join(" · ")}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {new Date(k.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {k.expiresAt
                        ? new Date(k.expiresAt).toLocaleDateString()
                        : "Never"}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {k.lastUsedAt
                        ? new Date(k.lastUsedAt).toLocaleString()
                        : "Never"}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText
                        status={k.revokedAt ? "revoked" : "enabled"}
                      />
                    </td>
                    <td className="py-3 px-5 text-right space-x-3 whitespace-nowrap">
                      {canManage && !k.revokedAt && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleRotate(k.id)}
                            className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                          >
                            Rotate
                          </button>
                          <button
                            type="button"
                            onClick={() => setRevokeTarget(k)}
                            className="text-xs font-medium text-[#DC2626] dark:text-[#EF4444] hover:underline cursor-pointer"
                          >
                            Revoke
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SecretRevealModal
        open={Boolean(revealedKey)}
        title="Save your API key"
        subtitle="Use this key in the Authorization: Bearer or X-API-Key header when calling POST /api/v1/events."
        secretValue={revealedKey || ""}
        onClose={() => setRevealedKey(null)}
      />

      <ConfirmModal
        open={Boolean(revokeTarget)}
        title="Revoke API key?"
        description={`Any service using "${revokeTarget?.name}" (${revokeTarget?.keyPrefix}...) will immediately receive 401 Unauthorized.`}
        confirmLabel="Revoke Key"
        danger
        onConfirm={() => void handleRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}

export function EndpointsListView({
  workspace,
  onNavigate,
  onSelectEndpoint,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate: (route: RouteId) => void;
  onSelectEndpoint: (
    id: string,
    subView?: "endpoint-detail" | "endpoint-history",
  ) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "enabled" | "disabled"
  >("all");
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<EndpointItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: EndpointItem[] }>("/endpoints");
      setEndpoints(res.items);
    } catch (err) {
      onNotify("error", "Failed to load endpoints", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const filtered = useMemo(() => {
    return endpoints.filter((ep) => {
      if (statusFilter !== "all" && ep.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        ep.url.toLowerCase().includes(q) ||
        ep.description.toLowerCase().includes(q) ||
        ep.subscribedEventTypes.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [endpoints, search, statusFilter]);

  const handleToggle = async (ep: EndpointItem) => {
    const nextStatus = ep.status === "enabled" ? "disabled" : "enabled";
    try {
      await apiRequest(`/endpoints/${ep.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      onNotify("success", `Endpoint ${nextStatus}`);
      await load();
    } catch (err) {
      onNotify("error", "Failed to update endpoint", (err as Error).message);
    }
  };

  const handleTest = async (ep: EndpointItem) => {
    try {
      const res = await apiRequest<{ event: { id: string } }>(
        `/endpoints/${ep.id}/test`,
        {
          method: "POST",
        },
      );
      onNotify(
        "success",
        "Test event queued",
        `Event ${res.event.id} dispatched`,
      );
    } catch (err) {
      onNotify("error", "Test failed", (err as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/endpoints/${deleteTarget.id}`, { method: "DELETE" });
      setDeleteTarget(null);
      onNotify("success", "Endpoint deleted");
      await load();
    } catch (err) {
      onNotify("error", "Delete failed", (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhook Endpoints"
        description="Destinations protected by DNS-pinned SSRF filtering and AES-256-GCM encrypted signing secrets"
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
              onClick={() => onNavigate("endpoint-create")}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Endpoint
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by URL, description, or event type..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <SegmentedControl
          value={statusFilter}
          onChange={(value) => {
            if (
              value === "enabled" ||
              value === "disabled" ||
              value === "all"
            ) {
              setStatusFilter(value);
            }
          }}
          options={[
            { value: "all", label: `All (${endpoints.length})` },
            { value: "enabled", label: "Enabled" },
            { value: "disabled", label: "Disabled" },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={4} cols={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Webhook}
            title={
              endpoints.length === 0
                ? "No webhook endpoints configured"
                : "No endpoints match filters"
            }
            description={
              endpoints.length === 0
                ? "Register an HTTPS endpoint or spin up a built-in controlled test receiver in one click."
                : "Try adjusting your search query or status filter."
            }
            actionLabel={
              endpoints.length === 0 ? "Create First Endpoint" : undefined
            }
            onAction={
              endpoints.length === 0
                ? () => onNavigate("endpoint-create")
                : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Destination</th>
                  <th className="py-2.5 px-4 font-medium">Subscribed Events</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Last Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-5 font-medium text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filtered.map((ep) => (
                  <tr
                    key={ep.id}
                    className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50 transition-colors"
                  >
                    <td className="py-3.5 px-5 max-w-xs">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectEndpoint(ep.id, "endpoint-detail")
                        }
                        className="text-xs font-mono font-semibold text-[#8B5CF6] hover:underline truncate block max-w-full text-left cursor-pointer"
                      >
                        {ep.url}
                      </button>
                      <p className="text-xs text-[#71717A] mt-0.5 truncate">
                        {ep.description || "No description"}
                        {ep.isBuiltInTestReceiver ? " · Test Receiver" : ""}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[200px] truncate">
                      {ep.subscribedEventTypes.join(", ")}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-col gap-1">
                        <StatusText status={ep.status} />
                        {ep.circuitBreaker.state !== "closed" && (
                          <StatusText status={ep.circuitBreaker.state} />
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[11px] text-[#71717A] whitespace-nowrap">
                      <div>
                        Ok:{" "}
                        {ep.lastSuccessfulDeliveryAt
                          ? new Date(
                              ep.lastSuccessfulDeliveryAt,
                            ).toLocaleString()
                          : "—"}
                      </div>
                      <div>
                        Err:{" "}
                        {ep.lastFailedDeliveryAt
                          ? new Date(ep.lastFailedDeliveryAt).toLocaleString()
                          : "—"}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {new Date(ep.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2 text-xs">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleTest(ep)}
                        >
                          <Send className="w-3 h-3" />
                          Test
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onSelectEndpoint(ep.id, "endpoint-history")
                          }
                        >
                          History
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleToggle(ep)}
                        >
                          {ep.status === "enabled" ? "Disable" : "Enable"}
                        </Button>
                        {(workspace.role === "Owner" ||
                          workspace.role === "Admin") && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(ep)}
                            className="text-xs font-medium text-[#DC2626] dark:text-[#EF4444] hover:underline px-1.5 cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete webhook endpoint?"
        description={`Stop delivering future events to ${deleteTarget?.url}? Historical attempts remain in audit records.`}
        confirmLabel="Delete Endpoint"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

export function CreateEndpointView({
  onBack,
  onCreated,
  onNotify,
}: {
  onBack: () => void;
  onCreated: (endpointId: string) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [useBuiltInReceiver, setUseBuiltInReceiver] = useState(true);
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [eventTypesText, setEventTypesText] = useState(
    "order.created, payment.succeeded",
  );
  const [rateLimit, setRateLimit] = useState("120");
  const [timeoutMs, setTimeoutMs] = useState("5000");
  const [maxConcurrency, setMaxConcurrency] = useState("5");
  const [metadataText, setMetadataText] = useState(
    '{"environment": "production"}',
  );
  const [revealedSecret, setRevealedSecret] = useState<{
    secret: string;
    endpointId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let metadata: Record<string, unknown> = {};
    try {
      metadata = metadataText.trim() ? JSON.parse(metadataText) : {};
    } catch {
      setError("Metadata must be valid JSON");
      return;
    }

    const subscribedEventTypes = eventTypesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (subscribedEventTypes.length === 0) {
      setError("Specify at least one event type or *");
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        endpoint: EndpointItem;
        signingSecret: string;
      }>("/endpoints", {
        method: "POST",
        body: {
          url: useBuiltInReceiver ? undefined : url,
          description,
          subscribedEventTypes,
          metadata,
          rateLimitPerMinute: Number(rateLimit),
          timeoutMs: Number(timeoutMs),
          maxConcurrency: Number(maxConcurrency),
          isBuiltInTestReceiver: useBuiltInReceiver,
        },
      });
      onNotify(
        "success",
        "Endpoint created",
        "Signing secret encrypted at rest via AES-256-GCM.",
      );
      setRevealedSecret({
        secret: res.signingSecret,
        endpointId: res.endpoint.id,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Endpoints
      </button>

      <PageHeader
        title="Create Webhook Endpoint"
        description="External URLs require HTTPS and pass DNS-pinned SSRF validation, or launch a built-in controlled receiver."
      />

      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          <SegmentedControl
            size="md"
            value={useBuiltInReceiver ? "builtin" : "external"}
            onChange={(v) => setUseBuiltInReceiver(v === "builtin")}
            options={[
              { value: "builtin", label: "Built-in Controlled Test Receiver" },
              { value: "external", label: "External HTTPS URL" },
            ]}
          />

          {!useBuiltInReceiver ? (
            <div>
              <FieldLabel htmlFor="ep-url">Destination URL (HTTPS)</FieldLabel>
              <input
                id="ep-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://webhooks.example.com/zenvoket"
                className={`${inputBaseClass} font-mono`}
              />
              <p className="mt-1.5 text-xs text-[#71717A] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                Loopback, private CIDRs, cloud metadata (169.254.169.254),
                redirects, and restricted ports are blocked.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-4 py-3 text-xs text-[#52525B] dark:text-[#D4D4D8] leading-relaxed">
              Creates an isolated controlled HTTP receiver inside this workspace
              so you can verify HMAC-SHA256 signatures, simulate 429/500
              retries, and inspect captured payloads immediately.
            </div>
          )}

          <div>
            <FieldLabel htmlFor="ep-desc">Description</FieldLabel>
            <input
              id="ep-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Primary order fulfillment webhook consumer"
              className={inputBaseClass}
            />
          </div>

          <div>
            <FieldLabel htmlFor="ep-types">
              Subscribed Event Types (comma-separated, supports * or prefix.*)
            </FieldLabel>
            <input
              id="ep-types"
              type="text"
              required
              value={eventTypesText}
              onChange={(e) => setEventTypesText(e.target.value)}
              className={`${inputBaseClass} font-mono`}
            />
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {[
                "*",
                "order.*",
                "order.created",
                "payment.succeeded",
                "invoice.paid",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setEventTypesText((prev) =>
                      prev ? `${prev}, ${preset}` : preset,
                    )
                  }
                  className="px-2.5 py-1 rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] font-mono text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <FieldLabel htmlFor="ep-rl">Rate Limit (/min)</FieldLabel>
              <input
                id="ep-rl"
                type="number"
                min={1}
                max={10000}
                value={rateLimit}
                onChange={(e) => setRateLimit(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ep-timeout">Timeout (ms)</FieldLabel>
              <input
                id="ep-timeout"
                type="number"
                min={500}
                max={30000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ep-conc">Max Concurrency</FieldLabel>
              <input
                id="ep-conc"
                type="number"
                min={1}
                max={50}
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="ep-meta">Metadata (JSON)</FieldLabel>
            <textarea
              id="ep-meta"
              rows={3}
              value={metadataText}
              onChange={(e) => setMetadataText(e.target.value)}
              className={`${inputBaseClass} font-mono text-xs`}
            />
          </div>

          {error && (
            <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#DC2626] dark:text-[#EF4444]">
              {error}
            </div>
          )}

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Creating..." : "Create Endpoint"}
            </Button>
            <Button type="button" variant="ghost" onClick={onBack}>
              Cancel
            </Button>
          </div>
        </form>
      </Card>

      <SecretRevealModal
        open={Boolean(revealedSecret)}
        title="Endpoint Signing Secret"
        subtitle="Use this whsec_ secret with @zenvoket/sdk-node to verify X-zenvoket-Signature headers."
        secretValue={revealedSecret?.secret || ""}
        onClose={() => {
          const id = revealedSecret?.endpointId;
          setRevealedSecret(null);
          if (id) onCreated(id);
        }}
      />
    </div>
  );
}

export function EndpointDetailAndHistoryView({
  endpointId,
  mode,
  workspace,
  onBack,
  onSwitchMode,
  onSelectDelivery,
  onNotify,
}: {
  endpointId: string;
  mode: "endpoint-detail" | "endpoint-history";
  workspace: Workspace;
  onBack: () => void;
  onSwitchMode: (mode: "endpoint-detail" | "endpoint-history") => void;
  onSelectDelivery: (deliveryId: string) => void;
  onNotify: (
    kind: "success" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [endpoint, setEndpoint] = useState<EndpointItem | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [description, setDescription] = useState("");
  const [eventTypesText, setEventTypesText] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("5000");
  const [rateLimit, setRateLimit] = useState("120");
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        endpoint: EndpointItem;
        deliveries: DeliveryItem[];
      }>(`/endpoints/${endpointId}`);
      setEndpoint(res.endpoint);
      setDeliveries(res.deliveries);
      setDescription(res.endpoint.description);
      setEventTypesText(res.endpoint.subscribedEventTypes.join(", "));
      setTimeoutMs(String(res.endpoint.timeoutMs));
      setRateLimit(String(res.endpoint.rateLimitPerMinute));
    } catch (err) {
      setEndpoint(null);
      onNotify("error", "Failed to load endpoint", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [endpointId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const subscribedEventTypes = eventTypesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (subscribedEventTypes.length === 0) {
        onNotify(
          "error",
          "Validation failed",
          "Specify at least one event type or *",
        );
        return;
      }
      await apiRequest(`/endpoints/${endpointId}`, {
        method: "PATCH",
        body: {
          description,
          subscribedEventTypes,
          timeoutMs: Number(timeoutMs),
          rateLimitPerMinute: Number(rateLimit),
        },
      });
      onNotify("success", "Endpoint updated");
      await load();
    } catch (err) {
      onNotify("error", "Update failed", (err as Error).message);
    }
  };

  const handleToggle = async () => {
    if (!endpoint) return;
    const nextStatus = endpoint.status === "enabled" ? "disabled" : "enabled";
    try {
      await apiRequest(`/endpoints/${endpointId}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      onNotify("success", `Endpoint ${nextStatus}`);
      await load();
    } catch (err) {
      onNotify("error", "Failed to update status", (err as Error).message);
    }
  };

  const handleRotateSecret = async () => {
    try {
      const res = await apiRequest<{ signingSecret: string }>(
        `/endpoints/${endpointId}/rotate-secret`,
        {
          method: "POST",
        },
      );
      setRotatedSecret(res.signingSecret);
      onNotify(
        "success",
        "Signing secret rotated",
        "Previous secret remains valid in grace window.",
      );
      await load();
    } catch (err) {
      onNotify("error", "Rotation failed", (err as Error).message);
    }
  };

  const handleTest = async () => {
    try {
      const res = await apiRequest<{ event: { id: string } }>(
        `/endpoints/${endpointId}/test`,
        {
          method: "POST",
        },
      );
      onNotify("success", "Test event dispatched", `Event ${res.event.id}`);
      setTimeout(() => void load(), 400);
    } catch (err) {
      onNotify("error", "Test failed", (err as Error).message);
    }
  };

  const handleDelete = async () => {
    try {
      await apiRequest(`/endpoints/${endpointId}`, { method: "DELETE" });
      setDeleteOpen(false);
      onNotify("success", "Endpoint deleted");
      onBack();
    } catch (err) {
      onNotify("error", "Delete failed", (err as Error).message);
    }
  };

  if (loading) {
    return (
      <Card>
        <SkeletonRows rows={5} cols={4} />
      </Card>
    );
  }

  if (!endpoint) {
    return (
      <div className="space-y-4 max-w-3xl">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Endpoints
        </button>
        <Card>
          <EmptyState
            icon={Webhook}
            title="Endpoint unavailable"
            description="This endpoint could not be loaded or may have been deleted."
            actionLabel="Retry"
            onAction={() => void load()}
          />
        </Card>
      </div>
    );
  }

  const succeededCount = deliveries.filter(
    (d) => d.status === "succeeded",
  ).length;
  const failedCount = deliveries.filter(
    (d) => d.status === "failed" || d.status === "dlq",
  ).length;

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Endpoints
        </button>
        <SegmentedControl
          value={mode}
          onChange={onSwitchMode}
          options={[
            { value: "endpoint-detail", label: "Configuration" },
            {
              value: "endpoint-history",
              label: `Delivery History (${deliveries.length})`,
            },
          ]}
        />
      </div>

      <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-base font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA] break-all">
              {endpoint.url}
            </h1>
            <StatusText status={endpoint.status} />
          </div>
          <p className="text-xs text-[#71717A] mt-1 font-mono">
            {endpoint.id} · Key {endpoint.secretReference.keyVersion} · Circuit{" "}
            {endpoint.circuitBreaker.state}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleTest()}
          >
            <Send className="w-3.5 h-3.5" />
            Send Test
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleToggle()}
          >
            {endpoint.status === "enabled" ? "Disable" : "Enable"}
          </Button>
          {(workspace.role === "Owner" || workspace.role === "Admin") && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleRotateSecret()}
              >
                <RotateCw className="w-3.5 h-3.5" />
                Rotate Secret
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            </>
          )}
        </div>
      </Card>

      {/* Endpoint Delivery Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          {
            label: "Recent Deliveries",
            value: deliveries.length.toLocaleString(),
          },
          { label: "Succeeded", value: succeededCount.toLocaleString() },
          { label: "Failed / DLQ", value: failedCount.toLocaleString() },
          {
            label: "Last Success",
            value: endpoint.lastSuccessfulDeliveryAt
              ? new Date(endpoint.lastSuccessfulDeliveryAt).toLocaleTimeString()
              : "Never",
          },
        ].map((stat) => (
          <Card key={stat.label} className="p-4">
            <p className="text-xs text-[#71717A]">{stat.label}</p>
            <p className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
              {stat.value}
            </p>
          </Card>
        ))}
      </div>

      {mode === "endpoint-detail" ? (
        <Card className="p-6">
          <form onSubmit={handleSave} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Endpoint Configuration
            </h2>
            <div>
              <FieldLabel htmlFor="ed-desc">Description</FieldLabel>
              <input
                id="ed-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className={inputBaseClass}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ed-types">Subscribed Event Types</FieldLabel>
              <input
                id="ed-types"
                type="text"
                value={eventTypesText}
                onChange={(e) => setEventTypesText(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="ed-timeout">Timeout (ms)</FieldLabel>
                <input
                  id="ed-timeout"
                  type="number"
                  value={timeoutMs}
                  onChange={(e) => setTimeoutMs(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <FieldLabel htmlFor="ed-rl">Rate Limit (/min)</FieldLabel>
                <input
                  id="ed-rl"
                  type="number"
                  value={rateLimit}
                  onChange={(e) => setRateLimit(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
            </div>
            <div className="text-xs text-[#71717A] font-mono pt-1">
              Last success: {endpoint.lastSuccessfulDeliveryAt || "Never"} ·
              Last failure: {endpoint.lastFailedDeliveryAt || "Never"}
            </div>
            <Button type="submit" variant="primary">
              Save Changes
            </Button>
          </form>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {deliveries.length === 0 ? (
            <EmptyState
              icon={Webhook}
              title="No deliveries to this endpoint yet"
              description="Click Send Test above or ingest a matching event."
            />
          ) : (
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
              {deliveries.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelectDelivery(d.id)}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#F4F4F5]/70 dark:hover:bg-[#1C1C22]/60 flex items-center justify-between gap-4 transition-colors cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-mono font-medium text-[#09090B] dark:text-[#FAFAFA]">
                      {d.eventType}
                    </p>
                    <p className="text-xs font-mono text-[#71717A] mt-0.5">
                      {d.id} · Attempts {d.attemptCount}/{d.maxAttempts} · HTTP{" "}
                      {d.lastHttpStatus || "—"}
                    </p>
                  </div>
                  <StatusText status={d.status} />
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      <SecretRevealModal
        open={Boolean(rotatedSecret)}
        title="New Signing Secret Generated"
        subtitle="Both the new secret (v1) and your previous secret (v1_prev) are signed during rotation."
        secretValue={rotatedSecret || ""}
        onClose={() => setRotatedSecret(null)}
      />

      <ConfirmModal
        open={deleteOpen}
        title="Delete webhook endpoint?"
        description={`Stop delivering future events to ${endpoint.url}? Historical attempts remain in audit records.`}
        confirmLabel="Delete Endpoint"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
