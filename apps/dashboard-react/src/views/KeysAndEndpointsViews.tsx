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
  RotateCw,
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
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  CopyButton,
  EmptyState,
  FieldLabel,
  inputBaseClass,
  PageHeader,
  SecretRevealModal,
  SegmentedControl,
  SkeletonRows,
  StatusText,
} from '../components/UiPrimitives';
import { SettingsTabsBar } from './CoreWorkspaceViews';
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
  if (mode === 'test_receiver') return 'Built-in Test Receiver';
  if (mode === 'local_agent') return 'Local Agent Bridge';
  if (mode === 'local_tunnel') return 'HTTPS Tunnel';
  return 'Production HTTPS';
}

export function ApiKeysView({
  workspace,
  onNavigate,
  onNotify,
}: {
  workspace: Workspace;
  onNavigate?: (route: RouteId) => void;
  onNotify: (kind: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['events:write', 'events:read']);
  const [expiresInDays, setExpiresInDays] = useState('90');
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
    try {
      const res = await apiRequest<{ rawKey: string }>('/api-keys', {
        method: 'POST',
        body: {
          name,
          scopes,
          expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        },
      });
      setName('');
      setRevealedKey(res.rawKey);
      onNotify('success', 'API key created', 'Copy your raw key from the reveal dialog.');
      await load();
    } catch (err) {
      onNotify('error', 'Failed to create API key', (err as Error).message);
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
    <div className="space-y-6 max-w-6xl">
      <PageHeader
        title="Workspace API Keys"
        description="Keys are hashed with a server-side pepper before storage. Raw keys are displayed once at creation."
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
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
                {['events:write', 'events:read', 'endpoints:read', 'endpoints:write', '*'].map((sc) => {
                  const active = scopes.includes(sc);
                  return (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => toggleScope(sc)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-md border transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[#8B5CF6] border-[#8B5CF6] text-white'
                          : 'border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA]'
                      }`}
                    >
                      {sc}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                Server-to-server <code className="font-mono">POST /api/v1/events</code> requires <code className="font-mono">events:write</code> or <code className="font-mono">*</code>. Management routes require an authenticated User JWT session.
              </p>
              {!hasIngestScope && scopes.length > 0 && (
                <p className="mt-1.5 text-[11px] text-[#D97706] dark:text-[#F59E0B]">
                  Warning: Without <code className="font-mono">events:write</code> or <code className="font-mono">*</code>, this key will receive 403 Forbidden on event ingestion.
                </p>
              )}
            </div>

            <Button type="submit" variant="primary" disabled={scopes.length === 0}>
              Create API Key
            </Button>
          </form>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader title="Issued Keys" description={`${keys.length} workspace key(s)`} />
        {loading ? (
          <SkeletonRows rows={3} cols={6} />
        ) : keys.length === 0 ? (
          <EmptyState
            icon={Key}
            title="No API keys created"
            description="Create a scoped API key above to authenticate backend services calling POST /api/v1/events."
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
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {keys.map((k) => (
                  <tr key={k.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50">
                    <td className="py-3 px-5 font-medium text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap">
                      {k.name}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#52525B] dark:text-[#D4D4D8] whitespace-nowrap">
                      {k.keyPrefix}...
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A]">
                      {k.scopes.join(' · ')}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {new Date(k.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {k.expiresAt ? new Date(k.expiresAt).toLocaleDateString() : 'Never'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={k.revokedAt ? 'revoked' : 'enabled'} />
                    </td>
                    <td className="py-3 px-5 text-right space-x-3 whitespace-nowrap">
                      {canManage && !k.revokedAt && (
                        <>
                          <button
                            type="button"
                            onClick={() => setRotateTarget(k)}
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
        secretValue={revealedKey || ''}
        onClose={() => setRevealedKey(null)}
      />

      <ConfirmModal
        open={Boolean(rotateTarget)}
        title="Rotate API key?"
        description={`Rotating "${rotateTarget?.name}" (${rotateTarget?.keyPrefix}...) immediately revokes the existing key and issues a brand-new hr_live_ token.`}
        confirmLabel="Rotate Key"
        danger
        onConfirm={() => {
          if (rotateTarget) void handleRotate(rotateTarget.id);
        }}
        onCancel={() => setRotateTarget(null)}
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
      onNotify('success', 'Test event queued', `Event ${res.event.id} dispatched`);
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhook Endpoints"
        description="Production HTTPS destinations with SSRF protection, local agent development bridges, and built-in test receivers"
        actions={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => onNavigate('endpoint-create')}>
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
            placeholder="Filter by URL, mode, description, or event type..."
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
          <SkeletonRows rows={4} cols={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Webhook}
            title={endpoints.length === 0 ? 'No webhook endpoints configured' : 'No endpoints match filters'}
            description={
              endpoints.length === 0
                ? 'Choose Production HTTPS, Local Development (Tunnel or Local Agent), or launch a Built-in Test Receiver.'
                : 'Try adjusting your search query or status filter.'
            }
            actionLabel={endpoints.length === 0 ? 'Create First Endpoint' : undefined}
            onAction={endpoints.length === 0 ? () => onNavigate('endpoint-create') : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#71717A] border-b border-[#E4E4E7] dark:border-[#27272A]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Destination & Mode</th>
                  <th className="py-2.5 px-4 font-medium">Subscribed Events</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Last Delivery</th>
                  <th className="py-2.5 px-4 font-medium">Created</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                {filtered.map((ep) => {
                  const mode = ep.deliveryMode || (ep.isBuiltInTestReceiver ? 'test_receiver' : 'production');
                  return (
                    <tr
                      key={ep.id}
                      className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#1C1C22]/50 transition-colors"
                    >
                      <td className="py-3.5 px-5 max-w-xs">
                        <button
                          type="button"
                          onClick={() => onSelectEndpoint(ep.id, 'endpoint-detail')}
                          className="text-xs font-mono font-semibold text-[#8B5CF6] hover:underline truncate block max-w-full text-left cursor-pointer"
                        >
                          {ep.url}
                        </button>
                        <p className="text-xs text-[#71717A] mt-0.5 truncate">
                          {deliveryModeLabel(ep)}
                          {ep.description ? ` · ${ep.description}` : ''}
                          {mode === 'local_agent' && (
                            <span
                              className={`ml-1.5 font-mono ${
                                ep.localAgentOnline
                                  ? 'text-[#059669] dark:text-[#10B981]'
                                  : 'text-[#D97706] dark:text-[#F59E0B]'
                              }`}
                            >
                              · {ep.localAgentOnline ? 'Agent Online' : 'Agent Offline'}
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
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#71717A] whitespace-nowrap">
                        <div>Ok: {ep.lastSuccessfulDeliveryAt ? new Date(ep.lastSuccessfulDeliveryAt).toLocaleString() : '—'}</div>
                        <div>Err: {ep.lastFailedDeliveryAt ? new Date(ep.lastFailedDeliveryAt).toLocaleString() : '—'}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-[#71717A] whitespace-nowrap">
                        {new Date(ep.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2 text-xs">
                          <Button type="button" variant="secondary" size="sm" onClick={() => void handleTest(ep)}>
                            <Send className="w-3 h-3" />
                            Test
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => onSelectEndpoint(ep.id, 'endpoint-history')}
                          >
                            History
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleToggle(ep)}
                          >
                            {ep.status === 'enabled' ? 'Disable' : 'Enable'}
                          </Button>
                          {(workspace.role === 'Owner' || workspace.role === 'Admin') && (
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
                  );
                })}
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

type SetupTrack = 'production' | 'local_dev' | 'test_receiver';

function validateExternalHttpsClient(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'Please enter your HTTPS destination URL.';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid URL starting with https:// (for example https://api.example.com/webhooks).';
  }
  if (parsed.protocol !== 'https:') {
    return 'External endpoints require HTTPS. For http://localhost testing, select Local Development -> Local Agent.';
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
    return `"${host}" is blocked by SSRF protection. Select Local Development -> Local Agent or provide a public HTTPS tunnel URL.`;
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

    let metadata: Record<string, unknown> = {};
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
      onNotify('success', 'Endpoint created', 'Signing secret encrypted at rest via AES-256-GCM.');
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
      onNotify('success', 'Test webhook sent', `Event ${res.event.id} queued for delivery.`);
    } catch (err) {
      onNotify('error', 'Failed to send test webhook', (err as Error).message);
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
          title="Endpoint Created & Ready"
          description="Save your signing credentials below. Zenvoket encrypts secrets at rest and will not display these raw tokens again."
        />

        <Card className="p-6 space-y-5 border-[#10B981]/40">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#10B981] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                {deliveryModeLabel(createdResult.endpoint)} configured
              </h2>
              <p className="text-xs font-mono text-[#71717A] mt-0.5 break-all">
                {createdResult.endpoint.id} · {createdResult.endpoint.url}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel>Webhook Signing Secret (Verify X-Zenvoket-Signature)</FieldLabel>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] px-3 py-2.5">
              <code className="text-xs font-mono text-[#09090B] dark:text-[#FAFAFA] break-all select-all">
                {createdResult.signingSecret}
              </code>
              <CopyButton value={createdResult.signingSecret} label="Copy Secret" />
            </div>
          </div>

          {createdResult.localAgentToken && (
            <div className="space-y-3 rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/5 p-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-1.5">
                  <Terminal className="w-4 h-4 text-[#8B5CF6]" />
                  Local Agent Connection Token &amp; Command
                </span>
                <a
                  href={apiUrl('/local-agent/script')}
                  download="local-agent.mjs"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8B5CF6] hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download local-agent.mjs
                </a>
              </div>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                Run this command in your local terminal so the authenticated agent polls Zenvoket over HTTPS and forwards events to your local server without bypassing SSRF rules.
              </p>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#09090B] px-3 py-2">
                <code className="text-[11px] font-mono text-[#09090B] dark:text-[#FAFAFA] break-all select-all">
                  {cliCommand}
                </code>
                <CopyButton value={cliCommand} label="Copy CLI" />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button type="button" variant="primary" onClick={() => onCreated(createdResult.endpoint.id)}>
              Open Endpoint Settings
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={sendingInitialTest}
              onClick={() => void handleSendFirstTest()}
            >
              <Send className="w-3.5 h-3.5" />
              {sendingInitialTest ? 'Sending...' : 'Send Test Event'}
            </Button>
            {createdResult.endpoint.isBuiltInTestReceiver && onOpenTestReceiver && (
              <Button type="button" variant="ghost" onClick={onOpenTestReceiver}>
                <Radio className="w-3.5 h-3.5" />
                Open Test Receiver Inspector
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
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Endpoints
      </button>

      <PageHeader
        title="Add Webhook Endpoint"
        description="Choose how Zenvoket should deliver events. External servers always use strict HTTPS + SSRF validation."
      />

      {/* Step 1: Visual 3-Option Mode Selector */}
      <div className="grid md:grid-cols-3 gap-4">
        {[
          {
            id: 'production' as SetupTrack,
            title: 'Production Endpoint',
            subtitle: 'External HTTPS server with strict SSRF protection',
            icon: Globe,
            detail: 'Best for live backends on AWS, Vercel, Fly, or your public API domain.',
          },
          {
            id: 'local_dev' as SetupTrack,
            title: 'Local Development',
            subtitle: 'HTTPS tunnel or authenticated Local Agent CLI',
            icon: Laptop,
            detail: 'Test webhooks against http://localhost safely without weakening SSRF security.',
          },
          {
            id: 'test_receiver' as SetupTrack,
            title: 'Built-in Test Receiver',
            subtitle: 'Zero-setup HTTP receiver inside Zenvoket',
            icon: Radio,
            detail: 'Inspect signed headers, verify HMAC signatures, and simulate 429/500 retries.',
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
              className={`text-left rounded-xl border p-4 transition-all duration-150 cursor-pointer ${
                active
                  ? 'border-[#8B5CF6] bg-[#8B5CF6]/10 ring-1 ring-[#8B5CF6]/40'
                  : 'border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] hover:border-[#8B5CF6]/50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-[#F4F4F5] dark:bg-[#1C1C22] text-[#71717A] dark:text-[#A1A1AA]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <p className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                  {card.title}
                </p>
              </div>
              <p className="mt-2.5 text-xs font-medium text-[#09090B] dark:text-[#E4E4E7]">
                {card.subtitle}
              </p>
              <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA] leading-relaxed">
                {card.detail}
              </p>
            </button>
          );
        })}
      </div>

      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          {track === 'production' && (
            <div className="space-y-3">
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
                    placeholder="https://api.yourapp.com/webhooks/zenvoket"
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
                  {testingConn ? 'Testing...' : 'Test Connection'}
                </Button>
              </div>
              <p className="text-xs text-[#71717A] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                Strict SSRF guard: HTTPS only, DNS-pinned IP checks, loopback, private CIDRs, redirects, and metadata endpoints blocked.
              </p>
              {clientUrlIssue && (
                <p className="text-xs text-[#DC2626] dark:text-[#EF4444]">{clientUrlIssue}</p>
              )}
            </div>
          )}

          {track === 'local_dev' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                    Local Delivery Method
                  </p>
                  <p className="text-xs text-[#71717A]">
                    Pick an HTTPS tunnel URL or run our pull-based Local Agent CLI on your laptop.
                  </p>
                </div>
                <SegmentedControl
                  size="sm"
                  value={localMethod}
                  onChange={(m) => {
                    setLocalMethod(m);
                    setError(null);
                    setTestResult(null);
                  }}
                  options={[
                    { value: 'local_agent', label: 'Local Agent CLI (Recommended)' },
                    { value: 'local_tunnel', label: 'HTTPS Tunnel (ngrok / cloudflared)' },
                  ]}
                />
              </div>

              {localMethod === 'local_agent' ? (
                <div className="space-y-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] p-4">
                  <div>
                    <FieldLabel htmlFor="ep-local-target">
                      Local Server Forward Target (Runs on your machine, never fetched by Zenvoket server)
                    </FieldLabel>
                    <input
                      id="ep-local-target"
                      type="url"
                      required
                      value={localTargetUrl}
                      onChange={(e) => setLocalTargetUrl(e.target.value)}
                      placeholder="http://localhost:4000/webhooks"
                      className={`${inputBaseClass} font-mono`}
                    />
                  </div>
                  <div className="text-xs text-[#52525B] dark:text-[#A1A1AA] space-y-1.5 leading-relaxed">
                    <p>
                      <strong className="text-[#09090B] dark:text-[#FAFAFA]">How it stays SSRF-safe:</strong>{' '}
                      Zenvoket never makes outbound HTTP requests to localhost. Instead, your local machine authenticates with a scoped <code className="font-mono">hra_...</code> token, polls Zenvoket, forwards signed webhooks to <code className="font-mono">{localTargetUrl || 'http://localhost:4000/webhooks'}</code>, and reports the response back.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[240px]">
                      <FieldLabel htmlFor="ep-tunnel-url">Public HTTPS Tunnel URL</FieldLabel>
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
                      {testingConn ? 'Testing...' : 'Test Connection'}
                    </Button>
                  </div>
                  <p className="text-xs text-[#71717A] leading-relaxed">
                    Start a tunnel locally with <code className="font-mono">cloudflared tunnel --url http://localhost:4000</code> or <code className="font-mono">ngrok http 4000</code> and paste the HTTPS forwarding URL above.
                  </p>
                  {clientUrlIssue && (
                    <p className="text-xs text-[#DC2626] dark:text-[#EF4444]">{clientUrlIssue}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {track === 'test_receiver' && (
            <div className="rounded-lg border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-4 py-3 text-xs text-[#52525B] dark:text-[#D4D4D8] leading-relaxed">
              Creates an isolated HTTP receiver managed inside your workspace so you can verify <code className="font-mono">X-zenvoket-Signature</code> HMAC-SHA256 payloads, inspect headers, and simulate 429/500 retries without writing server code.
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
                testResult.ok
                  ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#059669] dark:text-[#34D399]'
                  : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#D97706] dark:text-[#FBBF24]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold flex items-center gap-1.5">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" />
                  )}
                  {testResult.message}
                </span>
                <span className="font-mono tabular-nums">
                  {testResult.latencyMs} ms · SSRF {testResult.ssrfSafe ? 'Pass' : 'Blocked'}
                </span>
              </div>
              {testResult.suggestion && (
                <p className="text-[#52525B] dark:text-[#D4D4D8]">{testResult.suggestion}</p>
              )}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="ep-desc">Friendly Description</FieldLabel>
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
              <FieldLabel htmlFor="ep-types">
                Subscribed Event Types (* or comma-separated)
              </FieldLabel>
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

          <div className="flex flex-wrap gap-2 text-xs">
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
                className="px-2.5 py-1 rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA] dark:bg-[#09090B] font-mono text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                + {preset}
              </button>
            ))}
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
            >
              {showAdvanced ? 'Hide advanced delivery limits' : 'Configure rate limits, timeouts & metadata'}
            </button>
          </div>

          {showAdvanced && (
            <div className="space-y-4 pt-2 border-t border-[#E4E4E7] dark:border-[#27272A]">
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
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#DC2626] dark:text-[#EF4444] space-y-1">
              <p className="font-medium">{error.message}</p>
              {error.suggestion && (
                <p className="text-[#52525B] dark:text-[#D4D4D8]">{error.suggestion}</p>
              )}
            </div>
          )}

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Creating Endpoint...' : 'Create Endpoint'}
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
        onNotify('error', 'Validation failed', 'Specify at least one event type or *');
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
        title: 'New Signing Secret Generated',
        subtitle: 'Both the new secret (v1) and your previous secret (v1_prev) are signed during rotation.',
        value: res.signingSecret,
      });
      onNotify('success', 'Signing secret rotated', 'Previous secret remains valid in grace window.');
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
        title: 'New Local Agent Token Generated',
        subtitle: 'Restart your local agent CLI with this new hra_ token. Previous agent tokens are revoked.',
        value: res.localAgentToken,
      });
      onNotify('success', 'Local agent token rotated');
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
      onNotify('success', 'Test event dispatched', `Event ${res.event.id}`);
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

  const succeededCount = deliveries.filter((d) => d.status === 'succeeded').length;
  const failedCount = deliveries.filter((d) => d.status === 'failed' || d.status === 'dlq').length;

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
            { value: 'endpoint-detail', label: 'Configuration' },
            { value: 'endpoint-history', label: `Delivery History (${deliveries.length})` },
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
              {deliveryModeLabel(endpoint)} · {endpoint.id} · Key {endpoint.secretReference.keyVersion} · Circuit {endpoint.circuitBreaker.state}
            </span>
            <CopyButton value={endpoint.id} label="Copy ID" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void handleTest()}>
            <Send className="w-3.5 h-3.5" />
            Send Test
          </Button>
          {(deliveryMode === 'production' || deliveryMode === 'local_tunnel') && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={testingConn}
              onClick={() => void handleTestConnection()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
              Test Connection
            </Button>
          )}
          <Button type="button" variant="secondary" size="sm" onClick={() => void handleToggle()}>
            {endpoint.status === 'enabled' ? 'Disable' : 'Enable'}
          </Button>
          {(workspace.role === 'Owner' || workspace.role === 'Admin') && (
            <>
              <Button type="button" variant="secondary" size="sm" onClick={() => setRotateSecretOpen(true)}>
                <RotateCw className="w-3.5 h-3.5" />
                Rotate Secret
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            </>
          )}
        </div>
      </Card>

      {connResult && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            connResult.ok
              ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#059669] dark:text-[#34D399]'
              : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#D97706] dark:text-[#FBBF24]'
          }`}
        >
          <p className="font-semibold">
            {connResult.message} ({connResult.latencyMs} ms)
          </p>
          {connResult.suggestion && (
            <p className="mt-1 text-[#52525B] dark:text-[#D4D4D8]">{connResult.suggestion}</p>
          )}
        </div>
      )}

      {deliveryMode === 'local_agent' && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA] flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#8B5CF6]" />
                Local Agent Status
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5 font-mono">
                {endpoint.localAgentOnline ? 'Online · Polling actively' : 'Offline · Waiting for CLI agent'}
                {endpoint.localAgentTokenPrefix ? ` · Token ${endpoint.localAgentTokenPrefix}...` : ''}
                {endpoint.localAgentLastSeenAt
                  ? ` · Last heartbeat ${new Date(endpoint.localAgentLastSeenAt).toLocaleString()}`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={apiUrl('/local-agent/script')}
                download="local-agent.mjs"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22]"
              >
                <Download className="w-3.5 h-3.5" />
                Download CLI Script
              </a>
              {(workspace.role === 'Owner' || workspace.role === 'Admin') && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setRotateAgentOpen(true)}
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Rotate Agent Token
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
              label="Copy CLI"
            />
          </div>
        </Card>
      )}

      {/* Endpoint Delivery Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Recent Deliveries', value: deliveries.length.toLocaleString() },
          { label: 'Succeeded', value: succeededCount.toLocaleString() },
          { label: 'Failed / DLQ', value: failedCount.toLocaleString() },
          {
            label: 'Last Success',
            value: endpoint.lastSuccessfulDeliveryAt
              ? new Date(endpoint.lastSuccessfulDeliveryAt).toLocaleTimeString()
              : 'Never',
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

      {mode === 'endpoint-detail' ? (
        <Card className="p-6">
          <form onSubmit={handleSave} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#09090B] dark:text-[#FAFAFA]">
              Endpoint Configuration
            </h2>
            {!endpoint.isBuiltInTestReceiver && (
              <div>
                <FieldLabel htmlFor="ed-url">
                  {deliveryMode === 'local_agent'
                    ? 'Local Target Forward Hint'
                    : 'Destination URL (HTTPS)'}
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
              <FieldLabel htmlFor="ed-types">Subscribed Event Types</FieldLabel>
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
                <FieldLabel htmlFor="ed-rl">Rate Limit (/min)</FieldLabel>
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
                <FieldLabel htmlFor="ed-conc">Max Concurrency</FieldLabel>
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
              <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2 text-xs text-[#DC2626] dark:text-[#EF4444]">
                {formError}
              </div>
            )}
            <div className="text-xs text-[#71717A] font-mono pt-1">
              Last success: {endpoint.lastSuccessfulDeliveryAt || 'Never'} · Last failure:{' '}
              {endpoint.lastFailedDeliveryAt || 'Never'}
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
                      {d.id} · Attempts {d.attemptCount}/{d.maxAttempts} · HTTP {d.lastHttpStatus || '—'}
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
        title={rotatedSecret?.title || ''}
        subtitle={rotatedSecret?.subtitle || ''}
        secretValue={rotatedSecret?.value || ''}
        onClose={() => setRotatedSecret(null)}
      />

      <ConfirmModal
        open={rotateSecretOpen}
        title="Rotate endpoint signing secret?"
        description="Generates a new whsec_ signing secret immediately. Zenvoket signs payloads with both v1 (new) and v1_prev (previous) during rotation so your receiver can verify either while migrating."
        confirmLabel="Rotate Signing Secret"
        onConfirm={() => void handleRotateSecret()}
        onCancel={() => setRotateSecretOpen(false)}
      />

      <ConfirmModal
        open={rotateAgentOpen}
        title="Rotate Local Agent token?"
        description="Your previous hra_ agent token will stop authenticating immediately. You will need to restart scripts/local-agent.mjs with the newly generated token."
        confirmLabel="Rotate Agent Token"
        danger
        onConfirm={() => void handleRotateAgentToken()}
        onCancel={() => setRotateAgentOpen(false)}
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
