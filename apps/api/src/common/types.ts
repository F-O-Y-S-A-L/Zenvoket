import type { Request } from 'express';

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export type WorkspaceRole = 'Owner' | 'Admin' | 'Developer' | 'Viewer';

export const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  Viewer: 1,
  Developer: 2,
  Admin: 3,
  Owner: 4,
};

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
}

export interface VerificationTokenDoc {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt?: string | null;
  createdAt: string;
}

export type OAuthStatePurpose = 'login' | 'delete_reauth';

export interface OAuthStateDoc {
  id: string;
  stateHash: string;
  provider: OAuthProvider;
  purpose: OAuthStatePurpose;
  userId?: string | null;
  redirectUri: string;
  targetOrigin: string;
  codeVerifier?: string | null;
  nonceHash?: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface OAuthExchangeTicketDoc {
  id: string;
  ticketHash: string;
  purpose: OAuthStatePurpose;
  provider: OAuthProvider;
  userId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  isNewUser: boolean;
  expiresAt: string;
  createdAt: string;
}

export type AccountDeletionChallengeKind = 'email_otp' | 'oauth_reauth';

export interface AccountDeletionChallengeDoc {
  id: string;
  userId: string;
  kind: AccountDeletionChallengeKind;
  provider?: OAuthProvider | null;
  secretHash: string;
  attempts: number;
  maxAttempts: number;
  resendAvailableAt?: string | null;
  expiresAt: string;
  usedAt?: string | null;
  createdAt: string;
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
  dlqRetentionDays?: number;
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

export type EndpointDeliveryMode = 'production' | 'local_tunnel' | 'local_agent' | 'test_receiver';

export interface EndpointDoc {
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
  encryptedSecret: EncryptedSecret;
  previousEncryptedSecret?: EncryptedSecret | null;
  secretRotatedAt?: string | null;
  isBuiltInTestReceiver: boolean;
  testReceiverToken?: string | null;
  localAgentTokenHash?: string | null;
  localAgentTokenPrefix?: string | null;
  localAgentLastSeenAt?: string | null;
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

export type DlqRecoveryStatus = 'none' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed';

export interface DeliveryDoc {
  id: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
  eventType: string;
  status: DeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  jobGeneration?: number;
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
  leaseOwner?: string | null;
  leaseToken?: string | null;
  leaseExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DeliveryJobStatus = 'pending' | 'processing' | 'completed' | 'cancelled' | 'dead';

export interface DeliveryJobDoc {
  id: string;
  jobKey: string;
  deliveryId: string;
  workspaceId: string;
  eventId: string;
  endpointId: string;
  jobGeneration?: number;
  status: DeliveryJobStatus;
  availableAt: string;
  lockOwner?: string | null;
  lockedAt?: string | null;
  leaseExpiresAt?: string | null;
  attemptToken?: string | null;
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  completedAt?: string | null;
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
    jobGeneration?: number;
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

export type AlertRuleType =
  | 'delivery_failed'
  | 'retry_exhausted'
  | 'endpoint_failing'
  | 'endpoint_recovered';

export type NotificationSeverity = 'info' | 'warning' | 'critical';

export interface AlertRuleDoc {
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

export interface NotificationDoc {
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

export interface NotificationPreferenceDoc {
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

export interface AlertDedupeDoc {
  id: string;
  workspaceId: string;
  dedupeKey: string;
  category: AlertRuleType;
  expiresAt: string;
  createdAt: string;
}

export interface AuthContext {
  kind: 'user' | 'api_key';
  user?: UserDoc;
  apiKey?: {
    id: string;
    workspaceId: string;
    name: string;
    scopes: string[];
  };
  correlationId: string;
}

export interface WorkspaceAccessContext {
  workspaceId: string;
  role: WorkspaceRole;
}

export interface RequestWithContext extends Request {
  correlationId?: string;
  rawBody?: string;
  auth?: AuthContext;
  workspaceAccess?: WorkspaceAccessContext;
}

export type AccountDeletionStepName =
  | 'revoke_auth_and_tokens'
  | 'purge_solo_workspace_delivery_pipeline'
  | 'purge_keys_invitations_memberships'
  | 'sanitize_and_purge_audit_logs'
  | 'delete_solo_workspaces_and_user';

export interface AccountDeletionExecutionHooks {
  onBeforeStep?: (step: AccountDeletionStepName) => Promise<void> | void;
}

export interface EligibleTransferTarget {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
}

export interface BlockingWorkspaceInfo {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  memberCount: number;
  eligibleTransferTargets: EligibleTransferTarget[];
}

export interface WorkspaceDeletionSummaryItem {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role?: WorkspaceRole;
}

export interface AffectedSharedWorkspaceApiKeySummary {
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
}

export interface AccountDeletionPreflight {
  canDelete: boolean;
  blockingOwnedSharedWorkspaces: BlockingWorkspaceInfo[];
  soloWorkspacesToDelete: WorkspaceDeletionSummaryItem[];
  sharedMemberWorkspacesToLeave: WorkspaceDeletionSummaryItem[];
  affectedSharedWorkspaceApiKeys: AffectedSharedWorkspaceApiKeySummary[];
  authMethods: {
    hasPassword: boolean;
    oauthProviders: OAuthProvider[];
    canUseEmailOtp: boolean;
  };
}

export interface UserDataPresenceReport {
  users: number;
  pendingRegistrations: number;
  refreshTokens: number;
  emailVerificationTokens: number;
  passwordResetTokens: number;
  apiKeysByUserOrSolo: number;
  membershipsByUserOrSolo: number;
  invitationsByUserEmailOrSolo: number;
  soloWorkspaces: number;
  endpointsInSolo: number;
  eventsInSolo: number;
  deliveriesInSolo: number;
  deliveryAttemptsInSolo: number;
  outboxInSolo: number;
  auditLogsInSolo: number;
  testReceiverConfigsInSolo: number;
  testReceiverCapturesInSolo: number;
  notificationsByUserOrSolo?: number;
  alertRulesInSolo?: number;
  notificationPreferencesByUserOrSolo?: number;
}
