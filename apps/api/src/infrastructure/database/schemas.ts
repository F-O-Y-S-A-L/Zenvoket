import mongoose, { Schema } from 'mongoose';

const encryptedSecretSchema = new Schema(
  {
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    keyVersion: { type: String, required: true },
  },
  { _id: false }
);

const oauthIdentitySchema = new Schema(
  {
    provider: { type: String, enum: ['google', 'github'], required: true },
    providerUserId: { type: String, required: true },
    linkedAt: { type: String, required: true },
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: String, default: null },
    oauthProviders: { type: [oauthIdentitySchema], default: [] },
    deletionStatus: { type: String, enum: ['active', 'deleting'], default: 'active' },
    deletionStartedAt: { type: String, default: null },
  },
  { timestamps: true }
);
userSchema.index({ 'oauthProviders.provider': 1, 'oauthProviders.providerUserId': 1 });

const refreshTokenSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    userAgent: { type: String, default: '' },
    ipAddress: { type: String, default: '' },
    expiresAt: { type: String, required: true },
    revokedAt: { type: String, default: null },
    replacedByTokenId: { type: String, default: null },
    expiresAtDate: { type: Date, expires: 0 },
  },
  { timestamps: true }
);

const verificationTokenSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: String, required: true },
    usedAt: { type: String, default: null },
    expiresAtDate: { type: Date, expires: 0 },
  },
  { timestamps: true }
);

const pendingRegistrationSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    otpHash: { type: String, required: true },
    otpExpiresAt: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    resendAvailableAt: { type: String, required: true },
    otpIssuedAt: { type: String, required: true },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

const oauthStateSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    stateHash: { type: String, required: true, unique: true },
    provider: { type: String, enum: ['google', 'github'], required: true },
    purpose: { type: String, enum: ['login', 'delete_reauth'], required: true, default: 'login' },
    userId: { type: String, default: null },
    redirectUri: { type: String, required: true },
    targetOrigin: { type: String, required: true },
    codeVerifier: { type: String, default: null },
    nonceHash: { type: String, default: null },
    expiresAt: { type: String, required: true },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

const oauthExchangeTicketSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    ticketHash: { type: String, required: true, unique: true },
    purpose: { type: String, enum: ['login', 'delete_reauth'], required: true, default: 'login' },
    provider: { type: String, enum: ['google', 'github'], required: true },
    userId: { type: String, required: true, index: true },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    isNewUser: { type: Boolean, default: false },
    expiresAt: { type: String, required: true },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

const accountDeletionChallengeSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    kind: { type: String, enum: ['email_otp', 'oauth_reauth'], required: true },
    provider: { type: String, enum: ['google', 'github'], default: null },
    secretHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    resendAvailableAt: { type: String, default: null },
    expiresAt: { type: String, required: true },
    usedAt: { type: String, default: null },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);
accountDeletionChallengeSchema.index({ userId: 1, kind: 1, createdAt: -1 });

const workspaceSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    ownerId: { type: String, required: true, index: true },
    dlqRetentionDays: { type: Number, default: 30 },
    quotas: {
      maxEndpoints: { type: Number, default: 25 },
      maxEventsPerMonth: { type: Number, default: 100000 },
      maxDeliveriesPerMonth: { type: Number, default: 500000 },
      maxPayloadBytes: { type: Number, default: 262144 },
      maxMembers: { type: Number, default: 25 },
      maxConcurrentDeliveries: { type: Number, default: 20 },
    },
  },
  { timestamps: true }
);

const workspaceMembershipSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    userId: { type: String, required: true },
    role: { type: String, enum: ['Owner', 'Admin', 'Developer', 'Viewer'], required: true },
  },
  { timestamps: true }
);
workspaceMembershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
workspaceMembershipSchema.index({ userId: 1 });

const workspaceInvitationSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ['Owner', 'Admin', 'Developer', 'Viewer'], required: true },
    invitedByUserId: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'accepted', 'revoked', 'expired'], default: 'pending' },
    expiresAt: { type: String, required: true },
  },
  { timestamps: true }
);
workspaceInvitationSchema.index({ workspaceId: 1, email: 1, status: 1 });

const apiKeySchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    name: { type: String, required: true },
    keyPrefix: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true },
    scopes: { type: [String], default: [] },
    createdByUserId: { type: String, required: true },
    expiresAt: { type: String, default: null },
    revokedAt: { type: String, default: null },
    lastUsedAt: { type: String, default: null },
  },
  { timestamps: true }
);
apiKeySchema.index({ workspaceId: 1, createdAt: -1 });

const endpointSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    url: { type: String, required: true },
    description: { type: String, default: '' },
    status: { type: String, enum: ['enabled', 'disabled'], default: 'enabled' },
    deliveryMode: {
      type: String,
      enum: ['production', 'local_tunnel', 'local_agent', 'test_receiver'],
      default: 'production',
    },
    subscribedEventTypes: { type: [String], default: ['*'] },
    metadata: { type: Schema.Types.Mixed, default: {} },
    rateLimitPerMinute: { type: Number, default: 120 },
    timeoutMs: { type: Number, default: 5000 },
    maxConcurrency: { type: Number, default: 5 },
    encryptedSecret: { type: encryptedSecretSchema, required: true },
    previousEncryptedSecret: { type: encryptedSecretSchema, default: null },
    secretRotatedAt: { type: String, default: null },
    isBuiltInTestReceiver: { type: Boolean, default: false },
    testReceiverToken: { type: String, default: null },
    localAgentTokenHash: { type: String, default: null },
    localAgentTokenPrefix: { type: String, default: null },
    localAgentLastSeenAt: { type: String, default: null },
    lastSuccessfulDeliveryAt: { type: String, default: null },
    lastFailedDeliveryAt: { type: String, default: null },
    circuitBreaker: {
      state: { type: String, enum: ['closed', 'open', 'half-open'], default: 'closed' },
      consecutiveFailures: { type: Number, default: 0 },
      openedAt: { type: String, default: null },
      nextAttemptAt: { type: String, default: null },
    },
  },
  { timestamps: true }
);
endpointSchema.index({ workspaceId: 1, status: 1 });
endpointSchema.index({ workspaceId: 1, createdAt: -1 });
endpointSchema.index({ localAgentTokenHash: 1 }, { sparse: true });

const eventSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    type: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    idempotencyKey: { type: String, default: null },
    payloadSizeBytes: { type: Number, required: true },
    status: { type: String, enum: ['accepted', 'processing', 'delivered', 'partial_failure', 'failed'], default: 'accepted' },
  },
  { timestamps: true }
);
eventSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
eventSchema.index({ workspaceId: 1, type: 1, createdAt: -1 });
eventSchema.index({ workspaceId: 1, createdAt: -1 });

const deliverySchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    eventId: { type: String, required: true },
    endpointId: { type: String, required: true },
    eventType: { type: String, required: true },
    status: {
      type: String,
      enum: ['queued', 'processing', 'retrying', 'succeeded', 'failed', 'dlq', 'cancelled'],
      default: 'queued',
    },
    attemptCount: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    jobGeneration: { type: Number, default: 0 },
    nextAttemptAt: { type: String, default: null },
    lastAttemptAt: { type: String, default: null },
    completedAt: { type: String, default: null },
    lastHttpStatus: { type: Number, default: null },
    lastError: { type: String, default: null },
    dlqReason: { type: String, default: null },
    dlqEnteredAt: { type: String, default: null },
    dlqRecoveryStatus: {
      type: String,
      enum: ['none', 'in_dlq', 'replaying', 'recovered', 're_failed'],
      default: 'none',
    },
    dlqReplayCount: { type: Number, default: 0 },
    lastDlqReplayedAt: { type: String, default: null },
    dlqRecoveredAt: { type: String, default: null },
    leaseOwner: { type: String, default: null },
    leaseToken: { type: String, default: null },
    leaseExpiresAt: { type: String, default: null },
  },
  { timestamps: true }
);
deliverySchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
deliverySchema.index({ workspaceId: 1, status: 1, dlqEnteredAt: 1 });
deliverySchema.index({ workspaceId: 1, dlqRecoveryStatus: 1, updatedAt: -1 });
deliverySchema.index({ workspaceId: 1, endpointId: 1, createdAt: -1 });
deliverySchema.index({ workspaceId: 1, eventId: 1 });
deliverySchema.index({ status: 1, leaseExpiresAt: 1 });

const deliveryAttemptSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    deliveryId: { type: String, required: true },
    eventId: { type: String, required: true },
    endpointId: { type: String, required: true },
    attemptNumber: { type: Number, required: true },
    requestTimestamp: { type: String, required: true },
    responseTimestamp: { type: String, required: true },
    httpStatus: { type: Number, default: null },
    responseBodyPreview: { type: String, default: null },
    responseHeadersPreview: { type: Schema.Types.Mixed, default: null },
    durationMs: { type: Number, required: true },
    errorMessage: { type: String, default: null },
    success: { type: Boolean, required: true },
    willRetry: { type: Boolean, required: true },
    nextRetryAt: { type: String, default: null },
  },
  { timestamps: true }
);
deliveryAttemptSchema.index({ deliveryId: 1, attemptNumber: 1 }, { unique: true });
deliveryAttemptSchema.index({ workspaceId: 1, deliveryId: 1, attemptNumber: 1 });
deliveryAttemptSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

const outboxRecordSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    eventId: { type: String, required: true },
    deliveryId: { type: String, required: true },
    topic: { type: String, default: 'webhook.delivery' },
    payload: { type: Schema.Types.Mixed, required: true },
    status: { type: String, enum: ['pending', 'claimed', 'published', 'failed'], default: 'pending' },
    lockOwner: { type: String, default: null },
    lockedAt: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    publishedAt: { type: String, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true }
);
outboxRecordSchema.index({ status: 1, lockedAt: 1, createdAt: 1 });
outboxRecordSchema.index({ workspaceId: 1, deliveryId: 1 });

const auditLogSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    actorId: { type: String, required: true },
    actorType: { type: String, enum: ['user', 'api_key', 'system'], required: true },
    actorLabel: { type: String, required: true },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    correlationId: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);
auditLogSchema.index({ workspaceId: 1, createdAt: -1 });
auditLogSchema.index({ workspaceId: 1, action: 1, createdAt: -1 });

const testReceiverConfigSchema = new Schema(
  {
    token: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    endpointId: { type: String, required: true },
    responseStatus: { type: Number, default: 200 },
    delayMs: { type: Number, default: 0 },
    responseBody: { type: String, default: '{"ok":true}' },
  },
  { timestamps: true }
);

const testReceiverCaptureSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    token: { type: String, required: true, index: true },
    workspaceId: { type: String, required: true },
    endpointId: { type: String, required: true },
    headers: { type: Schema.Types.Mixed, default: {} },
    body: { type: String, default: '' },
    signatureValid: { type: Boolean, required: true },
    signatureError: { type: String, default: null },
    simulatedStatus: { type: Number, required: true },
    receivedAt: { type: String, required: true },
  },
  { timestamps: true }
);
testReceiverCaptureSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

const alertRuleSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    ruleType: {
      type: String,
      enum: ['delivery_failed', 'retry_exhausted', 'endpoint_failing', 'endpoint_recovered'],
      required: true,
    },
    enabled: { type: Boolean, default: true },
    endpointId: { type: String, default: null },
    consecutiveFailuresThreshold: { type: Number, default: 3 },
    failureRateThresholdPercent: { type: Number, default: null },
    windowMinutes: { type: Number, default: 15 },
    cooldownMinutes: { type: Number, default: 15 },
    channels: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
    },
    lastTriggeredAt: { type: String, default: null },
    createdByUserId: { type: String, required: true },
  },
  { timestamps: true }
);
alertRuleSchema.index({ workspaceId: 1, ruleType: 1, enabled: 1 });

const notificationSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    userId: { type: String, required: true },
    ruleId: { type: String, default: null },
    category: {
      type: String,
      enum: ['delivery_failed', 'retry_exhausted', 'endpoint_failing', 'endpoint_recovered'],
      required: true,
    },
    severity: { type: String, enum: ['info', 'warning', 'critical'], required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    dedupeKey: { type: String, required: true },
    endpointId: { type: String, default: null },
    deliveryId: { type: String, default: null },
    eventId: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
    readAt: { type: String, default: null },
    emailSent: { type: Boolean, default: false },
  },
  { timestamps: true }
);
notificationSchema.index({ workspaceId: 1, userId: 1, createdAt: -1 });
notificationSchema.index({ workspaceId: 1, userId: 1, readAt: 1 });

const notificationPreferenceSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    userId: { type: String, required: true },
    inAppEnabled: { type: Boolean, default: true },
    emailEnabled: { type: Boolean, default: true },
    notifyOnDeliveryFailed: { type: Boolean, default: true },
    notifyOnRetryExhausted: { type: Boolean, default: true },
    notifyOnEndpointFailing: { type: Boolean, default: true },
    notifyOnEndpointRecovered: { type: Boolean, default: true },
  },
  { timestamps: true }
);
notificationPreferenceSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

const alertDedupeSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    dedupeKey: { type: String, required: true },
    category: {
      type: String,
      enum: ['delivery_failed', 'retry_exhausted', 'endpoint_failing', 'endpoint_recovered'],
      required: true,
    },
    expiresAt: { type: String, required: true },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);
alertDedupeSchema.index({ workspaceId: 1, dedupeKey: 1 }, { unique: true });

const deliveryJobSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    jobKey: { type: String, required: true, unique: true },
    deliveryId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    eventId: { type: String, required: true },
    endpointId: { type: String, required: true },
    jobGeneration: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'cancelled', 'dead'],
      default: 'pending',
    },
    availableAt: { type: Date, required: true, default: Date.now },
    lockOwner: { type: String, default: null },
    lockedAt: { type: Date, default: null },
    leaseExpiresAt: { type: Date, default: null },
    attemptToken: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    lastError: { type: String, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
deliveryJobSchema.index({ status: 1, availableAt: 1, createdAt: 1 });
deliveryJobSchema.index({ status: 1, leaseExpiresAt: 1 });
deliveryJobSchema.index({ workspaceId: 1, status: 1 });
deliveryJobSchema.index({ endpointId: 1, status: 1 });
deliveryJobSchema.index({ deliveryId: 1, status: 1 });
deliveryJobSchema.index({ completedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

const rateLimitEntrySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    count: { type: Number, default: 0 },
    expiresAtDate: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true }
);

const realtimeEventSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    kind: { type: String, required: true },
    originInstanceId: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAtDate: { type: Date, default: Date.now, expires: 120 },
  },
  { timestamps: true }
);
realtimeEventSchema.index({ createdAtDate: 1, _id: 1 });
realtimeEventSchema.index({ workspaceId: 1, createdAtDate: 1 });

