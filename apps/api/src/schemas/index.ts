import { Schema } from 'mongoose';

export const UserSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    name: { type: String, required: true },
    passwordHash: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: String, default: null },
    oauthProviders: {
      type: [
        new Schema(
          {
            provider: { type: String, enum: ['google', 'github'], required: true },
            providerUserId: { type: String, required: true },
            linkedAt: { type: String, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    deletionStatus: { type: String, enum: ['active', 'deleting'], default: 'active' },
    deletionStartedAt: { type: String, default: null },
  },
  { timestamps: true }
);

export const PendingRegistrationSchema = new Schema(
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

export const RefreshTokenSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    revokedAt: { type: String, default: null },
    expiresAt: { type: String, required: true },
  },
  { timestamps: true }
);

export const WorkspaceSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

export const MembershipSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    userId: { type: String, required: true },
    role: { type: String, enum: ['Owner', 'Admin', 'Developer', 'Viewer'], required: true },
  },
  { timestamps: true }
);
MembershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export const ApiKeySchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    name: { type: String, required: true },
    keyPrefix: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true },
    scopes: { type: [String], default: [] },
    createdByUserId: { type: String, default: null },
    expiresAt: { type: String, default: null },
    revokedAt: { type: String, default: null },
    lastUsedAt: { type: String, default: null },
  },
  { timestamps: true }
);
ApiKeySchema.index({ workspaceId: 1, createdAt: -1 });

export const EndpointSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    url: { type: String, required: true },
    description: { type: String, default: '' },
    status: { type: String, enum: ['enabled', 'disabled'], default: 'enabled' },
    subscribedEventTypes: { type: [String], default: ['*'] },
    metadata: { type: Schema.Types.Mixed, default: {} },
    rateLimitPerMinute: { type: Number, default: 120 },
    timeoutMs: { type: Number, default: 5000 },
    maxConcurrency: { type: Number, default: 5 },
    encryptedSecret: { type: Schema.Types.Mixed, required: true },
    previousEncryptedSecret: { type: Schema.Types.Mixed, default: null },
    secretRotatedAt: { type: String, default: null },
    lastSuccessfulDeliveryAt: { type: String, default: null },
    lastFailedDeliveryAt: { type: String, default: null },
    circuitBreaker: {
      type: Schema.Types.Mixed,
      default: { state: 'closed', consecutiveFailures: 0, openedAt: null, nextAttemptAt: null },
    },
  },
  { timestamps: true }
);
EndpointSchema.index({ workspaceId: 1, status: 1 });

export const EventSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    type: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    idempotencyKey: { type: String, default: null },
    payloadSizeBytes: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['accepted', 'processing', 'delivered', 'partial_failure', 'failed'],
      default: 'processing',
    },
  },
  { timestamps: true }
);
EventSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
EventSchema.index({ workspaceId: 1, createdAt: -1 });

export const DeliverySchema = new Schema(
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
    nextAttemptAt: { type: String, default: null },
    lastAttemptAt: { type: String, default: null },
    completedAt: { type: String, default: null },
    lastHttpStatus: { type: Number, default: null },
    lastError: { type: String, default: null },
    dlqReason: { type: String, default: null },
    dlqEnteredAt: { type: String, default: null },
  },
  { timestamps: true }
);
DeliverySchema.index({ workspaceId: 1, status: 1, createdAt: -1 });

export const DeliveryAttemptSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    deliveryId: { type: String, required: true },
    eventId: { type: String, default: null },
    endpointId: { type: String, default: null },
    attemptNumber: { type: Number, required: true },
    requestTimestamp: { type: String, default: null },
    responseTimestamp: { type: String, default: null },
    httpStatus: { type: Number, default: null },
    durationMs: { type: Number, required: true },
    success: { type: Boolean, required: true },
    willRetry: { type: Boolean, default: false },
    nextRetryAt: { type: String, default: null },
    errorMessage: { type: String, default: null },
    responseBodyPreview: { type: String, default: null },
    responseHeadersPreview: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);
DeliveryAttemptSchema.index({ workspaceId: 1, deliveryId: 1, attemptNumber: 1 });

export const OutboxRecordSchema = new Schema(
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
OutboxRecordSchema.index({ status: 1, lockedAt: 1, createdAt: 1 });

export const AuditLogSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    actorId: { type: String, required: true },
    actorLabel: { type: String, default: '' },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);
AuditLogSchema.index({ workspaceId: 1, createdAt: -1 });

export const VerificationTokenSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: String, required: true },
    usedAt: { type: String, default: null },
  },
  { timestamps: true }
);

export const WorkspaceInvitationSchema = new Schema(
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

export const TestReceiverConfigSchema = new Schema(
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

export const TestReceiverCaptureSchema = new Schema(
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
