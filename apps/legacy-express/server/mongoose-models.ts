import mongoose, { Schema } from "mongoose";

import type {
  EndpointDoc,
  EventDoc,
  DeliveryDoc,
  DeliveryAttemptDoc,
  OutboxRecordDoc,
  AuditLogDoc,
  TestReceiverConfigDoc,
  TestReceiverCaptureDoc,
  UserDoc,
  RefreshTokenDoc,
  VerificationTokenDoc,
  PendingRegistrationDoc,
  WorkspaceQuotas,
  WorkspaceDoc,
  WorkspaceMembershipDoc,
  WorkspaceInvitationDoc,
  ApiKeyDoc,
  CircuitBreakerState,
  OAuthIdentity
} from "./types.ts";

const encryptedSecretSchema = new Schema(
  {
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    keyVersion: { type: String, required: true },
  },
  { _id: false },
);

const oauthIdentitySchema = new Schema<OAuthIdentity>(
  {
    provider: { type: String, enum: ["google", "github"], required: true },
    providerUserId: { type: String, required: true },
    linkedAt: { type: String, required: true },
  },
  { _id: false },
);

const userSchema = new Schema<UserDoc>(
  {
    id: { type: String, required: true, unique: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: String, default: null },
    oauthProviders: { type: [oauthIdentitySchema], default: [] },
    deletionStatus: {
      type: String,
      enum: ["active", "deleting"],
      default: "active",
    },
    deletionStartedAt: { type: String, default: null },
  },
  { timestamps: true },
);
userSchema.index({
  "oauthProviders.provider": 1,
  "oauthProviders.providerUserId": 1,
});

const refreshTokenSchema = new Schema<RefreshTokenDoc>(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    userAgent: { type: String, default: "" },
    ipAddress: { type: String, default: "" },
    expiresAt: { type: String, required: true },
    revokedAt: { type: String, default: null },
    replacedByTokenId: { type: String, default: null },
    expiresAtDate: { type: Date, expires: 0 },
  },
  { timestamps: true },
);

const verificationTokenSchema = new Schema<VerificationTokenDoc>(
  {
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: String, required: true },
    usedAt: { type: String, default: null },
    expiresAtDate: { type: Date, expires: 0 },
  },
  { timestamps: true },
);

const pendingRegistrationSchema = new Schema<PendingRegistrationDoc>(
  {
    id: { type: String, required: true, unique: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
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
  { timestamps: true },
);

const workspaceSchema = new Schema<WorkspaceDoc>(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    ownerId: { type: String, required: true, index: true },
    quotas: {
      maxEndpoints: { type: Number, default: 25 },
      maxEventsPerMonth: { type: Number, default: 100000 },
      maxDeliveriesPerMonth: { type: Number, default: 500000 },
      maxPayloadBytes: { type: Number, default: 262144 },
      maxMembers: { type: Number, default: 25 },
      maxConcurrentDeliveries: { type: Number, default: 20 },
    },
  },
  { timestamps: true },
);

const workspaceMembershipSchema = new Schema<WorkspaceMembershipDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    userId: { type: String, required: true },
    role: {
      type: String,
      enum: ["Owner", "Admin", "Developer", "Viewer"],
      required: true,
    },
  },
  { timestamps: true },
);
workspaceMembershipSchema.index(
  { workspaceId: 1, userId: 1 },
  { unique: true },
);
workspaceMembershipSchema.index({ userId: 1 });

const workspaceInvitationSchema = new Schema<WorkspaceInvitationDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: {
      type: String,
      enum: ["Owner", "Admin", "Developer", "Viewer"],
      required: true,
    },
    invitedByUserId: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "revoked", "expired"],
      default: "pending",
    },
    expiresAt: { type: String, required: true },
  },
  { timestamps: true },
);
workspaceInvitationSchema.index({ workspaceId: 1, email: 1, status: 1 });

const apiKeySchema = new Schema<ApiKeyDoc>(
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
  { timestamps: true },
);
apiKeySchema.index({ workspaceId: 1, createdAt: -1 });

const endpointSchema = new Schema<EndpointDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    url: { type: String, required: true },
    description: { type: String, default: "" },
    status: { type: String, enum: ["enabled", "disabled"], default: "enabled" },
    subscribedEventTypes: { type: [String], default: ["*"] },
    metadata: { type: Schema.Types.Mixed, default: {} },
    rateLimitPerMinute: { type: Number, default: 120 },
    timeoutMs: { type: Number, default: 5000 },
    maxConcurrency: { type: Number, default: 5 },
    encryptedSecret: { type: encryptedSecretSchema, required: true },
    previousEncryptedSecret: { type: encryptedSecretSchema, default: null },
    secretRotatedAt: { type: String, default: null },
    isBuiltInTestReceiver: { type: Boolean, default: false },
    testReceiverToken: { type: String, default: null },
    lastSuccessfulDeliveryAt: { type: String, default: null },
    lastFailedDeliveryAt: { type: String, default: null },
    circuitBreaker: {
      state: {
        type: String,
        enum: ["closed", "open", "half-open"],
        default: "closed",
      },
      consecutiveFailures: { type: Number, default: 0 },
      openedAt: { type: String, default: null },
      nextAttemptAt: { type: String, default: null },
    },
  },
  { timestamps: true },
);
endpointSchema.index({ workspaceId: 1, status: 1 });
endpointSchema.index({ workspaceId: 1, createdAt: -1 });

