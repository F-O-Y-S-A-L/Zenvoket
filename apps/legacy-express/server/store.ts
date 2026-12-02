import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { config, logger } from "./config.ts";
import { Models } from "./mongoose-models.ts";
import type {
  ApiKeyDoc,
  AuditLogDoc,
  DeliveryAttemptDoc,
  DeliveryDoc,
  EndpointDoc,
  EventDoc,
  OAuthIdentity,
  OAuthProvider,
  OutboxRecordDoc,
  PendingRegistrationDoc,
  RefreshTokenDoc,
  TestReceiverCaptureDoc,
  TestReceiverConfigDoc,
  UserDoc,
  VerificationTokenDoc,
  WorkspaceDoc,
  WorkspaceInvitationDoc,
  WorkspaceMembershipDoc,
  WorkspaceRole,
} from "./types.ts";

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class PendingRegistrationExistsError extends ConflictError {
  readonly email: string;
  readonly expiresAt: string;
  readonly resendAvailableAt: string;

  constructor(params: {
    email: string;
    expiresAt: string;
    resendAvailableAt: string;
    message?: string;
  }) {
    super(
      params.message ||
        "A verification code has already been sent to this email. Please verify your code or resend after the cooldown.",
    );
    this.name = "PendingRegistrationExistsError";
    this.email = params.email;
    this.expiresAt = params.expiresAt;
    this.resendAvailableAt = params.resendAvailableAt;
  }
}

export type OtpErrorCode =
  | "NotFound"
  | "Expired"
  | "InvalidOtp"
  | "MaxAttemptsExceeded"
  | "CooldownActive";

export class OtpVerificationError extends Error {
  readonly code: OtpErrorCode;
  readonly statusCode: number;
  readonly remainingAttempts?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: OtpErrorCode,
    statusCode: number,
    message: string,
    extra?: { remainingAttempts?: number; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = "OtpVerificationError";
    this.code = code;
    this.statusCode = statusCode;
    this.remainingAttempts = extra?.remainingAttempts;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
  }
}

export type AccountDeletionStepName =
  | "revoke_auth_and_tokens"
  | "purge_solo_workspace_delivery_pipeline"
  | "purge_keys_invitations_memberships"
  | "sanitize_and_purge_audit_logs"
  | "delete_solo_workspaces_and_user";

export interface AccountDeletionExecutionHooks {
  onBeforeStep?: (step: AccountDeletionStepName) => Promise<void> | void;
}

export interface EligibleTransferTarget {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceMembershipDoc["role"];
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
  role?: WorkspaceMembershipDoc["role"];
}

export interface AccountDeletionPreflight {
  canDelete: boolean;
  blockingOwnedSharedWorkspaces: BlockingWorkspaceInfo[];
  soloWorkspacesToDelete: WorkspaceDeletionSummaryItem[];
  sharedMemberWorkspacesToLeave: WorkspaceDeletionSummaryItem[];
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
}

export function matchesEventType(
  subscriptions: string[],
  eventType: string,
): boolean {
  for (const pattern of subscriptions) {
    if (pattern === "*" || pattern === eventType) return true;
    if (pattern.endsWith(".*")) {
      const prefix = pattern.slice(0, -1); // keep trailing dot
      if (eventType.startsWith(prefix)) return true;
    }
  }
  return false;
}

interface LocalSnapshot {
  users: UserDoc[];
  pendingRegistrations: PendingRegistrationDoc[];
  refreshTokens: RefreshTokenDoc[];
  emailVerificationTokens: VerificationTokenDoc[];
  passwordResetTokens: VerificationTokenDoc[];
  workspaces: WorkspaceDoc[];
  memberships: WorkspaceMembershipDoc[];
  invitations: WorkspaceInvitationDoc[];
  apiKeys: ApiKeyDoc[];
  endpoints: EndpointDoc[];
  events: EventDoc[];
  deliveries: DeliveryDoc[];
  deliveryAttempts: DeliveryAttemptDoc[];
  outboxRecords: OutboxRecordDoc[];
  auditLogs: AuditLogDoc[];
  testReceiverConfigs: TestReceiverConfigDoc[];
  testReceiverCaptures: TestReceiverCaptureDoc[];
}

function emptySnapshot(): LocalSnapshot {
  return {
    users: [],
    pendingRegistrations: [],
    refreshTokens: [],
    emailVerificationTokens: [],
    passwordResetTokens: [],
    workspaces: [],
    memberships: [],
    invitations: [],
    apiKeys: [],
    endpoints: [],
    events: [],
    deliveries: [],
    deliveryAttempts: [],
    outboxRecords: [],
    auditLogs: [],
    testReceiverConfigs: [],
    testReceiverCaptures: [],
  };
}

function stripMongoFields<T>(doc: unknown): T {
  if (!doc) return doc as T;
  const obj =
    typeof (doc as { toObject?: () => Record<string, unknown> }).toObject ===
    "function"
      ? (doc as { toObject: () => Record<string, unknown> }).toObject()
      : { ...(doc as Record<string, unknown>) };
  delete obj._id;
  delete obj.__v;
  if (obj.createdAt instanceof Date)
    obj.createdAt = obj.createdAt.toISOString();
  if (obj.updatedAt instanceof Date)
    obj.updatedAt = obj.updatedAt.toISOString();
  return obj as T;
}

export class HookRelayStore {
  private useMongo = false;
  private mongoReplicaSet = false;
  private snapshot: LocalSnapshot = emptySnapshot();
  private txMutex: Promise<void> = Promise.resolve();
  private revokedUserIds = new Set<string>();
  private persistPath = path.resolve(
    process.cwd(),
    ".hookrelay-dev-store.json",
  );
  private persistTimer: NodeJS.Timeout | null = null;
  private pendingCleanupTimer: NodeJS.Timeout | null = null;
  private persistEnabled = process.env.HOOKRELAY_DISABLE_DISK_STORE !== "true";

