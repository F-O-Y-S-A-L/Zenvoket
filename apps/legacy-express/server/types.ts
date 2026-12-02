import type { EncryptedSecret } from './crypto.ts';

export type WorkspaceRole = 'Owner' | 'Admin' | 'Developer' | 'Viewer';

export type DeliveryStatus =
  | 'queued'
  | 'processing'
  | 'retrying'
  | 'succeeded'
  | 'failed'
  | 'dlq'
  | 'cancelled';

export type EventStatus = 'accepted' | 'processing' | 'delivered' | 'partial_failure' | 'failed';

export type OAuthProvider = 'google' | 'github';

export interface OAuthIdentity {
  provider: OAuthProvider;
  providerUserId: string;
  linkedAt: string;
}

export interface UserDoc {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  emailVerified: boolean;
  emailVerifiedAt?: string | null;
  oauthProviders?: OAuthIdentity[];
  deletionStatus?: 'active' | 'deleting' | null;
  deletionStartedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RefreshTokenDoc {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  userAgent: string;
  ipAddress: string;
  expiresAt: string;
  revokedAt?: string | null;
  replacedByTokenId?: string | null;
  createdAt: string;
  expiresAtDate?: Date
}

export interface VerificationTokenDoc {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt?: string | null;
  createdAt: string;
  expiresAtDate?: Date
}

export interface PendingRegistrationDoc {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  otpHash: string;
  otpExpiresAt: string;
  attempts: number;
  maxAttempts: number;
  resendAvailableAt: string;
  otpIssuedAt: string;
  createdAt: string;
  updatedAt: string;
  expiresAtDate?: Date
}

export interface WorkspaceQuotas {
  maxEndpoints: number;
  maxEventsPerMonth: number;
  maxDeliveriesPerMonth: number;
  maxPayloadBytes: number;
  maxMembers: number;
  maxConcurrentDeliveries: number;
}

export interface WorkspaceDoc {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  quotas: WorkspaceQuotas;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMembershipDoc {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceInvitationDoc {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  invitedByUserId: string;
  tokenHash: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
}

export interface ApiKeyDoc {
  id: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  createdByUserId: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  lastUsedAt?: string | null;
  createdAt: string;
}

export interface CircuitBreakerState {
  state: 'closed' | 'open' | 'half-open';
  consecutiveFailures: number;
  openedAt?: string | null;
  nextAttemptAt?: string | null;
}

export interface EndpointDoc {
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
  encryptedSecret: EncryptedSecret;
  previousEncryptedSecret?: EncryptedSecret | null;
  secretRotatedAt?: string | null;
  isBuiltInTestReceiver: boolean;
  testReceiverToken?: string | null;
  lastSuccessfulDeliveryAt?: string | null;
  lastFailedDeliveryAt?: string | null;
  circuitBreaker: CircuitBreakerState;
  createdAt: string;
  updatedAt: string;
}

export interface EventDoc {
  id: string;
  workspaceId: string;
  type: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  idempotencyKey?: string | null;
  payloadSizeBytes: number;
  status: EventStatus;
  createdAt: string;
}

export interface DeliveryDoc {
  id: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
  eventType: string;
  status: DeliveryStatus;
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

export interface DeliveryAttemptDoc {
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

export interface OutboxRecordDoc {
  id: string;
  workspaceId: string;
  eventId: string;
  deliveryId: string;
  topic: 'webhook.delivery';
  payload: {
    deliveryId: string;
    workspaceId: string;
    eventId: string;
    endpointId: string;
  };
  status: 'pending' | 'claimed' | 'published' | 'failed';
  lockOwner?: string | null;
  lockedAt?: string | null;
  attempts: number;
  publishedAt?: string | null;
  lastError?: string | null;
  createdAt: string;
}

export interface AuditLogDoc {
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

export interface TestReceiverConfigDoc {
  token: string;
  workspaceId: string;
  endpointId: string;
  responseStatus: number;
  delayMs: number;
  responseBody: string;
}

export interface TestReceiverCaptureDoc {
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