const changeStreamCursorSchema = new Schema(
  {
    streamKey: { type: String, required: true, unique: true },
    resumeToken: { type: Schema.Types.Mixed, required: true },
    updatedAtIso: { type: String, required: true },
  },
  { timestamps: true }
);

const workspaceUsageCounterSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true, index: true },
    monthKey: { type: String, required: true },
    eventsCount: { type: Number, default: 0 },
    deliveriesCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Models = {
  User: mongoose.models.User || mongoose.model('User', userSchema),
  RefreshToken: mongoose.models.RefreshToken || mongoose.model('RefreshToken', refreshTokenSchema),
  EmailVerificationToken:
    mongoose.models.EmailVerificationToken || mongoose.model('EmailVerificationToken', verificationTokenSchema),
  PasswordResetToken:
    mongoose.models.PasswordResetToken || mongoose.model('PasswordResetToken', verificationTokenSchema),
  PendingRegistration:
    mongoose.models.PendingRegistration ||
    mongoose.model('PendingRegistration', pendingRegistrationSchema),
  OAuthState: mongoose.models.OAuthState || mongoose.model('OAuthState', oauthStateSchema),
  OAuthExchangeTicket:
    mongoose.models.OAuthExchangeTicket ||
    mongoose.model('OAuthExchangeTicket', oauthExchangeTicketSchema),
  AccountDeletionChallenge:
    mongoose.models.AccountDeletionChallenge ||
    mongoose.model('AccountDeletionChallenge', accountDeletionChallengeSchema),
  Workspace: mongoose.models.Workspace || mongoose.model('Workspace', workspaceSchema),
  WorkspaceMembership:
    mongoose.models.WorkspaceMembership || mongoose.model('WorkspaceMembership', workspaceMembershipSchema),
  WorkspaceInvitation:
    mongoose.models.WorkspaceInvitation || mongoose.model('WorkspaceInvitation', workspaceInvitationSchema),
  ApiKey: mongoose.models.ApiKey || mongoose.model('ApiKey', apiKeySchema),
  Endpoint: mongoose.models.Endpoint || mongoose.model('Endpoint', endpointSchema),
  Event: mongoose.models.Event || mongoose.model('Event', eventSchema),
  Delivery: mongoose.models.Delivery || mongoose.model('Delivery', deliverySchema),
  DeliveryAttempt: mongoose.models.DeliveryAttempt || mongoose.model('DeliveryAttempt', deliveryAttemptSchema),
  OutboxRecord: mongoose.models.OutboxRecord || mongoose.model('OutboxRecord', outboxRecordSchema),
  DeliveryJob: mongoose.models.DeliveryJob || mongoose.model('DeliveryJob', deliveryJobSchema),
  RateLimitEntry: mongoose.models.RateLimitEntry || mongoose.model('RateLimitEntry', rateLimitEntrySchema),
  RealtimeEvent: mongoose.models.RealtimeEvent || mongoose.model('RealtimeEvent', realtimeEventSchema),
  ChangeStreamCursor:
    mongoose.models.ChangeStreamCursor || mongoose.model('ChangeStreamCursor', changeStreamCursorSchema),
  WorkspaceUsageCounter:
    mongoose.models.WorkspaceUsageCounter ||
    mongoose.model('WorkspaceUsageCounter', workspaceUsageCounterSchema),
  AuditLog: mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema),
  TestReceiverConfig:
    mongoose.models.TestReceiverConfig || mongoose.model('TestReceiverConfig', testReceiverConfigSchema),
  TestReceiverCapture:
    mongoose.models.TestReceiverCapture || mongoose.model('TestReceiverCapture', testReceiverCaptureSchema),
  AlertRule: mongoose.models.AlertRule || mongoose.model('AlertRule', alertRuleSchema),
  Notification: mongoose.models.Notification || mongoose.model('Notification', notificationSchema),
  NotificationPreference:
    mongoose.models.NotificationPreference ||
    mongoose.model('NotificationPreference', notificationPreferenceSchema),
  AlertDedupe: mongoose.models.AlertDedupe || mongoose.model('AlertDedupe', alertDedupeSchema),
};