const eventSchema = new Schema<EventDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    type: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    idempotencyKey: { type: String, default: null },
    payloadSizeBytes: { type: Number, required: true },
    status: {
      type: String,
      enum: [
        "accepted",
        "processing",
        "delivered",
        "partial_failure",
        "failed",
      ],
      default: "accepted",
    },
  },
  { timestamps: true },
);
eventSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  },
);
eventSchema.index({ workspaceId: 1, type: 1, createdAt: -1 });
eventSchema.index({ workspaceId: 1, createdAt: -1 });

const deliverySchema = new Schema<DeliveryDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    eventId: { type: String, required: true },
    endpointId: { type: String, required: true },
    eventType: { type: String, required: true },
    status: {
      type: String,
      enum: [
        "queued",
        "processing",
        "retrying",
        "succeeded",
        "failed",
        "dlq",
        "cancelled",
      ],
      default: "queued",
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
  { timestamps: true },
);
deliverySchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
deliverySchema.index({ workspaceId: 1, endpointId: 1, createdAt: -1 });
deliverySchema.index({ workspaceId: 1, eventId: 1 });

const deliveryAttemptSchema = new Schema<DeliveryAttemptDoc>(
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
  { timestamps: true },
);
deliveryAttemptSchema.index({
  workspaceId: 1,
  deliveryId: 1,
  attemptNumber: 1,
});
deliveryAttemptSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 30 },
);

const outboxRecordSchema = new Schema<OutboxRecordDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    eventId: { type: String, required: true },
    deliveryId: { type: String, required: true },
    topic: { type: String, default: "webhook.delivery" },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ["pending", "claimed", "published", "failed"],
      default: "pending",
    },
    lockOwner: { type: String, default: null },
    lockedAt: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    publishedAt: { type: String, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);
outboxRecordSchema.index({ status: 1, lockedAt: 1, createdAt: 1 });
outboxRecordSchema.index({ workspaceId: 1, deliveryId: 1 });

const auditLogSchema = new Schema<AuditLogDoc>(
  {
    id: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    actorId: { type: String, required: true },
    actorType: {
      type: String,
      enum: ["user", "api_key", "system"],
      required: true,
    },
    actorLabel: { type: String, required: true },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    correlationId: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);
auditLogSchema.index({ workspaceId: 1, createdAt: -1 });
auditLogSchema.index({ workspaceId: 1, action: 1, createdAt: -1 });

const testReceiverConfigSchema = new Schema<TestReceiverConfigDoc>(
  {
    token: { type: String, required: true, unique: true },
    workspaceId: { type: String, required: true },
    endpointId: { type: String, required: true },
    responseStatus: { type: Number, default: 200 },
    delayMs: { type: Number, default: 0 },
    responseBody: { type: String, default: '{"ok":true}' },
  },
  { timestamps: true },
);

const testReceiverCaptureSchema = new Schema<TestReceiverCaptureDoc>(
  {
    id: { type: String, required: true, unique: true },
    token: { type: String, required: true, index: true },
    workspaceId: { type: String, required: true },
    endpointId: { type: String, required: true },
    headers: { type: Schema.Types.Mixed, default: {} },
    body: { type: String, default: "" },
    signatureValid: { type: Boolean, required: true },
    signatureError: { type: String, default: null },
    simulatedStatus: { type: Number, required: true },
    receivedAt: { type: String, required: true },
  },
  { timestamps: true },
);
testReceiverCaptureSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 7 },
);

const UserModel: mongoose.Model<UserDoc> = mongoose.models.User
  ? mongoose.model<UserDoc>("User")
  : mongoose.model<UserDoc>("User", userSchema);

const PendingRegistrationModel: mongoose.Model<PendingRegistrationDoc> =
  mongoose.models.PendingRegistration
    ? mongoose.model<PendingRegistrationDoc>("PendingRegistration")
    : mongoose.model<PendingRegistrationDoc>(
        "PendingRegistration",
        pendingRegistrationSchema,
      );

const WorkspaceModel: mongoose.Model<WorkspaceDoc> = mongoose.models.Workspace
  ? mongoose.model<WorkspaceDoc>("Workspace")
  : mongoose.model<WorkspaceDoc>("Workspace", workspaceSchema);

const WorkspaceMembershipModel: mongoose.Model<WorkspaceMembershipDoc> =
  mongoose.models.WorkspaceMembership
    ? mongoose.model<WorkspaceMembershipDoc>("WorkspaceMembership")
    : mongoose.model<WorkspaceMembershipDoc>(
        "WorkspaceMembership",
        workspaceMembershipSchema,
      );

