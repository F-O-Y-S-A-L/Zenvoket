import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Globe,
  Key,
  Laptop,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Shield,
  Terminal,
  Trash2,
  Webhook,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest, apiUrl } from '../api';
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
  Modal,
  PageHeader,
  SecretRevealModal,
  SegmentedControl,
  SkeletonRows,
  StatusText,
  truncateId,
} from '../components/UiPrimitives';
import type {
  ApiKeyItem,
  DeliveryItem,
  EndpointDeliveryMode,
  EndpointItem,
  EndpointTestConnectionResult,
  RouteId,
  Workspace,
} from '../types';

function deliveryModeLabel(ep: EndpointItem): string {
  const mode: EndpointDeliveryMode =
    ep.deliveryMode || (ep.isBuiltInTestReceiver ? 'test_receiver' : 'production');
  if (mode === 'test_receiver') return 'Test Receiver';
  if (mode === 'local_agent') return 'Local Agent';
  if (mode === 'local_tunnel') return 'HTTPS Tunnel';
  return 'Production HTTPS';
}

export function ApiKeysView({
  workspace,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['events:write', 'events:read']);
  const [expiresInDays, setExpiresInDays] = useState('90');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [rotateTarget, setRotateTarget] = useState<ApiKeyItem | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: ApiKeyItem[] }>('/api-keys');
      setKeys(res.items);
    } catch (err) {
      onNotify('error', 'Failed to load API keys', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const canManage = workspace.role === 'Owner' || workspace.role === 'Admin';
  const hasIngestScope = scopes.includes('events:write') || scopes.includes('*');

  const toggleScope = (scope: string) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || scopes.length === 0) return;
    setCreating(true);
    try {
      const res = await apiRequest<{ rawKey: string }>('/api-keys', {
        method: 'POST',
        body: {
          name: name.trim(),
          scopes,
          expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        },
      });
      setName('');
      setCreateOpen(false);
      setRevealedKey(res.rawKey);
      onNotify('success', 'API key created', 'Copy your key now — it will only be shown once.');
      await load();
    } catch (err) {
      onNotify('error', 'Failed to create API key', (err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async (keyId: string) => {
    try {
      const res = await apiRequest<{ rawKey: string }>(`/api-keys/${keyId}/rotate`, {
        method: 'POST',
      });
      setRotateTarget(null);
      setRevealedKey(res.rawKey);
      onNotify('success', 'API key rotated', 'Previous key revoked immediately.');
      await load();
    } catch (err) {
      onNotify('error', 'Rotation failed', (err as Error).message);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    try {
      await apiRequest(`/api-keys/${revokeTarget.id}`, { method: 'DELETE' });
      setRevokeTarget(null);
      onNotify('success', 'API key revoked');
      await load();
    } catch (err) {
      onNotify('error', 'Revoke failed', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <PageHeader
        title="API keys"
        description="Authenticate backend services sending events to POST /api/v1/events. Raw keys are displayed once."
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh API keys"
              onClick={() => void load()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            {canManage && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="w-3.5 h-3.5" />
                Create API key
              </Button>
            )}
          </>
        }
      />

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={3} cols={6} />
        ) : keys.length === 0 ? (
          <EmptyState
            icon={Key}
            title="No API keys yet"
            description="Create a scoped API key to authenticate requests to POST /api/v1/events."
            actionLabel={canManage ? 'Create API key' : undefined}
            onAction={canManage ? () => setCreateOpen(true) : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Name</th>
                  <th className="py-2.5 px-4 font-medium">Prefix</th>
                  <th className="py-2.5 px-4 font-medium">Scopes</th>
                  <th className="py-2.5 px-4 font-medium">Last used</th>
                  <th className="py-2.5 px-4 font-medium">Expires</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right w-12">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {keys.map((k) => {
                  const menuItems: ActionMenuItem[] =
                    canManage && !k.revokedAt
                      ? [
                          { label: 'Rotate key', onClick: () => setRotateTarget(k) },
                          { label: 'Revoke key', danger: true, onClick: () => setRevokeTarget(k) },
                        ]
                      : [];
                  return (
                    <tr key={k.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B]">
                      <td className="py-3 px-5 font-medium text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                        {k.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap">
                        {k.keyPrefix}…
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#71717A]">
                        {k.scopes.join(', ')}
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap"
                        title={formatFullTimestamp(k.lastUsedAt)}
                      >
                        {formatRelativeTime(k.lastUsedAt)}
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap"
                        title={k.expiresAt ? formatFullTimestamp(k.expiresAt) : 'Never expires'}
                      >
                        {k.expiresAt ? new Date(k.expiresAt).toLocaleDateString() : 'Never'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={k.revokedAt ? 'revoked' : 'enabled'} />
                      </td>
                      <td className="py-3 px-5 text-right">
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

      <Modal
        open={createOpen}
        title="Create API key"
        description="Keys are hashed before storage and shown once upon creation."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <FieldLabel htmlFor="key-name">Name</FieldLabel>
              <input
                id="key-name"
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Production backend"
                className={inputBaseClass}
              />
            </div>
            <div>
              <FieldLabel htmlFor="key-exp">Expires (days)</FieldLabel>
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
              {['events:write', 'events:read', 'endpoints:read', 'endpoints:write', '*'].map((sc) => {
                const active = scopes.includes(sc);
                return (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => toggleScope(sc)}
                    className={`px-3 py-1.5 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#09090B] border-[#09090B] text-white dark:bg-[#FAFAFA] dark:border-[#FAFAFA] dark:text-[#09090B]'
                        : 'border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
                    }`}
                  >
                    {sc}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-[#71717A]">
              Event ingestion requires <code className="font-mono">events:write</code> or{' '}
              <code className="font-mono">*</code>.
            </p>
            {!hasIngestScope && scopes.length > 0 && (
              <p className="mt-1 text-[11px] text-[#B45309] dark:text-[#FBBF24]">
                Without <code className="font-mono">events:write</code>, this key cannot ingest events.
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={creating || scopes.length === 0}>
              {creating ? 'Creating...' : 'Create key'}
            </Button>
          </div>
        </form>
      </Modal>

      <SecretRevealModal
        open={Boolean(revealedKey)}
        title="Save your API key"
        subtitle="Pass this key in the Authorization: Bearer or X-API-Key header when calling POST /api/v1/events."
        secretValue={revealedKey || ''}
        onClose={() => setRevealedKey(null)}
      />

      <ConfirmModal
        open={Boolean(rotateTarget)}
        title="Rotate API key?"
        description={`Rotating "${rotateTarget?.name}" (${rotateTarget?.keyPrefix}…) immediately revokes the current key and issues a new token.`}
        confirmLabel="Rotate key"
        danger
        onConfirm={() => {
          if (rotateTarget) void handleRotate(rotateTarget.id);
        }}
        onCancel={() => setRotateTarget(null)}
      />

      <ConfirmModal
        open={Boolean(revokeTarget)}
        title="Revoke API key?"
        description={`Any service using "${revokeTarget?.name}" (${revokeTarget?.keyPrefix}…) will immediately fail authentication.`}
        confirmLabel="Revoke key"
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
  onSelectEndpoint: (id: string, subView?: 'endpoint-detail' | 'endpoint-history') => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<EndpointItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: EndpointItem[] }>('/endpoints');
      setEndpoints(res.items);
    } catch (err) {
      onNotify('error', 'Failed to load endpoints', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load, workspace.id]);

  const filtered = useMemo(() => {
    return endpoints.filter((ep) => {
      if (statusFilter !== 'all' && ep.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        ep.url.toLowerCase().includes(q) ||
        ep.description.toLowerCase().includes(q) ||
        deliveryModeLabel(ep).toLowerCase().includes(q) ||
        ep.subscribedEventTypes.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [endpoints, search, statusFilter]);

  const handleToggle = async (ep: EndpointItem) => {
    const nextStatus = ep.status === 'enabled' ? 'disabled' : 'enabled';
    try {
      await apiRequest(`/endpoints/${ep.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      onNotify('success', `Endpoint ${nextStatus}`);
      await load();
    } catch (err) {
      onNotify('error', 'Failed to update endpoint', (err as Error).message);
    }
  };

  const handleTest = async (ep: EndpointItem) => {
    try {
      const res = await apiRequest<{ event: { id: string } }>(`/endpoints/${ep.id}/test`, {
        method: 'POST',
      });
      onNotify('success', 'Test event queued', `Event ${truncateId(res.event.id)}`);
    } catch (err) {
      onNotify('error', 'Test failed', (err as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/endpoints/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      onNotify('success', 'Endpoint deleted');
      await load();
    } catch (err) {
      onNotify('error', 'Delete failed', (err as Error).message);
    }
  };

  const canDelete = workspace.role === 'Owner' || workspace.role === 'Admin';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Endpoints"
        description="Webhook destinations for production HTTPS, Local Agent, and built-in test receivers."
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh endpoints"
              onClick={() => void load()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => onNavigate('endpoint-create')}>
              <Plus className="w-3.5 h-3.5" />
              Add endpoint
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by URL, mode, or event type..."
            className={`${inputBaseClass} pl-9`}
          />
        </div>
        <SegmentedControl
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: `All (${endpoints.length})` },
            { value: 'enabled', label: 'Enabled' },
            { value: 'disabled', label: 'Disabled' },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={4} cols={5} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Webhook}
            title={endpoints.length === 0 ? 'No endpoints yet' : 'No matching endpoints'}
            description={
              endpoints.length === 0
                ? 'Add a production HTTPS URL, Local Agent, or built-in Test Receiver.'
                : 'Adjust your search or status filter.'
            }
            actionLabel={endpoints.length === 0 ? 'Add endpoint' : undefined}
            onAction={endpoints.length === 0 ? () => onNavigate('endpoint-create') : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Destination</th>
                  <th className="py-2.5 px-4 font-medium">Events</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Last delivery</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filtered.map((ep) => {
                  const mode = ep.deliveryMode || (ep.isBuiltInTestReceiver ? 'test_receiver' : 'production');
                  const lastIso = ep.lastSuccessfulDeliveryAt || ep.lastFailedDeliveryAt;
                  const lastIsFailure =
                    Boolean(ep.lastFailedDeliveryAt) &&
                    (!ep.lastSuccessfulDeliveryAt ||
                      Date.parse(ep.lastFailedDeliveryAt!) > Date.parse(ep.lastSuccessfulDeliveryAt));

                  const menuItems: ActionMenuItem[] = [
                    { label: 'View details', onClick: () => onSelectEndpoint(ep.id, 'endpoint-detail') },
                    { label: 'Delivery history', onClick: () => onSelectEndpoint(ep.id, 'endpoint-history') },
                    {
                      label: ep.status === 'enabled' ? 'Disable' : 'Enable',
                      onClick: () => void handleToggle(ep),
                    },
                  ];
                  if (canDelete) {
                    menuItems.push({
                      label: 'Delete',
                      danger: true,
                      onClick: () => setDeleteTarget(ep),
                    });
                  }

                  return (
                    <tr
                      key={ep.id}
                      onClick={() => onSelectEndpoint(ep.id, 'endpoint-detail')}
                      className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#18181B] cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5 max-w-sm">
                        <p className="text-xs font-mono font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                          {ep.url}
                        </p>
                        <p className="text-xs text-[#71717A] mt-0.5 truncate">
                          {deliveryModeLabel(ep)}
                          {ep.description ? ` · ${ep.description}` : ''}
                          {mode === 'local_agent' && (
                            <span
                              className={
                                ep.localAgentOnline
                                  ? ' text-[#16A34A] dark:text-[#22C55E]'
                                  : ' text-[#B45309] dark:text-[#FBBF24]'
                              }
                            >
                              {' '}· {ep.localAgentOnline ? 'Online' : 'Offline'}
                            </span>
                          )}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-[200px] truncate">
                        {ep.subscribedEventTypes.join(', ')}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-1">
                          <StatusText status={ep.status} />
                          {ep.circuitBreaker.state !== 'closed' && (
                            <StatusText status={ep.circuitBreaker.state} />
                          )}
                        </div>
                      </td>
                      <td
                        className="py-3.5 px-4 font-mono text-xs whitespace-nowrap"
                        title={formatFullTimestamp(lastIso)}
                      >
                        {lastIso ? (
                          <span
                            className={
                              lastIsFailure
                                ? 'text-[#DC2626] dark:text-[#F87171]'
                                : 'text-[#52525B] dark:text-[#A1A1AA]'
                            }
                          >
                            {formatRelativeTime(lastIso)}
                          </span>
                        ) : (
                          <span className="text-[#71717A]">Never</span>
                        )}
                      </td>
                      <td
                        className="py-3.5 px-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Button type="button" variant="secondary" size="sm" onClick={() => void handleTest(ep)}>
                            <Send className="w-3 h-3" />
                            Send test
                          </Button>
                          <ActionMenu items={menuItems} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete endpoint?"
        description={`Stop delivering events to ${deleteTarget?.url}? Historical delivery records are preserved.`}
        confirmLabel="Delete endpoint"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

type SetupTrack = 'production' | 'local_dev' | 'test_receiver';

function validateExternalHttpsClient(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'Enter your HTTPS destination URL.';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid URL starting with https://.';
  }
  if (parsed.protocol !== 'https:') {
    return 'External endpoints require HTTPS. For localhost testing, choose Local Development.';
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return `"${host}" is blocked by outbound SSRF policy. Use Local Agent or a public HTTPS tunnel.`;
  }
  return null;
}

export function CreateEndpointView({
  onBack,
  onCreated,
  onOpenTestReceiver,
  onNotify,
}: {
  onBack: () => void;
  onCreated: (endpointId: string) => void;
  onOpenTestReceiver?: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [track, setTrack] = useState<SetupTrack>('production');
  const [localMethod, setLocalMethod] = useState<'local_tunnel' | 'local_agent'>('local_agent');

  const [url, setUrl] = useState('');
  const [localTargetUrl, setLocalTargetUrl] = useState('http://localhost:4000/webhooks');
  const [description, setDescription] = useState('');
  const [eventTypesText, setEventTypesText] = useState('order.created, payment.succeeded');
  const [rateLimit, setRateLimit] = useState('120');
  const [timeoutMs, setTimeoutMs] = useState('5000');
  const [maxConcurrency, setMaxConcurrency] = useState('5');
  const [metadataText, setMetadataText] = useState('{"environment": "production"}');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<EndpointTestConnectionResult | null>(null);

  const [createdResult, setCreatedResult] = useState<{
    endpoint: EndpointItem;
    signingSecret: string;
    localAgentToken?: string;
  } | null>(null);
  const [sendingInitialTest, setSendingInitialTest] = useState(false);

  const [error, setError] = useState<{ message: string; suggestion?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const resolvedMode: EndpointDeliveryMode =
    track === 'production'
      ? 'production'
      : track === 'test_receiver'
        ? 'test_receiver'
        : localMethod;

  const clientUrlIssue = useMemo(() => {
    if (resolvedMode === 'production' || resolvedMode === 'local_tunnel') {
      if (!url.trim()) return null;
      return validateExternalHttpsClient(url);
    }
    return null;
  }, [resolvedMode, url]);

  const handleTestConnection = async () => {
    setError(null);
    const urlIssue = validateExternalHttpsClient(url);
    if (urlIssue) {
      setError({ message: urlIssue });
      return;
    }
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await apiRequest<EndpointTestConnectionResult>('/endpoints/test-connection', {
        method: 'POST',
        body: { url: url.trim(), timeoutMs: Math.min(15000, Math.max(500, Number(timeoutMs) || 5000)) },
      });
      setTestResult(res);
    } catch (err) {
      setError({
        message: (err as Error).message,
        suggestion:
          err instanceof ApiError && typeof err.data?.suggestion === 'string'
            ? err.data.suggestion
            : undefined,
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (resolvedMode === 'production' || resolvedMode === 'local_tunnel') {
      const urlIssue = validateExternalHttpsClient(url);
      if (urlIssue) {
        setError({ message: urlIssue });
        return;
      }
    }

    let metadata: Record<string, unknown>;
    try {
      metadata = metadataText.trim() ? JSON.parse(metadataText) : {};
    } catch {
      setError({ message: 'Metadata must be valid JSON' });
      return;
    }

    const subscribedEventTypes = eventTypesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (subscribedEventTypes.length === 0) {
      setError({ message: 'Specify at least one event type or *' });
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        endpoint: EndpointItem;
        signingSecret: string;
        localAgentToken?: string;
      }>('/endpoints', {
        method: 'POST',
        body: {
          deliveryMode: resolvedMode,
          url: resolvedMode === 'production' || resolvedMode === 'local_tunnel' ? url.trim() : undefined,
          localTargetUrl: resolvedMode === 'local_agent' ? localTargetUrl.trim() : undefined,
          description,
          subscribedEventTypes,
          metadata,
          rateLimitPerMinute: Number(rateLimit),
          timeoutMs: Number(timeoutMs),
          maxConcurrency: Number(maxConcurrency),
          isBuiltInTestReceiver: resolvedMode === 'test_receiver',
        },
      });
      onNotify('success', 'Endpoint created');
      setCreatedResult(res);
    } catch (err) {
      const apiErr = err as ApiError;
      setError({
        message: apiErr.message,
        suggestion:
          typeof apiErr.data?.suggestion === 'string' ? apiErr.data.suggestion : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendFirstTest = async () => {
    if (!createdResult) return;
    setSendingInitialTest(true);
    try {
      const res = await apiRequest<{ event: { id: string } }>(
        `/endpoints/${createdResult.endpoint.id}/test`,
        { method: 'POST' }
      );
      onNotify('success', 'Test webhook sent', `Event ${truncateId(res.event.id)}`);
    } catch (err) {
      onNotify('error', 'Failed to send test', (err as Error).message);
    } finally {
      setSendingInitialTest(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  if (createdResult) {
    const cliCommand = createdResult.localAgentToken
      ? `node scripts/local-agent.mjs --token ${createdResult.localAgentToken} --target ${createdResult.endpoint.url} --api ${origin}/api/v1`
      : '';

    return (
      <div className="space-y-6 max-w-3xl">
        <PageHeader
          title="Endpoint created"
          description="Save your signing secret now. It is encrypted at rest and will not be shown again."
        />

        <Card className="p-6 space-y-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#16A34A] dark:text-[#22C55E] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                {deliveryModeLabel(createdResult.endpoint)} ready
              </h2>
              <p className="text-xs font-mono text-[#71717A] mt-0.5 break-all">
                {createdResult.endpoint.url}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel>Signing secret</FieldLabel>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2.5">
              <code className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] break-all select-all">
                {createdResult.signingSecret}
              </code>
              <CopyButton value={createdResult.signingSecret} label="Copy" />
            </div>
            <p className="text-[11px] text-[#71717A]">
              Verify webhook payloads using the <code className="font-mono">X-Zenvoket-Signature</code> header.
            </p>
          </div>

          {createdResult.localAgentToken && (
            <div className="space-y-2.5 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  Local Agent command
                </span>
                <a
                  href={apiUrl('/local-agent/script')}
                  download="local-agent.mjs"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CLI script
                </a>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
                <code className="text-[11px] font-mono text-[#09090B] dark:text-[#FAFAFA] break-all select-all">
                  {cliCommand}
                </code>
                <CopyButton value={cliCommand} label="Copy" />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <Button type="button" variant="primary" onClick={() => onCreated(createdResult.endpoint.id)}>
              Open endpoint
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={sendingInitialTest}
              onClick={() => void handleSendFirstTest()}
            >
              <Send className="w-3.5 h-3.5" />
              {sendingInitialTest ? 'Sending...' : 'Send test'}
            </Button>
            {createdResult.endpoint.isBuiltInTestReceiver && onOpenTestReceiver && (
              <Button type="button" variant="ghost" onClick={onOpenTestReceiver}>
                Open Test Receiver
              </Button>
            )}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to endpoints
      </button>

      <PageHeader
        title="Add endpoint"
        description="Choose how Zenvoket delivers signed webhook events to your application."
      />

      <div className="grid md:grid-cols-3 gap-3.5">
        {[
          {
            id: 'production' as SetupTrack,
            title: 'Production HTTPS',
            subtitle: 'Public HTTPS server with strict SSRF checks.',
            icon: Globe,
          },
          {
            id: 'local_dev' as SetupTrack,
            title: 'Local Development',
            subtitle: 'Forward to localhost via Local Agent or tunnel.',
            icon: Laptop,
          },
          {
            id: 'test_receiver' as SetupTrack,
            title: 'Built-in Test Receiver',
            subtitle: 'Zero-setup receiver to inspect payloads and retries.',
            icon: Radio,
          },
        ].map((card) => {
          const Icon = card.icon;
          const active = track === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setTrack(card.id);
                setError(null);
                setTestResult(null);
              }}
              className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                active
                  ? 'border-[#09090B] dark:border-[#FAFAFA] bg-[#F4F4F5]/60 dark:bg-[#18181B]'
                  : 'border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] hover:border-[#A1A1AA] dark:hover:border-[#52525B]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 text-[#09090B] dark:text-[#FAFAFA] shrink-0" />
                <p className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  {card.title}
                </p>
              </div>
              <p className="mt-2 text-xs text-[#71717A] leading-relaxed">{card.subtitle}</p>
            </button>
          );
        })}
      </div>

      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          {track === 'production' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[240px]">
                  <FieldLabel htmlFor="ep-prod-url">Destination HTTPS URL</FieldLabel>
                  <input
                    id="ep-prod-url"
                    type="url"
                    required
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setTestResult(null);
                    }}
                    placeholder="https://api.yourapp.com/webhooks"
                    className={`${inputBaseClass} font-mono`}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={testingConn || !url.trim()}
                  onClick={() => void handleTestConnection()}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                  {testingConn ? 'Testing...' : 'Test connection'}
                </Button>
              </div>
              <p className="text-xs text-[#71717A] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#22C55E] shrink-0" />
                HTTPS required; private IPs and redirects are blocked.
              </p>
              {clientUrlIssue && (
                <p className="text-xs text-[#DC2626] dark:text-[#F87171]">{clientUrlIssue}</p>
              )}
            </div>
          )}

          {track === 'local_dev' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA]">
                  Local delivery method
                </p>
                <SegmentedControl
                  size="sm"
                  value={localMethod}
                  onChange={(m) => {
                    setLocalMethod(m);
                    setError(null);
                    setTestResult(null);
                  }}
                  options={[
                    { value: 'local_agent', label: 'Local Agent CLI' },
                    { value: 'local_tunnel', label: 'HTTPS tunnel' },
                  ]}
                />
              </div>

              {localMethod === 'local_agent' ? (
                <div className="space-y-2">
                  <FieldLabel htmlFor="ep-local-target">Local target URL</FieldLabel>
                  <input
                    id="ep-local-target"
                    type="url"
                    required
                    value={localTargetUrl}
                    onChange={(e) => setLocalTargetUrl(e.target.value)}
                    placeholder="http://localhost:4000/webhooks"
                    className={`${inputBaseClass} font-mono`}
                  />
                  <p className="text-xs text-[#71717A]">
                    Your machine pulls events using a scoped token and forwards them locally without exposing localhost.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[240px]">
                      <FieldLabel htmlFor="ep-tunnel-url">Public HTTPS tunnel URL</FieldLabel>
                      <input
                        id="ep-tunnel-url"
                        type="url"
                        required
                        value={url}
                        onChange={(e) => {
                          setUrl(e.target.value);
                          setTestResult(null);
                        }}
                        placeholder="https://my-tunnel.trycloudflare.com/webhooks"
                        className={`${inputBaseClass} font-mono`}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={testingConn || !url.trim()}
                      onClick={() => void handleTestConnection()}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                      {testingConn ? 'Testing...' : 'Test connection'}
                    </Button>
                  </div>
                  <p className="text-xs text-[#71717A]">
                    Paste a forwarding URL from <code className="font-mono">cloudflared</code> or <code className="font-mono">ngrok</code>.
                  </p>
                  {clientUrlIssue && (
                    <p className="text-xs text-[#DC2626] dark:text-[#F87171]">{clientUrlIssue}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {track === 'test_receiver' && (
            <div className="rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#0D0D10] px-4 py-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">
              Creates a workspace-isolated receiver to inspect <code className="font-mono">X-Zenvoket-Signature</code> headers and simulate 429/500 responses.
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs space-y-1 ${
                testResult.ok
                  ? 'border-[#16A34A]/30 bg-[#16A34A]/5 text-[#15803D] dark:text-[#4ADE80]'
                  : 'border-[#D97706]/30 bg-[#D97706]/5 text-[#B45309] dark:text-[#FBBF24]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium flex items-center gap-1.5">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  {testResult.message}
                </span>
                <span className="font-mono tabular-nums">{testResult.latencyMs} ms</span>
              </div>
              {testResult.suggestion && (
                <p className="text-[#52525B] dark:text-[#A1A1AA]">{testResult.suggestion}</p>
              )}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="ep-desc">Description</FieldLabel>
              <input
                id="ep-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Order fulfillment service"
                className={inputBaseClass}
              />
            </div>
            <div>
              <FieldLabel htmlFor="ep-types">Subscribed event types</FieldLabel>
              <input
                id="ep-types"
                type="text"
                required
                value={eventTypesText}
                onChange={(e) => setEventTypesText(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {['*', 'order.*', 'order.created', 'payment.succeeded', 'invoice.paid'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  const current = eventTypesText
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  if (!current.includes(preset)) {
                    setEventTypesText([...current, preset].join(', '));
                  }
                }}
                className="px-2 py-1 rounded border border-[#E4E4E7] dark:border-[#27272A] font-mono text-[11px] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                + {preset}
              </button>
            ))}
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
            >
              {showAdvanced ? 'Hide advanced options' : 'Advanced limits & metadata'}
            </button>
          </div>

          {showAdvanced && (
            <div className="space-y-4 pt-3 border-t border-[#E4E4E7] dark:border-[#27272A]">
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="ep-rl">Rate limit (/min)</FieldLabel>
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
                  <FieldLabel htmlFor="ep-conc">Max concurrency</FieldLabel>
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
            </div>
          )}

          {error && (
            <div role="alert" className="text-xs text-[#DC2626] dark:text-[#F87171] space-y-0.5">
              <p className="font-medium">{error.message}</p>
              {error.suggestion && (
                <p className="text-[#52525B] dark:text-[#A1A1AA]">{error.suggestion}</p>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Creating...' : 'Create endpoint'}
            </Button>
            <Button type="button" variant="ghost" onClick={onBack}>
              Cancel
            </Button>
          </div>
        </form>
      </Card>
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
  mode: 'endpoint-detail' | 'endpoint-history';
  workspace: Workspace;
  onBack: () => void;
  onSwitchMode: (mode: 'endpoint-detail' | 'endpoint-history') => void;
  onSelectDelivery: (deliveryId: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [endpoint, setEndpoint] = useState<EndpointItem | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [urlInput, setUrlInput] = useState('');
  const [description, setDescription] = useState('');
  const [eventTypesText, setEventTypesText] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('5000');
  const [rateLimit, setRateLimit] = useState('120');
  const [maxConcurrency, setMaxConcurrency] = useState('5');
  const [formError, setFormError] = useState<string | null>(null);
  const [rotatedSecret, setRotatedSecret] = useState<{ title: string; subtitle: string; value: string } | null>(null);
  const [rotateSecretOpen, setRotateSecretOpen] = useState(false);
  const [rotateAgentOpen, setRotateAgentOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<EndpointTestConnectionResult | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ endpoint: EndpointItem; deliveries: DeliveryItem[] }>(
        `/endpoints/${endpointId}`
      );
      setEndpoint(res.endpoint);
      setDeliveries(res.deliveries);
      setUrlInput(res.endpoint.url);
      setDescription(res.endpoint.description);
      setEventTypesText(res.endpoint.subscribedEventTypes.join(', '));
      setTimeoutMs(String(res.endpoint.timeoutMs));
      setRateLimit(String(res.endpoint.rateLimitPerMinute));
      setMaxConcurrency(String(res.endpoint.maxConcurrency ?? 5));
      setFormError(null);
    } catch (err) {
      setEndpoint(null);
      onNotify('error', 'Failed to load endpoint', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [endpointId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const deliveryMode: EndpointDeliveryMode =
    endpoint?.deliveryMode || (endpoint?.isBuiltInTestReceiver ? 'test_receiver' : 'production');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!endpoint) return;
    setFormError(null);
    try {
      if (deliveryMode === 'production' || deliveryMode === 'local_tunnel') {
        const urlIssue = validateExternalHttpsClient(urlInput);
        if (urlIssue) {
          setFormError(urlIssue);
          return;
        }
      }
      const subscribedEventTypes = eventTypesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (subscribedEventTypes.length === 0) {
        setFormError('Specify at least one event type or *');
        return;
      }
      await apiRequest(`/endpoints/${endpointId}`, {
        method: 'PATCH',
        body: {
          description,
          subscribedEventTypes,
          timeoutMs: Number(timeoutMs),
          rateLimitPerMinute: Number(rateLimit),
          maxConcurrency: Number(maxConcurrency),
          ...(deliveryMode === 'local_agent'
            ? { localTargetUrl: urlInput }
            : !endpoint.isBuiltInTestReceiver
              ? { url: urlInput }
              : {}),
        },
      });
      onNotify('success', 'Endpoint updated');
      await load();
    } catch (err) {
      const msg = (err as Error).message;
      setFormError(msg);
      onNotify('error', 'Update failed', msg);
    }
  };

  const handleToggle = async () => {
    if (!endpoint) return;
    const nextStatus = endpoint.status === 'enabled' ? 'disabled' : 'enabled';
    try {
      await apiRequest(`/endpoints/${endpointId}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      onNotify('success', `Endpoint ${nextStatus}`);
      await load();
    } catch (err) {
      onNotify('error', 'Failed to update status', (err as Error).message);
    }
  };

  const handleRotateSecret = async () => {
    try {
      const res = await apiRequest<{ signingSecret: string }>(`/endpoints/${endpointId}/rotate-secret`, {
        method: 'POST',
      });
      setRotateSecretOpen(false);
      setRotatedSecret({
        title: 'New signing secret',
        subtitle: 'Both the new secret and previous secret remain valid during the rotation window.',
        value: res.signingSecret,
      });
      onNotify('success', 'Signing secret rotated');
      await load();
    } catch (err) {
      onNotify('error', 'Rotation failed', (err as Error).message);
    }
  };

  const handleRotateAgentToken = async () => {
    try {
      const res = await apiRequest<{ localAgentToken: string }>(
        `/endpoints/${endpointId}/rotate-agent-token`,
        { method: 'POST' }
      );
      setRotateAgentOpen(false);
      setRotatedSecret({
        title: 'New Local Agent token',
        subtitle: 'Restart your local agent CLI with this token. Previous tokens are revoked.',
        value: res.localAgentToken,
      });
      onNotify('success', 'Agent token rotated');
      await load();
    } catch (err) {
      onNotify('error', 'Token rotation failed', (err as Error).message);
    }
  };

  const handleTestConnection = async () => {
    if (!endpoint) return;
    setTestingConn(true);
    setConnResult(null);
    try {
      const res = await apiRequest<EndpointTestConnectionResult>('/endpoints/test-connection', {
        method: 'POST',
        body: { url: urlInput.trim(), timeoutMs: endpoint.timeoutMs },
      });
      setConnResult(res);
    } catch (err) {
      onNotify('error', 'Connection check failed', (err as Error).message);
    } finally {
      setTestingConn(false);
    }
  };

  const handleTest = async () => {
    try {
      const res = await apiRequest<{ event: { id: string } }>(`/endpoints/${endpointId}/test`, {
        method: 'POST',
      });
      onNotify('success', 'Test event sent', `Event ${truncateId(res.event.id)}`);
      setTimeout(() => void load(), 400);
    } catch (err) {
      onNotify('error', 'Test failed', (err as Error).message);
    }
  };

  const handleDelete = async () => {
    try {
      await apiRequest(`/endpoints/${endpointId}`, { method: 'DELETE' });
      setDeleteOpen(false);
      onNotify('success', 'Endpoint deleted');
      onBack();
    } catch (err) {
      onNotify('error', 'Delete failed', (err as Error).message);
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
          Back to endpoints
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

  const canManage = workspace.role === 'Owner' || workspace.role === 'Admin';
  const succeededCount = deliveries.filter((d) => d.status === 'succeeded').length;
  const failedCount = deliveries.filter((d) => d.status === 'failed' || d.status === 'dlq').length;

  const headerMenuItems: ActionMenuItem[] = [
    ...(deliveryMode === 'production' || deliveryMode === 'local_tunnel'
      ? [{ label: testingConn ? 'Testing...' : 'Test connection', onClick: () => void handleTestConnection(), disabled: testingConn }]
      : []),
    {
      label: endpoint.status === 'enabled' ? 'Disable endpoint' : 'Enable endpoint',
      onClick: () => void handleToggle(),
    },
    ...(canManage
      ? [{ label: 'Rotate signing secret', onClick: () => setRotateSecretOpen(true) }]
      : []),
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to endpoints
        </button>
        <SegmentedControl
          value={mode}
          onChange={onSwitchMode}
          options={[
            { value: 'endpoint-detail', label: 'Configuration' },
            { value: 'endpoint-history', label: `History (${deliveries.length})` },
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
          <div className="text-xs text-[#71717A] mt-1 font-mono flex flex-wrap items-center gap-2">
            <span>
              {deliveryModeLabel(endpoint)} · <span title={endpoint.id}>{truncateId(endpoint.id)}</span> · Circuit {endpoint.circuitBreaker.state}
            </span>
            <CopyButton value={endpoint.id} label="Copy ID" />
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button type="button" variant="primary" size="sm" onClick={() => void handleTest()}>
            <Send className="w-3.5 h-3.5" />
            Send test
          </Button>
          <ActionMenu items={headerMenuItems} />
        </div>
      </Card>

      {connResult && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            connResult.ok
              ? 'border-[#16A34A]/30 bg-[#16A34A]/5 text-[#15803D] dark:text-[#4ADE80]'
              : 'border-[#D97706]/30 bg-[#D97706]/5 text-[#B45309] dark:text-[#FBBF24]'
          }`}
        >
          <p className="font-medium">
            {connResult.message} ({connResult.latencyMs} ms)
          </p>
          {connResult.suggestion && (
            <p className="mt-0.5 text-[#52525B] dark:text-[#A1A1AA]">{connResult.suggestion}</p>
          )}
        </div>
      )}

      {deliveryMode === 'local_agent' && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-2">
                <Terminal className="w-4 h-4" />
                Local Agent
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5 font-mono">
                {endpoint.localAgentOnline ? 'Online' : 'Offline'}
                {endpoint.localAgentLastSeenAt
                  ? ` · seen ${formatRelativeTime(endpoint.localAgentLastSeenAt)}`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={apiUrl('/local-agent/script')}
                download="local-agent.mjs"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B]"
              >
                <Download className="w-3.5 h-3.5" />
                Download CLI
              </a>
              {canManage && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setRotateAgentOpen(true)}
                >
                  Rotate token
                </Button>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2">
            <code className="text-[11px] font-mono text-[#52525B] dark:text-[#A1A1AA] break-all">
              {`node scripts/local-agent.mjs --token ${endpoint.localAgentTokenPrefix || 'hra_'}<TOKEN> --target ${endpoint.url} --api ${
                typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'
              }/api/v1`}
            </code>
            <CopyButton
              value={`node scripts/local-agent.mjs --token ${endpoint.localAgentTokenPrefix || 'hra_'}<TOKEN> --target ${endpoint.url} --api ${
                typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'
              }/api/v1`}
              label="Copy"
            />
          </div>
        </Card>
      )}

      {mode === 'endpoint-detail' ? (
        <div className="space-y-6">
          <Card className="p-6">
            <form onSubmit={handleSave} className="space-y-4">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                Configuration
              </h2>
              {!endpoint.isBuiltInTestReceiver && (
                <div>
                  <FieldLabel htmlFor="ed-url">
                    {deliveryMode === 'local_agent' ? 'Local target URL' : 'Destination URL (HTTPS)'}
                  </FieldLabel>
                  <input
                    id="ed-url"
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    className={`${inputBaseClass} font-mono`}
                  />
                </div>
              )}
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
                <FieldLabel htmlFor="ed-types">Subscribed event types</FieldLabel>
                <input
                  id="ed-types"
                  type="text"
                  value={eventTypesText}
                  onChange={(e) => setEventTypesText(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="ed-timeout">Timeout (ms)</FieldLabel>
                  <input
                    id="ed-timeout"
                    type="number"
                    min={500}
                    max={30000}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(e.target.value)}
                    className={`${inputBaseClass} font-mono`}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="ed-rl">Rate limit (/min)</FieldLabel>
                  <input
                    id="ed-rl"
                    type="number"
                    min={1}
                    max={10000}
                    value={rateLimit}
                    onChange={(e) => setRateLimit(e.target.value)}
                    className={`${inputBaseClass} font-mono`}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="ed-conc">Max concurrency</FieldLabel>
                  <input
                    id="ed-conc"
                    type="number"
                    min={1}
                    max={50}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(e.target.value)}
                    className={`${inputBaseClass} font-mono`}
                  />
                </div>
              </div>
              {formError && (
                <p role="alert" className="text-xs text-[#DC2626] dark:text-[#F87171]">
                  {formError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-[#71717A] font-mono">
                  Last success:{' '}
                  <span title={formatFullTimestamp(endpoint.lastSuccessfulDeliveryAt)}>
                    {formatRelativeTime(endpoint.lastSuccessfulDeliveryAt)}
                  </span>{' '}
                  · Last failure:{' '}
                  <span title={formatFullTimestamp(endpoint.lastFailedDeliveryAt)}>
                    {formatRelativeTime(endpoint.lastFailedDeliveryAt)}
                  </span>
                </p>
                <Button type="submit" variant="primary">
                  Save changes
                </Button>
              </div>
            </form>
          </Card>

          {canManage && (
            <Card className="p-5 border-[#DC2626]/30 dark:border-[#DC2626]/35 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
                  Delete endpoint
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Stops future webhook deliveries to this URL.
                </p>
              </div>
              <Button type="button" variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="w-3.5 h-3.5" />
                Delete endpoint
              </Button>
            </Card>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Deliveries', value: deliveries.length.toLocaleString() },
              { label: 'Succeeded', value: succeededCount.toLocaleString() },
              { label: 'Failed / DLQ', value: failedCount.toLocaleString() },
              {
                label: 'Last success',
                value: formatRelativeTime(endpoint.lastSuccessfulDeliveryAt),
                title: formatFullTimestamp(endpoint.lastSuccessfulDeliveryAt),
              },
            ].map((stat) => (
              <Card key={stat.label} className="p-4">
                <p className="text-xs text-[#71717A]">{stat.label}</p>
                <p
                  className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#09090B] dark:text-[#FAFAFA]"
                  title={stat.title}
                >
                  {stat.value}
                </p>
              </Card>
            ))}
          </div>

          <Card className="overflow-hidden">
            <CardHeader title="Delivery history" />
            {deliveries.length === 0 ? (
              <EmptyState
                icon={Webhook}
                title="No deliveries yet"
                description="Click Send test above or emit a matching event."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                    <tr>
                      <th className="py-2.5 px-5 font-medium">Delivery</th>
                      <th className="py-2.5 px-4 font-medium">Attempts</th>
                      <th className="py-2.5 px-4 font-medium">HTTP</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-5 font-medium text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                    {deliveries.map((d) => (
                      <tr
                        key={d.id}
                        onClick={() => onSelectDelivery(d.id)}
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
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                          {d.attemptCount}/{d.maxAttempts}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                          {d.lastHttpStatus || '—'}
                        </td>
                        <td className="py-3 px-4">
                          <StatusText status={d.status} />
                        </td>
                        <td
                          className="py-3 px-5 font-mono text-xs text-[#71717A] text-right whitespace-nowrap"
                          title={formatFullTimestamp(d.createdAt)}
                        >
                          {formatRelativeTime(d.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <SecretRevealModal
        open={Boolean(rotatedSecret)}
        title={rotatedSecret?.title || ''}
        subtitle={rotatedSecret?.subtitle || ''}
        secretValue={rotatedSecret?.value || ''}
        onClose={() => setRotatedSecret(null)}
      />

      <ConfirmModal
        open={rotateSecretOpen}
        title="Rotate signing secret?"
        description="Generates a new signing secret immediately. Both the new and previous secrets remain valid during rotation."
        confirmLabel="Rotate secret"
        onConfirm={() => void handleRotateSecret()}
        onCancel={() => setRotateSecretOpen(false)}
      />

      <ConfirmModal
        open={rotateAgentOpen}
        title="Rotate Local Agent token?"
        description="Your previous agent token will stop authenticating immediately. Restart your Local Agent CLI with the new token."
        confirmLabel="Rotate token"
        danger
        onConfirm={() => void handleRotateAgentToken()}
        onCancel={() => setRotateAgentOpen(false)}
      />

      <ConfirmModal
        open={deleteOpen}
        title="Delete endpoint?"
        description={`Stop delivering future events to ${endpoint.url}?`}
        confirmLabel="Delete endpoint"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
