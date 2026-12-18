export type WorkspaceRole = 'Owner' | 'Admin' | 'Developer' | 'Viewer';

export type RouteId =
  | 'landing'
  | 'register'
  | 'verify-otp'
  | 'login'
  | 'verify-email'
  | 'forgot-password'
  | 'reset-password'
  | 'dashboard'
  | 'workspace-settings'
  | 'workspace-members'
  | 'api-keys'
  | 'endpoints'
  | 'endpoint-create'
  | 'endpoint-detail'
  | 'endpoint-history'
  | 'events'
  | 'event-detail'
  | 'deliveries'
  | 'delivery-detail'
  | 'delivery-attempts'
  | 'dlq'
  | 'analytics'
  | 'notifications'
  | 'audit-logs'
  | 'profile'
  | 'security'
  | 'docs'
  | 'test-receiver';

export type EndpointDeliveryMode = 'production' | 'local_tunnel' | 'local_agent' | 'test_receiver';

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
  hasPassword?: boolean;
  oauthProviders?: Array<{ provider: 'google' | 'github'; linkedAt: string }>;
  createdAt?: string;
}

export interface AccountDeletionPreflight {
  canDelete: boolean;
  blockingOwnedSharedWorkspaces: Array<{
    workspaceId: string;
    workspaceName: string;
    workspaceSlug: string;
    memberCount: number;
    eligibleTransferTargets: Array<{
      userId: string;
      name: string;
      email: string;
      role: WorkspaceRole;
    }>;
  }>;
  soloWorkspacesToDelete: Array<{
    workspaceId: string;
    workspaceName: string;
    workspaceSlug: string;
  }>;
  sharedMemberWorkspacesToLeave: Array<{
    workspaceId: string;
    workspaceName: string;
    workspaceSlug: string;
    role?: WorkspaceRole;
  }>;
  affectedSharedWorkspaceApiKeys?: Array<{
    workspaceId: string;
    workspaceName: string;
    workspaceSlug: string;
    newOwnerUserId: string;
    newOwnerName: string;
    apiKeys: Array<{
      id: string;
      name: string;
      keyPrefix: string;
      revokedAt?: string | null;
    }>;
  }>;
  authMethods?: {
    hasPassword: boolean;
    oauthProviders: Array<'google' | 'github'>;
    canUseEmailOtp: boolean;
  };
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  role: WorkspaceRole;
  quotas: {
    maxEndpoints: number;
    maxEventsPerMonth: number;
    maxDeliveriesPerMonth: number;
    maxPayloadBytes: number;
    maxMembers: number;
    maxConcurrentDeliveries: number;
  };
  dlqRetentionDays?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyItem {
  id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  createdByUserId: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
  createdAt: string;
}

export interface EndpointItem {
  id: string;
  workspaceId: string;
  url: string;
  description: string;
  status: 'enabled' | 'disabled';
  deliveryMode?: EndpointDeliveryMode;
  subscribedEventTypes: string[];
  metadata: Record<string, unknown>;
  rateLimitPerMinute: number;
  timeoutMs: number;
  maxConcurrency: number;
  secretReference: {
    keyVersion: string;
    hasPreviousGraceSecret: boolean;
    rotatedAt: string | null;
  };
  isBuiltInTestReceiver: boolean;
  testReceiverToken: string | null;
  localAgentTokenPrefix?: string | null;
  localAgentLastSeenAt?: string | null;
  localAgentOnline?: boolean;
  lastSuccessfulDeliveryAt: string | null;
  lastFailedDeliveryAt: string | null;
  circuitBreaker: {
    state: 'closed' | 'open' | 'half-open';
    consecutiveFailures: number;
    openedAt?: string | null;
    nextAttemptAt?: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface EndpointTestConnectionResult {
  ok: boolean;
  reachable: boolean;
  ssrfSafe: boolean;
  statusCode: number | null;
  latencyMs: number;
  responsePreview?: string;
  message: string;
  suggestion?: string | null;
}

export interface EventItem {
  id: string;
  workspaceId: string;
  type: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  idempotencyKey?: string | null;
  payloadSizeBytes: number;
  status: 'accepted' | 'processing' | 'delivered' | 'partial_failure' | 'failed';
  createdAt: string;
}

export type DlqRecoveryStatus = 'none' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed';

export interface DeliveryItem {
  id: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
  eventType: string;
  status: 'queued' | 'processing' | 'retrying' | 'succeeded' | 'failed' | 'dlq' | 'cancelled';
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt?: string | null;
  lastAttemptAt?: string | null;
  completedAt?: string | null;
  lastHttpStatus?: number | null;
  lastError?: string | null;
  dlqReason?: string | null;
  dlqEnteredAt?: string | null;
  dlqRecoveryStatus?: DlqRecoveryStatus;
  dlqReplayCount?: number;
  lastDlqReplayedAt?: string | null;
  dlqRecoveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DlqSummary {
  inDlqCount: number;
  replayingCount: number;
  recoveredCount: number;
  reFailedCount: number;
  retentionDays: number;
}

export interface DeliveryAttemptItem {
  id: string;
  workspaceId: string;
  deliveryId: string;
  eventId: string;
  endpointId: string;
  attemptNumber: number;
  requestTimestamp: string;
  responseTimestamp: string;
  httpStatus?: number | null;
  responseBodyPreview?: string | null;
  responseHeadersPreview?: Record<string, string> | null;
  durationMs: number;
  errorMessage?: string | null;
  success: boolean;
  willRetry: boolean;
  nextRetryAt?: string | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  workspaceId: string;
  actorId: string;
  actorType: 'user' | 'api_key' | 'system';
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  correlationId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AnalyticsData {
  overview: {
    totalEvents: number;
    totalDeliveries: number;
    succeededDeliveries: number;
    failedDeliveries: number;
    dlqDeliveries: number;
    cancelledDeliveries?: number;
    pendingDeliveries: number;
    successRatePercent: number;
    failureRatePercent?: number;
    firstAttemptSuccessRatePercent?: number;
    avgLatencyMs: number;
    p50LatencyMs?: number;
    p95LatencyMs: number;
    p99LatencyMs?: number;
    totalAttempts: number;
    retryCount: number;
  };
  series: Array<{
    bucket: string;
    events: number;
    succeeded: number;
    failed: number;
    retrying: number;
    avgLatencyMs?: number;
  }>;
  endpointHealth: Array<{
    endpointId: string;
    url: string;
    status: string;
    circuitState: string;
    consecutiveFailures?: number;
    total: number;
    succeeded: number;
    failed: number;
    dlqCount?: number;
    successRatePercent: number;
    firstAttemptSuccessRatePercent?: number;
    avgLatencyMs: number;
    p95LatencyMs?: number;
    lastSuccessfulDeliveryAt?: string | null;
    lastFailedDeliveryAt?: string | null;
    recentHistory?: Array<{
      bucket: string;
      total: number;
      succeeded: number;
      failed: number;
    }>;
  }>;
  queue?: {
    mode: 'mongodb-queue' | 'local-queue-fallback';
    role?: string;
    inFlight: number;
    pendingLocalTimers: number;
    outboxBacklog: { pending: number; claimed: number; stuck: number };
    jobCounts?: {
      pending: number;
      delayed: number;
      processing: number;
      completed: number;
      dead: number;
      expiredLeases: number;
    };
  };
  dlqSummary?: DlqSummary;
}

export type AlertRuleType =
  | 'delivery_failed'
  | 'retry_exhausted'
  | 'endpoint_failing'
  | 'endpoint_recovered';

export type NotificationSeverity = 'info' | 'warning' | 'critical';

export interface AlertRuleItem {
  id: string;
  workspaceId: string;
  name: string;
  ruleType: AlertRuleType;
  enabled: boolean;
  endpointId?: string | null;
  consecutiveFailuresThreshold: number;
  failureRateThresholdPercent?: number | null;
  windowMinutes: number;
  cooldownMinutes: number;
  channels: {
    inApp: boolean;
    email: boolean;
  };
  lastTriggeredAt?: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  workspaceId: string;
  userId: string;
  ruleId?: string | null;
  category: AlertRuleType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  dedupeKey: string;
  endpointId?: string | null;
  deliveryId?: string | null;
  eventId?: string | null;
  metadata: Record<string, unknown>;
  readAt?: string | null;
  emailSent: boolean;
  createdAt: string;
}

export interface NotificationPreference {
  id: string;
  workspaceId: string;
  userId: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  notifyOnDeliveryFailed: boolean;
  notifyOnRetryExhausted: boolean;
  notifyOnEndpointFailing: boolean;
  notifyOnEndpointRecovered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HealthReadyInfo {
  status: string;
  role?: string;
  rolesActive?: {
    http: boolean;
    worker: boolean;
    outbox: boolean;
  };
  database: {
    healthy: boolean;
    mode: string;
    replicaSetTransactions: boolean;
  };
  rateLimiter?: {
    backend: 'mongodb' | 'local-fallback';
  };
  queue: {
    mode: string;
    role?: string;
    inFlight: number;
    pendingLocalTimers: number;
    outboxBacklog: { pending: number; claimed: number; stuck: number };
    jobCounts?: {
      pending: number;
      delayed: number;
      processing: number;
      completed: number;
      dead: number;
      expiredLeases: number;
    };
  };
  timestamp: string;
}

export interface TestReceiverCapture {
  id: string;
  token: string;
  workspaceId: string;
  endpointId: string;
  headers: Record<string, string>;
  body: string;
  signatureValid: boolean;
  signatureError?: string | null;
  simulatedStatus: number;
  receivedAt: string;
}

export type WorkspaceStreamMessage =
  | { kind: 'connected'; workspaceId: string; timestamp: string }
  | { kind: 'event.created'; workspaceId: string; event: EventItem; timestamp: string }
  | { kind: 'event.updated'; workspaceId: string; event: EventItem; timestamp: string }
  | { kind: 'delivery.updated'; workspaceId: string; delivery: DeliveryItem; timestamp: string }
  | {
      kind: 'notification.created';
      workspaceId: string;
      userId: string;
      notification: NotificationItem;
      timestamp: string;
    };