const RefreshTokenModel: mongoose.Model<RefreshTokenDoc> = mongoose.models
  .RefreshToken
  ? mongoose.model<RefreshTokenDoc>("RefreshToken")
  : mongoose.model<RefreshTokenDoc>("RefreshToken", refreshTokenSchema);

const EmailVerificationTokenModel: mongoose.Model<VerificationTokenDoc> =
  mongoose.models.EmailVerificationToken
    ? mongoose.model<VerificationTokenDoc>("EmailVerificationToken")
    : mongoose.model<VerificationTokenDoc>(
        "EmailVerificationToken",
        verificationTokenSchema,
      );

const PasswordResetTokenModel: mongoose.Model<VerificationTokenDoc> = mongoose
  .models.PasswordResetToken
  ? mongoose.model<VerificationTokenDoc>("PasswordResetToken")
  : mongoose.model<VerificationTokenDoc>(
      "PasswordResetToken",
      verificationTokenSchema,
    );

const WorkspaceInvitationModel: mongoose.Model<WorkspaceInvitationDoc> =
  mongoose.models.WorkspaceInvitation
    ? mongoose.model<WorkspaceInvitationDoc>("WorkspaceInvitation")
    : mongoose.model<WorkspaceInvitationDoc>(
        "WorkspaceInvitation",
        workspaceInvitationSchema,
      );

const ApiKeyModel: mongoose.Model<ApiKeyDoc> = mongoose.models.ApiKey
  ? mongoose.model<ApiKeyDoc>("ApiKey")
  : mongoose.model<ApiKeyDoc>("ApiKey", apiKeySchema);

const EndpointModel: mongoose.Model<EndpointDoc> = mongoose.models.Endpoint
  ? mongoose.model<EndpointDoc>("Endpoint")
  : mongoose.model<EndpointDoc>("Endpoint", endpointSchema);

const EventModel: mongoose.Model<EventDoc> = mongoose.models.Event
  ? mongoose.model<EventDoc>("Event")
  : mongoose.model<EventDoc>("Event", eventSchema);

const DeliveryModel: mongoose.Model<DeliveryDoc> = mongoose.models.Delivery
  ? mongoose.model<DeliveryDoc>("Delivery")
  : mongoose.model<DeliveryDoc>("Delivery", deliverySchema);

const DeliveryAttemptModel: mongoose.Model<DeliveryAttemptDoc> = mongoose.models
  .DeliveryAttempt
  ? mongoose.model<DeliveryAttemptDoc>("DeliveryAttempt")
  : mongoose.model<DeliveryAttemptDoc>(
      "DeliveryAttempt",
      deliveryAttemptSchema,
    );

const OutboxRecordModel: mongoose.Model<OutboxRecordDoc> = mongoose.models
  .OutboxRecord
  ? mongoose.model<OutboxRecordDoc>("OutboxRecord")
  : mongoose.model<OutboxRecordDoc>("OutboxRecord", outboxRecordSchema);

const AuditLogModel: mongoose.Model<AuditLogDoc> = mongoose.models.AuditLog
  ? mongoose.model<AuditLogDoc>("AuditLog")
  : mongoose.model<AuditLogDoc>("AuditLog", auditLogSchema);

const TestReceiverConfigModel: mongoose.Model<TestReceiverConfigDoc> = mongoose
  .models.TestReceiverConfig
  ? mongoose.model<TestReceiverConfigDoc>("TestReceiverConfig")
  : mongoose.model<TestReceiverConfigDoc>(
      "TestReceiverConfig",
      testReceiverConfigSchema,
    );

const TestReceiverCaptureModel: mongoose.Model<TestReceiverCaptureDoc> =
  mongoose.models.TestReceiverCapture
    ? mongoose.model<TestReceiverCaptureDoc>("TestReceiverCapture")
    : mongoose.model<TestReceiverCaptureDoc>(
        "TestReceiverCapture",
        testReceiverCaptureSchema,
      );

export const Models = {
  User: UserModel,
  RefreshToken: RefreshTokenModel,
  EmailVerificationToken: EmailVerificationTokenModel,
  PasswordResetToken: PasswordResetTokenModel,
  PendingRegistration: PendingRegistrationModel,
  Workspace: WorkspaceModel,
  WorkspaceMembership: WorkspaceMembershipModel,
  WorkspaceInvitation: WorkspaceInvitationModel,
  ApiKey: ApiKeyModel,

  Endpoint: EndpointModel,
  Event: EventModel,
  Delivery: DeliveryModel,
  DeliveryAttempt: DeliveryAttemptModel,
  OutboxRecord: OutboxRecordModel,
  AuditLog: AuditLogModel,
  TestReceiverConfig: TestReceiverConfigModel,
  TestReceiverCapture: TestReceiverCaptureModel,
};
