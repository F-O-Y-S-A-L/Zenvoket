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
  | 'audit-logs'
  | 'profile'
  | 'security'
  | 'docs'
  | 'test-receiver';

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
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
  createdAt: string;
  updatedAt: string;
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
    pendingDeliveries: number;
    successRatePercent: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    totalAttempts: number;
    retryCount: number;
  };
  series: Array<{
    bucket: string;
    events: number;
    succeeded: number;
    failed: number;
    retrying: number;
  }>;
  endpointHealth: Array<{
    endpointId: string;
    url: string;
    status: string;
    circuitState: string;
    total: number;
    succeeded: number;
    failed: number;
    successRatePercent: number;
    avgLatencyMs: number;
  }>;
}

export interface HealthReadyInfo {
  status: string;
  database: {
    healthy: boolean;
    mode: string;
    replicaSetTransactions: boolean;
  };
  redis: {
    connected: boolean;
  };
  queue: {
    mode: string;
    inFlight: number;
    pendingLocalTimers: number;
    outboxBacklog: { pending: number; claimed: number; stuck: number };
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