  async init(): Promise<void> {
    const startCleanupTimer = () => {
      if (this.pendingCleanupTimer) clearInterval(this.pendingCleanupTimer);
      this.pendingCleanupTimer = setInterval(() => {
        void this.purgeExpiredPendingRegistrations().catch(() => undefined);
      }, 60_000);
      this.pendingCleanupTimer.unref();
    };

    if (config.mongodbUri) {
      try {
        await mongoose.connect(config.mongodbUri, {
          dbName: config.mongodbDbName,
          maxPoolSize: 20,
          serverSelectionTimeoutMS: 5000,
        });
        const admin = mongoose.connection.db?.admin();
        const hello = admin ? await admin.command({ hello: 1 }) : null;
        this.mongoReplicaSet = Boolean(hello?.setName);
        if (!this.mongoReplicaSet) {
          logger.warn(
            "Connected to MongoDB, but replica set was not detected. Multi-document transactions require a replica set.",
          );
        } else {
          logger.info(
            { setName: hello?.setName },
            "Connected to MongoDB replica set",
          );
        }
        this.useMongo = true;
        await Promise.all(
          Object.values(Models).map((m) =>
            m.syncIndexes().catch(() => undefined),
          ),
        );
        await this.purgeExpiredPendingRegistrations().catch(() => undefined);
        startCleanupTimer();
        return;
      } catch (err) {
        logger.warn(
          { err: (err as Error).message },
          "MongoDB connection failed; activating local ACID fallback",
        );
      }
    }

    if (this.persistEnabled && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, "utf8");
        const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
        this.snapshot = { ...emptySnapshot(), ...parsed };
      } catch (err) {
        logger.warn(
          { err: (err as Error).message },
          "Failed to load dev store snapshot; starting clean",
        );
      }
    }
    await this.purgeExpiredPendingRegistrations().catch(() => undefined);
    startCleanupTimer();
    logger.info(
      "HookRelay store initialized in local ACID transactional fallback mode",
    );
  }

  async close(): Promise<void> {
    if (this.pendingCleanupTimer) {
      clearInterval(this.pendingCleanupTimer);
      this.pendingCleanupTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.flushSync();
    if (this.useMongo && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }

  resetForTesting(): void {
    this.snapshot = emptySnapshot();
    this.revokedUserIds.clear();
  }

  isUserRevokedOrDeleting(userId: string): boolean {
    return this.revokedUserIds.has(userId);
  }

  getRuntimeInfo(): {
    mode: "mongodb" | "local-acid-fallback";
    replicaSetTransactions: boolean;
  } {
    return {
      mode: this.useMongo ? "mongodb" : "local-acid-fallback",
      replicaSetTransactions: this.useMongo ? this.mongoReplicaSet : true,
    };
  }

  isHealthy(): boolean {
    if (this.useMongo) {
      return mongoose.connection.readyState === 1;
    }
    return true;
  }

  private schedulePersist(): void {
    if (this.useMongo || !this.persistEnabled) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushSync();
    }, 150);
  }

  private flushSync(): void {
    if (this.useMongo || !this.persistEnabled) return;
    try {
      fs.writeFileSync(this.persistPath, JSON.stringify(this.snapshot), "utf8");
    } catch {
      // ignore non-critical dev persistence write failures
    }
  }

  private async runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.txMutex;
    this.txMutex = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    const backup = structuredClone(this.snapshot);
    try {
      const result = await fn();
      this.schedulePersist();
      return result;
    } catch (err) {
      this.snapshot = backup;
      throw err;
    } finally {
      release();
    }
  }

  // ---------------- USERS, PENDING REGISTRATIONS & AUTH ----------------

  async purgeExpiredPendingRegistrations(
    nowIso = new Date().toISOString(),
  ): Promise<number> {
    if (this.useMongo) {
      const res = await Models.PendingRegistration.deleteMany({
        otpExpiresAt: { $lte: nowIso },
      });
      return res.deletedCount || 0;
    }
    return this.runSerialized(async () => {
      const before = this.snapshot.pendingRegistrations.length;
      this.snapshot.pendingRegistrations =
        this.snapshot.pendingRegistrations.filter(
          (p) => p.otpExpiresAt > nowIso,
        );
      return before - this.snapshot.pendingRegistrations.length;
    });
  }

  async createPendingRegistration(params: {
    email: string;
    name: string;
    passwordHash: string;
    otpHash: string;
    otpExpiresAt: string;
    resendAvailableAt: string;
    maxAttempts: number;
  }): Promise<PendingRegistrationDoc> {
    const email = params.email.toLowerCase().trim();
    const now = new Date().toISOString();
    await this.purgeExpiredPendingRegistrations(now);

    const doc: PendingRegistrationDoc = {
      id: `preg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      email,
      name: params.name.trim(),
      passwordHash: params.passwordHash,
      otpHash: params.otpHash,
      otpExpiresAt: params.otpExpiresAt,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      resendAvailableAt: params.resendAvailableAt,
      otpIssuedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    if (this.useMongo) {
      const existingUser = await Models.User.findOne({ email }).lean();
      if (existingUser)
        throw new ConflictError("An account with this email already exists");

      const existingPending = await Models.PendingRegistration.findOne({
        email,
      }).lean();
      if (existingPending) {
        throw new PendingRegistrationExistsError({
          email,
          expiresAt: existingPending.otpExpiresAt,
          resendAvailableAt: existingPending.resendAvailableAt,
        });
      }

      try {
        const retentionExpiresAt = new Date(
          Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000,
        );
        await Models.PendingRegistration.create({
          ...doc,
          expiresAtDate: retentionExpiresAt,
        });
        return doc;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          const racedPending = await Models.PendingRegistration.findOne({
            email,
          }).lean();
          if (racedPending && racedPending.otpExpiresAt > now) {
            throw new PendingRegistrationExistsError({
              email,
              expiresAt: racedPending.otpExpiresAt,
              resendAvailableAt: racedPending.resendAvailableAt,
            });
          }
          if (racedPending && racedPending.otpExpiresAt <= now) {
            await Models.PendingRegistration.deleteOne({ id: racedPending.id });
            const retentionExpiresAt = new Date(
              Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000,
            );
            await Models.PendingRegistration.create({
              ...doc,
              expiresAtDate: retentionExpiresAt,
            });
            return doc;
          }
          throw new ConflictError("An account with this email already exists");
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError("An account with this email already exists");
      }
      const existingIdx = this.snapshot.pendingRegistrations.findIndex(
        (p) => p.email === email,
      );
      if (existingIdx !== -1) {
        const existingPending = this.snapshot.pendingRegistrations[existingIdx];
        if (existingPending.otpExpiresAt > now) {
          throw new PendingRegistrationExistsError({
            email,
            expiresAt: existingPending.otpExpiresAt,
            resendAvailableAt: existingPending.resendAvailableAt,
          });
        }
        this.snapshot.pendingRegistrations.splice(existingIdx, 1);
      }
      this.snapshot.pendingRegistrations.push(doc);
      return structuredClone(doc);
    });
  }

  async deletePendingRegistrationByEmail(email: string): Promise<void> {
    const norm = email.toLowerCase().trim();
    if (this.useMongo) {
      await Models.PendingRegistration.deleteOne({ email: norm });
      return;
    }
    await this.runSerialized(async () => {
      this.snapshot.pendingRegistrations =
        this.snapshot.pendingRegistrations.filter((p) => p.email !== norm);
    });
  }

  async findPendingRegistrationByEmail(
    email: string,
  ): Promise<PendingRegistrationDoc | null> {
    const norm = email.toLowerCase().trim();
    if (this.useMongo) {
      const found = await Models.PendingRegistration.findOne({
        email: norm,
      }).lean();
      return found ? stripMongoFields<PendingRegistrationDoc>(found) : null;
    }
    const found = this.snapshot.pendingRegistrations.find(
      (p) => p.email === norm,
    );
    return found ? structuredClone(found) : null;
  }

  async resendPendingRegistrationOtp(params: {
    email: string;
    newOtpHash: string;
    otpExpiresAt: string;
    resendAvailableAt: string;
  }): Promise<PendingRegistrationDoc> {
    const email = params.email.toLowerCase().trim();
    const now = new Date().toISOString();
    const retentionCutoff = new Date(
      Date.now() - 24 * 60 * 60 * 1000,
    ).toISOString();
    await this.purgeExpiredPendingRegistrations(retentionCutoff);

    if (this.useMongo) {
      const existingUser = await Models.User.findOne({ email }).lean();
      if (existingUser) {
        throw new ConflictError(
          "An account with this email is already verified",
        );
      }
      const pending = await Models.PendingRegistration.findOne({
        email,
      }).lean();
      if (!pending) {
        throw new OtpVerificationError(
          "NotFound",
          404,
          "No active pending registration found for this email. Please register again.",
        );
      }
      if (pending.resendAvailableAt > now) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(
            (Date.parse(pending.resendAvailableAt) - Date.now()) / 1000,
          ),
        );
        throw new OtpVerificationError(
          "CooldownActive",
          429,
          `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
          { retryAfterSeconds },
        );
      }
      const retentionExpiresAt = new Date(
        Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000,
      );
      const updated = await Models.PendingRegistration.findOneAndUpdate(
        { id: pending.id, resendAvailableAt: { $lte: now } },
        {
          $set: {
            otpHash: params.newOtpHash,
            otpExpiresAt: params.otpExpiresAt,
            expiresAtDate: retentionExpiresAt,
            attempts: 0,
            resendAvailableAt: params.resendAvailableAt,
            otpIssuedAt: now,
            updatedAt: now,
          },
        },
        { new: true },
      ).lean();
      if (!updated) {
        throw new OtpVerificationError(
          "CooldownActive",
          429,
          "Please wait before requesting another verification code.",
          { retryAfterSeconds: config.otpResendCooldownSeconds },
        );
      }
      return stripMongoFields<PendingRegistrationDoc>(updated);
    }

    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError(
          "An account with this email is already verified",
        );
      }
      const pending = this.snapshot.pendingRegistrations.find(
        (p) => p.email === email,
      );
      if (!pending) {
        throw new OtpVerificationError(
          "NotFound",
          404,
          "No active pending registration found for this email. Please register again.",
        );
      }
      if (pending.resendAvailableAt > now) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(
            (Date.parse(pending.resendAvailableAt) - Date.now()) / 1000,
          ),
        );
        throw new OtpVerificationError(
          "CooldownActive",
          429,
          `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
          { retryAfterSeconds },
        );
      }
      pending.otpHash = params.newOtpHash;
      pending.otpExpiresAt = params.otpExpiresAt;
      pending.attempts = 0;
      pending.resendAvailableAt = params.resendAvailableAt;
      pending.otpIssuedAt = now;
      pending.updatedAt = now;
      return structuredClone(pending);
    });
  }

  async verifyAndPromotePendingRegistration(params: {
    email: string;
    verifyOtp: (expectedHash: string) => boolean;
  }): Promise<{
    user: UserDoc;
    workspace: WorkspaceDoc;
    membership: WorkspaceMembershipDoc;
  }> {
    const email = params.email.toLowerCase().trim();
    const now = new Date().toISOString();

    type Outcome =
      | {
          ok: true;
          user: UserDoc;
          workspace: WorkspaceDoc;
          membership: WorkspaceMembershipDoc;
        }
      | {
          ok: false;
          kind: "conflict" | OtpErrorCode;
          statusCode: number;
          message: string;
          remainingAttempts?: number;
        };

    const buildPromotedDocs = (
      pending: Pick<PendingRegistrationDoc, "email" | "name" | "passwordHash">,
    ) => {
      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        email: pending.email,
        name: pending.name,
        passwordHash: pending.passwordHash,
        emailVerified: true,
        emailVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const baseSlug =
        pending.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "workspace";
      const workspace: WorkspaceDoc = {
        id: `ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        name: `${pending.name}'s Workspace`,
        slug: `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`,
        ownerId: user.id,
        quotas: {
          maxEndpoints: 25,
          maxEventsPerMonth: 100000,
          maxDeliveriesPerMonth: 500000,
          maxPayloadBytes: config.maxPayloadBytes,
          maxMembers: 25,
          maxConcurrentDeliveries: 20,
        },
        createdAt: now,
        updatedAt: now,
      };
      const membership: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        workspaceId: workspace.id,
        userId: user.id,
        role: "Owner",
        createdAt: now,
        updatedAt: now,
      };
      return { user, workspace, membership };
    };

    const unwrapOutcome = (outcome: Outcome) => {
      if (outcome.ok === true) {
        return {
          user: outcome.user,
          workspace: outcome.workspace,
          membership: outcome.membership,
        };
      }

      if (outcome.kind === "conflict") {
        throw new ConflictError(outcome.message);
      }

      throw new OtpVerificationError(
        outcome.kind,
        outcome.statusCode,
        outcome.message,
        {
          remainingAttempts: outcome.remainingAttempts,
        },
      );
    };

    if (this.useMongo) {
      const executeMongoPromote = async (
        session: mongoose.ClientSession | null,
      ): Promise<Outcome> => {
        const userQuery = Models.User.findOne({ email });
        if (session) userQuery.session(session);
        const existingUser = await userQuery.lean();
        if (existingUser) {
          return {
            ok: false,
            kind: "conflict",
            statusCode: 409,
            message: "An account with this email already exists",
          };
        }

        const pendingQuery = Models.PendingRegistration.findOne({ email });
        if (session) pendingQuery.session(session);
        const pending = await pendingQuery.lean();
        if (!pending) {
          return {
            ok: false,
            kind: "NotFound",
            statusCode: 400,
            message:
              "Verification code has expired or no pending registration exists. Please register again.",
          };
        }

        if (pending.otpExpiresAt <= now) {
          const delQ = Models.PendingRegistration.deleteOne({ id: pending.id });
          if (session) delQ.session(session);
          await delQ;
          return {
            ok: false,
            kind: "Expired",
            statusCode: 400,
            message: "Verification code has expired. Please register again.",
          };
        }

        if (pending.attempts >= pending.maxAttempts) {
          return {
            ok: false,
            kind: "MaxAttemptsExceeded",
            statusCode: 429,
            message:
              "Maximum verification attempts exceeded. Please request a new verification code.",
            remainingAttempts: 0,
          };
        }

        if (!params.verifyOtp(pending.otpHash)) {
          const updQ = Models.PendingRegistration.findOneAndUpdate(
            { id: pending.id, attempts: { $lt: pending.maxAttempts } },
            { $inc: { attempts: 1 }, $set: { updatedAt: now } },
            { new: true },
          );
          if (session) updQ.session(session);
          const updated = await updQ.lean();
          const currentAttempts = updated
            ? updated.attempts
            : pending.maxAttempts;
          const remainingAttempts = Math.max(
            0,
            pending.maxAttempts - currentAttempts,
          );
          if (currentAttempts >= pending.maxAttempts) {
            return {
              ok: false,
              kind: "MaxAttemptsExceeded",
              statusCode: 429,
              message:
                "Maximum verification attempts exceeded. Please request a new verification code.",
              remainingAttempts: 0,
            };
          }
          return {
            ok: false,
            kind: "InvalidOtp",
            statusCode: 400,
            message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
            remainingAttempts,
          };
        }

        const consumeQ = Models.PendingRegistration.findOneAndDelete({
          id: pending.id,
          otpHash: pending.otpHash,
          otpExpiresAt: { $gt: now },
          attempts: { $lt: pending.maxAttempts },
        });
        if (session) consumeQ.session(session);
        const consumed = await consumeQ.lean();
        if (!consumed) {
          return {
            ok: false,
            kind: "InvalidOtp",
            statusCode: 400,
            message: "Verification code is invalid, expired, or already used.",
          };
        }

        const docs = buildPromotedDocs({
          email: pending.email,
          name: pending.name,
          passwordHash: pending.passwordHash,
        });
        if (session) {
          await Models.User.create([docs.user], { session });
          await Models.Workspace.create([docs.workspace], { session });
          await Models.WorkspaceMembership.create([docs.membership], {
            session,
          });
        } else {
          await Models.User.create(docs.user);
          await Models.Workspace.create(docs.workspace);
          await Models.WorkspaceMembership.create(docs.membership);
        }
        return { ok: true, ...docs };
      };

      const session = this.mongoReplicaSet
        ? await mongoose.startSession()
        : null;
      try {
        if (session) {
          let outcome!: Outcome;
          await session.withTransaction(async () => {
            outcome = await executeMongoPromote(session);
          });
          return unwrapOutcome(outcome);
        }
        const outcome = await executeMongoPromote(null);
        return unwrapOutcome(outcome);
      } finally {
        if (session) await session.endSession();
      }
    }

    const outcome = await this.runSerialized<Outcome>(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        return {
          ok: false,
          kind: "conflict",
          statusCode: 409,
          message: "An account with this email already exists",
        };
      }

      const idx = this.snapshot.pendingRegistrations.findIndex(
        (p) => p.email === email,
      );
      if (idx === -1) {
        return {
          ok: false,
          kind: "NotFound",
          statusCode: 400,
          message:
            "Verification code has expired or no pending registration exists. Please register again.",
        };
      }

      const pending = this.snapshot.pendingRegistrations[idx];
      if (pending.otpExpiresAt <= now) {
        this.snapshot.pendingRegistrations.splice(idx, 1);
        return {
          ok: false,
          kind: "Expired",
          statusCode: 400,
          message: "Verification code has expired. Please register again.",
        };
      }

      if (pending.attempts >= pending.maxAttempts) {
        return {
          ok: false,
          kind: "MaxAttemptsExceeded",
          statusCode: 429,
          message:
            "Maximum verification attempts exceeded. Please request a new verification code.",
          remainingAttempts: 0,
        };
      }

      if (!params.verifyOtp(pending.otpHash)) {
        pending.attempts += 1;
        pending.updatedAt = now;
        const remainingAttempts = Math.max(
          0,
          pending.maxAttempts - pending.attempts,
        );
        if (pending.attempts >= pending.maxAttempts) {
          return {
            ok: false,
            kind: "MaxAttemptsExceeded",
            statusCode: 429,
            message:
              "Maximum verification attempts exceeded. Please request a new verification code.",
            remainingAttempts: 0,
          };
        }
        return {
          ok: false,
          kind: "InvalidOtp",
          statusCode: 400,
          message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
          remainingAttempts,
        };
      }

      this.snapshot.pendingRegistrations.splice(idx, 1);
      const docs = buildPromotedDocs(pending);
      this.snapshot.users.push(docs.user);
      this.snapshot.workspaces.push(docs.workspace);
      this.snapshot.memberships.push(docs.membership);
      return {
        ok: true,
        user: structuredClone(docs.user),
        workspace: structuredClone(docs.workspace),
        membership: structuredClone(docs.membership),
      };
    });

    return unwrapOutcome(outcome);
  }

  async createUser(
    input: Omit<UserDoc, "id" | "createdAt" | "updatedAt">,
  ): Promise<UserDoc> {
    const email = input.email.toLowerCase().trim();
    const now = new Date().toISOString();
    const doc: UserDoc = {
      ...input,
      email,
      id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      createdAt: now,
      updatedAt: now,
    };
    if (this.useMongo) {
      const existing = await Models.User.findOne({ email }).lean();
      if (existing)
        throw new ConflictError("An account with this email already exists");
      const created = await Models.User.create(doc);
      return stripMongoFields<UserDoc>(created);
    }
    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError("An account with this email already exists");
      }
      this.snapshot.users.push(doc);
      return structuredClone(doc);
    });
  }

  async findOrCreateOAuthUser(params: {
    provider: OAuthProvider;
    providerUserId: string;
    email: string;
    name: string;
    emailVerified: boolean;
  }): Promise<{
    user: UserDoc;
    workspace: WorkspaceDoc;
    workspaces: Array<WorkspaceDoc & { role: WorkspaceRole }>;
    isNewUser: boolean;
  }> {
    if (!params.emailVerified) {
      throw new OtpVerificationError(
        "InvalidOtp",
        400,
        "Your OAuth provider account must have a verified email address.",
      );
    }

    const email = params.email.toLowerCase().trim();
    const providerUserId = params.providerUserId.trim();
    const displayName =
      params.name.trim() || email.split("@")[0] || "HookRelay User";
    const now = new Date().toISOString();

    const buildDefaultWorkspaceAndMembership = (
      userId: string,
      ownerName: string,
    ) => {
      const baseSlug =
        ownerName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "workspace";
      const workspace: WorkspaceDoc = {
        id: `ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        name: `${ownerName}'s Workspace`,
        slug: `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`,
        ownerId: userId,
        quotas: {
          maxEndpoints: 25,
          maxEventsPerMonth: 100000,
          maxDeliveriesPerMonth: 500000,
          maxPayloadBytes: config.maxPayloadBytes,
          maxMembers: 25,
          maxConcurrentDeliveries: 20,
        },
        createdAt: now,
        updatedAt: now,
      };
      const membership: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        workspaceId: workspace.id,
        userId,
        role: "Owner",
        createdAt: now,
        updatedAt: now,
      };
      return { workspace, membership };
    };

    const mergeOAuthIdentity = (
      existing: OAuthIdentity[] | undefined,
    ): OAuthIdentity[] => {
      const list = Array.isArray(existing) ? [...existing] : [];
      if (
        !list.some(
          (i) =>
            i.provider === params.provider &&
            i.providerUserId === providerUserId,
        )
      ) {
        list.push({ provider: params.provider, providerUserId, linkedAt: now });
      }
      return list;
    };

    if (this.useMongo) {
      const byProvider = await Models.User.findOne({
        oauthProviders: {
          $elemMatch: { provider: params.provider, providerUserId },
        },
      }).lean();
      const byEmail = byProvider
        ? null
        : await Models.User.findOne({ email }).lean();
      const existingRaw = byProvider || byEmail;

      if (existingRaw) {
        const existing = stripMongoFields<UserDoc>(existingRaw);
        if (
          existing.deletionStatus === "deleting" ||
          this.isUserRevokedOrDeleting(existing.id)
        ) {
          throw new ConflictError(
            "This account is pending deletion and cannot sign in.",
          );
        }
        if (!byProvider && !existing.emailVerified) {
          throw new ConflictError(
            "An unverified account with this email already exists.",
          );
        }

        const updatedProviders = mergeOAuthIdentity(existing.oauthProviders);
        const updatedRaw = await Models.User.findOneAndUpdate(
          { id: existing.id },
          {
            $set: {
              oauthProviders: updatedProviders,
              emailVerified: true,
              emailVerifiedAt: existing.emailVerifiedAt || now,
              updatedAt: now,
            },
          },
          { new: true },
        ).lean();
        await Models.PendingRegistration.deleteMany({ email });

        const user = stripMongoFields<UserDoc>(updatedRaw || existingRaw);
        let workspaces = await this.listWorkspacesForUser(user.id);
        if (workspaces.length === 0) {
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(
            user.id,
            user.name,
          );
          await Models.Workspace.create(workspace);
          await Models.WorkspaceMembership.create(membership);
          workspaces = [{ ...workspace, role: "Owner" }];
        }
        return { user, workspace: workspaces[0], workspaces, isNewUser: false };
      }

      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        email,
        name: displayName,
        passwordHash: `!oauth!${crypto.randomBytes(32).toString("hex")}`,
        emailVerified: true,
        emailVerifiedAt: now,
        oauthProviders: [
          { provider: params.provider, providerUserId, linkedAt: now },
        ],
        deletionStatus: "active",
        deletionStartedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const { workspace, membership } = buildDefaultWorkspaceAndMembership(
        user.id,
        displayName,
      );

      const session = this.mongoReplicaSet
        ? await mongoose.startSession()
        : null;
      try {
        if (session) {
          await session.withTransaction(async () => {
            await Models.PendingRegistration.deleteMany({ email }, { session });
            await Models.User.create([user], { session });
            await Models.Workspace.create([workspace], { session });
            await Models.WorkspaceMembership.create([membership], { session });
          });
        } else {
          await Models.PendingRegistration.deleteMany({ email });
          await Models.User.create(user);
          await Models.Workspace.create(workspace);
          await Models.WorkspaceMembership.create(membership);
        }
      } finally {
        if (session) await session.endSession();
      }

      return {
        user,
        workspace,
        workspaces: [{ ...workspace, role: "Owner" }],
        isNewUser: true,
      };
    }

    return this.runSerialized(async () => {
      const existing =
        this.snapshot.users.find((u) =>
          u.oauthProviders?.some(
            (p) =>
              p.provider === params.provider &&
              p.providerUserId === providerUserId,
          ),
        ) || this.snapshot.users.find((u) => u.email === email);

      this.snapshot.pendingRegistrations =
        this.snapshot.pendingRegistrations.filter((p) => p.email !== email);

      if (existing) {
        if (
          existing.deletionStatus === "deleting" ||
          this.isUserRevokedOrDeleting(existing.id)
        ) {
          throw new ConflictError(
            "This account is pending deletion and cannot sign in.",
          );
        }
        const matchedByProvider = existing.oauthProviders?.some(
          (p) =>
            p.provider === params.provider &&
            p.providerUserId === providerUserId,
        );
        if (!matchedByProvider && !existing.emailVerified) {
          throw new ConflictError(
            "An unverified account with this email already exists.",
          );
        }

        existing.oauthProviders = mergeOAuthIdentity(existing.oauthProviders);
        existing.emailVerified = true;
        existing.emailVerifiedAt = existing.emailVerifiedAt || now;
        existing.updatedAt = now;

        const memberships = this.snapshot.memberships.filter(
          (m) => m.userId === existing.id,
        );
        const workspaces = memberships
          .map((m) => {
            const ws = this.snapshot.workspaces.find(
              (w) => w.id === m.workspaceId,
            );
            return ws ? { ...structuredClone(ws), role: m.role } : null;
          })
          .filter((x): x is WorkspaceDoc & { role: WorkspaceRole } =>
            Boolean(x),
          );

        if (workspaces.length === 0) {
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(
            existing.id,
            existing.name,
          );
          this.snapshot.workspaces.push(workspace);
          this.snapshot.memberships.push(membership);
          workspaces.push({ ...structuredClone(workspace), role: "Owner" });
        }

        return {
          user: structuredClone(existing),
          workspace: workspaces[0],
          workspaces,
          isNewUser: false,
        };
      }

      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        email,
        name: displayName,
        passwordHash: `!oauth!${crypto.randomBytes(32).toString("hex")}`,
        emailVerified: true,
        emailVerifiedAt: now,
        oauthProviders: [
          { provider: params.provider, providerUserId, linkedAt: now },
        ],
        deletionStatus: "active",
        deletionStartedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const { workspace, membership } = buildDefaultWorkspaceAndMembership(
        user.id,
        displayName,
      );

      this.snapshot.users.push(user);
      this.snapshot.workspaces.push(workspace);
      this.snapshot.memberships.push(membership);

      return {
        user: structuredClone(user),
        workspace: structuredClone(workspace),
        workspaces: [{ ...structuredClone(workspace), role: "Owner" as const }],
        isNewUser: true,
      };
    });
  }

  async findUserByEmail(email: string): Promise<UserDoc | null> {
    const norm = email.toLowerCase().trim();
    if (this.useMongo) {
      const found = await Models.User.findOne({ email: norm }).lean();
      return found ? stripMongoFields<UserDoc>(found) : null;
    }
    const found = this.snapshot.users.find((u) => u.email === norm);
    return found ? structuredClone(found) : null;
  }

  async findUserById(userId: string): Promise<UserDoc | null> {
    if (this.useMongo) {
      const found = await Models.User.findOne({ id: userId }).lean();
      return found ? stripMongoFields<UserDoc>(found) : null;
    }
    const found = this.snapshot.users.find((u) => u.id === userId);
    return found ? structuredClone(found) : null;
  }

  async updateUser(
    userId: string,
    patch: Partial<
      Pick<
        UserDoc,
        "name" | "passwordHash" | "emailVerified" | "emailVerifiedAt"
      >
    >,
  ): Promise<UserDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.User.findOneAndUpdate(
        { id: userId },
        { $set: { ...patch, updatedAt: now } },
        { new: true },
      ).lean();
      if (!updated) throw new NotFoundError("User not found");
      return stripMongoFields<UserDoc>(updated);
    }
    return this.runSerialized(async () => {
      const user = this.snapshot.users.find((u) => u.id === userId);
      if (!user) throw new NotFoundError("User not found");
      Object.assign(user, patch, { updatedAt: now });
      return structuredClone(user);
    });
  }

  async createRefreshToken(
    doc: Omit<RefreshTokenDoc, "createdAt">,
  ): Promise<RefreshTokenDoc> {
    const full: RefreshTokenDoc = {
      ...doc,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.RefreshToken.create({
        ...full,
        expiresAtDate: new Date(full.expiresAt),
      });
      return full;
    }
    return this.runSerialized(async () => {
      this.snapshot.refreshTokens.push(full);
      return structuredClone(full);
    });
  }

  async findRefreshTokenByHash(
    tokenHash: string,
  ): Promise<RefreshTokenDoc | null> {
    if (this.useMongo) {
      const found = await Models.RefreshToken.findOne({ tokenHash }).lean();
      return found ? stripMongoFields<RefreshTokenDoc>(found) : null;
    }
    const found = this.snapshot.refreshTokens.find(
      (t) => t.tokenHash === tokenHash,
    );
    return found ? structuredClone(found) : null;
  }

  async rotateRefreshToken(params: {
    oldTokenId: string;
    newToken: Omit<RefreshTokenDoc, "createdAt">;
  }): Promise<RefreshTokenDoc> {
    const now = new Date().toISOString();
    const fullNew: RefreshTokenDoc = { ...params.newToken, createdAt: now };
    if (this.useMongo) {
      await Models.RefreshToken.updateOne(
        { id: params.oldTokenId },
        { $set: { revokedAt: now, replacedByTokenId: fullNew.id } },
      );
      await Models.RefreshToken.create({
        ...fullNew,
        expiresAtDate: new Date(fullNew.expiresAt),
      });
      return fullNew;
    }
    return this.runSerialized(async () => {
      const old = this.snapshot.refreshTokens.find(
        (t) => t.id === params.oldTokenId,
      );
      if (old) {
        old.revokedAt = now;
        old.replacedByTokenId = fullNew.id;
      }
      this.snapshot.refreshTokens.push(fullNew);
      return structuredClone(fullNew);
    });
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Models.RefreshToken.updateMany(
        { familyId, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      return;
    }
    await this.runSerialized(async () => {
      for (const tok of this.snapshot.refreshTokens) {
        if (tok.familyId === familyId && !tok.revokedAt) tok.revokedAt = now;
      }
    });
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Models.RefreshToken.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      return;
    }
    await this.runSerialized(async () => {
      for (const tok of this.snapshot.refreshTokens) {
        if (tok.userId === userId && !tok.revokedAt) tok.revokedAt = now;
      }
    });
  }

  async listUserActiveSessions(userId: string): Promise<RefreshTokenDoc[]> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const rows = await Models.RefreshToken.find({
        userId,
        revokedAt: null,
        expiresAt: { $gt: now },
      })
        .sort({ createdAt: -1 })
        .lean();
      return rows.map((r) => stripMongoFields<RefreshTokenDoc>(r));
    }
    return this.snapshot.refreshTokens
      .filter((t) => t.userId === userId && !t.revokedAt && t.expiresAt > now)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => structuredClone(t));
  }

  async revokeSessionById(userId: string, sessionId: string): Promise<boolean> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const res = await Models.RefreshToken.updateOne(
        { id: sessionId, userId, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      return res.modifiedCount > 0;
    }
    return this.runSerialized(async () => {
      const found = this.snapshot.refreshTokens.find(
        (t) => t.id === sessionId && t.userId === userId && !t.revokedAt,
      );
      if (!found) return false;
      found.revokedAt = now;
      return true;
    });
  }

  async createOneTimeToken(
    kind: "email_verify" | "password_reset",
    userId: string,
    tokenHash: string,
    expiresAt: string,
  ): Promise<VerificationTokenDoc> {
    const doc: VerificationTokenDoc = {
      id: `tok_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      userId,
      tokenHash,
      expiresAt,
      usedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      const Model =
        kind === "email_verify"
          ? Models.EmailVerificationToken
          : Models.PasswordResetToken;
      await Model.create({ ...doc, expiresAtDate: new Date(expiresAt) });
      return doc;
    }
    return this.runSerialized(async () => {
      const arr =
        kind === "email_verify"
          ? this.snapshot.emailVerificationTokens
          : this.snapshot.passwordResetTokens;
      arr.push(doc);
      return structuredClone(doc);
    });
  }

  async consumeOneTimeToken(
    kind: "email_verify" | "password_reset",
    tokenHash: string,
  ): Promise<VerificationTokenDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const Model =
        kind === "email_verify"
          ? Models.EmailVerificationToken
          : Models.PasswordResetToken;
      const updated = await Model.findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { new: true },
      ).lean();
      return updated ? stripMongoFields<VerificationTokenDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const arr =
        kind === "email_verify"
          ? this.snapshot.emailVerificationTokens
          : this.snapshot.passwordResetTokens;
      const found = arr.find(
        (t) => t.tokenHash === tokenHash && !t.usedAt && t.expiresAt > now,
      );
      if (!found) return null;
      found.usedAt = now;
      return structuredClone(found);
    });
  }

  // ---------------- WORKSPACES & RBAC ----------------

  async createWorkspaceWithOwner(params: {
    name: string;
    slug: string;
    ownerId: string;
  }): Promise<{ workspace: WorkspaceDoc; membership: WorkspaceMembershipDoc }> {
    const now = new Date().toISOString();
    const workspace: WorkspaceDoc = {
      id: `ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      name: params.name.trim(),
      slug: params.slug.toLowerCase().trim(),
      ownerId: params.ownerId,
      quotas: {
        maxEndpoints: 25,
        maxEventsPerMonth: 100000,
        maxDeliveriesPerMonth: 500000,
        maxPayloadBytes: config.maxPayloadBytes,
        maxMembers: 25,
        maxConcurrentDeliveries: 20,
      },
      createdAt: now,
      updatedAt: now,
    };
    const membership: WorkspaceMembershipDoc = {
      id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      workspaceId: workspace.id,
      userId: params.ownerId,
      role: "Owner",
      createdAt: now,
      updatedAt: now,
    };

    if (this.useMongo) {
      const existing = await Models.Workspace.findOne({
        slug: workspace.slug,
      }).lean();
      if (existing) throw new ConflictError("Workspace slug already exists");
      await Models.Workspace.create(workspace);
      await Models.WorkspaceMembership.create(membership);
      return { workspace, membership };
    }
    return this.runSerialized(async () => {
      if (this.snapshot.workspaces.some((w) => w.slug === workspace.slug)) {
        throw new ConflictError("Workspace slug already exists");
      }
      this.snapshot.workspaces.push(workspace);
      this.snapshot.memberships.push(membership);
      return {
        workspace: structuredClone(workspace),
        membership: structuredClone(membership),
      };
    });
  }

  async listWorkspacesForUser(
    userId: string,
  ): Promise<Array<WorkspaceDoc & { role: WorkspaceMembershipDoc["role"] }>> {
    if (this.useMongo) {
      const memberships = await Models.WorkspaceMembership.find({
        userId,
      }).lean();
      const wsIds = memberships.map((m) => m.workspaceId);
      const workspaces = await Models.Workspace.find({
        id: { $in: wsIds },
      }).lean();
      const roleMap = new Map(memberships.map((m) => [m.workspaceId, m.role]));
      return workspaces.map((w) => ({
        ...stripMongoFields<WorkspaceDoc>(w),
        role: roleMap.get(w.id) as WorkspaceMembershipDoc["role"],
      }));
    }
    const memberships = this.snapshot.memberships.filter(
      (m) => m.userId === userId,
    );
    return memberships
      .map((m) => {
        const ws = this.snapshot.workspaces.find((w) => w.id === m.workspaceId);
        if (!ws) return null;
        return { ...structuredClone(ws), role: m.role };
      })
      .filter(
        (x): x is WorkspaceDoc & { role: WorkspaceMembershipDoc["role"] } =>
          Boolean(x),
      );
  }

  async getWorkspaceMembership(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembershipDoc | null> {
    if (this.useMongo) {
      const found = await Models.WorkspaceMembership.findOne({
        workspaceId,
        userId,
      }).lean();
      return found ? stripMongoFields<WorkspaceMembershipDoc>(found) : null;
    }
    const found = this.snapshot.memberships.find(
      (m) => m.workspaceId === workspaceId && m.userId === userId,
    );
    return found ? structuredClone(found) : null;
  }

  async getWorkspaceById(workspaceId: string): Promise<WorkspaceDoc | null> {
    if (this.useMongo) {
      const found = await Models.Workspace.findOne({ id: workspaceId }).lean();
      return found ? stripMongoFields<WorkspaceDoc>(found) : null;
    }
    const found = this.snapshot.workspaces.find((w) => w.id === workspaceId);
    return found ? structuredClone(found) : null;
  }

  async updateWorkspace(
    workspaceId: string,
    patch: Partial<Pick<WorkspaceDoc, "name" | "quotas">>,
  ): Promise<WorkspaceDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Workspace.findOneAndUpdate(
        { id: workspaceId },
        { $set: { ...patch, updatedAt: now } },
        { new: true },
      ).lean();
      if (!updated) throw new NotFoundError("Workspace not found");
      return stripMongoFields<WorkspaceDoc>(updated);
    }
    return this.runSerialized(async () => {
      const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
      if (!ws) throw new NotFoundError("Workspace not found");
      if (patch.name) ws.name = patch.name.trim();
      if (patch.quotas) ws.quotas = { ...ws.quotas, ...patch.quotas };
      ws.updatedAt = now;
      return structuredClone(ws);
    });
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    if (this.useMongo) {
      await Promise.all([
        Models.Workspace.deleteOne({ id: workspaceId }),
        Models.WorkspaceMembership.deleteMany({ workspaceId }),
        Models.WorkspaceInvitation.deleteMany({ workspaceId }),
        Models.ApiKey.deleteMany({ workspaceId }),
        Models.Endpoint.deleteMany({ workspaceId }),
        Models.Event.deleteMany({ workspaceId }),
        Models.Delivery.deleteMany({ workspaceId }),
        Models.DeliveryAttempt.deleteMany({ workspaceId }),
        Models.OutboxRecord.deleteMany({ workspaceId }),
        Models.AuditLog.deleteMany({ workspaceId }),
        Models.TestReceiverConfig.deleteMany({ workspaceId }),
        Models.TestReceiverCapture.deleteMany({ workspaceId }),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      this.snapshot.workspaces = this.snapshot.workspaces.filter(
        (w) => w.id !== workspaceId,
      );
      this.snapshot.memberships = this.snapshot.memberships.filter(
        (m) => m.workspaceId !== workspaceId,
      );
      this.snapshot.invitations = this.snapshot.invitations.filter(
        (i) => i.workspaceId !== workspaceId,
      );
      this.snapshot.apiKeys = this.snapshot.apiKeys.filter(
        (k) => k.workspaceId !== workspaceId,
      );
      this.snapshot.endpoints = this.snapshot.endpoints.filter(
        (e) => e.workspaceId !== workspaceId,
      );
      this.snapshot.events = this.snapshot.events.filter(
        (e) => e.workspaceId !== workspaceId,
      );
      this.snapshot.deliveries = this.snapshot.deliveries.filter(
        (d) => d.workspaceId !== workspaceId,
      );
      this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
        (a) => a.workspaceId !== workspaceId,
      );
      this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter(
        (o) => o.workspaceId !== workspaceId,
      );
      this.snapshot.auditLogs = this.snapshot.auditLogs.filter(
        (l) => l.workspaceId !== workspaceId,
      );
      this.snapshot.testReceiverConfigs =
        this.snapshot.testReceiverConfigs.filter(
          (c) => c.workspaceId !== workspaceId,
        );
      this.snapshot.testReceiverCaptures =
        this.snapshot.testReceiverCaptures.filter(
          (c) => c.workspaceId !== workspaceId,
        );
    });
  }

  async listWorkspaceMembers(
    workspaceId: string,
  ): Promise<
    Array<
      WorkspaceMembershipDoc & {
        user: Pick<UserDoc, "id" | "email" | "name" | "emailVerified">;
      }
    >
  > {
    if (this.useMongo) {
      const memberships = await Models.WorkspaceMembership.find({
        workspaceId,
      }).lean();
      const userIds = memberships.map((m) => m.userId);
      const users = await Models.User.find({ id: { $in: userIds } }).lean();
      const userMap = new Map(users.map((u) => [u.id, u]));
      return memberships
        .map((m) => {
          const u = userMap.get(m.userId);
          if (!u) return null;
          return {
            ...stripMongoFields<WorkspaceMembershipDoc>(m),
            user: {
              id: u.id,
              email: u.email,
              name: u.name,
              emailVerified: u.emailVerified,
            },
          };
        })
        .filter(
          (
            x,
          ): x is WorkspaceMembershipDoc & {
            user: Pick<UserDoc, "id" | "email" | "name" | "emailVerified">;
          } => Boolean(x),
        );
    }
    return this.snapshot.memberships
      .filter((m) => m.workspaceId === workspaceId)
      .map((m) => {
        const u = this.snapshot.users.find((usr) => usr.id === m.userId);
        if (!u) return null;
        return {
          ...structuredClone(m),
          user: {
            id: u.id,
            email: u.email,
            name: u.name,
            emailVerified: u.emailVerified,
          },
        };
      })
      .filter(
        (
          x,
        ): x is WorkspaceMembershipDoc & {
          user: Pick<UserDoc, "id" | "email" | "name" | "emailVerified">;
        } => Boolean(x),
      );
  }

  async createInvitation(
    input: Omit<WorkspaceInvitationDoc, "id" | "createdAt" | "status">,
  ): Promise<WorkspaceInvitationDoc> {
    const doc: WorkspaceInvitationDoc = {
      ...input,
      email: input.email.toLowerCase().trim(),
      id: `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.WorkspaceInvitation.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.invitations.push(doc);
      return structuredClone(doc);
    });
  }

  async listWorkspaceInvitations(
    workspaceId: string,
  ): Promise<WorkspaceInvitationDoc[]> {
    if (this.useMongo) {
      const rows = await Models.WorkspaceInvitation.find({ workspaceId })
        .sort({ createdAt: -1 })
        .lean();
      return rows.map((r) => stripMongoFields<WorkspaceInvitationDoc>(r));
    }
    return this.snapshot.invitations
      .filter((i) => i.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((i) => structuredClone(i));
  }

  async acceptInvitation(
    tokenHash: string,
    userId: string,
    userEmail: string,
  ): Promise<{
    invitation: WorkspaceInvitationDoc;
    membership: WorkspaceMembershipDoc;
  }> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const inv = await Models.WorkspaceInvitation.findOne({
        tokenHash,
        status: "pending",
        expiresAt: { $gt: now },
      }).lean();
      if (!inv) throw new NotFoundError("Invitation is invalid or expired");
      if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
        throw new ConflictError(
          "Invitation email does not match your account email",
        );
      }
      const existing = await Models.WorkspaceMembership.findOne({
        workspaceId: inv.workspaceId,
        userId,
      }).lean();
      if (existing)
        throw new ConflictError("User is already a member of this workspace");
      const mem: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        workspaceId: inv.workspaceId,
        userId,
        role: inv.role as WorkspaceMembershipDoc["role"],
        createdAt: now,
        updatedAt: now,
      };
      await Models.WorkspaceMembership.create(mem);
      await Models.WorkspaceInvitation.updateOne(
        { id: inv.id },
        { $set: { status: "accepted" } },
      );
      return {
        invitation: {
          ...stripMongoFields<WorkspaceInvitationDoc>(inv),
          status: "accepted",
        },
        membership: mem,
      };
    }
    return this.runSerialized(async () => {
      const inv = this.snapshot.invitations.find(
        (i) =>
          i.tokenHash === tokenHash &&
          i.status === "pending" &&
          i.expiresAt > now,
      );
      if (!inv) throw new NotFoundError("Invitation is invalid or expired");
      if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
        throw new ConflictError(
          "Invitation email does not match your account email",
        );
      }
      if (
        this.snapshot.memberships.some(
          (m) => m.workspaceId === inv.workspaceId && m.userId === userId,
        )
      ) {
        throw new ConflictError("User is already a member of this workspace");
      }
      const mem: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        workspaceId: inv.workspaceId,
        userId,
        role: inv.role,
        createdAt: now,
        updatedAt: now,
      };
      inv.status = "accepted";
      this.snapshot.memberships.push(mem);
      return {
        invitation: structuredClone(inv),
        membership: structuredClone(mem),
      };
    });
  }

  async updateMemberRole(
    workspaceId: string,
    targetUserId: string,
    role: WorkspaceMembershipDoc["role"],
  ): Promise<WorkspaceMembershipDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.WorkspaceMembership.findOneAndUpdate(
        { workspaceId, userId: targetUserId },
        { $set: { role, updatedAt: now } },
        { new: true },
      ).lean();
      if (!updated) throw new NotFoundError("Member not found");
      return stripMongoFields<WorkspaceMembershipDoc>(updated);
    }
    return this.runSerialized(async () => {
      const mem = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === targetUserId,
      );
      if (!mem) throw new NotFoundError("Member not found");
      mem.role = role;
      mem.updatedAt = now;
      return structuredClone(mem);
    });
  }

  async removeMember(workspaceId: string, targetUserId: string): Promise<void> {
    if (this.useMongo) {
      const res = await Models.WorkspaceMembership.deleteOne({
        workspaceId,
        userId: targetUserId,
      });
      if (res.deletedCount === 0) throw new NotFoundError("Member not found");
      return;
    }
    await this.runSerialized(async () => {
      const before = this.snapshot.memberships.length;
      this.snapshot.memberships = this.snapshot.memberships.filter(
        (m) => !(m.workspaceId === workspaceId && m.userId === targetUserId),
      );
      if (this.snapshot.memberships.length === before)
        throw new NotFoundError("Member not found");
    });
  }

  async transferOwnership(
    workspaceId: string,
    currentOwnerId: string,
    newOwnerId: string,
  ): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const target = await Models.WorkspaceMembership.findOne({
        workspaceId,
        userId: newOwnerId,
      }).lean();
      if (!target)
        throw new NotFoundError(
          "Target user is not a member of this workspace",
        );
      await Promise.all([
        Models.Workspace.updateOne(
          { id: workspaceId },
          { $set: { ownerId: newOwnerId, updatedAt: now } },
        ),
        Models.WorkspaceMembership.updateOne(
          { workspaceId, userId: newOwnerId },
          { $set: { role: "Owner", updatedAt: now } },
        ),
        Models.WorkspaceMembership.updateOne(
          { workspaceId, userId: currentOwnerId },
          { $set: { role: "Admin", updatedAt: now } },
        ),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
      const target = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === newOwnerId,
      );
      const curr = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === currentOwnerId,
      );
      if (!ws || !target || !curr)
        throw new NotFoundError("Ownership transfer target not found");
      ws.ownerId = newOwnerId;
      ws.updatedAt = now;
      target.role = "Owner";
      target.updatedAt = now;
      curr.role = "Admin";
      curr.updatedAt = now;
    });
  }

  // ---------------- API KEYS ----------------

  async createApiKey(
    input: Omit<ApiKeyDoc, "id" | "createdAt" | "revokedAt" | "lastUsedAt">,
  ): Promise<ApiKeyDoc> {
    const doc: ApiKeyDoc = {
      ...input,
      id: `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      revokedAt: null,
      lastUsedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.ApiKey.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.apiKeys.push(doc);
      return structuredClone(doc);
    });
  }

  async listApiKeys(workspaceId: string): Promise<ApiKeyDoc[]> {
    if (this.useMongo) {
      const rows = await Models.ApiKey.find({ workspaceId })
        .sort({ createdAt: -1 })
        .lean();
      return rows.map((r) => stripMongoFields<ApiKeyDoc>(r));
    }
    return this.snapshot.apiKeys
      .filter((k) => k.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((k) => structuredClone(k));
  }

  async findApiKeyByHash(keyHash: string): Promise<ApiKeyDoc | null> {
    if (this.useMongo) {
      const found = await Models.ApiKey.findOne({ keyHash }).lean();
      return found ? stripMongoFields<ApiKeyDoc>(found) : null;
    }
    const found = this.snapshot.apiKeys.find((k) => k.keyHash === keyHash);
    return found ? structuredClone(found) : null;
  }

  async findApiKeyById(
    workspaceId: string,
    keyId: string,
  ): Promise<ApiKeyDoc | null> {
    if (this.useMongo) {
      const found = await Models.ApiKey.findOne({
        id: keyId,
        workspaceId,
      }).lean();
      return found ? stripMongoFields<ApiKeyDoc>(found) : null;
    }
    const found = this.snapshot.apiKeys.find(
      (k) => k.id === keyId && k.workspaceId === workspaceId,
    );
    return found ? structuredClone(found) : null;
  }

  async touchApiKeyLastUsed(keyId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Models.ApiKey.updateOne(
        { id: keyId },
        { $set: { lastUsedAt: now } },
      );
      return;
    }
    const found = this.snapshot.apiKeys.find((k) => k.id === keyId);
    if (found) {
      found.lastUsedAt = now;
      this.schedulePersist();
    }
  }

  async revokeApiKey(
    workspaceId: string,
    keyId: string,
  ): Promise<ApiKeyDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.ApiKey.findOneAndUpdate(
        { id: keyId, workspaceId, revokedAt: null },
        { $set: { revokedAt: now } },
        { new: true },
      ).lean();
      return updated ? stripMongoFields<ApiKeyDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const found = this.snapshot.apiKeys.find(
        (k) => k.id === keyId && k.workspaceId === workspaceId && !k.revokedAt,
      );
      if (!found) return null;
      found.revokedAt = now;
      return structuredClone(found);
    });
  }

  // ---------------- ENDPOINTS ----------------

  async countEndpoints(workspaceId: string): Promise<number> {
    if (this.useMongo) {
      return Models.Endpoint.countDocuments({ workspaceId });
    }
    return this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId)
      .length;
  }

  async createEndpoint(
    input: Omit<
      EndpointDoc,
      "id" | "createdAt" | "updatedAt" | "circuitBreaker"
    >,
  ): Promise<EndpointDoc> {
    const now = new Date().toISOString();
    const doc: EndpointDoc = {
      ...input,
      id: `ep_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      circuitBreaker: {
        state: "closed",
        consecutiveFailures: 0,
        openedAt: null,
        nextAttemptAt: null,
      },
      createdAt: now,
      updatedAt: now,
    };
    if (this.useMongo) {
      await Models.Endpoint.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.endpoints.push(doc);
      return structuredClone(doc);
    });
  }

  async listEndpoints(workspaceId: string): Promise<EndpointDoc[]> {
    if (this.useMongo) {
      const rows = await Models.Endpoint.find({ workspaceId })
        .sort({ createdAt: -1 })
        .lean();
      return rows.map((r) => stripMongoFields<EndpointDoc>(r));
    }
    return this.snapshot.endpoints
      .filter((e) => e.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => structuredClone(e));
  }

  async findEndpointById(
    workspaceId: string,
    endpointId: string,
  ): Promise<EndpointDoc | null> {
    if (this.useMongo) {
      const found = await Models.Endpoint.findOne({
        id: endpointId,
        workspaceId,
      }).lean();
      return found ? stripMongoFields<EndpointDoc>(found) : null;
    }
    const found = this.snapshot.endpoints.find(
      (e) => e.id === endpointId && e.workspaceId === workspaceId,
    );
    return found ? structuredClone(found) : null;
  }

  async updateEndpoint(
    workspaceId: string,
    endpointId: string,
    patch: Partial<
      Pick<
        EndpointDoc,
        | "url"
        | "description"
        | "status"
        | "subscribedEventTypes"
        | "metadata"
        | "rateLimitPerMinute"
        | "timeoutMs"
        | "maxConcurrency"
        | "encryptedSecret"
        | "previousEncryptedSecret"
        | "secretRotatedAt"
        | "lastSuccessfulDeliveryAt"
        | "lastFailedDeliveryAt"
        | "circuitBreaker"
      >
    >,
  ): Promise<EndpointDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Endpoint.findOneAndUpdate(
        { id: endpointId, workspaceId },
        { $set: { ...patch, updatedAt: now } },
        { new: true },
      ).lean();
      if (!updated) throw new NotFoundError("Endpoint not found");
      return stripMongoFields<EndpointDoc>(updated);
    }
    return this.runSerialized(async () => {
      const ep = this.snapshot.endpoints.find(
        (e) => e.id === endpointId && e.workspaceId === workspaceId,
      );
      if (!ep) throw new NotFoundError("Endpoint not found");
      Object.assign(ep, patch, { updatedAt: now });
      return structuredClone(ep);
    });
  }

  async deleteEndpoint(workspaceId: string, endpointId: string): Promise<void> {
    if (this.useMongo) {
      const res = await Models.Endpoint.deleteOne({
        id: endpointId,
        workspaceId,
      });
      if (res.deletedCount === 0) throw new NotFoundError("Endpoint not found");
      return;
    }
    await this.runSerialized(async () => {
      const before = this.snapshot.endpoints.length;
      this.snapshot.endpoints = this.snapshot.endpoints.filter(
        (e) => !(e.id === endpointId && e.workspaceId === workspaceId),
      );
      if (this.snapshot.endpoints.length === before)
        throw new NotFoundError("Endpoint not found");
    });
  }

  // ---------------- EVENTS + TRANSACTIONAL OUTBOX ----------------

  async ingestEventAtomic(params: {
    workspaceId: string;
    type: string;
    data: Record<string, unknown>;
    metadata: Record<string, unknown>;
    idempotencyKey?: string | null;
    payloadSizeBytes: number;
    maxAttempts: number;
  }): Promise<{
    event: EventDoc;
    deliveries: DeliveryDoc[];
    outboxCount: number;
    deduplicated: boolean;
  }> {
    const now = new Date().toISOString();

    if (this.useMongo) {
      const executeMongoIngest = async (
        session: mongoose.ClientSession | null,
      ) => {
        if (params.idempotencyKey) {
          const q = Models.Event.findOne({
            workspaceId: params.workspaceId,
            idempotencyKey: params.idempotencyKey,
          });
          if (session) q.session(session);
          const existing = await q.lean();
          if (existing) {
            const dq = Models.Delivery.find({
              workspaceId: params.workspaceId,
              eventId: existing.id,
            });
            if (session) dq.session(session);
            const existingDeliveries = await dq.lean();
            return {
              event: stripMongoFields<EventDoc>(existing),
              deliveries: existingDeliveries.map((d) =>
                stripMongoFields<DeliveryDoc>(d),
              ),
              outboxCount: 0,
              deduplicated: true,
            };
          }
        }

        const eq = Models.Endpoint.find({
          workspaceId: params.workspaceId,
          status: "enabled",
        });
        if (session) eq.session(session);
        const allEndpoints = await eq.lean();
        const eligible = allEndpoints.filter((ep) =>
          matchesEventType(ep.subscribedEventTypes, params.type),
        );

        const eventDoc: EventDoc = {
          id: `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          workspaceId: params.workspaceId,
          type: params.type,
          data: params.data,
          metadata: params.metadata,
          idempotencyKey: params.idempotencyKey || null,
          payloadSizeBytes: params.payloadSizeBytes,
          status: eligible.length > 0 ? "processing" : "delivered",
          createdAt: now,
        };

        const deliveryDocs: DeliveryDoc[] = eligible.map((ep) => ({
          id: `del_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          endpointId: ep.id,
          eventType: params.type,
          status: "queued",
          attemptCount: 0,
          maxAttempts: params.maxAttempts,
          nextAttemptAt: now,
          lastAttemptAt: null,
          completedAt: null,
          lastHttpStatus: null,
          lastError: null,
          dlqReason: null,
          dlqEnteredAt: null,
          createdAt: now,
          updatedAt: now,
        }));

        const outboxDocs: OutboxRecordDoc[] = deliveryDocs.map((del) => ({
          id: `out_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          deliveryId: del.id,
          topic: "webhook.delivery",
          payload: {
            deliveryId: del.id,
            workspaceId: params.workspaceId,
            eventId: eventDoc.id,
            endpointId: del.endpointId,
          },
          status: "pending",
          lockOwner: null,
          lockedAt: null,
          attempts: 0,
          publishedAt: null,
          lastError: null,
          createdAt: now,
        }));

        if (session) {
          await Models.Event.create([eventDoc], { session });
          if (deliveryDocs.length > 0) {
            await Models.Delivery.insertMany(deliveryDocs, { session });
            await Models.OutboxRecord.insertMany(outboxDocs, { session });
          }
        } else {
          await Models.Event.create(eventDoc);
          if (deliveryDocs.length > 0) {
            await Models.Delivery.insertMany(deliveryDocs);
            await Models.OutboxRecord.insertMany(outboxDocs);
          }
        }

        return {
          event: eventDoc,
          deliveries: deliveryDocs,
          outboxCount: outboxDocs.length,
          deduplicated: false,
        };
      };

      const session = this.mongoReplicaSet
        ? await mongoose.startSession()
        : null;
      try {
        if (session) {
          let result: {
            event: EventDoc;
            deliveries: DeliveryDoc[];
            outboxCount: number;
            deduplicated: boolean;
          } | null = null;
          await session.withTransaction(async () => {
            result = await executeMongoIngest(session);
          });
          return result!;
        }
        return await executeMongoIngest(null);
      } catch (err: unknown) {
        if (
          (err as { code?: number })?.code === 11000 &&
          params.idempotencyKey
        ) {
          const existing = await Models.Event.findOne({
            workspaceId: params.workspaceId,
            idempotencyKey: params.idempotencyKey,
          }).lean();
          if (existing) {
            const existingDeliveries = await Models.Delivery.find({
              workspaceId: params.workspaceId,
              eventId: existing.id,
            }).lean();
            return {
              event: stripMongoFields<EventDoc>(existing),
              deliveries: existingDeliveries.map((d) =>
                stripMongoFields<DeliveryDoc>(d),
              ),
              outboxCount: 0,
              deduplicated: true,
            };
          }
        }
        throw err;
      } finally {
        if (session) await session.endSession();
      }
    }

    return this.runSerialized(async () => {
      if (params.idempotencyKey) {
        const existing = this.snapshot.events.find(
          (e) =>
            e.workspaceId === params.workspaceId &&
            e.idempotencyKey === params.idempotencyKey,
        );
        if (existing) {
          const existingDeliveries = this.snapshot.deliveries.filter(
            (d) =>
              d.workspaceId === params.workspaceId && d.eventId === existing.id,
          );
          return {
            event: structuredClone(existing),
            deliveries: structuredClone(existingDeliveries),
            outboxCount: 0,
            deduplicated: true,
          };
        }
      }

      const eligible = this.snapshot.endpoints.filter(
        (ep) =>
          ep.workspaceId === params.workspaceId &&
          ep.status === "enabled" &&
          matchesEventType(ep.subscribedEventTypes, params.type),
      );

      const eventDoc: EventDoc = {
        id: `evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        workspaceId: params.workspaceId,
        type: params.type,
        data: params.data,
        metadata: params.metadata,
        idempotencyKey: params.idempotencyKey || null,
        payloadSizeBytes: params.payloadSizeBytes,
        status: eligible.length > 0 ? "processing" : "delivered",
        createdAt: now,
      };

      const deliveryDocs: DeliveryDoc[] = eligible.map((ep) => ({
        id: `del_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        workspaceId: params.workspaceId,
        eventId: eventDoc.id,
        endpointId: ep.id,
        eventType: params.type,
        status: "queued",
        attemptCount: 0,
        maxAttempts: params.maxAttempts,
        nextAttemptAt: now,
        lastAttemptAt: null,
        completedAt: null,
        lastHttpStatus: null,
        lastError: null,
        dlqReason: null,
        dlqEnteredAt: null,
        createdAt: now,
        updatedAt: now,
      }));

      const outboxDocs: OutboxRecordDoc[] = deliveryDocs.map((del) => ({
        id: `out_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        workspaceId: params.workspaceId,
        eventId: eventDoc.id,
        deliveryId: del.id,
        topic: "webhook.delivery",
        payload: {
          deliveryId: del.id,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          endpointId: del.endpointId,
        },
        status: "pending",
        lockOwner: null,
        lockedAt: null,
        attempts: 0,
        publishedAt: null,
        lastError: null,
        createdAt: now,
      }));

      this.snapshot.events.push(eventDoc);
      this.snapshot.deliveries.push(...deliveryDocs);
      this.snapshot.outboxRecords.push(...outboxDocs);

      return {
        event: structuredClone(eventDoc),
        deliveries: structuredClone(deliveryDocs),
        outboxCount: outboxDocs.length,
        deduplicated: false,
      };
    });
  }

  async listEvents(params: {
    workspaceId: string;
    type?: string;
    status?: string;
    search?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: EventDoc[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(params.limit || 25, 1), 100);
    if (this.useMongo) {
      const query: Record<string, unknown> = {
        workspaceId: params.workspaceId,
      };
      if (params.type) query.type = params.type;
      if (params.status) query.status = params.status;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      if (params.search) {
        const escaped = params.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.$or = [
          { id: { $regex: escaped, $options: "i" } },
          { type: { $regex: escaped, $options: "i" } },
          { idempotencyKey: { $regex: escaped, $options: "i" } },
        ];
      }
      const rows = await Models.Event.find(query)
        .sort({ createdAt: -1 })
        .limit(limit + 1)
        .lean();
      const hasMore = rows.length > limit;
      const items = rows
        .slice(0, limit)
        .map((r) => stripMongoFields<EventDoc>(r));
      return {
        items,
        nextCursor: hasMore ? items[items.length - 1].createdAt : null,
      };
    }

    let list = this.snapshot.events.filter(
      (e) => e.workspaceId === params.workspaceId,
    );
    if (params.type) list = list.filter((e) => e.type === params.type);
    if (params.status) list = list.filter((e) => e.status === params.status);
    if (params.search) {
      const q = params.search.toLowerCase();
      list = list.filter(
        (e) =>
          e.id.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q) ||
          (e.idempotencyKey || "").toLowerCase().includes(q) ||
          JSON.stringify(e.data).toLowerCase().includes(q),
      );
    }
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) {
      list = list.filter((e) => e.createdAt < params.cursor!);
    }
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((e) => structuredClone(e));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].createdAt : null,
    };
  }

  async findEventById(
    workspaceId: string,
    eventId: string,
  ): Promise<EventDoc | null> {
    if (this.useMongo) {
      const found = await Models.Event.findOne({
        id: eventId,
        workspaceId,
      }).lean();
      return found ? stripMongoFields<EventDoc>(found) : null;
    }
    const found = this.snapshot.events.find(
      (e) => e.id === eventId && e.workspaceId === workspaceId,
    );
    return found ? structuredClone(found) : null;
  }

  async updateEventStatus(workspaceId: string, eventId: string): Promise<void> {
    const deliveries = await this.listDeliveries({
      workspaceId,
      eventId,
      limit: 200,
    });
    if (deliveries.items.length === 0) return;
    const statuses = deliveries.items.map((d) => d.status);
    let next: EventDoc["status"] = "processing";
    if (statuses.every((s) => s === "succeeded" || s === "cancelled"))
      next = "delivered";
    else if (statuses.every((s) => s === "failed" || s === "dlq"))
      next = "failed";
    else if (
      statuses.some((s) => s === "succeeded") &&
      statuses.some((s) => s === "failed" || s === "dlq") &&
      !statuses.some(
        (s) => s === "queued" || s === "processing" || s === "retrying",
      )
    ) {
      next = "partial_failure";
    }
    if (this.useMongo) {
      await Models.Event.updateOne(
        { id: eventId, workspaceId },
        { $set: { status: next } },
      );
      return;
    }
    const evt = this.snapshot.events.find(
      (e) => e.id === eventId && e.workspaceId === workspaceId,
    );
    if (evt) {
      evt.status = next;
      this.schedulePersist();
    }
  }

  // ---------------- DELIVERIES & ATTEMPTS ----------------

  async listDeliveries(params: {
    workspaceId: string;
    endpointId?: string;
    eventId?: string;
    status?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: DeliveryDoc[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(params.limit || 25, 1), 200);
    if (this.useMongo) {
      const query: Record<string, unknown> = {
        workspaceId: params.workspaceId,
      };
      if (params.endpointId) query.endpointId = params.endpointId;
      if (params.eventId) query.eventId = params.eventId;
      if (params.status) query.status = params.status;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      const rows = await Models.Delivery.find(query)
        .sort({ createdAt: -1 })
        .limit(limit + 1)
        .lean();
      const hasMore = rows.length > limit;
      const items = rows
        .slice(0, limit)
        .map((r) => stripMongoFields<DeliveryDoc>(r));
      return {
        items,
        nextCursor: hasMore ? items[items.length - 1].createdAt : null,
      };
    }
    let list = this.snapshot.deliveries.filter(
      (d) => d.workspaceId === params.workspaceId,
    );
    if (params.endpointId)
      list = list.filter((d) => d.endpointId === params.endpointId);
    if (params.eventId) list = list.filter((d) => d.eventId === params.eventId);
    if (params.status) list = list.filter((d) => d.status === params.status);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) list = list.filter((d) => d.createdAt < params.cursor!);
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((d) => structuredClone(d));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].createdAt : null,
    };
  }

  async findDeliveryById(
    workspaceId: string,
    deliveryId: string,
  ): Promise<DeliveryDoc | null> {
    if (this.useMongo) {
      const found = await Models.Delivery.findOne({
        id: deliveryId,
        workspaceId,
      }).lean();
      return found ? stripMongoFields<DeliveryDoc>(found) : null;
    }
    const found = this.snapshot.deliveries.find(
      (d) => d.id === deliveryId && d.workspaceId === workspaceId,
    );
    return found ? structuredClone(found) : null;
  }

  async findDeliveryByIdInternal(
    deliveryId: string,
  ): Promise<DeliveryDoc | null> {
    if (this.useMongo) {
      const found = await Models.Delivery.findOne({ id: deliveryId }).lean();
      return found ? stripMongoFields<DeliveryDoc>(found) : null;
    }
    const found = this.snapshot.deliveries.find((d) => d.id === deliveryId);
    return found ? structuredClone(found) : null;
  }

  async updateDelivery(
    deliveryId: string,
    patch: Partial<
      Pick<
        DeliveryDoc,
        | "status"
        | "attemptCount"
        | "maxAttempts"
        | "nextAttemptAt"
        | "lastAttemptAt"
        | "completedAt"
        | "lastHttpStatus"
        | "lastError"
        | "dlqReason"
        | "dlqEnteredAt"
      >
    >,
  ): Promise<DeliveryDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Delivery.findOneAndUpdate(
        { id: deliveryId },
        { $set: { ...patch, updatedAt: now } },
        { new: true },
      ).lean();
      return updated ? stripMongoFields<DeliveryDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const del = this.snapshot.deliveries.find((d) => d.id === deliveryId);
      if (!del) return null;
      Object.assign(del, patch, { updatedAt: now });
      return structuredClone(del);
    });
  }

  async createDeliveryAttempt(
    input: Omit<DeliveryAttemptDoc, "id" | "createdAt">,
  ): Promise<DeliveryAttemptDoc> {
    const doc: DeliveryAttemptDoc = {
      ...input,
      id: `att_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.DeliveryAttempt.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.deliveryAttempts.push(doc);
      return structuredClone(doc);
    });
  }

  async listDeliveryAttempts(
    workspaceId: string,
    deliveryId: string,
  ): Promise<DeliveryAttemptDoc[]> {
    if (this.useMongo) {
      const rows = await Models.DeliveryAttempt.find({
        workspaceId,
        deliveryId,
      })
        .sort({ attemptNumber: 1 })
        .lean();
      return rows.map((r) => stripMongoFields<DeliveryAttemptDoc>(r));
    }
    return this.snapshot.deliveryAttempts
      .filter(
        (a) => a.workspaceId === workspaceId && a.deliveryId === deliveryId,
      )
      .sort((a, b) => a.attemptNumber - b.attemptNumber)
      .map((a) => structuredClone(a));
  }

  async enqueueOutboxForReplay(
    delivery: DeliveryDoc,
  ): Promise<OutboxRecordDoc> {
    const now = new Date().toISOString();
    const outbox: OutboxRecordDoc = {
      id: `out_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      workspaceId: delivery.workspaceId,
      eventId: delivery.eventId,
      deliveryId: delivery.id,
      topic: "webhook.delivery",
      payload: {
        deliveryId: delivery.id,
        workspaceId: delivery.workspaceId,
        eventId: delivery.eventId,
        endpointId: delivery.endpointId,
      },
      status: "pending",
      lockOwner: null,
      lockedAt: null,
      attempts: 0,
      publishedAt: null,
      lastError: null,
      createdAt: now,
    };
    if (this.useMongo) {
      await Models.Delivery.updateOne(
        { id: delivery.id, workspaceId: delivery.workspaceId },
        {
          $set: {
            status: "queued",
            nextAttemptAt: now,
            completedAt: null,
            dlqReason: null,
            dlqEnteredAt: null,
            updatedAt: now,
          },
        },
      );
      await Models.OutboxRecord.create(outbox);
      return outbox;
    }
    return this.runSerialized(async () => {
      const target = this.snapshot.deliveries.find(
        (d) => d.id === delivery.id && d.workspaceId === delivery.workspaceId,
      );
      if (target) {
        target.status = "queued";
        target.nextAttemptAt = now;
        target.completedAt = null;
        target.dlqReason = null;
        target.dlqEnteredAt = null;
        target.updatedAt = now;
      }
      this.snapshot.outboxRecords.push(outbox);
      return structuredClone(outbox);
    });
  }

  // ---------------- OUTBOX DISPATCHER HELPERS ----------------

  async claimPendingOutboxBatch(
    lockOwner: string,
    limit = 25,
  ): Promise<OutboxRecordDoc[]> {
    const now = new Date().toISOString();
    const staleBefore = new Date(Date.now() - 30_000).toISOString();

    if (this.useMongo) {
      const claimed: OutboxRecordDoc[] = [];
      for (let i = 0; i < limit; i++) {
        const doc = await Models.OutboxRecord.findOneAndUpdate(
          {
            $or: [
              { status: "pending" },
              { status: "claimed", lockedAt: { $lt: staleBefore } },
            ],
          },
          {
            $set: { status: "claimed", lockOwner, lockedAt: now },
            $inc: { attempts: 1 },
          },
          { sort: { createdAt: 1 }, new: true },
        ).lean();
        if (!doc) break;
        claimed.push(stripMongoFields<OutboxRecordDoc>(doc));
      }
      return claimed;
    }

    return this.runSerialized(async () => {
      const candidates = this.snapshot.outboxRecords
        .filter(
          (r) =>
            r.status === "pending" ||
            (r.status === "claimed" && (r.lockedAt || "") < staleBefore),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit);
      for (const rec of candidates) {
        rec.status = "claimed";
        rec.lockOwner = lockOwner;
        rec.lockedAt = now;
        rec.attempts += 1;
      }
      return structuredClone(candidates);
    });
  }

  async markOutboxPublished(outboxId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Models.OutboxRecord.updateOne(
        { id: outboxId },
        { $set: { status: "published", publishedAt: now, lockOwner: null } },
      );
      return;
    }
    await this.runSerialized(async () => {
      const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
      if (rec) {
        rec.status = "published";
        rec.publishedAt = now;
        rec.lockOwner = null;
      }
    });
  }

  async markOutboxFailed(outboxId: string, errorMsg: string): Promise<void> {
    if (this.useMongo) {
      await Models.OutboxRecord.updateOne(
        { id: outboxId },
        {
          $set: {
            status: "pending",
            lockOwner: null,
            lockedAt: null,
            lastError: errorMsg,
          },
        },
      );
      return;
    }
    await this.runSerialized(async () => {
      const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
      if (rec) {
        rec.status = "pending";
        rec.lockOwner = null;
        rec.lockedAt = null;
        rec.lastError = errorMsg;
      }
    });
  }

  async findOrphanedQueuedDeliveries(
    olderThanMs = 15_000,
  ): Promise<DeliveryDoc[]> {
    const cutoffDate = new Date(Date.now() - olderThanMs);
    const cutoff = cutoffDate.toISOString();
    if (this.useMongo) {
      const queued = await Models.Delivery.find({
        status: "queued",
        updatedAt: { $lt: cutoffDate },
      })
        .limit(50)
        .lean();
      const result: DeliveryDoc[] = [];
      for (const d of queued) {
        const pendingOutbox = await Models.OutboxRecord.findOne({
          deliveryId: d.id,
          status: { $in: ["pending", "claimed"] },
        }).lean();
        if (!pendingOutbox) result.push(stripMongoFields<DeliveryDoc>(d));
      }
      return result;
    }
    return this.snapshot.deliveries
      .filter((d) => {
        if (d.status !== "queued" || d.updatedAt >= cutoff) return false;
        return !this.snapshot.outboxRecords.some(
          (o) =>
            o.deliveryId === d.id &&
            (o.status === "pending" || o.status === "claimed"),
        );
      })
      .slice(0, 50)
      .map((d) => structuredClone(d));
  }

  async countOutboxBacklog(): Promise<{
    pending: number;
    claimed: number;
    stuck: number;
  }> {
    const staleBefore = new Date(Date.now() - 30_000).toISOString();
    if (this.useMongo) {
      const [pending, claimed, stuck] = await Promise.all([
        Models.OutboxRecord.countDocuments({ status: "pending" }),
        Models.OutboxRecord.countDocuments({ status: "claimed" }),
        Models.OutboxRecord.countDocuments({
          status: "claimed",
          lockedAt: { $lt: staleBefore },
        }),
      ]);
      return { pending, claimed, stuck };
    }
    return {
      pending: this.snapshot.outboxRecords.filter((o) => o.status === "pending")
        .length,
      claimed: this.snapshot.outboxRecords.filter((o) => o.status === "claimed")
        .length,
      stuck: this.snapshot.outboxRecords.filter(
        (o) => o.status === "claimed" && (o.lockedAt || "") < staleBefore,
      ).length,
    };
  }

  // ---------------- AUDIT LOGS ----------------

  async appendAuditLog(
    input: Omit<AuditLogDoc, "id" | "createdAt">,
  ): Promise<AuditLogDoc> {
    const doc: AuditLogDoc = {
      ...input,
      id: `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.AuditLog.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.auditLogs.push(doc);
      return structuredClone(doc);
    });
  }

  async listAuditLogs(params: {
    workspaceId: string;
    action?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: AuditLogDoc[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(params.limit || 30, 1), 100);
    if (this.useMongo) {
      const query: Record<string, unknown> = {
        workspaceId: params.workspaceId,
      };
      if (params.action) query.action = params.action;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      const rows = await Models.AuditLog.find(query)
        .sort({ createdAt: -1 })
        .limit(limit + 1)
        .lean();
      const hasMore = rows.length > limit;
      const items = rows
        .slice(0, limit)
        .map((r) => stripMongoFields<AuditLogDoc>(r));
      return {
        items,
        nextCursor: hasMore ? items[items.length - 1].createdAt : null,
      };
    }
    let list = this.snapshot.auditLogs.filter(
      (l) => l.workspaceId === params.workspaceId,
    );
    if (params.action) list = list.filter((l) => l.action === params.action);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) list = list.filter((l) => l.createdAt < params.cursor!);
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((l) => structuredClone(l));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].createdAt : null,
    };
  }

  // ---------------- ANALYTICS (REAL AGGREGATIONS) ----------------

  async getWorkspaceAnalytics(params: {
    workspaceId: string;
    fromIso?: string;
    toIso?: string;
    endpointId?: string;
    eventType?: string;
  }): Promise<{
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
  }> {
    const fromIso =
      params.fromIso ||
      new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const toIso = params.toIso || new Date().toISOString();

    let events: EventDoc[];
    let deliveries: DeliveryDoc[];
    let attempts: DeliveryAttemptDoc[];
    let endpoints: EndpointDoc[];

    if (this.useMongo) {
      const fromDate = new Date(fromIso);
      const toDate = new Date(toIso);
      const eventQuery: Record<string, unknown> = {
        workspaceId: params.workspaceId,
        createdAt: { $gte: fromDate, $lte: toDate },
      };
      if (params.eventType) eventQuery.type = params.eventType;

      const delQuery: Record<string, unknown> = {
        workspaceId: params.workspaceId,
        createdAt: { $gte: fromDate, $lte: toDate },
      };
      if (params.endpointId) delQuery.endpointId = params.endpointId;
      if (params.eventType) delQuery.eventType = params.eventType;

      const attQuery: Record<string, unknown> = {
        workspaceId: params.workspaceId,
        createdAt: { $gte: fromDate, $lte: toDate },
      };
      if (params.endpointId) attQuery.endpointId = params.endpointId;

      const [evRows, delRows, attRows, epRows] = await Promise.all([
        Models.Event.find(eventQuery).lean(),
        Models.Delivery.find(delQuery).lean(),
        Models.DeliveryAttempt.find(attQuery).lean(),
        Models.Endpoint.find({ workspaceId: params.workspaceId }).lean(),
      ]);
      events = evRows.map((r) => stripMongoFields<EventDoc>(r));
      deliveries = delRows.map((r) => stripMongoFields<DeliveryDoc>(r));
      attempts = attRows.map((r) => stripMongoFields<DeliveryAttemptDoc>(r));
      endpoints = epRows.map((r) => stripMongoFields<EndpointDoc>(r));
    } else {
      events = this.snapshot.events.filter(
        (e) =>
          e.workspaceId === params.workspaceId &&
          e.createdAt >= fromIso &&
          e.createdAt <= toIso &&
          (!params.eventType || e.type === params.eventType),
      );
      deliveries = this.snapshot.deliveries.filter(
        (d) =>
          d.workspaceId === params.workspaceId &&
          d.createdAt >= fromIso &&
          d.createdAt <= toIso &&
          (!params.endpointId || d.endpointId === params.endpointId) &&
          (!params.eventType || d.eventType === params.eventType),
      );
      attempts = this.snapshot.deliveryAttempts.filter(
        (a) =>
          a.workspaceId === params.workspaceId &&
          a.createdAt >= fromIso &&
          a.createdAt <= toIso &&
          (!params.endpointId || a.endpointId === params.endpointId),
      );
      endpoints = this.snapshot.endpoints.filter(
        (ep) => ep.workspaceId === params.workspaceId,
      );
    }

    const totalEvents = events.length;
    const totalDeliveries = deliveries.length;
    const succeededDeliveries = deliveries.filter(
      (d) => d.status === "succeeded",
    ).length;
    const dlqDeliveries = deliveries.filter((d) => d.status === "dlq").length;
    const failedDeliveries = deliveries.filter(
      (d) => d.status === "failed" || d.status === "dlq",
    ).length;
    const pendingDeliveries = deliveries.filter(
      (d) =>
        d.status === "queued" ||
        d.status === "processing" ||
        d.status === "retrying",
    ).length;

    const terminalCount = succeededDeliveries + failedDeliveries;
    const successRatePercent =
      terminalCount === 0
        ? 100
        : Number(((succeededDeliveries / terminalCount) * 100).toFixed(2));

    const durations = attempts.map((a) => a.durationMs).sort((a, b) => a - b);
    const avgLatencyMs =
      durations.length === 0
        ? 0
        : Math.round(
            durations.reduce((acc, v) => acc + v, 0) / durations.length,
          );
    const p95Idx =
      durations.length === 0
        ? 0
        : Math.min(durations.length - 1, Math.floor(durations.length * 0.95));
    const p95LatencyMs = durations.length === 0 ? 0 : durations[p95Idx];
    const retryCount = attempts.filter((a) => a.attemptNumber > 1).length;

    const buckets = new Map<
      string,
      {
        bucket: string;
        events: number;
        succeeded: number;
        failed: number;
        retrying: number;
      }
    >();
    const ensureBucket = (key: string) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          bucket: key,
          events: 0,
          succeeded: 0,
          failed: 0,
          retrying: 0,
        });
      }
      return buckets.get(key)!;
    };

    for (const ev of events) {
      const hour = ev.createdAt.slice(0, 13) + ":00";
      ensureBucket(hour).events += 1;
    }
    for (const del of deliveries) {
      const hour = del.createdAt.slice(0, 13) + ":00";
      const b = ensureBucket(hour);
      if (del.status === "succeeded") b.succeeded += 1;
      else if (del.status === "failed" || del.status === "dlq") b.failed += 1;
      else if (del.status === "retrying") b.retrying += 1;
    }

    const series = Array.from(buckets.values()).sort((a, b) =>
      a.bucket.localeCompare(b.bucket),
    );

    const endpointHealth = endpoints.map((ep) => {
      const epDeliveries = deliveries.filter((d) => d.endpointId === ep.id);
      const epAttempts = attempts.filter((a) => a.endpointId === ep.id);
      const succ = epDeliveries.filter((d) => d.status === "succeeded").length;
      const fail = epDeliveries.filter(
        (d) => d.status === "failed" || d.status === "dlq",
      ).length;
      const term = succ + fail;
      const avg =
        epAttempts.length === 0
          ? 0
          : Math.round(
              epAttempts.reduce((acc, a) => acc + a.durationMs, 0) /
                epAttempts.length,
            );
      return {
        endpointId: ep.id,
        url: ep.url,
        status: ep.status,
        circuitState: ep.circuitBreaker.state,
        total: epDeliveries.length,
        succeeded: succ,
        failed: fail,
        successRatePercent:
          term === 0 ? 100 : Number(((succ / term) * 100).toFixed(1)),
        avgLatencyMs: avg,
      };
    });

    return {
      overview: {
        totalEvents,
        totalDeliveries,
        succeededDeliveries,
        failedDeliveries,
        dlqDeliveries,
        pendingDeliveries,
        successRatePercent,
        avgLatencyMs,
        p95LatencyMs,
        totalAttempts: attempts.length,
        retryCount,
      },
      series,
      endpointHealth,
    };
  }

  async getWorkspaceUsageThisMonth(workspaceId: string): Promise<{
    endpoints: number;
    members: number;
    eventsThisMonth: number;
    deliveriesThisMonth: number;
    activeProcessing: number;
  }> {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const startIso = monthStart.toISOString();

    if (this.useMongo) {
      const [
        endpoints,
        members,
        eventsThisMonth,
        deliveriesThisMonth,
        activeProcessing,
      ] = await Promise.all([
        Models.Endpoint.countDocuments({ workspaceId }),
        Models.WorkspaceMembership.countDocuments({ workspaceId }),
        Models.Event.countDocuments({
          workspaceId,
          createdAt: { $gte: monthStart },
        }),
        Models.Delivery.countDocuments({
          workspaceId,
          createdAt: { $gte: monthStart },
        }),
        Models.Delivery.countDocuments({ workspaceId, status: "processing" }),
      ]);
      return {
        endpoints,
        members,
        eventsThisMonth,
        deliveriesThisMonth,
        activeProcessing,
      };
    }

    return {
      endpoints: this.snapshot.endpoints.filter(
        (e) => e.workspaceId === workspaceId,
      ).length,
      members: this.snapshot.memberships.filter(
        (m) => m.workspaceId === workspaceId,
      ).length,
      eventsThisMonth: this.snapshot.events.filter(
        (e) => e.workspaceId === workspaceId && e.createdAt >= startIso,
      ).length,
      deliveriesThisMonth: this.snapshot.deliveries.filter(
        (d) => d.workspaceId === workspaceId && d.createdAt >= startIso,
      ).length,
      activeProcessing: this.snapshot.deliveries.filter(
        (d) => d.workspaceId === workspaceId && d.status === "processing",
      ).length,
    };
  }

  // ---------------- TEST RECEIVER ----------------

  async upsertTestReceiverConfig(
    cfg: TestReceiverConfigDoc,
  ): Promise<TestReceiverConfigDoc> {
    if (this.useMongo) {
      await Models.TestReceiverConfig.findOneAndUpdate(
        { token: cfg.token },
        { $set: cfg },
        { upsert: true, new: true },
      );
      return cfg;
    }
    return this.runSerialized(async () => {
      const existing = this.snapshot.testReceiverConfigs.find(
        (c) => c.token === cfg.token,
      );
      if (existing) Object.assign(existing, cfg);
      else this.snapshot.testReceiverConfigs.push(cfg);
      return structuredClone(cfg);
    });
  }

  async getTestReceiverConfig(
    token: string,
  ): Promise<TestReceiverConfigDoc | null> {
    if (this.useMongo) {
      const found = await Models.TestReceiverConfig.findOne({ token }).lean();
      return found ? stripMongoFields<TestReceiverConfigDoc>(found) : null;
    }
    const found = this.snapshot.testReceiverConfigs.find(
      (c) => c.token === token,
    );
    return found ? structuredClone(found) : null;
  }

  async addTestReceiverCapture(
    capture: Omit<TestReceiverCaptureDoc, "id">,
  ): Promise<TestReceiverCaptureDoc> {
    const doc: TestReceiverCaptureDoc = {
      ...capture,
      id: `cap_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    };
    if (this.useMongo) {
      await Models.TestReceiverCapture.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.testReceiverCaptures.unshift(doc);
      if (this.snapshot.testReceiverCaptures.length > 200) {
        this.snapshot.testReceiverCaptures =
          this.snapshot.testReceiverCaptures.slice(0, 200);
      }
      return structuredClone(doc);
    });
  }

  async listTestReceiverCaptures(
    workspaceId: string,
    token?: string,
  ): Promise<TestReceiverCaptureDoc[]> {
    if (this.useMongo) {
      const query: Record<string, unknown> = { workspaceId };
      if (token) query.token = token;
      const rows = await Models.TestReceiverCapture.find(query)
        .sort({ receivedAt: -1 })
        .limit(50)
        .lean();
      return rows.map((r) => stripMongoFields<TestReceiverCaptureDoc>(r));
    }
    return this.snapshot.testReceiverCaptures
      .filter(
        (c) => c.workspaceId === workspaceId && (!token || c.token === token),
      )
      .slice(0, 50)
      .map((c) => structuredClone(c));
  }

  // ---------------- PERMANENT ACCOUNT DELETION ----------------

  async markUserDeletingImmediate(userId: string): Promise<void> {
    this.revokedUserIds.add(userId);
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Promise.all([
        Models.User.updateOne(
          { id: userId },
          {
            $set: {
              deletionStatus: "deleting",
              deletionStartedAt: now,
              updatedAt: now,
            },
          },
        ),
        Models.RefreshToken.updateMany(
          { userId, revokedAt: null },
          { $set: { revokedAt: now } },
        ),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      const user = this.snapshot.users.find((u) => u.id === userId);
      if (user) {
        user.deletionStatus = "deleting";
        user.deletionStartedAt = now;
        user.updatedAt = now;
      }
      for (const tok of this.snapshot.refreshTokens) {
        if (tok.userId === userId && !tok.revokedAt) {
          tok.revokedAt = now;
        }
      }
    });
  }

  async findUsersPendingDeletion(): Promise<UserDoc[]> {
    if (this.useMongo) {
      const rows = await Models.User.find({
        deletionStatus: "deleting",
      }).lean();
      return rows.map((r) => stripMongoFields<UserDoc>(r));
    }
    return this.snapshot.users
      .filter((u) => u.deletionStatus === "deleting")
      .map((u) => structuredClone(u));
  }

  async listActiveDeliveryIdsForWorkspaces(
    workspaceIds: string[],
  ): Promise<string[]> {
    if (workspaceIds.length === 0) return [];
    const activeStatuses = ["queued", "processing", "retrying"];
    if (this.useMongo) {
      const rows = await Models.Delivery.find(
        { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
        { id: 1 },
      ).lean();
      return rows.map((r) => String(r.id));
    }
    const wsSet = new Set(workspaceIds);
    return this.snapshot.deliveries
      .filter(
        (d) => wsSet.has(d.workspaceId) && activeStatuses.includes(d.status),
      )
      .map((d) => d.id);
  }

  async cancelDeliveriesForWorkspaces(workspaceIds: string[]): Promise<number> {
    if (workspaceIds.length === 0) return 0;
    const now = new Date().toISOString();
    const activeStatuses = ["queued", "processing", "retrying"];
    if (this.useMongo) {
      const res = await Models.Delivery.updateMany(
        { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
        {
          $set: {
            status: "cancelled",
            completedAt: now,
            nextAttemptAt: null,
            lastError: "Workspace deleted",
            updatedAt: now,
          },
        },
      );
      return res.modifiedCount || 0;
    }
    return this.runSerialized(async () => {
      const wsSet = new Set(workspaceIds);
      let count = 0;
      for (const del of this.snapshot.deliveries) {
        if (wsSet.has(del.workspaceId) && activeStatuses.includes(del.status)) {
          del.status = "cancelled";
          del.completedAt = now;
          del.nextAttemptAt = null;
          del.lastError = "Workspace deleted";
          del.updatedAt = now;
          count++;
        }
      }
      return count;
    });
  }

  async getAccountDeletionPreflight(
    userId: string,
  ): Promise<AccountDeletionPreflight> {
    let memberships: WorkspaceMembershipDoc[] = [];
    let ownedWorkspaces: WorkspaceDoc[] = [];

    if (this.useMongo) {
      const [memRows, ownedRows] = await Promise.all([
        Models.WorkspaceMembership.find({ userId }).lean(),
        Models.Workspace.find({ ownerId: userId }).lean(),
      ]);
      memberships = memRows.map((m) =>
        stripMongoFields<WorkspaceMembershipDoc>(m),
      );
      ownedWorkspaces = ownedRows.map((w) => stripMongoFields<WorkspaceDoc>(w));
    } else {
      memberships = this.snapshot.memberships
        .filter((m) => m.userId === userId)
        .map((m) => structuredClone(m));
      ownedWorkspaces = this.snapshot.workspaces
        .filter((w) => w.ownerId === userId)
        .map((w) => structuredClone(w));
    }

    const wsIdSet = new Set<string>([
      ...memberships.map((m) => m.workspaceId),
      ...ownedWorkspaces.map((w) => w.id),
    ]);

    const blockingOwnedSharedWorkspaces: BlockingWorkspaceInfo[] = [];
    const soloWorkspacesToDelete: WorkspaceDeletionSummaryItem[] = [];
    const sharedMemberWorkspacesToLeave: WorkspaceDeletionSummaryItem[] = [];

    for (const wsId of wsIdSet) {
      const ws = await this.getWorkspaceById(wsId);
      if (!ws) continue;
      const members = await this.listWorkspaceMembers(wsId);
      const userMem = memberships.find((m) => m.workspaceId === wsId);
      const isOwner = ws.ownerId === userId || userMem?.role === "Owner";

      if (isOwner) {
        const otherMembers = members.filter((m) => m.userId !== userId);
        if (otherMembers.length > 0) {
          blockingOwnedSharedWorkspaces.push({
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspaceSlug: ws.slug,
            memberCount: members.length,
            eligibleTransferTargets: otherMembers.map((m) => ({
              userId: m.user.id,
              name: m.user.name,
              email: m.user.email,
              role: m.role,
            })),
          });
        } else {
          soloWorkspacesToDelete.push({
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspaceSlug: ws.slug,
          });
        }
      } else {
        sharedMemberWorkspacesToLeave.push({
          workspaceId: ws.id,
          workspaceName: ws.name,
          workspaceSlug: ws.slug,
          role: userMem?.role,
        });
      }
    }

    return {
      canDelete: blockingOwnedSharedWorkspaces.length === 0,
      blockingOwnedSharedWorkspaces,
      soloWorkspacesToDelete,
      sharedMemberWorkspacesToLeave,
    };
  }

  private sanitizeAuditMetadataForDeletedUser(
    metadata: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Record<string, unknown> {
    const cleaned: Record<string, unknown> = {};
    const lowerEmail = userEmail.toLowerCase();
    for (const [k, v] of Object.entries(metadata || {})) {
      const keyLower = k.toLowerCase();
      if (
        keyLower.includes("email") ||
        keyLower === "name" ||
        keyLower === "username"
      ) {
        continue;
      }
      if (
        typeof v === "string" &&
        (v.toLowerCase() === lowerEmail || v === userId)
      ) {
        cleaned[k] = "[deleted]";
        continue;
      }
      cleaned[k] = v;
    }
    return cleaned;
  }

  async executeAccountDeletionCleanup(params: {
    userId: string;
    userEmail: string;
    soloWorkspaceIds: string[];
    sharedMemberWorkspaceIds: string[];
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<void> {
    const { userId, soloWorkspaceIds, sharedMemberWorkspaceIds, hooks } =
      params;
    const normEmail = params.userEmail.toLowerCase().trim();
    const soloWsSet = new Set(soloWorkspaceIds);
    const sharedWsSet = new Set(sharedMemberWorkspaceIds);
    const now = new Date().toISOString();

    this.revokedUserIds.add(userId);

    if (this.useMongo) {
      const runMongoSteps = async (session: mongoose.ClientSession | null) => {
        const opt = session ? { session } : undefined;

        if (hooks?.onBeforeStep)
          await hooks.onBeforeStep("revoke_auth_and_tokens");
        await Models.User.updateOne(
          { id: userId },
          {
            $set: {
              deletionStatus: "deleting",
              deletionStartedAt: now,
              updatedAt: now,
            },
          },
          opt,
        );
        await Promise.all([
          Models.RefreshToken.deleteMany({ userId }, opt),
          Models.EmailVerificationToken.deleteMany({ userId }, opt),
          Models.PasswordResetToken.deleteMany({ userId }, opt),
          Models.PendingRegistration.deleteMany({ email: normEmail }, opt),
        ]);

        if (hooks?.onBeforeStep)
          await hooks.onBeforeStep("purge_solo_workspace_delivery_pipeline");
        if (soloWorkspaceIds.length > 0) {
          await Promise.all([
            Models.OutboxRecord.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.DeliveryAttempt.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.Delivery.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.Event.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.Endpoint.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.TestReceiverCapture.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
            Models.TestReceiverConfig.deleteMany(
              { workspaceId: { $in: soloWorkspaceIds } },
              opt,
            ),
          ]);
        }

        if (hooks?.onBeforeStep)
          await hooks.onBeforeStep("purge_keys_invitations_memberships");
        await Promise.all([
          Models.ApiKey.deleteMany(
            soloWorkspaceIds.length > 0
              ? {
                  $or: [
                    { workspaceId: { $in: soloWorkspaceIds } },
                    { createdByUserId: userId },
                  ],
                }
              : { createdByUserId: userId },
            opt,
          ),
          Models.WorkspaceInvitation.deleteMany(
            soloWorkspaceIds.length > 0
              ? {
                  $or: [
                    { workspaceId: { $in: soloWorkspaceIds } },
                    { email: normEmail },
                    { invitedByUserId: userId },
                  ],
                }
              : { $or: [{ email: normEmail }, { invitedByUserId: userId }] },
            opt,
          ),
          Models.WorkspaceMembership.deleteMany(
            soloWorkspaceIds.length > 0
              ? {
                  $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }],
                }
              : { userId },
            opt,
          ),
        ]);

        if (hooks?.onBeforeStep)
          await hooks.onBeforeStep("sanitize_and_purge_audit_logs");
        if (soloWorkspaceIds.length > 0) {
          await Models.AuditLog.deleteMany(
            { workspaceId: { $in: soloWorkspaceIds } },
            opt,
          );
        }
        if (sharedMemberWorkspaceIds.length > 0) {
          const sharedActorLogsQuery = Models.AuditLog.find({
            workspaceId: { $in: sharedMemberWorkspaceIds },
            actorId: userId,
          });
          if (session) sharedActorLogsQuery.session(session);
          const sharedActorLogs = await sharedActorLogsQuery.lean();
          for (const logRow of sharedActorLogs) {
            const sanitizedMeta = this.sanitizeAuditMetadataForDeletedUser(
              (logRow.metadata as Record<string, unknown>) || {},
              userId,
              normEmail,
            );
            await Models.AuditLog.updateOne(
              { id: logRow.id },
              {
                $set: {
                  actorId: "deleted_user",
                  actorLabel: "[deleted user]",
                  metadata: sanitizedMeta,
                },
              },
              opt,
            );
          }
        }

        if (hooks?.onBeforeStep)
          await hooks.onBeforeStep("delete_solo_workspaces_and_user");
        if (soloWorkspaceIds.length > 0) {
          await Models.Workspace.deleteMany(
            { id: { $in: soloWorkspaceIds } },
            opt,
          );
        }
        await Models.User.deleteOne({ id: userId }, opt);
      };

      if (this.mongoReplicaSet && !hooks) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            await runMongoSteps(session);
          });
        } finally {
          await session.endSession();
        }
        return;
      }

      await runMongoSteps(null);
      return;
    }

    const executeLocalStep1 = () => {
      const user = this.snapshot.users.find((u) => u.id === userId);
      if (user) {
        user.deletionStatus = "deleting";
        user.deletionStartedAt = now;
        user.updatedAt = now;
      }
      this.snapshot.refreshTokens = this.snapshot.refreshTokens.filter(
        (t) => t.userId !== userId,
      );
      this.snapshot.emailVerificationTokens =
        this.snapshot.emailVerificationTokens.filter(
          (t) => t.userId !== userId,
        );
      this.snapshot.passwordResetTokens =
        this.snapshot.passwordResetTokens.filter((t) => t.userId !== userId);
      this.snapshot.pendingRegistrations =
        this.snapshot.pendingRegistrations.filter((p) => p.email !== normEmail);
    };

    const executeLocalStep2 = () => {
      if (soloWsSet.size === 0) return;
      this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter(
        (o) => !soloWsSet.has(o.workspaceId),
      );
      this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
        (a) => !soloWsSet.has(a.workspaceId),
      );
      this.snapshot.deliveries = this.snapshot.deliveries.filter(
        (d) => !soloWsSet.has(d.workspaceId),
      );
      this.snapshot.events = this.snapshot.events.filter(
        (e) => !soloWsSet.has(e.workspaceId),
      );
      this.snapshot.endpoints = this.snapshot.endpoints.filter(
        (e) => !soloWsSet.has(e.workspaceId),
      );
      this.snapshot.testReceiverCaptures =
        this.snapshot.testReceiverCaptures.filter(
          (c) => !soloWsSet.has(c.workspaceId),
        );
      this.snapshot.testReceiverConfigs =
        this.snapshot.testReceiverConfigs.filter(
          (c) => !soloWsSet.has(c.workspaceId),
        );
    };

    const executeLocalStep3 = () => {
      this.snapshot.apiKeys = this.snapshot.apiKeys.filter(
        (k) => !soloWsSet.has(k.workspaceId) && k.createdByUserId !== userId,
      );
      this.snapshot.invitations = this.snapshot.invitations.filter(
        (i) =>
          !soloWsSet.has(i.workspaceId) &&
          i.email.toLowerCase() !== normEmail &&
          i.invitedByUserId !== userId,
      );
      this.snapshot.memberships = this.snapshot.memberships.filter(
        (m) => !soloWsSet.has(m.workspaceId) && m.userId !== userId,
      );
    };

    const executeLocalStep4 = () => {
      this.snapshot.auditLogs = this.snapshot.auditLogs.filter(
        (l) => !soloWsSet.has(l.workspaceId),
      );
      if (sharedWsSet.size > 0) {
        for (const logEntry of this.snapshot.auditLogs) {
          if (
            sharedWsSet.has(logEntry.workspaceId) &&
            logEntry.actorId === userId
          ) {
            logEntry.actorId = "deleted_user";
            logEntry.actorLabel = "[deleted user]";
            logEntry.metadata = this.sanitizeAuditMetadataForDeletedUser(
              logEntry.metadata || {},
              userId,
              normEmail,
            );
          }
        }
      }
    };

    const executeLocalStep5 = () => {
      this.snapshot.workspaces = this.snapshot.workspaces.filter(
        (w) => !soloWsSet.has(w.id),
      );
      this.snapshot.users = this.snapshot.users.filter((u) => u.id !== userId);
    };

    if (hooks?.onBeforeStep) {
      await hooks.onBeforeStep("revoke_auth_and_tokens");
      await this.runSerialized(async () => executeLocalStep1());

      await hooks.onBeforeStep("purge_solo_workspace_delivery_pipeline");
      await this.runSerialized(async () => executeLocalStep2());

      await hooks.onBeforeStep("purge_keys_invitations_memberships");
      await this.runSerialized(async () => executeLocalStep3());

      await hooks.onBeforeStep("sanitize_and_purge_audit_logs");
      await this.runSerialized(async () => executeLocalStep4());

      await hooks.onBeforeStep("delete_solo_workspaces_and_user");
      await this.runSerialized(async () => executeLocalStep5());
      return;
    }

    await this.runSerialized(async () => {
      executeLocalStep1();
      executeLocalStep2();
      executeLocalStep3();
      executeLocalStep4();
      executeLocalStep5();
    });
  }

  async inspectUserDataPresenceForTesting(
    userId: string,
    userEmail: string,
    soloWorkspaceIds: string[],
  ): Promise<UserDataPresenceReport> {
    const normEmail = userEmail.toLowerCase().trim();
    const soloWsSet = new Set(soloWorkspaceIds);

    if (this.useMongo) {
      const [
        users,
        pendingRegistrations,
        refreshTokens,
        emailVerificationTokens,
        passwordResetTokens,
        apiKeysByUserOrSolo,
        membershipsByUserOrSolo,
        invitationsByUserEmailOrSolo,
        soloWorkspaces,
        endpointsInSolo,
        eventsInSolo,
        deliveriesInSolo,
        deliveryAttemptsInSolo,
        outboxInSolo,
        auditLogsInSolo,
        testReceiverConfigsInSolo,
        testReceiverCapturesInSolo,
      ] = await Promise.all([
        Models.User.countDocuments({ id: userId }),
        Models.PendingRegistration.countDocuments({ email: normEmail }),
        Models.RefreshToken.countDocuments({ userId }),
        Models.EmailVerificationToken.countDocuments({ userId }),
        Models.PasswordResetToken.countDocuments({ userId }),
        Models.ApiKey.countDocuments(
          soloWorkspaceIds.length > 0
            ? {
                $or: [
                  { workspaceId: { $in: soloWorkspaceIds } },
                  { createdByUserId: userId },
                ],
              }
            : { createdByUserId: userId },
        ),
        Models.WorkspaceMembership.countDocuments(
          soloWorkspaceIds.length > 0
            ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
            : { userId },
        ),
        Models.WorkspaceInvitation.countDocuments(
          soloWorkspaceIds.length > 0
            ? {
                $or: [
                  { workspaceId: { $in: soloWorkspaceIds } },
                  { email: normEmail },
                  { invitedByUserId: userId },
                ],
              }
            : { $or: [{ email: normEmail }, { invitedByUserId: userId }] },
        ),
        soloWorkspaceIds.length > 0
          ? Models.Workspace.countDocuments({ id: { $in: soloWorkspaceIds } })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.Endpoint.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.Event.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.Delivery.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.DeliveryAttempt.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.OutboxRecord.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.AuditLog.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.TestReceiverConfig.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.TestReceiverCapture.countDocuments({
              workspaceId: { $in: soloWorkspaceIds },
            })
          : 0,
      ]);

      return {
        users,
        pendingRegistrations,
        refreshTokens,
        emailVerificationTokens,
        passwordResetTokens,
        apiKeysByUserOrSolo,
        membershipsByUserOrSolo,
        invitationsByUserEmailOrSolo,
        soloWorkspaces,
        endpointsInSolo,
        eventsInSolo,
        deliveriesInSolo,
        deliveryAttemptsInSolo,
        outboxInSolo,
        auditLogsInSolo,
        testReceiverConfigsInSolo,
        testReceiverCapturesInSolo,
      };
    }

    return {
      users: this.snapshot.users.filter((u) => u.id === userId).length,
      pendingRegistrations: this.snapshot.pendingRegistrations.filter(
        (p) => p.email === normEmail,
      ).length,
      refreshTokens: this.snapshot.refreshTokens.filter(
        (t) => t.userId === userId,
      ).length,
      emailVerificationTokens: this.snapshot.emailVerificationTokens.filter(
        (t) => t.userId === userId,
      ).length,
      passwordResetTokens: this.snapshot.passwordResetTokens.filter(
        (t) => t.userId === userId,
      ).length,
      apiKeysByUserOrSolo: this.snapshot.apiKeys.filter(
        (k) => soloWsSet.has(k.workspaceId) || k.createdByUserId === userId,
      ).length,
      membershipsByUserOrSolo: this.snapshot.memberships.filter(
        (m) => soloWsSet.has(m.workspaceId) || m.userId === userId,
      ).length,
      invitationsByUserEmailOrSolo: this.snapshot.invitations.filter(
        (i) =>
          soloWsSet.has(i.workspaceId) ||
          i.email.toLowerCase() === normEmail ||
          i.invitedByUserId === userId,
      ).length,
      soloWorkspaces: this.snapshot.workspaces.filter((w) =>
        soloWsSet.has(w.id),
      ).length,
      endpointsInSolo: this.snapshot.endpoints.filter((e) =>
        soloWsSet.has(e.workspaceId),
      ).length,
      eventsInSolo: this.snapshot.events.filter((e) =>
        soloWsSet.has(e.workspaceId),
      ).length,
      deliveriesInSolo: this.snapshot.deliveries.filter((d) =>
        soloWsSet.has(d.workspaceId),
      ).length,
      deliveryAttemptsInSolo: this.snapshot.deliveryAttempts.filter((a) =>
        soloWsSet.has(a.workspaceId),
      ).length,
      outboxInSolo: this.snapshot.outboxRecords.filter((o) =>
        soloWsSet.has(o.workspaceId),
      ).length,
      auditLogsInSolo: this.snapshot.auditLogs.filter((l) =>
        soloWsSet.has(l.workspaceId),
      ).length,
      testReceiverConfigsInSolo: this.snapshot.testReceiverConfigs.filter((c) =>
        soloWsSet.has(c.workspaceId),
      ).length,
      testReceiverCapturesInSolo: this.snapshot.testReceiverCaptures.filter(
        (c) => soloWsSet.has(c.workspaceId),
      ).length,
    };
  }
}

export const store = new HookRelayStore();
