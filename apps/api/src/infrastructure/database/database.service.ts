import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import mongoose from 'mongoose';
import {
  ApiDomainError,
  ConflictError,
  NotFoundError,
  OtpVerificationError,
  PendingRegistrationExistsError,
  type OtpErrorCode,
} from '../../common/errors.js';
import type {
  AccountDeletionChallengeDoc,
  AccountDeletionExecutionHooks,
  AccountDeletionPreflight,
  AffectedSharedWorkspaceApiKeySummary,
  AlertDedupeDoc,
  AlertRuleDoc,
  AlertRuleType,
  ApiKeyDoc,
  AuditLogDoc,
  BlockingWorkspaceInfo,
  DeliveryAttemptDoc,
  DeliveryDoc,
  DeliveryJobDoc,
  DlqRecoveryStatus,
  EndpointDoc,
  EventDoc,
  NotificationDoc,
  NotificationPreferenceDoc,
  OAuthExchangeTicketDoc,
  OAuthIdentity,
  OAuthProvider,
  OAuthStateDoc,
  OAuthStatePurpose,
  OutboxRecordDoc,
  PendingRegistrationDoc,
  RefreshTokenDoc,
  TestReceiverCaptureDoc,
  TestReceiverConfigDoc,
  UserDataPresenceReport,
  UserDoc,
  VerificationTokenDoc,
  WorkspaceDeletionSummaryItem,
  WorkspaceDoc,
  WorkspaceInvitationDoc,
  WorkspaceMembershipDoc,
  WorkspaceRole,
} from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { Models } from './schemas.js';

export function matchesEventType(subscriptions: string[], eventType: string): boolean {
  for (const pattern of subscriptions) {
    if (pattern === '*' || pattern === eventType) return true;
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1);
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
  oauthStates: OAuthStateDoc[];
  oauthExchangeTickets: OAuthExchangeTicketDoc[];
  accountDeletionChallenges: AccountDeletionChallengeDoc[];
  workspaces: WorkspaceDoc[];
  memberships: WorkspaceMembershipDoc[];
  invitations: WorkspaceInvitationDoc[];
  apiKeys: ApiKeyDoc[];
  endpoints: EndpointDoc[];
  events: EventDoc[];
  deliveries: DeliveryDoc[];
  deliveryAttempts: DeliveryAttemptDoc[];
  outboxRecords: OutboxRecordDoc[];
  deliveryJobs: DeliveryJobDoc[];
  auditLogs: AuditLogDoc[];
  testReceiverConfigs: TestReceiverConfigDoc[];
  testReceiverCaptures: TestReceiverCaptureDoc[];
  alertRules: AlertRuleDoc[];
  notifications: NotificationDoc[];
  notificationPreferences: NotificationPreferenceDoc[];
  alertDedupes: AlertDedupeDoc[];
  workspaceUsageCounters: Array<{
    key: string;
    workspaceId: string;
    monthKey: string;
    eventsCount: number;
    deliveriesCount: number;
  }>;
  changeStreamCursors: Array<{
    streamKey: string;
    resumeToken: unknown;
    updatedAtIso: string;
  }>;
}

function emptySnapshot(): LocalSnapshot {
  return {
    users: [],
    pendingRegistrations: [],
    refreshTokens: [],
    emailVerificationTokens: [],
    passwordResetTokens: [],
    oauthStates: [],
    oauthExchangeTickets: [],
    accountDeletionChallenges: [],
    workspaces: [],
    memberships: [],
    invitations: [],
    apiKeys: [],
    endpoints: [],
    events: [],
    deliveries: [],
    deliveryAttempts: [],
    outboxRecords: [],
    deliveryJobs: [],
    auditLogs: [],
    testReceiverConfigs: [],
    testReceiverCaptures: [],
    alertRules: [],
    notifications: [],
    notificationPreferences: [],
    alertDedupes: [],
    workspaceUsageCounters: [],
    changeStreamCursors: [],
  };
}

function stripMongoFields<T>(doc: unknown): T {
  if (!doc) return doc as T;
  const obj =
    typeof (doc as { toObject?: () => Record<string, unknown> }).toObject === 'function'
      ? (doc as { toObject: () => Record<string, unknown> }).toObject()
      : { ...(doc as Record<string, unknown>) };
  delete obj._id;
  delete obj.__v;
  if (obj.createdAt instanceof Date) obj.createdAt = obj.createdAt.toISOString();
  if (obj.updatedAt instanceof Date) obj.updatedAt = obj.updatedAt.toISOString();
  if (obj.availableAt instanceof Date) obj.availableAt = obj.availableAt.toISOString();
  if (obj.lockedAt instanceof Date) obj.lockedAt = obj.lockedAt.toISOString();
  if (obj.leaseExpiresAt instanceof Date) obj.leaseExpiresAt = obj.leaseExpiresAt.toISOString();
  if (obj.completedAt instanceof Date) obj.completedAt = obj.completedAt.toISOString();
  return obj as T;
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private static activeMongoInstances = 0;
  private acquiredMongoLease = false;
  private useMongo = false;
  private mongoReplicaSet = false;
  private initialized = false;
  private snapshot: LocalSnapshot = emptySnapshot();
  private txMutex: Promise<void> = Promise.resolve();
  private revokedUserIds = new Set<string>();
  private persistPath = path.resolve(process.cwd(), '.zenvoket-dev-store.json');
  private persistTimer: NodeJS.Timeout | null = null;
  private pendingCleanupTimer: NodeJS.Timeout | null = null;

  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  private get persistEnabled(): boolean {
    return !this.config.disableDiskStore;
  }

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    const shouldRunBackgroundTimers =
      !this.config.isServerless && (this.config.enableWorker || this.config.enableOutbox);

    const startCleanupTimer = () => {
      if (!shouldRunBackgroundTimers) return;
      if (this.pendingCleanupTimer) clearInterval(this.pendingCleanupTimer);
      this.pendingCleanupTimer = setInterval(() => {
        void this.purgeExpiredPendingRegistrations().catch(() => undefined);
      }, 60_000);
      this.pendingCleanupTimer.unref();
    };

    if (this.config.mongodbUri) {
      try {
        await mongoose.connect(this.config.mongodbUri, {
          dbName: this.config.mongodbDbName,
          maxPoolSize: 20,
          serverSelectionTimeoutMS: 5000,
        });
        const admin = mongoose.connection.db?.admin();
        const hello = admin ? await admin.command({ hello: 1 }) : null;
        this.mongoReplicaSet = Boolean(hello?.setName);
        if (!this.mongoReplicaSet) {
          if (this.config.isProd) {
            await mongoose.disconnect().catch(() => undefined);
            throw new Error(
              'Production requires MongoDB to run as a Replica Set for multi-document transactions and Change Streams'
            );
          }
          this.config.logger.warn(
            'Connected to MongoDB, but replica set was not detected. Multi-document transactions require a replica set.'
          );
        } else {
          this.config.logger.info({ setName: hello?.setName }, 'Connected to MongoDB replica set');
        }
        this.useMongo = true;
        if (!this.acquiredMongoLease) {
          this.acquiredMongoLease = true;
          DatabaseService.activeMongoInstances += 1;
        }
        await Promise.all(
          Object.entries(Models).map(([name, m]) =>
            m.syncIndexes().catch((err: unknown) => {
              this.config.logger.warn(
                { model: name, err: (err as Error).message },
                'MongoDB index synchronization warning'
              );
            })
          )
        );
        if (shouldRunBackgroundTimers) {
          await this.purgeExpiredPendingRegistrations().catch(() => undefined);
          startCleanupTimer();
        }
        return;
      } catch (err) {
        if (this.config.isProd) {
          throw err;
        }
        this.config.logger.warn(
          { err: (err as Error).message },
          'MongoDB connection failed; activating local ACID fallback'
        );
      }
    } else if (this.config.isProd) {
      throw new Error('MONGODB_URI is required in production');
    }

    if (this.persistEnabled && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
        this.snapshot = { ...emptySnapshot(), ...parsed };
      } catch (err) {
        this.config.logger.warn(
          { err: (err as Error).message },
          'Failed to load dev store snapshot; starting clean'
        );
      }
    }
    if (shouldRunBackgroundTimers) {
      await this.purgeExpiredPendingRegistrations().catch(() => undefined);
      startCleanupTimer();
    }
    this.config.logger.info('Zenvoket store initialized in local ACID transactional fallback mode');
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
    if (this.acquiredMongoLease) {
      this.acquiredMongoLease = false;
      DatabaseService.activeMongoInstances = Math.max(0, DatabaseService.activeMongoInstances - 1);
    }
    if (
      this.useMongo &&
      DatabaseService.activeMongoInstances === 0 &&
      mongoose.connection.readyState !== 0
    ) {
      await mongoose.disconnect();
    }
    this.useMongo = false;
    this.initialized = false;
  }

  resetForTesting(): void {
    this.snapshot = emptySnapshot();
    this.revokedUserIds.clear();
  }

  isUserRevokedOrDeleting(userId: string): boolean {
    return this.revokedUserIds.has(userId);
  }

  getRuntimeInfo(): {
    mode: 'mongodb' | 'local-acid-fallback';
    replicaSetTransactions: boolean;
  } {
    return {
      mode: this.useMongo ? 'mongodb' : 'local-acid-fallback',
      replicaSetTransactions: this.useMongo ? this.mongoReplicaSet : true,
    };
  }

  isHealthy(): boolean {
    if (this.useMongo) {
      return mongoose.connection.readyState === 1;
    }
    return true;
  }

  isUsingMongo(): boolean {
    return this.useMongo && mongoose.connection.readyState === 1;
  }

  isReplicaSet(): boolean {
    return this.useMongo && this.mongoReplicaSet;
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
      fs.writeFileSync(this.persistPath, JSON.stringify(this.snapshot), 'utf8');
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

  async purgeExpiredPendingRegistrations(nowIso = new Date().toISOString()): Promise<number> {
    if (this.useMongo) {
      const res = await Models.PendingRegistration.deleteMany({ otpExpiresAt: { $lte: nowIso } });
      return res.deletedCount || 0;
    }
    return this.runSerialized(async () => {
      const before = this.snapshot.pendingRegistrations.length;
      this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter(
        (p) => p.otpExpiresAt > nowIso
      );
      this.snapshot.oauthStates = this.snapshot.oauthStates.filter((s) => s.expiresAt > nowIso);
      this.snapshot.oauthExchangeTickets = this.snapshot.oauthExchangeTickets.filter(
        (t) => t.expiresAt > nowIso
      );
      this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
        (c) => c.expiresAt > nowIso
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
      id: `preg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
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
      if (existingUser) throw new ConflictError('An account with this email already exists');

      const existingPending = await Models.PendingRegistration.findOne({ email }).lean<PendingRegistrationDoc | null>();
      if (existingPending) {
        throw new PendingRegistrationExistsError({
          email,
          expiresAt: existingPending.otpExpiresAt,
          resendAvailableAt: existingPending.resendAvailableAt,
        });
      }

      try {
        const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000);
        await Models.PendingRegistration.create({ ...doc, expiresAtDate: retentionExpiresAt });
        return doc;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          const racedPending = await Models.PendingRegistration.findOne({ email }).lean<PendingRegistrationDoc | null>();
          if (racedPending && racedPending.otpExpiresAt > now) {
            throw new PendingRegistrationExistsError({
              email,
              expiresAt: racedPending.otpExpiresAt,
              resendAvailableAt: racedPending.resendAvailableAt,
            });
          }
          if (racedPending && racedPending.otpExpiresAt <= now) {
            await Models.PendingRegistration.deleteOne({ id: racedPending.id });
            const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000);
            await Models.PendingRegistration.create({ ...doc, expiresAtDate: retentionExpiresAt });
            return doc;
          }
          throw new ConflictError('An account with this email already exists');
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError('An account with this email already exists');
      }
      const existingIdx = this.snapshot.pendingRegistrations.findIndex((p) => p.email === email);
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
      this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter((p) => p.email !== norm);
    });
  }

  async findPendingRegistrationByEmail(email: string): Promise<PendingRegistrationDoc | null> {
    const norm = email.toLowerCase().trim();
    if (this.useMongo) {
      const found = await Models.PendingRegistration.findOne({ email: norm }).lean();
      return found ? stripMongoFields<PendingRegistrationDoc>(found) : null;
    }
    const found = this.snapshot.pendingRegistrations.find((p) => p.email === norm);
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
    const retentionCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await this.purgeExpiredPendingRegistrations(retentionCutoff);

    if (this.useMongo) {
      const existingUser = await Models.User.findOne({ email }).lean();
      if (existingUser) {
        throw new ConflictError('An account with this email is already verified');
      }
      const pending = await Models.PendingRegistration.findOne({ email }).lean<PendingRegistrationDoc | null>();
      if (!pending) {
        throw new OtpVerificationError(
          'NotFound',
          404,
          'No active pending registration found for this email. Please register again.'
        );
      }
      if (pending.resendAvailableAt > now) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((Date.parse(pending.resendAvailableAt) - Date.now()) / 1000)
        );
        throw new OtpVerificationError(
          'CooldownActive',
          429,
          `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
          { retryAfterSeconds }
        );
      }
      const retentionExpiresAt = new Date(Date.parse(params.otpExpiresAt) + 24 * 60 * 60 * 1000);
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
        { new: true }
      ).lean<PendingRegistrationDoc | null>();
      if (!updated) {
        throw new OtpVerificationError(
          'CooldownActive',
          429,
          'Please wait before requesting another verification code.',
          { retryAfterSeconds: this.config.otpResendCooldownSeconds }
        );
      }
      return stripMongoFields<PendingRegistrationDoc>(updated);
    }

    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError('An account with this email is already verified');
      }
      const pending = this.snapshot.pendingRegistrations.find((p) => p.email === email);
      if (!pending) {
        throw new OtpVerificationError(
          'NotFound',
          404,
          'No active pending registration found for this email. Please register again.'
        );
      }
      if (pending.resendAvailableAt > now) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((Date.parse(pending.resendAvailableAt) - Date.now()) / 1000)
        );
        throw new OtpVerificationError(
          'CooldownActive',
          429,
          `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
          { retryAfterSeconds }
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
  }): Promise<{ user: UserDoc; workspace: WorkspaceDoc; membership: WorkspaceMembershipDoc }> {
    const email = params.email.toLowerCase().trim();
    const now = new Date().toISOString();

    type Outcome =
      | { ok: true; user: UserDoc; workspace: WorkspaceDoc; membership: WorkspaceMembershipDoc }
      | {
          ok: false;
          kind: 'conflict' | OtpErrorCode;
          statusCode: number;
          message: string;
          remainingAttempts?: number;
        };

    const buildPromotedDocs = (pending: Pick<PendingRegistrationDoc, 'email' | 'name' | 'passwordHash'>) => {
      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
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
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'workspace';
      const workspace: WorkspaceDoc = {
        id: `ws_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        name: `${pending.name}'s Workspace`,
        slug: `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`,
        ownerId: user.id,
        quotas: {
          maxEndpoints: 25,
          maxEventsPerMonth: 100000,
          maxDeliveriesPerMonth: 500000,
          maxPayloadBytes: this.config.maxPayloadBytes,
          maxMembers: 25,
          maxConcurrentDeliveries: 20,
        },
        createdAt: now,
        updatedAt: now,
      };
      const membership: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: workspace.id,
        userId: user.id,
        role: 'Owner',
        createdAt: now,
        updatedAt: now,
      };
      return { user, workspace, membership };
    };

    const unwrapOutcome = (outcome: Outcome) => {
      if (outcome.ok) {
        return { user: outcome.user, workspace: outcome.workspace, membership: outcome.membership };
      }
      if (outcome.kind === 'conflict') {
        throw new ConflictError(outcome.message);
      }
      throw new OtpVerificationError(outcome.kind, outcome.statusCode, outcome.message, {
        remainingAttempts: outcome.remainingAttempts,
      });
    };

    if (this.useMongo) {
      const executeMongoPromote = async (session: mongoose.ClientSession | null): Promise<Outcome> => {
        const userQuery = Models.User.findOne({ email });
        if (session) userQuery.session(session);
        const existingUser = await userQuery.lean();
        if (existingUser) {
          return {
            ok: false,
            kind: 'conflict',
            statusCode: 409,
            message: 'An account with this email already exists',
          };
        }

        const pendingQuery = Models.PendingRegistration.findOne({ email });
        if (session) pendingQuery.session(session);
        const pending = await pendingQuery.lean<PendingRegistrationDoc | null>();
        if (!pending) {
          return {
            ok: false,
            kind: 'NotFound',
            statusCode: 400,
            message: 'Verification code has expired or no pending registration exists. Please register again.',
          };
        }

        if (pending.otpExpiresAt <= now) {
          const delQ = Models.PendingRegistration.deleteOne({ id: pending.id });
          if (session) delQ.session(session);
          await delQ;
          return {
            ok: false,
            kind: 'Expired',
            statusCode: 400,
            message: 'Verification code has expired. Please register again.',
          };
        }

        if (pending.attempts >= pending.maxAttempts) {
          return {
            ok: false,
            kind: 'MaxAttemptsExceeded',
            statusCode: 429,
            message: 'Maximum verification attempts exceeded. Please request a new verification code.',
            remainingAttempts: 0,
          };
        }

        if (!params.verifyOtp(pending.otpHash)) {
          const updQ = Models.PendingRegistration.findOneAndUpdate(
            { id: pending.id, attempts: { $lt: pending.maxAttempts } },
            { $inc: { attempts: 1 }, $set: { updatedAt: now } },
            { new: true }
          );
          if (session) updQ.session(session);
          const updated = await updQ.lean<PendingRegistrationDoc | null>();
          const currentAttempts = updated ? updated.attempts : pending.maxAttempts;
          const remainingAttempts = Math.max(0, pending.maxAttempts - currentAttempts);
          if (currentAttempts >= pending.maxAttempts) {
            return {
              ok: false,
              kind: 'MaxAttemptsExceeded',
              statusCode: 429,
              message: 'Maximum verification attempts exceeded. Please request a new verification code.',
              remainingAttempts: 0,
            };
          }
          return {
            ok: false,
            kind: 'InvalidOtp',
            statusCode: 400,
            message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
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
        const consumed = await consumeQ.lean<PendingRegistrationDoc | null>();
        if (!consumed) {
          return {
            ok: false,
            kind: 'InvalidOtp',
            statusCode: 400,
            message: 'Verification code is invalid, expired, or already used.',
          };
        }

        const docs = buildPromotedDocs({
          email: pending.email,
          name: pending.name,
          passwordHash: pending.passwordHash,
        });
        const defaultRules = this.buildDefaultAlertRules(docs.workspace.id, docs.user.id, now);
        if (session) {
          await Models.User.create([docs.user], { session });
          await Models.Workspace.create([docs.workspace], { session });
          await Models.WorkspaceMembership.create([docs.membership], { session });
          await Models.AlertRule.insertMany(defaultRules, { session });
        } else {
          await Models.User.create(docs.user);
          await Models.Workspace.create(docs.workspace);
          await Models.WorkspaceMembership.create(docs.membership);
          await Models.AlertRule.insertMany(defaultRules);
        }
        return { ok: true, ...docs };
      };

      const session = this.mongoReplicaSet ? await mongoose.startSession() : null;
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
          kind: 'conflict',
          statusCode: 409,
          message: 'An account with this email already exists',
        };
      }

      const idx = this.snapshot.pendingRegistrations.findIndex((p) => p.email === email);
      if (idx === -1) {
        return {
          ok: false,
          kind: 'NotFound',
          statusCode: 400,
          message: 'Verification code has expired or no pending registration exists. Please register again.',
        };
      }

      const pending = this.snapshot.pendingRegistrations[idx];
      if (pending.otpExpiresAt <= now) {
        this.snapshot.pendingRegistrations.splice(idx, 1);
        return {
          ok: false,
          kind: 'Expired',
          statusCode: 400,
          message: 'Verification code has expired. Please register again.',
        };
      }

      if (pending.attempts >= pending.maxAttempts) {
        return {
          ok: false,
          kind: 'MaxAttemptsExceeded',
          statusCode: 429,
          message: 'Maximum verification attempts exceeded. Please request a new verification code.',
          remainingAttempts: 0,
        };
      }

      if (!params.verifyOtp(pending.otpHash)) {
        pending.attempts += 1;
        pending.updatedAt = now;
        const remainingAttempts = Math.max(0, pending.maxAttempts - pending.attempts);
        if (pending.attempts >= pending.maxAttempts) {
          return {
            ok: false,
            kind: 'MaxAttemptsExceeded',
            statusCode: 429,
            message: 'Maximum verification attempts exceeded. Please request a new verification code.',
            remainingAttempts: 0,
          };
        }
        return {
          ok: false,
          kind: 'InvalidOtp',
          statusCode: 400,
          message: `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
          remainingAttempts,
        };
      }

      this.snapshot.pendingRegistrations.splice(idx, 1);
      const docs = buildPromotedDocs(pending);
      this.snapshot.users.push(docs.user);
      this.snapshot.workspaces.push(docs.workspace);
      this.snapshot.memberships.push(docs.membership);
      this.snapshot.alertRules.push(...this.buildDefaultAlertRules(docs.workspace.id, docs.user.id, now));
      return {
        ok: true,
        user: structuredClone(docs.user),
        workspace: structuredClone(docs.workspace),
        membership: structuredClone(docs.membership),
      };
    });

    return unwrapOutcome(outcome);
  }

  async createUser(input: Omit<UserDoc, 'id' | 'createdAt' | 'updatedAt'>): Promise<UserDoc> {
    const email = input.email.toLowerCase().trim();
    const now = new Date().toISOString();
    const doc: UserDoc = {
      ...input,
      email,
      id: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      createdAt: now,
      updatedAt: now,
    };
    if (this.useMongo) {
      const existing = await Models.User.findOne({ email }).lean();
      if (existing) throw new ConflictError('An account with this email already exists');
      const created = await Models.User.create(doc);
      return stripMongoFields<UserDoc>(created);
    }
    return this.runSerialized(async () => {
      if (this.snapshot.users.some((u) => u.email === email)) {
        throw new ConflictError('An account with this email already exists');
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
        'InvalidOtp',
        400,
        'Your OAuth provider account must have a verified email address.'
      );
    }

    const email = params.email.toLowerCase().trim();
    const providerUserId = params.providerUserId.trim();
    const displayName = params.name.trim() || email.split('@')[0] || 'Zenvoket User';
    const now = new Date().toISOString();

    const buildDefaultWorkspaceAndMembership = (userId: string, ownerName: string) => {
      const baseSlug =
        ownerName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'workspace';
      const workspace: WorkspaceDoc = {
        id: `ws_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        name: `${ownerName}'s Workspace`,
        slug: `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`,
        ownerId: userId,
        quotas: {
          maxEndpoints: 25,
          maxEventsPerMonth: 100000,
          maxDeliveriesPerMonth: 500000,
          maxPayloadBytes: this.config.maxPayloadBytes,
          maxMembers: 25,
          maxConcurrentDeliveries: 20,
        },
        createdAt: now,
        updatedAt: now,
      };
      const membership: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: workspace.id,
        userId,
        role: 'Owner',
        createdAt: now,
        updatedAt: now,
      };
      return { workspace, membership };
    };

    const mergeOAuthIdentity = (existing: OAuthIdentity[] | undefined): OAuthIdentity[] => {
      const list = Array.isArray(existing) ? [...existing] : [];
      if (!list.some((i) => i.provider === params.provider && i.providerUserId === providerUserId)) {
        list.push({ provider: params.provider, providerUserId, linkedAt: now });
      }
      return list;
    };

    if (this.useMongo) {
      const byProvider = await Models.User.findOne({
        oauthProviders: { $elemMatch: { provider: params.provider, providerUserId } },
      }).lean();
      const byEmail = byProvider ? null : await Models.User.findOne({ email }).lean();
      const existingRaw = byProvider || byEmail;

      if (existingRaw) {
        const existing = stripMongoFields<UserDoc>(existingRaw);
        if (existing.deletionStatus === 'deleting' || this.isUserRevokedOrDeleting(existing.id)) {
          throw new ConflictError('This account is pending deletion and cannot sign in.');
        }
        if (!byProvider && !existing.emailVerified) {
          throw new ConflictError('An unverified account with this email already exists.');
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
          { new: true }
        ).lean();
        await Models.PendingRegistration.deleteMany({ email });

        const user = stripMongoFields<UserDoc>(updatedRaw || existingRaw);
        let workspaces = await this.listWorkspacesForUser(user.id);
        if (workspaces.length === 0) {
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(user.id, user.name);
          await Models.Workspace.create(workspace);
          await Models.WorkspaceMembership.create(membership);
          await Models.AlertRule.insertMany(this.buildDefaultAlertRules(workspace.id, user.id, now));
          workspaces = [{ ...workspace, role: 'Owner' }];
        }
        return { user, workspace: workspaces[0], workspaces, isNewUser: false };
      }

      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        email,
        name: displayName,
        passwordHash: `!oauth!${crypto.randomBytes(32).toString('hex')}`,
        emailVerified: true,
        emailVerifiedAt: now,
        oauthProviders: [{ provider: params.provider, providerUserId, linkedAt: now }],
        deletionStatus: 'active',
        deletionStartedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const { workspace, membership } = buildDefaultWorkspaceAndMembership(user.id, displayName);

      const defaultRules = this.buildDefaultAlertRules(workspace.id, user.id, now);
      const session = this.mongoReplicaSet ? await mongoose.startSession() : null;
      try {
        if (session) {
          await session.withTransaction(async () => {
            await Models.PendingRegistration.deleteMany({ email }, { session });
            await Models.User.create([user], { session });
            await Models.Workspace.create([workspace], { session });
            await Models.WorkspaceMembership.create([membership], { session });
            await Models.AlertRule.insertMany(defaultRules, { session });
          });
        } else {
          await Models.PendingRegistration.deleteMany({ email });
          await Models.User.create(user);
          await Models.Workspace.create(workspace);
          await Models.WorkspaceMembership.create(membership);
          await Models.AlertRule.insertMany(defaultRules);
        }
      } finally {
        if (session) await session.endSession();
      }

      return {
        user,
        workspace,
        workspaces: [{ ...workspace, role: 'Owner' }],
        isNewUser: true,
      };
    }

    return this.runSerialized(async () => {
      const existing =
        this.snapshot.users.find((u) =>
          u.oauthProviders?.some((p) => p.provider === params.provider && p.providerUserId === providerUserId)
        ) || this.snapshot.users.find((u) => u.email === email);

      this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter((p) => p.email !== email);

      if (existing) {
        if (existing.deletionStatus === 'deleting' || this.isUserRevokedOrDeleting(existing.id)) {
          throw new ConflictError('This account is pending deletion and cannot sign in.');
        }
        const matchedByProvider = existing.oauthProviders?.some(
          (p) => p.provider === params.provider && p.providerUserId === providerUserId
        );
        if (!matchedByProvider && !existing.emailVerified) {
          throw new ConflictError('An unverified account with this email already exists.');
        }

        existing.oauthProviders = mergeOAuthIdentity(existing.oauthProviders);
        existing.emailVerified = true;
        existing.emailVerifiedAt = existing.emailVerifiedAt || now;
        existing.updatedAt = now;

        const memberships = this.snapshot.memberships.filter((m) => m.userId === existing.id);
        const workspaces = memberships
          .map((m) => {
            const ws = this.snapshot.workspaces.find((w) => w.id === m.workspaceId);
            return ws ? { ...structuredClone(ws), role: m.role } : null;
          })
          .filter((x): x is WorkspaceDoc & { role: WorkspaceRole } => Boolean(x));

        if (workspaces.length === 0) {
          const { workspace, membership } = buildDefaultWorkspaceAndMembership(existing.id, existing.name);
          this.snapshot.workspaces.push(workspace);
          this.snapshot.memberships.push(membership);
          this.snapshot.alertRules.push(...this.buildDefaultAlertRules(workspace.id, existing.id, now));
          workspaces.push({ ...structuredClone(workspace), role: 'Owner' });
        }

        return {
          user: structuredClone(existing),
          workspace: workspaces[0],
          workspaces,
          isNewUser: false,
        };
      }

      const user: UserDoc = {
        id: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        email,
        name: displayName,
        passwordHash: `!oauth!${crypto.randomBytes(32).toString('hex')}`,
        emailVerified: true,
        emailVerifiedAt: now,
        oauthProviders: [{ provider: params.provider, providerUserId, linkedAt: now }],
        deletionStatus: 'active',
        deletionStartedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const { workspace, membership } = buildDefaultWorkspaceAndMembership(user.id, displayName);

      this.snapshot.users.push(user);
      this.snapshot.workspaces.push(workspace);
      this.snapshot.memberships.push(membership);
      this.snapshot.alertRules.push(...this.buildDefaultAlertRules(workspace.id, user.id, now));

      return {
        user: structuredClone(user),
        workspace: structuredClone(workspace),
        workspaces: [{ ...structuredClone(workspace), role: 'Owner' as const }],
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
    patch: Partial<Pick<UserDoc, 'name' | 'passwordHash' | 'emailVerified' | 'emailVerifiedAt'>>
  ): Promise<UserDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.User.findOneAndUpdate(
        { id: userId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
      ).lean();
      if (!updated) throw new NotFoundError('User not found');
      return stripMongoFields<UserDoc>(updated);
    }
    return this.runSerialized(async () => {
      const user = this.snapshot.users.find((u) => u.id === userId);
      if (!user) throw new NotFoundError('User not found');
      Object.assign(user, patch, { updatedAt: now });
      return structuredClone(user);
    });
  }

  async createRefreshToken(doc: Omit<RefreshTokenDoc, 'createdAt'>): Promise<RefreshTokenDoc> {
    const full: RefreshTokenDoc = { ...doc, createdAt: new Date().toISOString() };
    if (this.useMongo) {
      await Models.RefreshToken.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
      return full;
    }
    return this.runSerialized(async () => {
      this.snapshot.refreshTokens.push(full);
      return structuredClone(full);
    });
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenDoc | null> {
    if (this.useMongo) {
      const found = await Models.RefreshToken.findOne({ tokenHash }).lean();
      return found ? stripMongoFields<RefreshTokenDoc>(found) : null;
    }
    const found = this.snapshot.refreshTokens.find((t) => t.tokenHash === tokenHash);
    return found ? structuredClone(found) : null;
  }

  async rotateRefreshToken(params: {
    oldTokenId: string;
    newToken: Omit<RefreshTokenDoc, 'createdAt'>;
  }): Promise<RefreshTokenDoc> {
    const now = new Date().toISOString();
    const fullNew: RefreshTokenDoc = { ...params.newToken, createdAt: now };
    if (this.useMongo) {
      await Models.RefreshToken.updateOne(
        { id: params.oldTokenId },
        { $set: { revokedAt: now, replacedByTokenId: fullNew.id } }
      );
      await Models.RefreshToken.create({ ...fullNew, expiresAtDate: new Date(fullNew.expiresAt) });
      return fullNew;
    }
    return this.runSerialized(async () => {
      const old = this.snapshot.refreshTokens.find((t) => t.id === params.oldTokenId);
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
      await Models.RefreshToken.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: now } });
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
      await Models.RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now } });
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
        { $set: { revokedAt: now } }
      );
      return res.modifiedCount > 0;
    }
    return this.runSerialized(async () => {
      const found = this.snapshot.refreshTokens.find(
        (t) => t.id === sessionId && t.userId === userId && !t.revokedAt
      );
      if (!found) return false;
      found.revokedAt = now;
      return true;
    });
  }

  async createOneTimeToken(
    kind: 'email_verify' | 'password_reset',
    userId: string,
    tokenHash: string,
    expiresAt: string
  ): Promise<VerificationTokenDoc> {
    const doc: VerificationTokenDoc = {
      id: `tok_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      userId,
      tokenHash,
      expiresAt,
      usedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      const Model = kind === 'email_verify' ? Models.EmailVerificationToken : Models.PasswordResetToken;
      await Model.create({ ...doc, expiresAtDate: new Date(expiresAt) });
      return doc;
    }
    return this.runSerialized(async () => {
      const arr =
        kind === 'email_verify'
          ? this.snapshot.emailVerificationTokens
          : this.snapshot.passwordResetTokens;
      arr.push(doc);
      return structuredClone(doc);
    });
  }

  async consumeOneTimeToken(
    kind: 'email_verify' | 'password_reset',
    tokenHash: string
  ): Promise<VerificationTokenDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const Model = kind === 'email_verify' ? Models.EmailVerificationToken : Models.PasswordResetToken;
      const updated = await Model.findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<VerificationTokenDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const arr =
        kind === 'email_verify'
          ? this.snapshot.emailVerificationTokens
          : this.snapshot.passwordResetTokens;
      const found = arr.find((t) => t.tokenHash === tokenHash && !t.usedAt && t.expiresAt > now);
      if (!found) return null;
      found.usedAt = now;
      return structuredClone(found);
    });
  }

  async invalidateUnusedOneTimeTokens(
    kind: 'email_verify' | 'password_reset',
    userId: string
  ): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const Model = kind === 'email_verify' ? Models.EmailVerificationToken : Models.PasswordResetToken;
      await Model.updateMany({ userId, usedAt: null }, { $set: { usedAt: now } });
      return;
    }
    await this.runSerialized(async () => {
      const arr =
        kind === 'email_verify'
          ? this.snapshot.emailVerificationTokens
          : this.snapshot.passwordResetTokens;
      for (const tok of arr) {
        if (tok.userId === userId && !tok.usedAt) {
          tok.usedAt = now;
        }
      }
    });
  }

  async deleteOneTimeTokenById(
    kind: 'email_verify' | 'password_reset',
    id: string
  ): Promise<void> {
    if (this.useMongo) {
      const Model = kind === 'email_verify' ? Models.EmailVerificationToken : Models.PasswordResetToken;
      await Model.deleteOne({ id });
      return;
    }
    await this.runSerialized(async () => {
      if (kind === 'email_verify') {
        this.snapshot.emailVerificationTokens = this.snapshot.emailVerificationTokens.filter(
          (t) => t.id !== id
        );
      } else {
        this.snapshot.passwordResetTokens = this.snapshot.passwordResetTokens.filter(
          (t) => t.id !== id
        );
      }
    });
  }

  // ---------------- OAUTH PERSISTENT STATE & TICKETS ----------------

  async createOAuthState(doc: Omit<OAuthStateDoc, 'id' | 'createdAt'>): Promise<OAuthStateDoc> {
    const full: OAuthStateDoc = {
      ...doc,
      id: `ost_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.OAuthState.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
      return full;
    }
    return this.runSerialized(async () => {
      const nowIso = new Date().toISOString();
      this.snapshot.oauthStates = this.snapshot.oauthStates.filter((s) => s.expiresAt > nowIso);
      this.snapshot.oauthStates.push(full);
      return structuredClone(full);
    });
  }

  async consumeOAuthState(stateHash: string, provider: OAuthProvider): Promise<OAuthStateDoc | null> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const deleted = await Models.OAuthState.findOneAndDelete({
        stateHash,
      }).lean();
      if (!deleted) return null;
      const doc = stripMongoFields<OAuthStateDoc>(deleted);
      if (doc.provider !== provider || doc.expiresAt <= nowIso) {
        return null;
      }
      return doc;
    }
    return this.runSerialized(async () => {
      const idx = this.snapshot.oauthStates.findIndex((s) => s.stateHash === stateHash);
      if (idx === -1) return null;
      const [found] = this.snapshot.oauthStates.splice(idx, 1);
      if (found.provider !== provider || found.expiresAt <= nowIso) return null;
      return structuredClone(found);
    });
  }

  async createOAuthExchangeTicket(
    doc: Omit<OAuthExchangeTicketDoc, 'id' | 'createdAt'>
  ): Promise<OAuthExchangeTicketDoc> {
    const full: OAuthExchangeTicketDoc = {
      ...doc,
      id: `oxt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.OAuthExchangeTicket.create({ ...full, expiresAtDate: new Date(full.expiresAt) });
      return full;
    }
    return this.runSerialized(async () => {
      const nowIso = new Date().toISOString();
      this.snapshot.oauthExchangeTickets = this.snapshot.oauthExchangeTickets.filter(
        (t) => t.expiresAt > nowIso
      );
      this.snapshot.oauthExchangeTickets.push(full);
      return structuredClone(full);
    });
  }

  async consumeOAuthExchangeTicket(
    ticketHash: string,
    expectedPurpose: OAuthStatePurpose
  ): Promise<OAuthExchangeTicketDoc | null> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const deleted = await Models.OAuthExchangeTicket.findOneAndDelete({
        ticketHash,
        purpose: expectedPurpose,
        expiresAt: { $gt: nowIso },
      }).lean();
      return deleted ? stripMongoFields<OAuthExchangeTicketDoc>(deleted) : null;
    }
    return this.runSerialized(async () => {
      const idx = this.snapshot.oauthExchangeTickets.findIndex(
        (t) => t.ticketHash === ticketHash && t.purpose === expectedPurpose
      );
      if (idx === -1) return null;
      const [found] = this.snapshot.oauthExchangeTickets.splice(idx, 1);
      if (found.expiresAt <= nowIso) return null;
      return structuredClone(found);
    });
  }

  // ---------------- ACCOUNT DELETION CHALLENGES ----------------

  async createAccountDeletionEmailOtpChallenge(params: {
    userId: string;
    secretHash: string;
    expiresAt: string;
    resendAvailableAt: string;
    maxAttempts: number;
  }): Promise<AccountDeletionChallengeDoc> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const doc: AccountDeletionChallengeDoc = {
      id: `adc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      userId: params.userId,
      kind: 'email_otp',
      provider: null,
      secretHash: params.secretHash,
      attempts: 0,
      maxAttempts: params.maxAttempts,
      resendAvailableAt: params.resendAvailableAt,
      expiresAt: params.expiresAt,
      usedAt: null,
      createdAt: nowIso,
    };

    if (this.useMongo) {
      const active = await Models.AccountDeletionChallenge.findOne({
        userId: params.userId,
        kind: 'email_otp',
        usedAt: null,
        expiresAt: { $gt: nowIso },
      })
        .sort({ createdAt: -1 })
        .lean<AccountDeletionChallengeDoc | null>();

      if (active?.resendAvailableAt && active.resendAvailableAt > nowIso) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((Date.parse(active.resendAvailableAt) - nowMs) / 1000)
        );
        throw new OtpVerificationError(
          'CooldownActive',
          429,
          `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before requesting another code.`,
          { retryAfterSeconds }
        );
      }

      await Models.AccountDeletionChallenge.deleteMany({
        userId: params.userId,
        kind: 'email_otp',
        usedAt: null,
      });
      await Models.AccountDeletionChallenge.create({
        ...doc,
        expiresAtDate: new Date(params.expiresAt),
      });
      return doc;
    }

    return this.runSerialized(async () => {
      const active = this.snapshot.accountDeletionChallenges
        .filter(
          (c) =>
            c.userId === params.userId &&
            c.kind === 'email_otp' &&
            !c.usedAt &&
            c.expiresAt > nowIso
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

      if (active?.resendAvailableAt && active.resendAvailableAt > nowIso) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((Date.parse(active.resendAvailableAt) - nowMs) / 1000)
        );
        throw new OtpVerificationError(
          'CooldownActive',
          429,
          `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before requesting another code.`,
          { retryAfterSeconds }
        );
      }

      this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
        (c) => !(c.userId === params.userId && c.kind === 'email_otp' && !c.usedAt)
      );
      this.snapshot.accountDeletionChallenges.push(doc);
      return structuredClone(doc);
    });
  }

  async createAccountDeletionOAuthReauthChallenge(params: {
    userId: string;
    provider: OAuthProvider;
    secretHash: string;
    expiresAt: string;
  }): Promise<AccountDeletionChallengeDoc> {
    const nowIso = new Date().toISOString();
    const doc: AccountDeletionChallengeDoc = {
      id: `adc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      userId: params.userId,
      kind: 'oauth_reauth',
      provider: params.provider,
      secretHash: params.secretHash,
      attempts: 0,
      maxAttempts: 1,
      resendAvailableAt: null,
      expiresAt: params.expiresAt,
      usedAt: null,
      createdAt: nowIso,
    };

    if (this.useMongo) {
      await Models.AccountDeletionChallenge.deleteMany({
        userId: params.userId,
        kind: 'oauth_reauth',
        usedAt: null,
      });
      await Models.AccountDeletionChallenge.create({
        ...doc,
        expiresAtDate: new Date(params.expiresAt),
      });
      return doc;
    }

    return this.runSerialized(async () => {
      this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
        (c) => !(c.userId === params.userId && c.kind === 'oauth_reauth' && !c.usedAt)
      );
      this.snapshot.accountDeletionChallenges.push(doc);
      return structuredClone(doc);
    });
  }

  async deleteAccountDeletionChallengeById(id: string): Promise<void> {
    if (this.useMongo) {
      await Models.AccountDeletionChallenge.deleteOne({ id });
      return;
    }
    await this.runSerialized(async () => {
      this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
        (c) => c.id !== id
      );
    });
  }

  async verifyAccountDeletionEmailOtpChallenge(params: {
    userId: string;
    verifySecret: (secretHash: string) => boolean;
  }): Promise<AccountDeletionChallengeDoc> {
    const nowIso = new Date().toISOString();

    if (this.useMongo) {
      const challenge = await Models.AccountDeletionChallenge.findOne({
        userId: params.userId,
        kind: 'email_otp',
        usedAt: null,
      })
        .sort({ createdAt: -1 })
        .lean<AccountDeletionChallengeDoc | null>();

      if (!challenge) {
        throw new OtpVerificationError(
          'NotFound',
          401,
          'No active account deletion verification code found. Request a new code.'
        );
      }
      if (challenge.expiresAt <= nowIso) {
        throw new OtpVerificationError(
          'Expired',
          401,
          'Verification code has expired. Please request a new code.'
        );
      }
      if (challenge.attempts >= challenge.maxAttempts) {
        throw new OtpVerificationError(
          'MaxAttemptsExceeded',
          429,
          'Maximum verification attempts exceeded. Please request a new code.',
          { remainingAttempts: 0 }
        );
      }
      if (!params.verifySecret(challenge.secretHash)) {
        const updated = await Models.AccountDeletionChallenge.findOneAndUpdate(
          { id: challenge.id, attempts: { $lt: challenge.maxAttempts }, usedAt: null },
          { $inc: { attempts: 1 } },
          { new: true }
        ).lean<AccountDeletionChallengeDoc | null>();
        const attempts = updated ? updated.attempts : challenge.maxAttempts;
        const remainingAttempts = Math.max(0, challenge.maxAttempts - attempts);
        if (attempts >= challenge.maxAttempts) {
          throw new OtpVerificationError(
            'MaxAttemptsExceeded',
            429,
            'Maximum verification attempts exceeded. Please request a new code.',
            { remainingAttempts: 0 }
          );
        }
        throw new OtpVerificationError(
          'InvalidOtp',
          401,
          `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
          { remainingAttempts }
        );
      }
      return stripMongoFields<AccountDeletionChallengeDoc>(challenge);
    }

    type ChallengeOutcome =
      | { ok: true; challenge: AccountDeletionChallengeDoc }
      | { ok: false; error: OtpVerificationError };

    const outcome = await this.runSerialized<ChallengeOutcome>(async () => {
      const challenge = this.snapshot.accountDeletionChallenges
        .filter((c) => c.userId === params.userId && c.kind === 'email_otp' && !c.usedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

      if (!challenge) {
        return {
          ok: false,
          error: new OtpVerificationError(
            'NotFound',
            401,
            'No active account deletion verification code found. Request a new code.'
          ),
        };
      }
      if (challenge.expiresAt <= nowIso) {
        return {
          ok: false,
          error: new OtpVerificationError(
            'Expired',
            401,
            'Verification code has expired. Please request a new code.'
          ),
        };
      }
      if (challenge.attempts >= challenge.maxAttempts) {
        return {
          ok: false,
          error: new OtpVerificationError(
            'MaxAttemptsExceeded',
            429,
            'Maximum verification attempts exceeded. Please request a new code.',
            { remainingAttempts: 0 }
          ),
        };
      }
      if (!params.verifySecret(challenge.secretHash)) {
        challenge.attempts += 1;
        const remainingAttempts = Math.max(0, challenge.maxAttempts - challenge.attempts);
        if (challenge.attempts >= challenge.maxAttempts) {
          return {
            ok: false,
            error: new OtpVerificationError(
              'MaxAttemptsExceeded',
              429,
              'Maximum verification attempts exceeded. Please request a new code.',
              { remainingAttempts: 0 }
            ),
          };
        }
        return {
          ok: false,
          error: new OtpVerificationError(
            'InvalidOtp',
            401,
            `Invalid verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
            { remainingAttempts }
          ),
        };
      }
      return { ok: true, challenge: structuredClone(challenge) };
    });

    if (!outcome.ok) {
      throw outcome.error;
    }
    return outcome.challenge;
  }

  async findValidAccountDeletionOAuthReauthChallenge(params: {
    userId: string;
    secretHash: string;
  }): Promise<AccountDeletionChallengeDoc | null> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const found = await Models.AccountDeletionChallenge.findOne({
        userId: params.userId,
        kind: 'oauth_reauth',
        secretHash: params.secretHash,
        usedAt: null,
        expiresAt: { $gt: nowIso },
      }).lean();
      return found ? stripMongoFields<AccountDeletionChallengeDoc>(found) : null;
    }
    const found = this.snapshot.accountDeletionChallenges.find(
      (c) =>
        c.userId === params.userId &&
        c.kind === 'oauth_reauth' &&
        c.secretHash === params.secretHash &&
        !c.usedAt &&
        c.expiresAt > nowIso
    );
    return found ? structuredClone(found) : null;
  }

  async consumeAccountDeletionChallengeById(challengeId: string, userId: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.AccountDeletionChallenge.findOneAndUpdate(
        {
          id: challengeId,
          userId,
          usedAt: null,
          expiresAt: { $gt: nowIso },
        },
        { $set: { usedAt: nowIso } },
        { new: true }
      ).lean();
      return Boolean(updated);
    }
    return this.runSerialized(async () => {
      const found = this.snapshot.accountDeletionChallenges.find(
        (c) => c.id === challengeId && c.userId === userId && !c.usedAt && c.expiresAt > nowIso
      );
      if (!found) return false;
      found.usedAt = nowIso;
      return true;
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
      id: `ws_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      name: params.name.trim(),
      slug: params.slug.toLowerCase().trim(),
      ownerId: params.ownerId,
      dlqRetentionDays: 30,
      quotas: {
        maxEndpoints: 25,
        maxEventsPerMonth: 100000,
        maxDeliveriesPerMonth: 500000,
        maxPayloadBytes: this.config.maxPayloadBytes,
        maxMembers: 25,
        maxConcurrentDeliveries: 20,
      },
      createdAt: now,
      updatedAt: now,
    };
    const membership: WorkspaceMembershipDoc = {
      id: `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      workspaceId: workspace.id,
      userId: params.ownerId,
      role: 'Owner',
      createdAt: now,
      updatedAt: now,
    };

    if (this.useMongo) {
      const existing = await Models.Workspace.findOne({ slug: workspace.slug }).lean();
      if (existing) throw new ConflictError('Workspace slug already exists');
      await Models.Workspace.create(workspace);
      await Models.WorkspaceMembership.create(membership);
      await this.seedDefaultAlertRules(workspace.id, params.ownerId);
      return { workspace, membership };
    }
    return this.runSerialized(async () => {
      if (this.snapshot.workspaces.some((w) => w.slug === workspace.slug)) {
        throw new ConflictError('Workspace slug already exists');
      }
      this.snapshot.workspaces.push(workspace);
      this.snapshot.memberships.push(membership);
      const defaults = this.buildDefaultAlertRules(workspace.id, params.ownerId, now);
      this.snapshot.alertRules.push(...defaults);
      return { workspace: structuredClone(workspace), membership: structuredClone(membership) };
    });
  }

  async listWorkspacesForUser(userId: string): Promise<Array<WorkspaceDoc & { role: WorkspaceRole }>> {
    if (this.useMongo) {
      const memberships = await Models.WorkspaceMembership.find({ userId }).lean();
      const wsIds = memberships.map((m) => m.workspaceId);
      const workspaces = await Models.Workspace.find({ id: { $in: wsIds } }).lean();
      const roleMap = new Map(memberships.map((m) => [m.workspaceId, m.role as WorkspaceRole]));
      return workspaces.map((w) => ({
        ...stripMongoFields<WorkspaceDoc>(w),
        role: roleMap.get(w.id) as WorkspaceRole,
      }));
    }
    const memberships = this.snapshot.memberships.filter((m) => m.userId === userId);
    return memberships
      .map((m) => {
        const ws = this.snapshot.workspaces.find((w) => w.id === m.workspaceId);
        if (!ws) return null;
        return { ...structuredClone(ws), role: m.role };
      })
      .filter((x): x is WorkspaceDoc & { role: WorkspaceRole } => Boolean(x));
  }

  async getWorkspaceMembership(workspaceId: string, userId: string): Promise<WorkspaceMembershipDoc | null> {
    if (this.useMongo) {
      const found = await Models.WorkspaceMembership.findOne({ workspaceId, userId }).lean();
      return found ? stripMongoFields<WorkspaceMembershipDoc>(found) : null;
    }
    const found = this.snapshot.memberships.find((m) => m.workspaceId === workspaceId && m.userId === userId);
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
    patch: Partial<Pick<WorkspaceDoc, 'name' | 'quotas' | 'dlqRetentionDays'>>
  ): Promise<WorkspaceDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Workspace.findOneAndUpdate(
        { id: workspaceId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
      ).lean();
      if (!updated) throw new NotFoundError('Workspace not found');
      return stripMongoFields<WorkspaceDoc>(updated);
    }
    return this.runSerialized(async () => {
      const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
      if (!ws) throw new NotFoundError('Workspace not found');
      if (patch.name) ws.name = patch.name.trim();
      if (patch.dlqRetentionDays !== undefined) ws.dlqRetentionDays = patch.dlqRetentionDays;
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
        Models.DeliveryJob.deleteMany({ workspaceId }),
        Models.OutboxRecord.deleteMany({ workspaceId }),
        Models.AuditLog.deleteMany({ workspaceId }),
        Models.TestReceiverConfig.deleteMany({ workspaceId }),
        Models.TestReceiverCapture.deleteMany({ workspaceId }),
        Models.AlertRule.deleteMany({ workspaceId }),
        Models.Notification.deleteMany({ workspaceId }),
        Models.NotificationPreference.deleteMany({ workspaceId }),
        Models.AlertDedupe.deleteMany({ workspaceId }),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      this.snapshot.workspaces = this.snapshot.workspaces.filter((w) => w.id !== workspaceId);
      this.snapshot.memberships = this.snapshot.memberships.filter((m) => m.workspaceId !== workspaceId);
      this.snapshot.invitations = this.snapshot.invitations.filter((i) => i.workspaceId !== workspaceId);
      this.snapshot.apiKeys = this.snapshot.apiKeys.filter((k) => k.workspaceId !== workspaceId);
      this.snapshot.endpoints = this.snapshot.endpoints.filter((e) => e.workspaceId !== workspaceId);
      this.snapshot.events = this.snapshot.events.filter((e) => e.workspaceId !== workspaceId);
      this.snapshot.deliveries = this.snapshot.deliveries.filter((d) => d.workspaceId !== workspaceId);
      this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
        (a) => a.workspaceId !== workspaceId
      );
      this.snapshot.deliveryJobs = this.snapshot.deliveryJobs.filter((j) => j.workspaceId !== workspaceId);
      this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter((o) => o.workspaceId !== workspaceId);
      this.snapshot.auditLogs = this.snapshot.auditLogs.filter((l) => l.workspaceId !== workspaceId);
      this.snapshot.testReceiverConfigs = this.snapshot.testReceiverConfigs.filter(
        (c) => c.workspaceId !== workspaceId
      );
      this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.filter(
        (c) => c.workspaceId !== workspaceId
      );
      this.snapshot.alertRules = this.snapshot.alertRules.filter((r) => r.workspaceId !== workspaceId);
      this.snapshot.notifications = this.snapshot.notifications.filter(
        (n) => n.workspaceId !== workspaceId
      );
      this.snapshot.notificationPreferences = this.snapshot.notificationPreferences.filter(
        (p) => p.workspaceId !== workspaceId
      );
      this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter(
        (d) => d.workspaceId !== workspaceId
      );
    });
  }

  async listWorkspaceMembers(
    workspaceId: string
  ): Promise<
    Array<WorkspaceMembershipDoc & { user: Pick<UserDoc, 'id' | 'email' | 'name' | 'emailVerified'> }>
  > {
    if (this.useMongo) {
      const memberships = await Models.WorkspaceMembership.find({ workspaceId }).lean();
      const userIds = memberships.map((m) => m.userId);
      const users = await Models.User.find({ id: { $in: userIds } }).lean();
      const userMap = new Map(users.map((u) => [u.id, u]));
      return memberships
        .map((m) => {
          const u = userMap.get(m.userId);
          if (!u) return null;
          return {
            ...stripMongoFields<WorkspaceMembershipDoc>(m),
            user: { id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified },
          };
        })
        .filter(
          (
            x
          ): x is WorkspaceMembershipDoc & {
            user: Pick<UserDoc, 'id' | 'email' | 'name' | 'emailVerified'>;
          } => Boolean(x)
        );
    }
    return this.snapshot.memberships
      .filter((m) => m.workspaceId === workspaceId)
      .map((m) => {
        const u = this.snapshot.users.find((usr) => usr.id === m.userId);
        if (!u) return null;
        return {
          ...structuredClone(m),
          user: { id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified },
        };
      })
      .filter(
        (
          x
        ): x is WorkspaceMembershipDoc & {
          user: Pick<UserDoc, 'id' | 'email' | 'name' | 'emailVerified'>;
        } => Boolean(x)
      );
  }

  async createInvitation(
    input: Omit<WorkspaceInvitationDoc, 'id' | 'createdAt' | 'status'>
  ): Promise<WorkspaceInvitationDoc> {
    const doc: WorkspaceInvitationDoc = {
      ...input,
      email: input.email.toLowerCase().trim(),
      id: `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      status: 'pending',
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

  async listWorkspaceInvitations(workspaceId: string): Promise<WorkspaceInvitationDoc[]> {
    if (this.useMongo) {
      const rows = await Models.WorkspaceInvitation.find({ workspaceId }).sort({ createdAt: -1 }).lean();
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
    userEmail: string
  ): Promise<{ invitation: WorkspaceInvitationDoc; membership: WorkspaceMembershipDoc }> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const inv = await Models.WorkspaceInvitation.findOne({
        tokenHash,
        status: 'pending',
        expiresAt: { $gt: now },
      }).lean<WorkspaceInvitationDoc | null>();
      if (!inv) throw new NotFoundError('Invitation is invalid or expired');
      if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
        throw new ConflictError('Invitation email does not match your account email');
      }
      const existing = await Models.WorkspaceMembership.findOne({
        workspaceId: inv.workspaceId,
        userId,
      }).lean<WorkspaceMembershipDoc | null>();
      if (existing) throw new ConflictError('User is already a member of this workspace');
      const mem: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: inv.workspaceId,
        userId,
        role: inv.role as WorkspaceRole,
        createdAt: now,
        updatedAt: now,
      };
      await Models.WorkspaceMembership.create(mem);
      await Models.WorkspaceInvitation.updateOne({ id: inv.id }, { $set: { status: 'accepted' } });
      return {
        invitation: { ...stripMongoFields<WorkspaceInvitationDoc>(inv), status: 'accepted' },
        membership: mem,
      };
    }
    return this.runSerialized(async () => {
      const inv = this.snapshot.invitations.find(
        (i) => i.tokenHash === tokenHash && i.status === 'pending' && i.expiresAt > now
      );
      if (!inv) throw new NotFoundError('Invitation is invalid or expired');
      if (inv.email.toLowerCase() !== userEmail.toLowerCase()) {
        throw new ConflictError('Invitation email does not match your account email');
      }
      if (this.snapshot.memberships.some((m) => m.workspaceId === inv.workspaceId && m.userId === userId)) {
        throw new ConflictError('User is already a member of this workspace');
      }
      const mem: WorkspaceMembershipDoc = {
        id: `mem_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: inv.workspaceId,
        userId,
        role: inv.role,
        createdAt: now,
        updatedAt: now,
      };
      inv.status = 'accepted';
      this.snapshot.memberships.push(mem);
      return { invitation: structuredClone(inv), membership: structuredClone(mem) };
    });
  }

  async updateMemberRole(
    workspaceId: string,
    targetUserId: string,
    role: WorkspaceRole
  ): Promise<WorkspaceMembershipDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.WorkspaceMembership.findOneAndUpdate(
        { workspaceId, userId: targetUserId },
        { $set: { role, updatedAt: now } },
        { new: true }
      ).lean();
      if (!updated) throw new NotFoundError('Member not found');
      return stripMongoFields<WorkspaceMembershipDoc>(updated);
    }
    return this.runSerialized(async () => {
      const mem = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === targetUserId
      );
      if (!mem) throw new NotFoundError('Member not found');
      mem.role = role;
      mem.updatedAt = now;
      return structuredClone(mem);
    });
  }

  async removeMember(workspaceId: string, targetUserId: string): Promise<void> {
    if (this.useMongo) {
      const res = await Models.WorkspaceMembership.deleteOne({ workspaceId, userId: targetUserId });
      if (res.deletedCount === 0) throw new NotFoundError('Member not found');
      return;
    }
    await this.runSerialized(async () => {
      const before = this.snapshot.memberships.length;
      this.snapshot.memberships = this.snapshot.memberships.filter(
        (m) => !(m.workspaceId === workspaceId && m.userId === targetUserId)
      );
      if (this.snapshot.memberships.length === before) throw new NotFoundError('Member not found');
    });
  }

  async transferOwnership(workspaceId: string, currentOwnerId: string, newOwnerId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const target = await Models.WorkspaceMembership.findOne({ workspaceId, userId: newOwnerId }).lean();
      if (!target) throw new NotFoundError('Target user is not a member of this workspace');
      await Promise.all([
        Models.Workspace.updateOne({ id: workspaceId }, { $set: { ownerId: newOwnerId, updatedAt: now } }),
        Models.WorkspaceMembership.updateOne(
          { workspaceId, userId: newOwnerId },
          { $set: { role: 'Owner', updatedAt: now } }
        ),
        Models.WorkspaceMembership.updateOne(
          { workspaceId, userId: currentOwnerId },
          { $set: { role: 'Admin', updatedAt: now } }
        ),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      const ws = this.snapshot.workspaces.find((w) => w.id === workspaceId);
      const target = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === newOwnerId
      );
      const curr = this.snapshot.memberships.find(
        (m) => m.workspaceId === workspaceId && m.userId === currentOwnerId
      );
      if (!ws || !target || !curr) throw new NotFoundError('Ownership transfer target not found');
      ws.ownerId = newOwnerId;
      ws.updatedAt = now;
      target.role = 'Owner';
      target.updatedAt = now;
      curr.role = 'Admin';
      curr.updatedAt = now;
    });
  }

  // ---------------- API KEYS ----------------

  async createApiKey(
    input: Omit<ApiKeyDoc, 'id' | 'createdAt' | 'revokedAt' | 'lastUsedAt'>
  ): Promise<ApiKeyDoc> {
    const doc: ApiKeyDoc = {
      ...input,
      id: `key_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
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
      const rows = await Models.ApiKey.find({ workspaceId }).sort({ createdAt: -1 }).lean();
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

  async findApiKeyById(workspaceId: string, keyId: string): Promise<ApiKeyDoc | null> {
    if (this.useMongo) {
      const found = await Models.ApiKey.findOne({ id: keyId, workspaceId }).lean();
      return found ? stripMongoFields<ApiKeyDoc>(found) : null;
    }
    const found = this.snapshot.apiKeys.find((k) => k.id === keyId && k.workspaceId === workspaceId);
    return found ? structuredClone(found) : null;
  }

  async touchApiKeyLastUsed(keyId: string): Promise<void> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Models.ApiKey.updateOne({ id: keyId }, { $set: { lastUsedAt: now } });
      return;
    }
    const found = this.snapshot.apiKeys.find((k) => k.id === keyId);
    if (found) {
      found.lastUsedAt = now;
      this.schedulePersist();
    }
  }

  async revokeApiKey(workspaceId: string, keyId: string): Promise<ApiKeyDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.ApiKey.findOneAndUpdate(
        { id: keyId, workspaceId, revokedAt: null },
        { $set: { revokedAt: now } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<ApiKeyDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const found = this.snapshot.apiKeys.find(
        (k) => k.id === keyId && k.workspaceId === workspaceId && !k.revokedAt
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
    return this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId).length;
  }

  async createEndpoint(
    input: Omit<EndpointDoc, 'id' | 'createdAt' | 'updatedAt' | 'circuitBreaker'>
  ): Promise<EndpointDoc> {
    const now = new Date().toISOString();
    const doc: EndpointDoc = {
      ...input,
      id: `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      circuitBreaker: { state: 'closed', consecutiveFailures: 0, openedAt: null, nextAttemptAt: null },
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
      const rows = await Models.Endpoint.find({ workspaceId }).sort({ createdAt: -1 }).lean();
      return rows.map((r) => stripMongoFields<EndpointDoc>(r));
    }
    return this.snapshot.endpoints
      .filter((e) => e.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => structuredClone(e));
  }

  async findEndpointById(workspaceId: string, endpointId: string): Promise<EndpointDoc | null> {
    if (this.useMongo) {
      const found = await Models.Endpoint.findOne({ id: endpointId, workspaceId }).lean();
      return found ? stripMongoFields<EndpointDoc>(found) : null;
    }
    const found = this.snapshot.endpoints.find((e) => e.id === endpointId && e.workspaceId === workspaceId);
    return found ? structuredClone(found) : null;
  }

  async updateEndpoint(
    workspaceId: string,
    endpointId: string,
    patch: Partial<
      Pick<
        EndpointDoc,
        | 'url'
        | 'description'
        | 'status'
        | 'deliveryMode'
        | 'subscribedEventTypes'
        | 'metadata'
        | 'rateLimitPerMinute'
        | 'timeoutMs'
        | 'maxConcurrency'
        | 'encryptedSecret'
        | 'previousEncryptedSecret'
        | 'secretRotatedAt'
        | 'localAgentTokenHash'
        | 'localAgentTokenPrefix'
        | 'localAgentLastSeenAt'
        | 'lastSuccessfulDeliveryAt'
        | 'lastFailedDeliveryAt'
        | 'circuitBreaker'
      >
    >
  ): Promise<EndpointDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Endpoint.findOneAndUpdate(
        { id: endpointId, workspaceId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
      ).lean();
      if (!updated) throw new NotFoundError('Endpoint not found');
      return stripMongoFields<EndpointDoc>(updated);
    }
    return this.runSerialized(async () => {
      const ep = this.snapshot.endpoints.find((e) => e.id === endpointId && e.workspaceId === workspaceId);
      if (!ep) throw new NotFoundError('Endpoint not found');
      Object.assign(ep, patch, { updatedAt: now });
      return structuredClone(ep);
    });
  }

  async findEndpointByLocalAgentTokenHash(tokenHash: string): Promise<EndpointDoc | null> {
    if (this.useMongo) {
      const found = await Models.Endpoint.findOne({
        localAgentTokenHash: tokenHash,
        deliveryMode: 'local_agent',
      }).lean();
      return found ? stripMongoFields<EndpointDoc>(found) : null;
    }
    const found = this.snapshot.endpoints.find(
      (e) => e.localAgentTokenHash === tokenHash && e.deliveryMode === 'local_agent'
    );
    return found ? structuredClone(found) : null;
  }

  async claimNextLocalAgentDeliveries(
    endpointId: string,
    workspaceId: string,
    limit = 5
  ): Promise<DeliveryDoc[]> {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const leaseExpiresAt = new Date(nowMs + this.config.localAgentLeaseMs).toISOString();
    const maxItems = Math.min(Math.max(limit, 1), 20);
    if (this.useMongo) {
      const claimed: DeliveryDoc[] = [];
      for (let i = 0; i < maxItems; i++) {
        const leaseToken = crypto.randomBytes(12).toString('hex');
        const leaseOwner = `local-agent:${leaseToken}`;
        const doc = await Models.Delivery.findOneAndUpdate(
          {
            workspaceId,
            endpointId,
            $or: [
              { status: 'queued' },
              { status: 'retrying', nextAttemptAt: { $lte: now } },
              {
                status: 'processing',
                leaseOwner: { $regex: /^local-agent/ },
                leaseExpiresAt: { $lt: now },
              },
            ],
          },
          {
            $set: {
              status: 'processing',
              lastAttemptAt: now,
              leaseOwner,
              leaseToken,
              leaseExpiresAt,
              updatedAt: now,
            },
            $inc: { attemptCount: 1 },
          },
          { sort: { createdAt: 1 }, new: true }
        ).lean();
        if (!doc) break;
        const cleanDoc = stripMongoFields<DeliveryDoc>(doc);
        // Cancel any active/pending DeliveryJobs so a worker cannot concurrently execute this delivery.
        await this.cancelDeliveryJobsForDelivery(cleanDoc.id).catch(() => undefined);
        claimed.push(cleanDoc);
      }
      return claimed;
    }

    return this.runSerialized(async () => {
      const candidates = this.snapshot.deliveries
        .filter(
          (d) =>
            d.workspaceId === workspaceId &&
            d.endpointId === endpointId &&
            (d.status === 'queued' ||
              (d.status === 'retrying' && (!d.nextAttemptAt || d.nextAttemptAt <= now)) ||
              (d.status === 'processing' &&
                Boolean(d.leaseOwner?.startsWith('local-agent')) &&
                Boolean(d.leaseExpiresAt && d.leaseExpiresAt < now)))
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, maxItems);
      for (const del of candidates) {
        const leaseToken = crypto.randomBytes(12).toString('hex');
        del.status = 'processing';
        del.attemptCount += 1;
        del.lastAttemptAt = now;
        del.leaseOwner = `local-agent:${leaseToken}`;
        del.leaseToken = leaseToken;
        del.leaseExpiresAt = leaseExpiresAt;
        del.updatedAt = now;
        for (const job of this.snapshot.deliveryJobs) {
          if (job.deliveryId === del.id && (job.status === 'pending' || job.status === 'processing')) {
            job.status = 'cancelled';
            job.completedAt = now;
            job.leaseExpiresAt = null;
            job.lastError = 'Claimed by local agent';
            job.updatedAt = now;
          }
        }
      }
      return structuredClone(candidates);
    });
  }

  async completeLocalAgentDeliveryUpdate(
    workspaceId: string,
    endpointId: string,
    deliveryId: string,
    patch: Partial<DeliveryDoc>,
    fencing?: { attemptNumber?: number; leaseToken?: string; nowIso?: string }
  ): Promise<DeliveryDoc | null> {
    const now = fencing?.nowIso || new Date().toISOString();
    if (this.useMongo) {
      const filter: Record<string, unknown> = {
        id: deliveryId,
        workspaceId,
        endpointId,
        status: 'processing',
        leaseOwner: { $regex: /^local-agent/ },
        leaseExpiresAt: { $gte: now },
      };
      if (typeof fencing?.attemptNumber === 'number') {
        filter.attemptCount = fencing.attemptNumber;
      }
      if (fencing?.leaseToken) {
        filter.leaseToken = fencing.leaseToken;
      }
      const updated = await Models.Delivery.findOneAndUpdate(
        filter,
        {
          $set: {
            ...patch,
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            updatedAt: now,
          },
        },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<DeliveryDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === deliveryId &&
          d.workspaceId === workspaceId &&
          d.endpointId === endpointId &&
          d.status === 'processing' &&
          Boolean(d.leaseOwner?.startsWith('local-agent')) &&
          (!d.leaseExpiresAt || d.leaseExpiresAt >= now) &&
          (typeof fencing?.attemptNumber !== 'number' || d.attemptCount === fencing.attemptNumber) &&
          (!fencing?.leaseToken || d.leaseToken === fencing.leaseToken)
      );
      if (!del) return null;
      Object.assign(del, patch, {
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        updatedAt: now,
      });
      return structuredClone(del);
    });
  }

  async completeLocalAgentAckAtomic(params: {
    workspaceId: string;
    endpointId: string;
    deliveryId: string;
    expectedAttemptNumber: number;
    expectedLeaseToken?: string;
    deliveryPatch: Partial<DeliveryDoc>;
    attemptInput: Omit<DeliveryAttemptDoc, 'id' | 'createdAt'>;
    endpointPatch: Partial<
      Pick<EndpointDoc, 'lastSuccessfulDeliveryAt' | 'lastFailedDeliveryAt' | 'circuitBreaker'>
    >;
  }): Promise<
    | { ok: true; delivery: DeliveryDoc; attempt: DeliveryAttemptDoc; endpoint: EndpointDoc }
    | { ok: false; reason: string }
  > {
    const now = new Date().toISOString();
    const attemptDoc: DeliveryAttemptDoc = {
      ...params.attemptInput,
      id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      createdAt: now,
    };

    if (this.useMongo) {
      const runTx = async (session: mongoose.ClientSession | null) => {
        const filter: Record<string, unknown> = {
          id: params.deliveryId,
          workspaceId: params.workspaceId,
          endpointId: params.endpointId,
          status: 'processing',
          attemptCount: params.expectedAttemptNumber,
          leaseOwner: { $regex: /^local-agent/ },
          leaseExpiresAt: { $gte: now },
        };
        if (params.expectedLeaseToken) {
          filter.leaseToken = params.expectedLeaseToken;
        }
        const delQ = Models.Delivery.findOneAndUpdate(
          filter,
          {
            $set: {
              ...params.deliveryPatch,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              updatedAt: now,
            },
          },
          { new: true }
        );
        if (session) delQ.session(session);
        const updatedDel = await delQ.lean();
        if (!updatedDel) {
          return { ok: false as const, reason: 'Local agent lease lost, expired, or stale attemptNumber' };
        }
        if (session) {
          await Models.DeliveryAttempt.create([attemptDoc], { session });
        } else {
          await Models.DeliveryAttempt.create(attemptDoc);
        }
        const epQ = Models.Endpoint.findOneAndUpdate(
          { id: params.endpointId, workspaceId: params.workspaceId },
          { $set: { ...params.endpointPatch, updatedAt: now } },
          { new: true }
        );
        if (session) epQ.session(session);
        const updatedEp = await epQ.lean();
        if (!updatedEp) {
          return { ok: false as const, reason: 'Endpoint not found' };
        }
        return {
          ok: true as const,
          delivery: stripMongoFields<DeliveryDoc>(updatedDel),
          attempt: attemptDoc,
          endpoint: stripMongoFields<EndpointDoc>(updatedEp),
        };
      };

      if (this.mongoReplicaSet) {
        const session = await mongoose.startSession();
        try {
          let outcome!: Awaited<ReturnType<typeof runTx>>;
          await session.withTransaction(async () => {
            outcome = await runTx(session);
            if (!outcome.ok) {
              throw new ConflictError(outcome.reason);
            }
          });
          return outcome;
        } catch (err: unknown) {
          if (err instanceof ConflictError) {
            return { ok: false, reason: err.message };
          }
          if ((err as { code?: number })?.code === 11000) {
            return { ok: false, reason: 'Duplicate delivery attempt rejected' };
          }
          throw err;
        } finally {
          await session.endSession();
        }
      }

      try {
        return await runTx(null);
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          return { ok: false, reason: 'Duplicate delivery attempt rejected' };
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === params.deliveryId &&
          d.workspaceId === params.workspaceId &&
          d.endpointId === params.endpointId &&
          d.status === 'processing' &&
          d.attemptCount === params.expectedAttemptNumber &&
          Boolean(d.leaseOwner?.startsWith('local-agent')) &&
          (!d.leaseExpiresAt || d.leaseExpiresAt >= now) &&
          (!params.expectedLeaseToken || d.leaseToken === params.expectedLeaseToken)
      );
      if (!del) {
        return { ok: false as const, reason: 'Local agent lease lost, expired, or stale attemptNumber' };
      }
      const dup = this.snapshot.deliveryAttempts.some(
        (a) => a.deliveryId === params.deliveryId && a.attemptNumber === params.attemptInput.attemptNumber
      );
      if (dup) {
        return { ok: false as const, reason: 'Duplicate delivery attempt rejected' };
      }
      const ep = this.snapshot.endpoints.find(
        (e) => e.id === params.endpointId && e.workspaceId === params.workspaceId
      );
      if (!ep) {
        return { ok: false as const, reason: 'Endpoint not found' };
      }
      Object.assign(del, params.deliveryPatch, {
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        updatedAt: now,
      });
      this.snapshot.deliveryAttempts.push(attemptDoc);
      Object.assign(ep, params.endpointPatch, { updatedAt: now });
      return {
        ok: true as const,
        delivery: structuredClone(del),
        attempt: structuredClone(attemptDoc),
        endpoint: structuredClone(ep),
      };
    });
  }

  async findExpiredLocalAgentProcessingDeliveries(
    nowIso = new Date().toISOString(),
    endpointId?: string
  ): Promise<DeliveryDoc[]> {
    if (this.useMongo) {
      const filter: Record<string, unknown> = {
        status: 'processing',
        leaseOwner: { $regex: /^local-agent/ },
        leaseExpiresAt: { $lt: nowIso },
      };
      if (endpointId) filter.endpointId = endpointId;
      const rows = await Models.Delivery.find(filter).limit(50).lean();
      return rows.map((r) => stripMongoFields<DeliveryDoc>(r));
    }
    return this.snapshot.deliveries
      .filter(
        (d) =>
          d.status === 'processing' &&
          Boolean(d.leaseOwner?.startsWith('local-agent')) &&
          Boolean(d.leaseExpiresAt && d.leaseExpiresAt < nowIso) &&
          (!endpointId || d.endpointId === endpointId)
      )
      .slice(0, 50)
      .map((d) => structuredClone(d));
  }

  async recoverExpiredLocalAgentDelivery(
    delivery: DeliveryDoc,
    reason = 'Local development agent lease expired before acknowledgment'
  ): Promise<DeliveryDoc | null> {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const canRetry = delivery.attemptCount < delivery.maxAttempts;
    const nextPatch: Partial<DeliveryDoc> = canRetry
      ? {
          status: 'retrying',
          nextAttemptAt: now,
          lastError: reason,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
        }
      : {
          status: 'dlq',
          completedAt: now,
          nextAttemptAt: null,
          lastError: reason,
          dlqReason: reason,
          dlqEnteredAt: now,
          dlqRecoveryStatus:
            (delivery.dlqReplayCount || 0) > 0 || delivery.dlqRecoveryStatus === 'replaying'
              ? 're_failed'
              : 'in_dlq',
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
        };

    let recovered: DeliveryDoc | null = null;

    if (this.useMongo) {
      const filter: Record<string, unknown> = {
        id: delivery.id,
        status: 'processing',
        leaseOwner: { $regex: /^local-agent/ },
        leaseExpiresAt: { $lt: now },
      };
      if (delivery.leaseToken) {
        filter.leaseToken = delivery.leaseToken;
      }
      const updateOp: Record<string, unknown> = {
        $set: { ...nextPatch, updatedAt: now },
      };
      if (canRetry) {
        updateOp.$inc = { jobGeneration: 1 };
      }
      const updated = await Models.Delivery.findOneAndUpdate(filter, updateOp, {
        new: true,
      }).lean();
      recovered = updated ? stripMongoFields<DeliveryDoc>(updated) : null;
    } else {
      recovered = await this.runSerialized(async () => {
        const target = this.snapshot.deliveries.find(
          (d) =>
            d.id === delivery.id &&
            d.status === 'processing' &&
            Boolean(d.leaseOwner?.startsWith('local-agent')) &&
            Boolean(d.leaseExpiresAt && d.leaseExpiresAt < now) &&
            (!delivery.leaseToken || d.leaseToken === delivery.leaseToken)
        );
        if (!target) return null;
        if (canRetry) {
          target.jobGeneration = (target.jobGeneration ?? 0) + 1;
        }
        Object.assign(target, nextPatch, { updatedAt: now });
        return structuredClone(target);
      });
    }

    if (recovered && canRetry) {
      await this.cancelDeliveryJobsForDelivery(recovered.id).catch(() => undefined);
      await this.enqueueDeliveryJobIdempotent({
        deliveryId: recovered.id,
        workspaceId: recovered.workspaceId,
        eventId: recovered.eventId,
        endpointId: recovered.endpointId,
        maxAttempts: recovered.maxAttempts,
        generation: recovered.jobGeneration ?? 0,
        availableAt: nowDate,
      }).catch(() => undefined);
    }

    return recovered;
  }

  async deleteEndpoint(workspaceId: string, endpointId: string): Promise<void> {
    if (this.useMongo) {
      const res = await Models.Endpoint.deleteOne({ id: endpointId, workspaceId });
      if (res.deletedCount === 0) throw new NotFoundError('Endpoint not found');
      return;
    }
    await this.runSerialized(async () => {
      const before = this.snapshot.endpoints.length;
      this.snapshot.endpoints = this.snapshot.endpoints.filter(
        (e) => !(e.id === endpointId && e.workspaceId === workspaceId)
      );
      if (this.snapshot.endpoints.length === before) throw new NotFoundError('Endpoint not found');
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
  }): Promise<{ event: EventDoc; deliveries: DeliveryDoc[]; outboxCount: number; deduplicated: boolean }> {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const monthKey = now.slice(0, 7);
    const monthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1));
    const counterKey = `${params.workspaceId}:${monthKey}`;

    if (this.useMongo) {
      const counterExists = await Models.WorkspaceUsageCounter.exists({ key: counterKey });
      if (!counterExists) {
        const [seedEvents, seedDeliveries] = await Promise.all([
          Models.Event.countDocuments({
            workspaceId: params.workspaceId,
            createdAt: { $gte: monthStart },
          }),
          Models.Delivery.countDocuments({
            workspaceId: params.workspaceId,
            createdAt: { $gte: monthStart },
          }),
        ]);
        const initDoc = {
          key: counterKey,
          workspaceId: params.workspaceId,
          monthKey,
          eventsCount: seedEvents,
          deliveriesCount: seedDeliveries,
        };
        try {
          await Models.WorkspaceUsageCounter.updateOne(
            { key: counterKey },
            { $setOnInsert: initDoc },
            { upsert: true }
          );
        } catch (upsertErr: unknown) {
          if ((upsertErr as { code?: number })?.code !== 11000) {
            throw upsertErr;
          }
        }
      }

      const executeMongoIngest = async (session: mongoose.ClientSession | null) => {
        if (params.idempotencyKey) {
          const q = Models.Event.findOne({
            workspaceId: params.workspaceId,
            idempotencyKey: params.idempotencyKey,
          });
          if (session) q.session(session);
          const existing = await q.lean<EventDoc | null>();
          if (existing) {
            const dq = Models.Delivery.find({
              workspaceId: params.workspaceId,
              eventId: existing.id,
            });
            if (session) dq.session(session);
            const existingDeliveries = await dq.lean<DeliveryDoc[]>();
            return {
              event: stripMongoFields<EventDoc>(existing),
              deliveries: existingDeliveries.map((d) => stripMongoFields<DeliveryDoc>(d)),
              outboxCount: 0,
              deduplicated: true,
            };
          }
        }

        const wq = Models.Workspace.findOne({ id: params.workspaceId });
        if (session) wq.session(session);
        const ws = await wq.lean<WorkspaceDoc | null>();
        if (!ws) {
          throw new NotFoundError('Workspace not found');
        }
        if (params.payloadSizeBytes > ws.quotas.maxPayloadBytes) {
          throw new ApiDomainError(
            413,
            'PayloadTooLarge',
            `Payload size ${params.payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`
          );
        }

        const eq = Models.Endpoint.find({
          workspaceId: params.workspaceId,
          status: 'enabled',
        });
        if (session) eq.session(session);
        const allEndpoints = await eq.lean();
        const eligible = allEndpoints.filter((ep) =>
          matchesEventType(ep.subscribedEventTypes, params.type)
        );
        const deliveriesDelta = eligible.length;

        const quotaFilter: Record<string, unknown> = {
          key: counterKey,
          eventsCount: { $lt: ws.quotas.maxEventsPerMonth },
        };
        if (deliveriesDelta > 0) {
          quotaFilter.deliveriesCount = {
            $lte: ws.quotas.maxDeliveriesPerMonth - deliveriesDelta,
          };
        }

        const incQ = Models.WorkspaceUsageCounter.findOneAndUpdate(
          quotaFilter,
          { $inc: { eventsCount: 1, deliveriesCount: deliveriesDelta } },
          { new: true }
        );
        if (session) incQ.session(session);
        const incremented = await incQ.lean<{ eventsCount: number; deliveriesCount: number } | null>();

        if (!incremented) {
          const latestQ = Models.WorkspaceUsageCounter.findOne({ key: counterKey });
          if (session) latestQ.session(session);
          const latest = await latestQ.lean<{ eventsCount: number; deliveriesCount: number } | null>();
          if (latest && latest.eventsCount >= ws.quotas.maxEventsPerMonth) {
            throw new ApiDomainError(429, 'QuotaExceeded', 'Monthly workspace event quota exceeded');
          }
          throw new ApiDomainError(429, 'QuotaExceeded', 'Monthly workspace delivery quota exceeded');
        }

        const eventDoc: EventDoc = {
          id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
          workspaceId: params.workspaceId,
          type: params.type,
          data: params.data,
          metadata: params.metadata,
          idempotencyKey: params.idempotencyKey || null,
          payloadSizeBytes: params.payloadSizeBytes,
          status: eligible.length > 0 ? 'processing' : 'delivered',
          createdAt: now,
        };

        const deliveryDocs: DeliveryDoc[] = eligible.map((ep) => ({
          id: `del_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          endpointId: ep.id,
          eventType: params.type,
          status: 'queued',
          attemptCount: 0,
          maxAttempts: params.maxAttempts,
          jobGeneration: 0,
          nextAttemptAt: now,
          lastAttemptAt: null,
          completedAt: null,
          lastHttpStatus: null,
          lastError: null,
          dlqReason: null,
          dlqEnteredAt: null,
          dlqRecoveryStatus: 'none',
          dlqReplayCount: 0,
          lastDlqReplayedAt: null,
          dlqRecoveredAt: null,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
          createdAt: now,
          updatedAt: now,
        }));

        const outboxDocs: OutboxRecordDoc[] = deliveryDocs.map((del) => ({
          id: `out_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          deliveryId: del.id,
          topic: 'webhook.delivery',
          payload: {
            deliveryId: del.id,
            workspaceId: params.workspaceId,
            eventId: eventDoc.id,
            endpointId: del.endpointId,
            jobGeneration: 0,
          },
          status: 'pending',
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

      const session = this.mongoReplicaSet ? await mongoose.startSession() : null;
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
        if ((err as { code?: number })?.code === 11000 && params.idempotencyKey) {
          const existing = await Models.Event.findOne({
            workspaceId: params.workspaceId,
            idempotencyKey: params.idempotencyKey,
          }).lean<EventDoc | null>();
          if (existing) {
            const existingDeliveries = await Models.Delivery.find({
              workspaceId: params.workspaceId,
              eventId: existing.id,
            }).lean<DeliveryDoc[]>();
            return {
              event: stripMongoFields<EventDoc>(existing),
              deliveries: existingDeliveries.map((d) => stripMongoFields<DeliveryDoc>(d)),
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
          (e) => e.workspaceId === params.workspaceId && e.idempotencyKey === params.idempotencyKey
        );
        if (existing) {
          const existingDeliveries = this.snapshot.deliveries.filter(
            (d) => d.workspaceId === params.workspaceId && d.eventId === existing.id
          );
          return {
            event: structuredClone(existing),
            deliveries: structuredClone(existingDeliveries),
            outboxCount: 0,
            deduplicated: true,
          };
        }
      }

      const ws = this.snapshot.workspaces.find((w) => w.id === params.workspaceId);
      if (!ws) {
        throw new NotFoundError('Workspace not found');
      }
      if (params.payloadSizeBytes > ws.quotas.maxPayloadBytes) {
        throw new ApiDomainError(
          413,
          'PayloadTooLarge',
          `Payload size ${params.payloadSizeBytes} exceeds workspace limit ${ws.quotas.maxPayloadBytes}`
        );
      }

      const eligible = this.snapshot.endpoints.filter(
        (ep) =>
          ep.workspaceId === params.workspaceId &&
          ep.status === 'enabled' &&
          matchesEventType(ep.subscribedEventTypes, params.type)
      );
      const deliveriesDelta = eligible.length;

      let counter = this.snapshot.workspaceUsageCounters.find((c) => c.key === counterKey);
      if (!counter) {
        const monthStartIso = monthStart.toISOString();
        counter = {
          key: counterKey,
          workspaceId: params.workspaceId,
          monthKey,
          eventsCount: this.snapshot.events.filter(
            (e) => e.workspaceId === params.workspaceId && e.createdAt >= monthStartIso
          ).length,
          deliveriesCount: this.snapshot.deliveries.filter(
            (d) => d.workspaceId === params.workspaceId && d.createdAt >= monthStartIso
          ).length,
        };
        this.snapshot.workspaceUsageCounters.push(counter);
      }

      if (counter.eventsCount >= ws.quotas.maxEventsPerMonth) {
        throw new ApiDomainError(429, 'QuotaExceeded', 'Monthly workspace event quota exceeded');
      }
      if (deliveriesDelta > 0 && counter.deliveriesCount + deliveriesDelta > ws.quotas.maxDeliveriesPerMonth) {
        throw new ApiDomainError(429, 'QuotaExceeded', 'Monthly workspace delivery quota exceeded');
      }
      counter.eventsCount += 1;
      counter.deliveriesCount += deliveriesDelta;

      const eventDoc: EventDoc = {
        id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
        workspaceId: params.workspaceId,
        type: params.type,
        data: params.data,
        metadata: params.metadata,
        idempotencyKey: params.idempotencyKey || null,
        payloadSizeBytes: params.payloadSizeBytes,
        status: eligible.length > 0 ? 'processing' : 'delivered',
        createdAt: now,
      };

      const deliveryDocs: DeliveryDoc[] = eligible.map((ep) => ({
        id: `del_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
        workspaceId: params.workspaceId,
        eventId: eventDoc.id,
        endpointId: ep.id,
        eventType: params.type,
        status: 'queued',
        attemptCount: 0,
        maxAttempts: params.maxAttempts,
        jobGeneration: 0,
        nextAttemptAt: now,
        lastAttemptAt: null,
        completedAt: null,
        lastHttpStatus: null,
        lastError: null,
        dlqReason: null,
        dlqEnteredAt: null,
        dlqRecoveryStatus: 'none',
        dlqReplayCount: 0,
        lastDlqReplayedAt: null,
        dlqRecoveredAt: null,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        createdAt: now,
        updatedAt: now,
      }));

      const outboxDocs: OutboxRecordDoc[] = deliveryDocs.map((del) => ({
        id: `out_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
        workspaceId: params.workspaceId,
        eventId: eventDoc.id,
        deliveryId: del.id,
        topic: 'webhook.delivery',
        payload: {
          deliveryId: del.id,
          workspaceId: params.workspaceId,
          eventId: eventDoc.id,
          endpointId: del.endpointId,
          jobGeneration: 0,
        },
        status: 'pending',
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
      const query: Record<string, unknown> = { workspaceId: params.workspaceId };
      if (params.type) query.type = params.type;
      if (params.status) query.status = params.status;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      if (params.search) {
        const escaped = params.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
          { id: { $regex: escaped, $options: 'i' } },
          { type: { $regex: escaped, $options: 'i' } },
          { idempotencyKey: { $regex: escaped, $options: 'i' } },
        ];
      }
      const rows = await Models.Event.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => stripMongoFields<EventDoc>(r));
      return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
    }

    let list = this.snapshot.events.filter((e) => e.workspaceId === params.workspaceId);
    if (params.type) list = list.filter((e) => e.type === params.type);
    if (params.status) list = list.filter((e) => e.status === params.status);
    if (params.search) {
      const q = params.search.toLowerCase();
      list = list.filter(
        (e) =>
          e.id.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q) ||
          (e.idempotencyKey || '').toLowerCase().includes(q) ||
          JSON.stringify(e.data).toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) {
      list = list.filter((e) => e.createdAt < params.cursor!);
    }
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((e) => structuredClone(e));
    return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
  }

  async findEventById(workspaceId: string, eventId: string): Promise<EventDoc | null> {
    if (this.useMongo) {
      const found = await Models.Event.findOne({ id: eventId, workspaceId }).lean();
      return found ? stripMongoFields<EventDoc>(found) : null;
    }
    const found = this.snapshot.events.find((e) => e.id === eventId && e.workspaceId === workspaceId);
    return found ? structuredClone(found) : null;
  }

  async updateEventStatus(workspaceId: string, eventId: string): Promise<EventDoc | null> {
    const deliveries = await this.listDeliveries({ workspaceId, eventId, limit: 200 });
    if (deliveries.items.length === 0) return null;
    const statuses = deliveries.items.map((d) => d.status);
    let next: EventDoc['status'] = 'processing';
    if (statuses.every((s) => s === 'succeeded' || s === 'cancelled')) next = 'delivered';
    else if (statuses.every((s) => s === 'failed' || s === 'dlq')) next = 'failed';
    else if (
      statuses.some((s) => s === 'succeeded') &&
      statuses.some((s) => s === 'failed' || s === 'dlq') &&
      !statuses.some((s) => s === 'queued' || s === 'processing' || s === 'retrying')
    ) {
      next = 'partial_failure';
    }
    if (this.useMongo) {
      const updated = await Models.Event.findOneAndUpdate(
        { id: eventId, workspaceId },
        { $set: { status: next } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<EventDoc>(updated) : null;
    }
    const evt = this.snapshot.events.find((e) => e.id === eventId && e.workspaceId === workspaceId);
    if (evt) {
      evt.status = next;
      this.schedulePersist();
      return structuredClone(evt);
    }
    return null;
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
      const query: Record<string, unknown> = { workspaceId: params.workspaceId };
      if (params.endpointId) query.endpointId = params.endpointId;
      if (params.eventId) query.eventId = params.eventId;
      if (params.status) query.status = params.status;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      const rows = await Models.Delivery.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => stripMongoFields<DeliveryDoc>(r));
      return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
    }
    let list = this.snapshot.deliveries.filter((d) => d.workspaceId === params.workspaceId);
    if (params.endpointId) list = list.filter((d) => d.endpointId === params.endpointId);
    if (params.eventId) list = list.filter((d) => d.eventId === params.eventId);
    if (params.status) list = list.filter((d) => d.status === params.status);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) list = list.filter((d) => d.createdAt < params.cursor!);
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((d) => structuredClone(d));
    return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
  }

  async findDeliveryById(workspaceId: string, deliveryId: string): Promise<DeliveryDoc | null> {
    if (this.useMongo) {
      const found = await Models.Delivery.findOne({ id: deliveryId, workspaceId }).lean();
      return found ? stripMongoFields<DeliveryDoc>(found) : null;
    }
    const found = this.snapshot.deliveries.find(
      (d) => d.id === deliveryId && d.workspaceId === workspaceId
    );
    return found ? structuredClone(found) : null;
  }

  async findDeliveryByIdInternal(deliveryId: string): Promise<DeliveryDoc | null> {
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
        | 'status'
        | 'attemptCount'
        | 'maxAttempts'
        | 'jobGeneration'
        | 'nextAttemptAt'
        | 'lastAttemptAt'
        | 'completedAt'
        | 'lastHttpStatus'
        | 'lastError'
        | 'dlqReason'
        | 'dlqEnteredAt'
        | 'dlqRecoveryStatus'
        | 'dlqReplayCount'
        | 'lastDlqReplayedAt'
        | 'dlqRecoveredAt'
        | 'leaseOwner'
        | 'leaseToken'
        | 'leaseExpiresAt'
      >
    >
  ): Promise<DeliveryDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Delivery.findOneAndUpdate(
        { id: deliveryId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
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

  async verifyDeliveryJobLeaseActive(
    jobId: string,
    lockOwner: string,
    attemptToken: string
  ): Promise<boolean> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const found = await Models.DeliveryJob.exists({
        id: jobId,
        status: 'processing',
        lockOwner,
        attemptToken,
        leaseExpiresAt: { $gte: nowDate },
      });
      return Boolean(found);
    }
    const job = this.snapshot.deliveryJobs.find(
      (j) =>
        j.id === jobId &&
        j.status === 'processing' &&
        j.lockOwner === lockOwner &&
        j.attemptToken === attemptToken &&
        Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
    );
    return Boolean(job);
  }

  async claimDeliveryForWorkerAttempt(params: {
    deliveryId: string;
    workspaceId: string;
    jobId: string;
    lockOwner: string;
    attemptToken: string;
    leaseMs: number;
    jobGeneration: number;
    requestTimestamp: string;
  }): Promise<
    | { claimed: true; delivery: DeliveryDoc; attemptNumber: number }
    | { claimed: false; reason: string; deliveryStatus?: string }
  > {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const leaseExpiresAt = new Date(nowDate.getTime() + params.leaseMs).toISOString();

    if (this.useMongo) {
      const runClaim = async (session: mongoose.ClientSession | null) => {
        const jobQ = Models.DeliveryJob.findOne({
          id: params.jobId,
          status: 'processing',
          lockOwner: params.lockOwner,
          attemptToken: params.attemptToken,
          leaseExpiresAt: { $gte: nowDate },
        });
        if (session) jobQ.session(session);
        const activeJob = await jobQ.lean();
        if (!activeJob) {
          return { claimed: false as const, reason: 'Worker job lease lost or expired' };
        }

        const existingQ = Models.Delivery.findOne({
          id: params.deliveryId,
          workspaceId: params.workspaceId,
        });
        if (session) existingQ.session(session);
        const existingRaw = await existingQ.lean();
        if (!existingRaw) {
          return { claimed: false as const, reason: 'Delivery not found' };
        }
        const existing = stripMongoFields<DeliveryDoc>(existingRaw);
        if (
          existing.status === 'succeeded' ||
          existing.status === 'cancelled' ||
          existing.status === 'dlq'
        ) {
          return {
            claimed: false as const,
            reason: `Delivery already ${existing.status}`,
            deliveryStatus: existing.status,
          };
        }
        if ((existing.jobGeneration ?? 0) !== params.jobGeneration) {
          return {
            claimed: false as const,
            reason: 'Stale jobGeneration detected',
            deliveryStatus: existing.status,
          };
        }

        const updatedQ = Models.Delivery.findOneAndUpdate(
          {
            id: params.deliveryId,
            workspaceId: params.workspaceId,
            status: { $in: ['queued', 'retrying', 'processing'] },
            jobGeneration: params.jobGeneration,
            $nor: [
              {
                leaseOwner: { $regex: /^local-agent/ },
                leaseExpiresAt: { $gte: nowIso },
              },
            ],
          },
          {
            $set: {
              status: 'processing',
              lastAttemptAt: params.requestTimestamp,
              leaseOwner: params.lockOwner,
              leaseToken: params.attemptToken,
              leaseExpiresAt,
              updatedAt: nowIso,
            },
            $inc: { attemptCount: 1 },
          },
          { new: true }
        );
        if (session) updatedQ.session(session);
        const updatedRaw = await updatedQ.lean();
        if (!updatedRaw) {
          return { claimed: false as const, reason: 'Delivery could not be claimed by worker' };
        }
        const updated = stripMongoFields<DeliveryDoc>(updatedRaw);
        return { claimed: true as const, delivery: updated, attemptNumber: updated.attemptCount };
      };

      if (this.mongoReplicaSet) {
        const session = await mongoose.startSession();
        try {
          let outcome!: Awaited<ReturnType<typeof runClaim>>;
          await session.withTransaction(async () => {
            outcome = await runClaim(session);
          });
          return outcome;
        } finally {
          await session.endSession();
        }
      }
      return runClaim(null);
    }

    return this.runSerialized(async () => {
      const activeJob = this.snapshot.deliveryJobs.find(
        (j) =>
          j.id === params.jobId &&
          j.status === 'processing' &&
          j.lockOwner === params.lockOwner &&
          j.attemptToken === params.attemptToken &&
          Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
      );
      if (!activeJob) {
        return { claimed: false as const, reason: 'Worker job lease lost or expired' };
      }
      const del = this.snapshot.deliveries.find(
        (d) => d.id === params.deliveryId && d.workspaceId === params.workspaceId
      );
      if (!del) return { claimed: false as const, reason: 'Delivery not found' };
      if (del.status === 'succeeded' || del.status === 'cancelled' || del.status === 'dlq') {
        return {
          claimed: false as const,
          reason: `Delivery already ${del.status}`,
          deliveryStatus: del.status,
        };
      }
      if ((del.jobGeneration ?? 0) !== params.jobGeneration) {
        return {
          claimed: false as const,
          reason: 'Stale jobGeneration detected',
          deliveryStatus: del.status,
        };
      }
      if (del.leaseOwner?.startsWith('local-agent') && del.leaseExpiresAt && del.leaseExpiresAt >= nowIso) {
        return { claimed: false as const, reason: 'Active local agent lease holds delivery' };
      }
      del.status = 'processing';
      del.attemptCount += 1;
      del.lastAttemptAt = params.requestTimestamp;
      del.leaseOwner = params.lockOwner;
      del.leaseToken = params.attemptToken;
      del.leaseExpiresAt = leaseExpiresAt;
      del.updatedAt = nowIso;
      return {
        claimed: true as const,
        delivery: structuredClone(del),
        attemptNumber: del.attemptCount,
      };
    });
  }

  async completeWorkerAttemptFenced(params: {
    jobId: string;
    lockOwner: string;
    attemptToken: string;
    deliveryId: string;
    workspaceId: string;
    endpointId: string;
    jobGeneration: number;
    attemptInput: Omit<DeliveryAttemptDoc, 'id' | 'createdAt'>;
    deliveryPatch: Partial<DeliveryDoc>;
    endpointPatch?: Partial<
      Pick<EndpointDoc, 'lastSuccessfulDeliveryAt' | 'lastFailedDeliveryAt' | 'circuitBreaker'>
    >;
  }): Promise<
    | { committed: true; delivery: DeliveryDoc; attempt: DeliveryAttemptDoc; endpoint: EndpointDoc | null }
    | { committed: false; reason: string }
  > {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const attemptDoc: DeliveryAttemptDoc = {
      ...params.attemptInput,
      id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      createdAt: nowIso,
    };

    if (this.useMongo) {
      const runCommit = async (session: mongoose.ClientSession | null) => {
        const jobQ = Models.DeliveryJob.findOne({
          id: params.jobId,
          status: 'processing',
          lockOwner: params.lockOwner,
          attemptToken: params.attemptToken,
          leaseExpiresAt: { $gte: nowDate },
        });
        if (session) jobQ.session(session);
        const activeJob = await jobQ.lean();
        if (!activeJob) {
          return { committed: false as const, reason: 'Worker job lease lost or expired' };
        }

        const delQ = Models.Delivery.findOneAndUpdate(
          {
            id: params.deliveryId,
            workspaceId: params.workspaceId,
            status: 'processing',
            leaseOwner: params.lockOwner,
            leaseToken: params.attemptToken,
            jobGeneration: params.jobGeneration,
          },
          {
            $set: {
              ...params.deliveryPatch,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              updatedAt: nowIso,
            },
          },
          { new: true }
        );
        if (session) delQ.session(session);
        const updatedDelRaw = await delQ.lean();
        if (!updatedDelRaw) {
          return {
            committed: false as const,
            reason: 'Delivery fencing check failed (lease owner, token, or generation mismatch)',
          };
        }

        if (session) {
          await Models.DeliveryAttempt.create([attemptDoc], { session });
        } else {
          await Models.DeliveryAttempt.create(attemptDoc);
        }

        let updatedEp: EndpointDoc | null = null;
        if (params.endpointPatch) {
          const epQ = Models.Endpoint.findOneAndUpdate(
            { id: params.endpointId, workspaceId: params.workspaceId },
            { $set: { ...params.endpointPatch, updatedAt: nowIso } },
            { new: true }
          );
          if (session) epQ.session(session);
          const epRaw = await epQ.lean();
          updatedEp = epRaw ? stripMongoFields<EndpointDoc>(epRaw) : null;
        }

        return {
          committed: true as const,
          delivery: stripMongoFields<DeliveryDoc>(updatedDelRaw),
          attempt: attemptDoc,
          endpoint: updatedEp,
        };
      };

      if (this.mongoReplicaSet) {
        const session = await mongoose.startSession();
        try {
          let outcome!: Awaited<ReturnType<typeof runCommit>>;
          await session.withTransaction(async () => {
            outcome = await runCommit(session);
            if (!outcome.committed) {
              throw new ConflictError(outcome.reason);
            }
          });
          return outcome;
        } catch (err: unknown) {
          if (err instanceof ConflictError) {
            return { committed: false, reason: err.message };
          }
          if ((err as { code?: number })?.code === 11000) {
            return { committed: false, reason: 'Duplicate DeliveryAttempt rejected' };
          }
          throw err;
        } finally {
          await session.endSession();
        }
      }

      try {
        return await runCommit(null);
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          return { committed: false, reason: 'Duplicate DeliveryAttempt rejected' };
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      const activeJob = this.snapshot.deliveryJobs.find(
        (j) =>
          j.id === params.jobId &&
          j.status === 'processing' &&
          j.lockOwner === params.lockOwner &&
          j.attemptToken === params.attemptToken &&
          Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
      );
      if (!activeJob) {
        return { committed: false as const, reason: 'Worker job lease lost or expired' };
      }
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === params.deliveryId &&
          d.workspaceId === params.workspaceId &&
          d.status === 'processing' &&
          d.leaseOwner === params.lockOwner &&
          d.leaseToken === params.attemptToken &&
          (d.jobGeneration ?? 0) === params.jobGeneration
      );
      if (!del) {
        return { committed: false as const, reason: 'Delivery fencing check failed' };
      }
      const dup = this.snapshot.deliveryAttempts.some(
        (a) => a.deliveryId === params.deliveryId && a.attemptNumber === attemptDoc.attemptNumber
      );
      if (dup) {
        return { committed: false as const, reason: 'Duplicate DeliveryAttempt rejected' };
      }
      Object.assign(del, params.deliveryPatch, {
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        updatedAt: nowIso,
      });
      this.snapshot.deliveryAttempts.push(attemptDoc);
      let updatedEp: EndpointDoc | null = null;
      if (params.endpointPatch) {
        const ep = this.snapshot.endpoints.find(
          (e) => e.id === params.endpointId && e.workspaceId === params.workspaceId
        );
        if (ep) {
          Object.assign(ep, params.endpointPatch, { updatedAt: nowIso });
          updatedEp = structuredClone(ep);
        }
      }
      return {
        committed: true as const,
        delivery: structuredClone(del),
        attempt: structuredClone(attemptDoc),
        endpoint: updatedEp,
      };
    });
  }

  async fencedCancelDeliveryByWorker(params: {
    jobId: string;
    lockOwner: string;
    attemptToken: string;
    deliveryId: string;
    workspaceId: string;
    jobGeneration: number;
    lastError: string;
  }): Promise<DeliveryDoc | null> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const leaseOk = await this.verifyDeliveryJobLeaseActive(
        params.jobId,
        params.lockOwner,
        params.attemptToken
      );
      if (!leaseOk) return null;
      const updated = await Models.Delivery.findOneAndUpdate(
        {
          id: params.deliveryId,
          workspaceId: params.workspaceId,
          jobGeneration: params.jobGeneration,
          status: { $in: ['queued', 'retrying', 'processing'] },
        },
        {
          $set: {
            status: 'cancelled',
            completedAt: nowIso,
            lastError: params.lastError,
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            updatedAt: nowIso,
          },
        },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<DeliveryDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const ok = await this.verifyDeliveryJobLeaseActive(
        params.jobId,
        params.lockOwner,
        params.attemptToken
      );
      if (!ok) return null;
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === params.deliveryId &&
          d.workspaceId === params.workspaceId &&
          (d.jobGeneration ?? 0) === params.jobGeneration &&
          (d.status === 'queued' || d.status === 'retrying' || d.status === 'processing')
      );
      if (!del) return null;
      del.status = 'cancelled';
      del.completedAt = nowIso;
      del.lastError = params.lastError;
      del.leaseOwner = null;
      del.leaseToken = null;
      del.leaseExpiresAt = null;
      del.updatedAt = nowIso;
      return structuredClone(del);
    });
  }

  async fencedTransitionCircuitBreakerHalfOpen(params: {
    jobId: string;
    lockOwner: string;
    attemptToken: string;
    workspaceId: string;
    endpointId: string;
    circuitBreaker: EndpointDoc['circuitBreaker'];
  }): Promise<EndpointDoc | null> {
    const nowIso = new Date().toISOString();
    const leaseOk = await this.verifyDeliveryJobLeaseActive(
      params.jobId,
      params.lockOwner,
      params.attemptToken
    );
    if (!leaseOk) return null;
    if (this.useMongo) {
      const updated = await Models.Endpoint.findOneAndUpdate(
        { id: params.endpointId, workspaceId: params.workspaceId, 'circuitBreaker.state': 'open' },
        { $set: { circuitBreaker: params.circuitBreaker, updatedAt: nowIso } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<EndpointDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const ep = this.snapshot.endpoints.find(
        (e) =>
          e.id === params.endpointId &&
          e.workspaceId === params.workspaceId &&
          e.circuitBreaker.state === 'open'
      );
      if (!ep) return null;
      ep.circuitBreaker = params.circuitBreaker;
      ep.updatedAt = nowIso;
      return structuredClone(ep);
    });
  }

  async createDeliveryAttempt(
    input: Omit<DeliveryAttemptDoc, 'id' | 'createdAt'>
  ): Promise<DeliveryAttemptDoc> {
    const doc: DeliveryAttemptDoc = {
      ...input,
      id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      createdAt: new Date().toISOString(),
    };
    if (this.useMongo) {
      await Models.DeliveryAttempt.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      const dup = this.snapshot.deliveryAttempts.some(
        (a) => a.deliveryId === doc.deliveryId && a.attemptNumber === doc.attemptNumber
      );
      if (dup) {
        const err = new Error('Duplicate DeliveryAttempt') as Error & { code?: number };
        err.code = 11000;
        throw err;
      }
      this.snapshot.deliveryAttempts.push(doc);
      return structuredClone(doc);
    });
  }

  async listDeliveryAttempts(workspaceId: string, deliveryId: string): Promise<DeliveryAttemptDoc[]> {
    if (this.useMongo) {
      const rows = await Models.DeliveryAttempt.find({ workspaceId, deliveryId })
        .sort({ attemptNumber: 1 })
        .lean();
      return rows.map((r) => stripMongoFields<DeliveryAttemptDoc>(r));
    }
    return this.snapshot.deliveryAttempts
      .filter((a) => a.workspaceId === workspaceId && a.deliveryId === deliveryId)
      .sort((a, b) => a.attemptNumber - b.attemptNumber)
      .map((a) => structuredClone(a));
  }

  async enqueueOutboxForReplay(
    delivery: DeliveryDoc,
    options?: { additionalAttempts?: number }
  ): Promise<OutboxRecordDoc> {
    const claimed = await this.claimDeliveryForManualRetryOrReplay(
      delivery.workspaceId,
      delivery.id,
      options
    );
    if (claimed.state === 'not_found') {
      throw new NotFoundError('Delivery not found');
    }
    if (claimed.state === 'conflict') {
      throw new ConflictError(
        `Delivery is currently "${claimed.currentStatus}" and cannot be re-dispatched concurrently`
      );
    }
    return claimed.outbox;
  }

  async claimDeliveryForManualRetryOrReplay(
    workspaceId: string,
    deliveryId: string,
    options?: { additionalAttempts?: number; allowedStatuses?: string[] }
  ): Promise<
    | { state: 'not_found' }
    | { state: 'conflict'; currentStatus: string }
    | { state: 'claimed'; delivery: DeliveryDoc; outbox: OutboxRecordDoc }
  > {
    const now = new Date().toISOString();
    const allowedSet = new Set(
      options?.allowedStatuses ?? ['succeeded', 'failed', 'cancelled', 'retrying', 'dlq']
    );
    const buildOutbox = (del: DeliveryDoc): OutboxRecordDoc => ({
      id: `out_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      workspaceId: del.workspaceId,
      eventId: del.eventId,
      deliveryId: del.id,
      topic: 'webhook.delivery',
      payload: {
        deliveryId: del.id,
        workspaceId: del.workspaceId,
        eventId: del.eventId,
        endpointId: del.endpointId,
        jobGeneration: del.jobGeneration ?? 0,
      },
      status: 'pending',
      lockOwner: null,
      lockedAt: null,
      attempts: 0,
      publishedAt: null,
      lastError: null,
      createdAt: now,
    });

    if (this.useMongo) {
      type Outcome =
        | { state: 'not_found' }
        | { state: 'conflict'; currentStatus: string }
        | { state: 'claimed'; delivery: DeliveryDoc; outbox: OutboxRecordDoc };

      const runMongoClaim = async (session: mongoose.ClientSession | null): Promise<Outcome> => {
        const existQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
        if (session) existQ.session(session);
        const existingRaw = await existQ.lean();
        if (!existingRaw) return { state: 'not_found' };
        const existing = stripMongoFields<DeliveryDoc>(existingRaw);
        if (!allowedSet.has(existing.status)) {
          return { state: 'conflict', currentStatus: existing.status };
        }
        const currentGen = existing.jobGeneration ?? 0;
        const nextSet: Record<string, unknown> = {
          status: 'queued',
          nextAttemptAt: now,
          completedAt: null,
          dlqReason: null,
          dlqEnteredAt: null,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: null,
          updatedAt: now,
        };
        if (options?.additionalAttempts && options.additionalAttempts > 0) {
          nextSet.maxAttempts = (existing.attemptCount || 0) + options.additionalAttempts;
        }
        const claimQ = Models.Delivery.findOneAndUpdate(
          {
            id: deliveryId,
            workspaceId,
            status: { $in: Array.from(allowedSet) },
            $or: [{ jobGeneration: currentGen }, { jobGeneration: { $exists: false } }],
          },
          {
            $set: nextSet,
            $inc: { jobGeneration: 1 },
          },
          { new: true }
        );
        if (session) claimQ.session(session);
        const claimedRaw = await claimQ.lean();
        if (!claimedRaw) {
          const latestQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
          if (session) latestQ.session(session);
          const latestRaw = await latestQ.lean();
          const latest = latestRaw ? stripMongoFields<DeliveryDoc>(latestRaw) : null;
          return { state: 'conflict', currentStatus: latest?.status || existing.status };
        }
        const delivery = stripMongoFields<DeliveryDoc>(claimedRaw);
        const outbox = buildOutbox(delivery);
        const opt = session ? { session } : undefined;
        await Models.DeliveryJob.updateMany(
          { deliveryId: delivery.id, status: { $in: ['pending', 'processing', 'dead'] } },
          {
            $set: {
              status: 'cancelled',
              completedAt: new Date(now),
              lockOwner: null,
              attemptToken: null,
              leaseExpiresAt: null,
            },
          },
          opt
        );
        await Models.OutboxRecord.create([outbox], opt);
        return { state: 'claimed', delivery, outbox };
      };

      if (this.mongoReplicaSet) {
        const session = await mongoose.startSession();
        try {
          let outcome!: Outcome;
          await session.withTransaction(async () => {
            outcome = await runMongoClaim(session);
          });
          return outcome;
        } finally {
          await session.endSession();
        }
      }
      return runMongoClaim(null);
    }

    return this.runSerialized(async () => {
      const target = this.snapshot.deliveries.find(
        (d) => d.id === deliveryId && d.workspaceId === workspaceId
      );
      if (!target) return { state: 'not_found' as const };
      if (!allowedSet.has(target.status)) {
        return { state: 'conflict' as const, currentStatus: target.status };
      }
      target.jobGeneration = (target.jobGeneration ?? 0) + 1;
      target.status = 'queued';
      target.nextAttemptAt = now;
      target.completedAt = null;
      target.dlqReason = null;
      target.dlqEnteredAt = null;
      target.leaseOwner = null;
      target.leaseToken = null;
      target.leaseExpiresAt = null;
      if (options?.additionalAttempts && options.additionalAttempts > 0) {
        target.maxAttempts = (target.attemptCount || 0) + options.additionalAttempts;
      }
      target.updatedAt = now;
      for (const job of this.snapshot.deliveryJobs) {
        if (
          job.deliveryId === deliveryId &&
          (job.status === 'pending' || job.status === 'processing' || job.status === 'dead')
        ) {
          job.status = 'cancelled';
          job.completedAt = now;
          job.lockOwner = null;
          job.attemptToken = null;
          job.leaseExpiresAt = null;
        }
      }
      const outbox = buildOutbox(target);
      this.snapshot.outboxRecords.push(outbox);
      return {
        state: 'claimed' as const,
        delivery: structuredClone(target),
        outbox: structuredClone(outbox),
      };
    });
  }

  async claimDlqDeliveryForReplay(
    workspaceId: string,
    deliveryId: string,
    additionalAttempts: number
  ): Promise<
    | { state: 'not_found' }
    | { state: 'conflict'; currentStatus: string }
    | { state: 'claimed'; delivery: DeliveryDoc; outbox: OutboxRecordDoc }
  > {
    const now = new Date().toISOString();
    const buildOutbox = (del: DeliveryDoc): OutboxRecordDoc => ({
      id: `out_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
      workspaceId: del.workspaceId,
      eventId: del.eventId,
      deliveryId: del.id,
      topic: 'webhook.delivery',
      payload: {
        deliveryId: del.id,
        workspaceId: del.workspaceId,
        eventId: del.eventId,
        endpointId: del.endpointId,
        jobGeneration: del.jobGeneration ?? 0,
      },
      status: 'pending',
      lockOwner: null,
      lockedAt: null,
      attempts: 0,
      publishedAt: null,
      lastError: null,
      createdAt: now,
    });

    if (this.useMongo) {
      type ReplayOutcome =
        | { state: 'not_found' }
        | { state: 'conflict'; currentStatus: string }
        | { state: 'claimed'; delivery: DeliveryDoc; outbox: OutboxRecordDoc };

      const runMongoClaim = async (session: mongoose.ClientSession | null): Promise<ReplayOutcome> => {
        const existQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
        if (session) existQ.session(session);
        const existingRaw = await existQ.lean();
        if (!existingRaw) return { state: 'not_found' };
        const existing = stripMongoFields<DeliveryDoc>(existingRaw);
        const nextMaxAttempts = (existing.attemptCount || 0) + additionalAttempts;
        const claimQ = Models.Delivery.findOneAndUpdate(
          { id: deliveryId, workspaceId, status: 'dlq' },
          {
            $set: {
              status: 'queued',
              maxAttempts: nextMaxAttempts,
              nextAttemptAt: now,
              completedAt: null,
              dlqRecoveryStatus: 'replaying',
              lastDlqReplayedAt: now,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              updatedAt: now,
            },
            $inc: {
              dlqReplayCount: 1,
              jobGeneration: 1,
            },
          },
          { new: true }
        );
        if (session) claimQ.session(session);
        const claimed = await claimQ.lean();
        if (!claimed) {
          const latestQ = Models.Delivery.findOne({ id: deliveryId, workspaceId });
          if (session) latestQ.session(session);
          const latestRaw = await latestQ.lean();
          const latest = latestRaw ? stripMongoFields<DeliveryDoc>(latestRaw) : null;
          return {
            state: 'conflict',
            currentStatus: latest?.status || existing.status,
          };
        }
        const delivery = stripMongoFields<DeliveryDoc>(claimed);
        const outbox = buildOutbox(delivery);
        const opt = session ? { session } : undefined;
        await Models.DeliveryJob.updateMany(
          { deliveryId: delivery.id, status: { $in: ['pending', 'processing', 'dead'] } },
          {
            $set: {
              status: 'cancelled',
              completedAt: new Date(now),
              lockOwner: null,
              attemptToken: null,
              leaseExpiresAt: null,
            },
          },
          opt
        );
        await Models.OutboxRecord.create([outbox], opt);
        return { state: 'claimed', delivery, outbox };
      };

      if (this.mongoReplicaSet) {
        const session = await mongoose.startSession();
        try {
          let outcome!: ReplayOutcome;
          await session.withTransaction(async () => {
            outcome = await runMongoClaim(session);
          });
          return outcome;
        } finally {
          await session.endSession();
        }
      }
      return runMongoClaim(null);
    }

    return this.runSerialized(async () => {
      const target = this.snapshot.deliveries.find(
        (d) => d.id === deliveryId && d.workspaceId === workspaceId
      );
      if (!target) return { state: 'not_found' as const };
      if (target.status !== 'dlq') {
        return { state: 'conflict' as const, currentStatus: target.status };
      }
      target.status = 'queued';
      target.maxAttempts = (target.attemptCount || 0) + additionalAttempts;
      target.nextAttemptAt = now;
      target.completedAt = null;
      target.dlqRecoveryStatus = 'replaying';
      target.dlqReplayCount = (target.dlqReplayCount || 0) + 1;
      target.jobGeneration = (target.jobGeneration ?? 0) + 1;
      target.lastDlqReplayedAt = now;
      target.leaseOwner = null;
      target.leaseToken = null;
      target.leaseExpiresAt = null;
      target.updatedAt = now;
      for (const job of this.snapshot.deliveryJobs) {
        if (
          job.deliveryId === deliveryId &&
          (job.status === 'pending' || job.status === 'processing' || job.status === 'dead')
        ) {
          job.status = 'cancelled';
          job.completedAt = now;
          job.lockOwner = null;
          job.attemptToken = null;
          job.leaseExpiresAt = null;
        }
      }
      const outbox = buildOutbox(target);
      this.snapshot.outboxRecords.push(outbox);
      return {
        state: 'claimed' as const,
        delivery: structuredClone(target),
        outbox: structuredClone(outbox),
      };
    });
  }

  async listDlqDeliveries(params: {
    workspaceId: string;
    endpointId?: string;
    eventId?: string;
    eventType?: string;
    search?: string;
    recoveryStatus?: 'all' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed';
    fromIso?: string;
    toIso?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{
    items: DeliveryDoc[];
    nextCursor: string | null;
    summary: {
      inDlqCount: number;
      replayingCount: number;
      recoveredCount: number;
      reFailedCount: number;
      retentionDays: number;
    };
  }> {
    const limit = Math.min(Math.max(params.limit || 50, 1), 200);
    const recoveryFilter = params.recoveryStatus || 'in_dlq';
    const ws = await this.getWorkspaceById(params.workspaceId);
    const retentionDays = ws?.dlqRetentionDays ?? 30;

    if (this.useMongo) {
      const allDlqRelatedRows = await Models.Delivery.find({
        workspaceId: params.workspaceId,
        $or: [
          { status: 'dlq' },
          { dlqReplayCount: { $gt: 0 } },
          { dlqRecoveryStatus: { $in: ['in_dlq', 'replaying', 'recovered', 're_failed'] } },
        ],
      })
        .sort({ createdAt: -1 })
        .lean();
      const allDocs = allDlqRelatedRows.map((r) => stripMongoFields<DeliveryDoc>(r));
      return this.filterAndSummarizeDlqDocs(allDocs, {
        ...params,
        recoveryFilter,
        limit,
        retentionDays,
      });
    }

    const allDocs = this.snapshot.deliveries
      .filter(
        (d) =>
          d.workspaceId === params.workspaceId &&
          (d.status === 'dlq' ||
            (d.dlqReplayCount || 0) > 0 ||
            (d.dlqRecoveryStatus && d.dlqRecoveryStatus !== 'none'))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((d) => structuredClone(d));

    return this.filterAndSummarizeDlqDocs(allDocs, {
      ...params,
      recoveryFilter,
      limit,
      retentionDays,
    });
  }

  private filterAndSummarizeDlqDocs(
    allDocs: DeliveryDoc[],
    opts: {
      endpointId?: string;
      eventId?: string;
      eventType?: string;
      search?: string;
      recoveryFilter: 'all' | 'in_dlq' | 'replaying' | 'recovered' | 're_failed';
      fromIso?: string;
      toIso?: string;
      cursor?: string;
      limit: number;
      retentionDays: number;
    }
  ) {
    const summary = {
      inDlqCount: allDocs.filter((d) => d.status === 'dlq').length,
      replayingCount: allDocs.filter(
        (d) => d.dlqRecoveryStatus === 'replaying' && d.status !== 'dlq' && d.status !== 'succeeded'
      ).length,
      recoveredCount: allDocs.filter((d) => d.dlqRecoveryStatus === 'recovered').length,
      reFailedCount: allDocs.filter((d) => d.status === 'dlq' && d.dlqRecoveryStatus === 're_failed')
        .length,
      retentionDays: opts.retentionDays,
    };

    let filtered = allDocs.filter((d) => {
      if (opts.recoveryFilter === 'in_dlq') return d.status === 'dlq';
      if (opts.recoveryFilter === 'replaying') {
        return d.dlqRecoveryStatus === 'replaying' && d.status !== 'dlq' && d.status !== 'succeeded';
      }
      if (opts.recoveryFilter === 'recovered') return d.dlqRecoveryStatus === 'recovered';
      if (opts.recoveryFilter === 're_failed') {
        return d.status === 'dlq' && d.dlqRecoveryStatus === 're_failed';
      }
      return true;
    });

    if (opts.endpointId) filtered = filtered.filter((d) => d.endpointId === opts.endpointId);
    if (opts.eventId) filtered = filtered.filter((d) => d.eventId === opts.eventId);
    if (opts.eventType) {
      const et = opts.eventType.toLowerCase();
      filtered = filtered.filter((d) => d.eventType.toLowerCase().includes(et));
    }
    if (opts.fromIso) {
      filtered = filtered.filter((d) => (d.dlqEnteredAt || d.createdAt) >= opts.fromIso!);
    }
    if (opts.toIso) {
      filtered = filtered.filter((d) => (d.dlqEnteredAt || d.createdAt) <= opts.toIso!);
    }
    if (opts.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      filtered = filtered.filter(
        (d) =>
          d.id.toLowerCase().includes(q) ||
          d.eventId.toLowerCase().includes(q) ||
          d.eventType.toLowerCase().includes(q) ||
          (d.dlqReason || '').toLowerCase().includes(q) ||
          (d.lastError || '').toLowerCase().includes(q)
      );
    }
    if (opts.cursor) {
      filtered = filtered.filter((d) => d.createdAt < opts.cursor!);
    }
    const hasMore = filtered.length > opts.limit;
    const items = filtered.slice(0, opts.limit);
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].createdAt : null,
      summary,
    };
  }

  async cleanupExpiredDlq(
    workspaceId: string,
    retentionDaysOverride?: number
  ): Promise<{
    deletedCount: number;
    deletedDeliveryIds: string[];
    retentionDays: number;
    cutoffIso: string;
  }> {
    const ws = await this.getWorkspaceById(workspaceId);
    const retentionDays = Math.min(365, Math.max(1, retentionDaysOverride ?? ws?.dlqRetentionDays ?? 30));
    const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

    if (this.useMongo) {
      const expired = await Models.Delivery.find({
        workspaceId,
        status: 'dlq',
        $or: [
          { dlqEnteredAt: { $lte: cutoffIso } },
          { dlqEnteredAt: null, updatedAt: { $lte: new Date(cutoffIso) } },
        ],
      })
        .select({ id: 1 })
        .lean();
      const ids = expired.map((d) => String(d.id));
      if (ids.length === 0) {
        return { deletedCount: 0, deletedDeliveryIds: [], retentionDays, cutoffIso };
      }
      await Promise.all([
        Models.Delivery.deleteMany({ workspaceId, status: 'dlq', id: { $in: ids } }),
        Models.DeliveryAttempt.deleteMany({ workspaceId, deliveryId: { $in: ids } }),
        Models.OutboxRecord.deleteMany({ workspaceId, deliveryId: { $in: ids } }),
      ]);
      return {
        deletedCount: ids.length,
        deletedDeliveryIds: ids,
        retentionDays,
        cutoffIso,
      };
    }

    return this.runSerialized(async () => {
      const expiredIds = new Set<string>();
      for (const del of this.snapshot.deliveries) {
        if (del.workspaceId !== workspaceId || del.status !== 'dlq') continue;
        const ts = del.dlqEnteredAt || del.updatedAt || del.createdAt;
        if (ts <= cutoffIso) {
          expiredIds.add(del.id);
        }
      }
      if (expiredIds.size === 0) {
        return { deletedCount: 0, deletedDeliveryIds: [], retentionDays, cutoffIso };
      }
      this.snapshot.deliveries = this.snapshot.deliveries.filter(
        (d) => !(d.workspaceId === workspaceId && expiredIds.has(d.id))
      );
      this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
        (a) => !(a.workspaceId === workspaceId && expiredIds.has(a.deliveryId))
      );
      this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter(
        (o) => !(o.workspaceId === workspaceId && expiredIds.has(o.deliveryId))
      );
      return {
        deletedCount: expiredIds.size,
        deletedDeliveryIds: Array.from(expiredIds),
        retentionDays,
        cutoffIso,
      };
    });
  }

  async cleanupAllWorkspacesExpiredDlq(): Promise<number> {
    let total = 0;
    const workspaces = this.useMongo
      ? (await Models.Workspace.find({}).select({ id: 1, dlqRetentionDays: 1 }).lean()).map((w) =>
          stripMongoFields<WorkspaceDoc>(w)
        )
      : this.snapshot.workspaces.map((w) => structuredClone(w));

    for (const ws of workspaces) {
      const res = await this.cleanupExpiredDlq(ws.id, ws.dlqRetentionDays ?? 30);
      total += res.deletedCount;
    }
    return total;
  }

  // ---------------- OUTBOX DISPATCHER HELPERS ----------------

  async claimPendingOutboxBatch(lockOwner: string, limit = 25): Promise<OutboxRecordDoc[]> {
    const now = new Date().toISOString();
    const staleBefore = new Date(Date.now() - 30_000).toISOString();
    const maxAttempts = this.config.maxOutboxAttempts;

    if (this.useMongo) {
      const claimed: OutboxRecordDoc[] = [];
      for (let i = 0; i < limit; i++) {
        const doc = await Models.OutboxRecord.findOneAndUpdate(
          {
            attempts: { $lt: maxAttempts },
            $or: [
              { status: 'pending' },
              { status: 'claimed', lockedAt: { $lt: staleBefore } },
            ],
          },
          {
            $set: { status: 'claimed', lockOwner, lockedAt: now },
            $inc: { attempts: 1 },
          },
          { sort: { createdAt: 1 }, new: true }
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
            r.attempts < maxAttempts &&
            (r.status === 'pending' || (r.status === 'claimed' && (r.lockedAt || '') < staleBefore))
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit);
      for (const rec of candidates) {
        rec.status = 'claimed';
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
        { $set: { status: 'published', publishedAt: now, lockOwner: null } }
      );
      return;
    }
    await this.runSerialized(async () => {
      const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
      if (rec) {
        rec.status = 'published';
        rec.publishedAt = now;
        rec.lockOwner = null;
      }
    });
  }

  async markOutboxFailed(outboxId: string, errorMsg: string, currentAttempts?: number): Promise<void> {
    const maxAttempts = this.config.maxOutboxAttempts;
    if (this.useMongo) {
      const rec =
        typeof currentAttempts === 'number'
          ? { attempts: currentAttempts }
          : ((await Models.OutboxRecord.findOne({ id: outboxId }, { attempts: 1 }).lean()) as {
              attempts?: number;
            } | null);
      const exhausted = (rec?.attempts ?? 0) >= maxAttempts;
      await Models.OutboxRecord.updateOne(
        { id: outboxId },
        {
          $set: {
            status: exhausted ? 'failed' : 'pending',
            lockOwner: null,
            lockedAt: null,
            lastError: errorMsg,
          },
        }
      );
      return;
    }
    await this.runSerialized(async () => {
      const rec = this.snapshot.outboxRecords.find((r) => r.id === outboxId);
      if (rec) {
        rec.status = rec.attempts >= maxAttempts ? 'failed' : 'pending';
        rec.lockOwner = null;
        rec.lockedAt = null;
        rec.lastError = errorMsg;
      }
    });
  }

  async findOrphanedQueuedDeliveries(olderThanMs = 15_000): Promise<DeliveryDoc[]> {
    const cutoffDate = new Date(Date.now() - olderThanMs);
    const cutoff = cutoffDate.toISOString();
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const queued = await Models.Delivery.find({
        $or: [
          { status: 'queued', updatedAt: { $lt: cutoffDate } },
          { status: 'retrying', nextAttemptAt: { $lte: nowIso }, updatedAt: { $lt: cutoffDate } },
        ],
      })
        .limit(50)
        .lean();
      const result: DeliveryDoc[] = [];
      for (const d of queued) {
        const [pendingOutbox, activeJob] = await Promise.all([
          Models.OutboxRecord.findOne({
            deliveryId: d.id,
            status: { $in: ['pending', 'claimed'] },
          }).lean(),
          Models.DeliveryJob.findOne({
            deliveryId: d.id,
            status: { $in: ['pending', 'processing'] },
          }).lean(),
        ]);
        if (!pendingOutbox && !activeJob) {
          result.push(stripMongoFields<DeliveryDoc>(d));
        }
      }
      return result;
    }
    return this.snapshot.deliveries
      .filter((d) => {
        const isOrphanCandidate =
          (d.status === 'queued' && d.updatedAt < cutoff) ||
          (d.status === 'retrying' &&
            (!d.nextAttemptAt || d.nextAttemptAt <= nowIso) &&
            d.updatedAt < cutoff);
        if (!isOrphanCandidate) return false;
        const hasOutbox = this.snapshot.outboxRecords.some(
          (o) => o.deliveryId === d.id && (o.status === 'pending' || o.status === 'claimed')
        );
        const hasJob = this.snapshot.deliveryJobs.some(
          (j) => j.deliveryId === d.id && (j.status === 'pending' || j.status === 'processing')
        );
        return !hasOutbox && !hasJob;
      })
      .slice(0, 50)
      .map((d) => structuredClone(d));
  }

  async countOutboxBacklog(): Promise<{ pending: number; claimed: number; stuck: number }> {
    const staleBefore = new Date(Date.now() - 30_000).toISOString();
    if (this.useMongo) {
      const [pending, claimed, stuck] = await Promise.all([
        Models.OutboxRecord.countDocuments({ status: 'pending' }),
        Models.OutboxRecord.countDocuments({ status: 'claimed' }),
        Models.OutboxRecord.countDocuments({ status: 'claimed', lockedAt: { $lt: staleBefore } }),
      ]);
      return { pending, claimed, stuck };
    }
    return {
      pending: this.snapshot.outboxRecords.filter((o) => o.status === 'pending').length,
      claimed: this.snapshot.outboxRecords.filter((o) => o.status === 'claimed').length,
      stuck: this.snapshot.outboxRecords.filter(
        (o) => o.status === 'claimed' && (o.lockedAt || '') < staleBefore
      ).length,
    };
  }

  // ---------------- DURABLE MONGODB DELIVERY JOB QUEUE ----------------

  async bumpDeliveryGenerationForReconcile(
    deliveryId: string,
    expectedGeneration: number
  ): Promise<DeliveryDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Delivery.findOneAndUpdate(
        {
          id: deliveryId,
          status: { $in: ['queued', 'retrying'] },
          $or: [{ jobGeneration: expectedGeneration }, { jobGeneration: { $exists: false } }],
        },
        { $inc: { jobGeneration: 1 }, $set: { updatedAt: now } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<DeliveryDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === deliveryId &&
          (d.status === 'queued' || d.status === 'retrying') &&
          (d.jobGeneration ?? 0) === expectedGeneration
      );
      if (!del) return null;
      del.jobGeneration = (del.jobGeneration ?? 0) + 1;
      del.updatedAt = now;
      return structuredClone(del);
    });
  }

  async hasDeliveryJobForKey(jobKey: string): Promise<boolean> {
    if (this.useMongo) {
      return Boolean(await Models.DeliveryJob.exists({ jobKey }));
    }
    return this.snapshot.deliveryJobs.some((j) => j.jobKey === jobKey);
  }

  async enqueueDeliveryJobIdempotent(params: {
    deliveryId: string;
    workspaceId: string;
    eventId: string;
    endpointId: string;
    maxAttempts: number;
    generation: number;
    availableAt?: Date;
  }): Promise<{ job: DeliveryJobDoc; inserted: boolean }> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const availableAtDate = params.availableAt ?? nowDate;
    const jobKey = `${params.deliveryId}_gen_${params.generation}`;
    const id = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

    if (this.useMongo) {
      const existing = await Models.DeliveryJob.findOne({ jobKey }).lean();
      if (existing) {
        return { job: stripMongoFields<DeliveryJobDoc>(existing), inserted: false };
      }
      try {
        const created = await Models.DeliveryJob.create({
          id,
          jobKey,
          deliveryId: params.deliveryId,
          workspaceId: params.workspaceId,
          eventId: params.eventId,
          endpointId: params.endpointId,
          jobGeneration: params.generation,
          status: 'pending',
          availableAt: availableAtDate,
          lockOwner: null,
          lockedAt: null,
          leaseExpiresAt: null,
          attemptToken: null,
          attempts: 0,
          maxAttempts: params.maxAttempts,
          lastError: null,
          completedAt: null,
        });
        return { job: stripMongoFields<DeliveryJobDoc>(created), inserted: true };
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          const raced = await Models.DeliveryJob.findOne({ jobKey }).lean();
          if (raced) {
            return { job: stripMongoFields<DeliveryJobDoc>(raced), inserted: false };
          }
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      const existing = this.snapshot.deliveryJobs.find((j) => j.jobKey === jobKey);
      if (existing) {
        return { job: structuredClone(existing), inserted: false };
      }
      const doc: DeliveryJobDoc = {
        id,
        jobKey,
        deliveryId: params.deliveryId,
        workspaceId: params.workspaceId,
        eventId: params.eventId,
        endpointId: params.endpointId,
        jobGeneration: params.generation,
        status: 'pending',
        availableAt: availableAtDate.toISOString(),
        lockOwner: null,
        lockedAt: null,
        leaseExpiresAt: null,
        attemptToken: null,
        attempts: 0,
        maxAttempts: params.maxAttempts,
        lastError: null,
        completedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.snapshot.deliveryJobs.push(doc);
      return { job: structuredClone(doc), inserted: true };
    });
  }

  async claimNextDeliveryJob(params: {
    lockOwner: string;
    leaseMs: number;
  }): Promise<DeliveryJobDoc | null> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const leaseDate = new Date(nowDate.getTime() + params.leaseMs);
    const leaseIso = leaseDate.toISOString();
    const attemptToken = crypto.randomBytes(12).toString('hex');

    if (this.useMongo) {
      const doc = await Models.DeliveryJob.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', availableAt: { $lte: nowDate } },
            { status: 'processing', leaseExpiresAt: { $lt: nowDate } },
          ],
        },
        {
          $set: {
            status: 'processing',
            lockOwner: params.lockOwner,
            lockedAt: nowDate,
            leaseExpiresAt: leaseDate,
            attemptToken,
          },
          $inc: { attempts: 1 },
        },
        {
          sort: { availableAt: 1, createdAt: 1 },
          new: true,
        }
      ).lean();
      return doc ? stripMongoFields<DeliveryJobDoc>(doc) : null;
    }

    return this.runSerialized(async () => {
      const candidates = this.snapshot.deliveryJobs
        .filter(
          (j) =>
            (j.status === 'pending' && j.availableAt <= nowIso) ||
            (j.status === 'processing' && Boolean(j.leaseExpiresAt && j.leaseExpiresAt < nowIso))
        )
        .sort((a, b) => a.availableAt.localeCompare(b.availableAt) || a.createdAt.localeCompare(b.createdAt));
      const target = candidates[0];
      if (!target) return null;
      target.status = 'processing';
      target.lockOwner = params.lockOwner;
      target.lockedAt = nowIso;
      target.leaseExpiresAt = leaseIso;
      target.attemptToken = attemptToken;
      target.attempts += 1;
      target.updatedAt = nowIso;
      return structuredClone(target);
    });
  }

  async renewDeliveryJobLease(
    jobId: string,
    lockOwner: string,
    attemptToken: string,
    leaseMs: number
  ): Promise<boolean> {
    const nowDate = new Date();
    const leaseDate = new Date(nowDate.getTime() + leaseMs);
    const nowIso = nowDate.toISOString();
    const leaseIso = leaseDate.toISOString();
    if (this.useMongo) {
      const updatedJob = await Models.DeliveryJob.findOneAndUpdate(
        {
          id: jobId,
          status: 'processing',
          lockOwner,
          attemptToken,
          leaseExpiresAt: { $gte: nowDate },
        },
        { $set: { leaseExpiresAt: leaseDate } },
        { new: true }
      ).lean<{ deliveryId?: string } | null>();
      if (!updatedJob) return false;
      if (updatedJob.deliveryId) {
        await Models.Delivery.updateOne(
          {
            id: updatedJob.deliveryId,
            status: 'processing',
            leaseOwner: lockOwner,
            leaseToken: attemptToken,
          },
          { $set: { leaseExpiresAt: leaseIso, updatedAt: nowIso } }
        ).catch(() => undefined);
      }
      return true;
    }
    return this.runSerialized(async () => {
      const target = this.snapshot.deliveryJobs.find(
        (j) =>
          j.id === jobId &&
          j.status === 'processing' &&
          j.lockOwner === lockOwner &&
          j.attemptToken === attemptToken &&
          Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso)
      );
      if (!target) return false;
      target.leaseExpiresAt = leaseIso;
      target.updatedAt = nowIso;
      const del = this.snapshot.deliveries.find(
        (d) =>
          d.id === target.deliveryId &&
          d.status === 'processing' &&
          d.leaseOwner === lockOwner &&
          d.leaseToken === attemptToken
      );
      if (del) {
        del.leaseExpiresAt = leaseIso;
        del.updatedAt = nowIso;
      }
      return true;
    });
  }

  async completeDeliveryJob(
    jobId: string,
    lockOwner: string,
    attemptToken: string,
    finalStatus: 'completed' | 'cancelled' | 'dead',
    lastError: string | null = null
  ): Promise<boolean> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const res = await Models.DeliveryJob.updateOne(
        { id: jobId, status: 'processing', lockOwner, attemptToken },
        {
          $set: {
            status: finalStatus,
            completedAt: nowDate,
            leaseExpiresAt: null,
            lastError,
          },
        }
      );
      return (res.modifiedCount || 0) > 0;
    }
    return this.runSerialized(async () => {
      const target = this.snapshot.deliveryJobs.find(
        (j) =>
          j.id === jobId &&
          j.status === 'processing' &&
          j.lockOwner === lockOwner &&
          j.attemptToken === attemptToken
      );
      if (!target) return false;
      target.status = finalStatus;
      target.completedAt = nowIso;
      target.leaseExpiresAt = null;
      target.lastError = lastError;
      target.updatedAt = nowIso;
      return true;
    });
  }

  async rescheduleDeliveryJob(
    jobId: string,
    lockOwner: string,
    attemptToken: string,
    availableAt: Date,
    lastError: string | null = null
  ): Promise<boolean> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      const res = await Models.DeliveryJob.updateOne(
        { id: jobId, status: 'processing', lockOwner, attemptToken },
        {
          $set: {
            status: 'pending',
            availableAt,
            lockOwner: null,
            lockedAt: null,
            leaseExpiresAt: null,
            attemptToken: null,
            lastError,
          },
        }
      );
      return (res.modifiedCount || 0) > 0;
    }
    return this.runSerialized(async () => {
      const target = this.snapshot.deliveryJobs.find(
        (j) =>
          j.id === jobId &&
          j.status === 'processing' &&
          j.lockOwner === lockOwner &&
          j.attemptToken === attemptToken
      );
      if (!target) return false;
      target.status = 'pending';
      target.availableAt = availableAt.toISOString();
      target.lockOwner = null;
      target.lockedAt = null;
      target.leaseExpiresAt = null;
      target.attemptToken = null;
      target.lastError = lastError;
      target.updatedAt = nowIso;
      return true;
    });
  }

  async cancelDeliveryJobsForWorkspaces(workspaceIds: string[]): Promise<number> {
    if (workspaceIds.length === 0) return 0;
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const res = await Models.DeliveryJob.updateMany(
        { workspaceId: { $in: workspaceIds }, status: { $in: ['pending', 'processing'] } },
        {
          $set: {
            status: 'cancelled',
            completedAt: nowDate,
            leaseExpiresAt: null,
            lastError: 'Workspace deleted',
          },
        }
      );
      return res.modifiedCount || 0;
    }
    return this.runSerialized(async () => {
      const wsSet = new Set(workspaceIds);
      let count = 0;
      for (const job of this.snapshot.deliveryJobs) {
        if (wsSet.has(job.workspaceId) && (job.status === 'pending' || job.status === 'processing')) {
          job.status = 'cancelled';
          job.completedAt = nowIso;
          job.leaseExpiresAt = null;
          job.lastError = 'Workspace deleted';
          job.updatedAt = nowIso;
          count++;
        }
      }
      return count;
    });
  }

  async cancelDeliveryJobsForDelivery(deliveryId: string): Promise<number> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const res = await Models.DeliveryJob.updateMany(
        { deliveryId, status: { $in: ['pending', 'processing'] } },
        {
          $set: {
            status: 'cancelled',
            completedAt: nowDate,
            leaseExpiresAt: null,
            lastError: 'Delivery cancelled',
          },
        }
      );
      return res.modifiedCount || 0;
    }
    return this.runSerialized(async () => {
      let count = 0;
      for (const job of this.snapshot.deliveryJobs) {
        if (job.deliveryId === deliveryId && (job.status === 'pending' || job.status === 'processing')) {
          job.status = 'cancelled';
          job.completedAt = nowIso;
          job.leaseExpiresAt = null;
          job.lastError = 'Delivery cancelled';
          job.updatedAt = nowIso;
          count++;
        }
      }
      return count;
    });
  }

  async countActiveProcessingJobs(
    workspaceId: string,
    endpointId: string,
    excludeJobId?: string
  ): Promise<{ global: number; workspace: number; endpoint: number }> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const activeFilter: Record<string, unknown> = {
        status: 'processing',
        leaseExpiresAt: { $gte: nowDate },
        ...(excludeJobId ? { id: { $ne: excludeJobId } } : {}),
      };
      const [global, workspace, endpoint] = await Promise.all([
        Models.DeliveryJob.countDocuments(activeFilter),
        Models.DeliveryJob.countDocuments({ ...activeFilter, workspaceId }),
        Models.DeliveryJob.countDocuments({ ...activeFilter, endpointId }),
      ]);
      return { global, workspace, endpoint };
    }
    const active = this.snapshot.deliveryJobs.filter(
      (j) =>
        j.status === 'processing' &&
        Boolean(j.leaseExpiresAt && j.leaseExpiresAt >= nowIso) &&
        (!excludeJobId || j.id !== excludeJobId)
    );
    return {
      global: active.length,
      workspace: active.filter((j) => j.workspaceId === workspaceId).length,
      endpoint: active.filter((j) => j.endpointId === endpointId).length,
    };
  }

  async getDeliveryJobMetrics(): Promise<{
    pending: number;
    delayed: number;
    processing: number;
    completed: number;
    dead: number;
    expiredLeases: number;
  }> {
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    if (this.useMongo) {
      const [pending, delayed, processing, completed, dead, expiredLeases] = await Promise.all([
        Models.DeliveryJob.countDocuments({ status: 'pending', availableAt: { $lte: nowDate } }),
        Models.DeliveryJob.countDocuments({ status: 'pending', availableAt: { $gt: nowDate } }),
        Models.DeliveryJob.countDocuments({ status: 'processing' }),
        Models.DeliveryJob.countDocuments({ status: 'completed' }),
        Models.DeliveryJob.countDocuments({ status: 'dead' }),
        Models.DeliveryJob.countDocuments({ status: 'processing', leaseExpiresAt: { $lt: nowDate } }),
      ]);
      return { pending, delayed, processing, completed, dead, expiredLeases };
    }
    return {
      pending: this.snapshot.deliveryJobs.filter((j) => j.status === 'pending' && j.availableAt <= nowIso).length,
      delayed: this.snapshot.deliveryJobs.filter((j) => j.status === 'pending' && j.availableAt > nowIso).length,
      processing: this.snapshot.deliveryJobs.filter((j) => j.status === 'processing').length,
      completed: this.snapshot.deliveryJobs.filter((j) => j.status === 'completed').length,
      dead: this.snapshot.deliveryJobs.filter((j) => j.status === 'dead').length,
      expiredLeases: this.snapshot.deliveryJobs.filter(
        (j) => j.status === 'processing' && Boolean(j.leaseExpiresAt && j.leaseExpiresAt < nowIso)
      ).length,
    };
  }

  // ---------------- AUDIT LOGS ----------------

  async appendAuditLog(input: Omit<AuditLogDoc, 'id' | 'createdAt'>): Promise<AuditLogDoc> {
    const doc: AuditLogDoc = {
      ...input,
      id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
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
      const query: Record<string, unknown> = { workspaceId: params.workspaceId };
      if (params.action) query.action = params.action;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };
      const rows = await Models.AuditLog.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean();
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => stripMongoFields<AuditLogDoc>(r));
      return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
    }
    let list = this.snapshot.auditLogs.filter((l) => l.workspaceId === params.workspaceId);
    if (params.action) list = list.filter((l) => l.action === params.action);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) list = list.filter((l) => l.createdAt < params.cursor!);
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((l) => structuredClone(l));
    return { items, nextCursor: hasMore ? items[items.length - 1].createdAt : null };
  }

  // ---------------- ANALYTICS ----------------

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
      cancelledDeliveries: number;
      pendingDeliveries: number;
      successRatePercent: number;
      failureRatePercent: number;
      firstAttemptSuccessRatePercent: number;
      avgLatencyMs: number;
      p50LatencyMs: number;
      p95LatencyMs: number;
      p99LatencyMs: number;
      totalAttempts: number;
      retryCount: number;
    };
    series: Array<{
      bucket: string;
      events: number;
      succeeded: number;
      failed: number;
      retrying: number;
      avgLatencyMs: number;
    }>;
    endpointHealth: Array<{
      endpointId: string;
      url: string;
      status: string;
      circuitState: string;
      consecutiveFailures: number;
      total: number;
      succeeded: number;
      failed: number;
      dlqCount: number;
      successRatePercent: number;
      firstAttemptSuccessRatePercent: number;
      avgLatencyMs: number;
      p95LatencyMs: number;
      lastSuccessfulDeliveryAt: string | null;
      lastFailedDeliveryAt: string | null;
      recentHistory: Array<{
        deliveryId: string;
        status: string;
        httpStatus: number | null;
        timestamp: string;
      }>;
    }>;
  }> {
    const fromIso = params.fromIso || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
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
          (!params.eventType || e.type === params.eventType)
      );
      deliveries = this.snapshot.deliveries.filter(
        (d) =>
          d.workspaceId === params.workspaceId &&
          d.createdAt >= fromIso &&
          d.createdAt <= toIso &&
          (!params.endpointId || d.endpointId === params.endpointId) &&
          (!params.eventType || d.eventType === params.eventType)
      );
      attempts = this.snapshot.deliveryAttempts.filter(
        (a) =>
          a.workspaceId === params.workspaceId &&
          a.createdAt >= fromIso &&
          a.createdAt <= toIso &&
          (!params.endpointId || a.endpointId === params.endpointId)
      );
      endpoints = this.snapshot.endpoints.filter((ep) => ep.workspaceId === params.workspaceId);
    }

    if (params.eventType) {
      const deliveryIdSet = new Set(deliveries.map((d) => d.id));
      attempts = attempts.filter((a) => deliveryIdSet.has(a.deliveryId));
    }

    const calcPercentile = (sortedValues: number[], percentile: number): number => {
      if (sortedValues.length === 0) return 0;
      const idx = Math.min(
        sortedValues.length - 1,
        Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1)
      );
      return sortedValues[idx];
    };

    const totalEvents = events.length;
    const totalDeliveries = deliveries.length;
    const succeededDeliveries = deliveries.filter((d) => d.status === 'succeeded').length;
    const dlqDeliveries = deliveries.filter((d) => d.status === 'dlq').length;
    const cancelledDeliveries = deliveries.filter((d) => d.status === 'cancelled').length;
    const failedDeliveries = deliveries.filter((d) => d.status === 'failed' || d.status === 'dlq').length;
    const pendingDeliveries = deliveries.filter(
      (d) => d.status === 'queued' || d.status === 'processing' || d.status === 'retrying'
    ).length;

    const terminalCount = succeededDeliveries + failedDeliveries;
    const successRatePercent =
      terminalCount === 0 ? 100 : Number(((succeededDeliveries / terminalCount) * 100).toFixed(2));
    const failureRatePercent =
      terminalCount === 0 ? 0 : Number(((failedDeliveries / terminalCount) * 100).toFixed(2));

    const firstAttempts = attempts.filter((a) => a.attemptNumber === 1);
    const firstAttemptSucceeded = firstAttempts.filter((a) => a.success).length;
    const firstAttemptSuccessRatePercent =
      firstAttempts.length === 0
        ? 100
        : Number(((firstAttemptSucceeded / firstAttempts.length) * 100).toFixed(2));

    const durations = attempts.map((a) => a.durationMs).sort((a, b) => a - b);
    const avgLatencyMs =
      durations.length === 0
        ? 0
        : Math.round(durations.reduce((acc, v) => acc + v, 0) / durations.length);
    const p50LatencyMs = calcPercentile(durations, 50);
    const p95LatencyMs = calcPercentile(durations, 95);
    const p99LatencyMs = calcPercentile(durations, 99);
    const retryCount = attempts.filter((a) => a.attemptNumber > 1).length;

    const spanHours = Math.max(1, (Date.parse(toIso) - Date.parse(fromIso)) / 3600_000);
    const bucketKeyFor = (iso: string) => (spanHours > 72 ? iso.slice(0, 10) : iso.slice(0, 13) + ':00');

    const buckets = new Map<
      string,
      {
        bucket: string;
        events: number;
        succeeded: number;
        failed: number;
        retrying: number;
        latencySum: number;
        latencyCount: number;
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
          latencySum: 0,
          latencyCount: 0,
        });
      }
      return buckets.get(key)!;
    };

    for (const ev of events) {
      ensureBucket(bucketKeyFor(ev.createdAt)).events += 1;
    }
    for (const del of deliveries) {
      const b = ensureBucket(bucketKeyFor(del.createdAt));
      if (del.status === 'succeeded') b.succeeded += 1;
      else if (del.status === 'failed' || del.status === 'dlq') b.failed += 1;
      else if (del.status === 'retrying') b.retrying += 1;
    }
    for (const att of attempts) {
      const b = ensureBucket(bucketKeyFor(att.createdAt));
      b.latencySum += att.durationMs;
      b.latencyCount += 1;
    }

    const series = Array.from(buckets.values())
      .sort((a, b) => a.bucket.localeCompare(b.bucket))
      .map((b) => ({
        bucket: b.bucket,
        events: b.events,
        succeeded: b.succeeded,
        failed: b.failed,
        retrying: b.retrying,
        avgLatencyMs: b.latencyCount === 0 ? 0 : Math.round(b.latencySum / b.latencyCount),
      }));

    const endpointHealth = endpoints
      .filter((ep) => !params.endpointId || ep.id === params.endpointId)
      .map((ep) => {
        const epDeliveries = deliveries
          .filter((d) => d.endpointId === ep.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const epAttempts = attempts.filter((a) => a.endpointId === ep.id);
        const epFirstAttempts = epAttempts.filter((a) => a.attemptNumber === 1);
        const succ = epDeliveries.filter((d) => d.status === 'succeeded').length;
        const dlq = epDeliveries.filter((d) => d.status === 'dlq').length;
        const fail = epDeliveries.filter((d) => d.status === 'failed' || d.status === 'dlq').length;
        const term = succ + fail;
        const epDurations = epAttempts.map((a) => a.durationMs).sort((a, b) => a - b);
        const avg =
          epDurations.length === 0
            ? 0
            : Math.round(epDurations.reduce((acc, v) => acc + v, 0) / epDurations.length);
        const p95 = calcPercentile(epDurations, 95);
        const epFirstSuccRate =
          epFirstAttempts.length === 0
            ? 100
            : Number(
                (
                  (epFirstAttempts.filter((a) => a.success).length / epFirstAttempts.length) *
                  100
                ).toFixed(1)
              );

        return {
          endpointId: ep.id,
          url: ep.url,
          status: ep.status,
          circuitState: ep.circuitBreaker.state,
          consecutiveFailures: ep.circuitBreaker.consecutiveFailures,
          total: epDeliveries.length,
          succeeded: succ,
          failed: fail,
          dlqCount: dlq,
          successRatePercent: term === 0 ? 100 : Number(((succ / term) * 100).toFixed(1)),
          firstAttemptSuccessRatePercent: epFirstSuccRate,
          avgLatencyMs: avg,
          p95LatencyMs: p95,
          lastSuccessfulDeliveryAt: ep.lastSuccessfulDeliveryAt || null,
          lastFailedDeliveryAt: ep.lastFailedDeliveryAt || null,
          recentHistory: epDeliveries.slice(-12).map((d) => ({
            deliveryId: d.id,
            status: d.status,
            httpStatus: d.lastHttpStatus ?? null,
            timestamp: d.completedAt || d.lastAttemptAt || d.createdAt,
          })),
        };
      });

    return {
      overview: {
        totalEvents,
        totalDeliveries,
        succeededDeliveries,
        failedDeliveries,
        dlqDeliveries,
        cancelledDeliveries,
        pendingDeliveries,
        successRatePercent,
        failureRatePercent,
        firstAttemptSuccessRatePercent,
        avgLatencyMs,
        p50LatencyMs,
        p95LatencyMs,
        p99LatencyMs,
        totalAttempts: attempts.length,
        retryCount,
      },
      series,
      endpointHealth,
    };
  }

  async getChangeStreamResumeToken(streamKey: string): Promise<unknown | null> {
    if (this.useMongo) {
      const found = await Models.ChangeStreamCursor.findOne({ streamKey }).lean<{
        resumeToken?: unknown;
      } | null>();
      return found?.resumeToken ?? null;
    }
    const found = this.snapshot.changeStreamCursors.find((c) => c.streamKey === streamKey);
    return found ? structuredClone(found.resumeToken) : null;
  }

  async saveChangeStreamResumeToken(streamKey: string, resumeToken: unknown): Promise<void> {
    const nowIso = new Date().toISOString();
    if (this.useMongo) {
      await Models.ChangeStreamCursor.updateOne(
        { streamKey },
        { $set: { resumeToken, updatedAtIso: nowIso } },
        { upsert: true }
      );
      return;
    }
    await this.runSerialized(async () => {
      const existing = this.snapshot.changeStreamCursors.find((c) => c.streamKey === streamKey);
      if (existing) {
        existing.resumeToken = resumeToken;
        existing.updatedAtIso = nowIso;
      } else {
        this.snapshot.changeStreamCursors.push({ streamKey, resumeToken, updatedAtIso: nowIso });
      }
    });
  }

  async clearChangeStreamResumeToken(streamKey: string): Promise<void> {
    if (this.useMongo) {
      await Models.ChangeStreamCursor.deleteOne({ streamKey });
      return;
    }
    await this.runSerialized(async () => {
      this.snapshot.changeStreamCursors = this.snapshot.changeStreamCursors.filter(
        (c) => c.streamKey !== streamKey
      );
    });
  }

  async getWorkspaceUsageThisMonth(workspaceId: string): Promise<{
    endpoints: number;
    members: number;
    eventsThisMonth: number;
    deliveriesThisMonth: number;
    activeProcessing: number;
  }> {
    const nowDate = new Date();
    const monthStart = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1));
    const startIso = monthStart.toISOString();
    const monthKey = startIso.slice(0, 7);
    const counterKey = `${workspaceId}:${monthKey}`;

    if (this.useMongo) {
      const [endpoints, members, eventsThisMonth, deliveriesThisMonth, activeProcessing, counter] =
        await Promise.all([
          Models.Endpoint.countDocuments({ workspaceId }),
          Models.WorkspaceMembership.countDocuments({ workspaceId }),
          Models.Event.countDocuments({ workspaceId, createdAt: { $gte: monthStart } }),
          Models.Delivery.countDocuments({ workspaceId, createdAt: { $gte: monthStart } }),
          Models.Delivery.countDocuments({ workspaceId, status: 'processing' }),
          Models.WorkspaceUsageCounter.findOne({ key: counterKey }).lean<{
            eventsCount?: number;
            deliveriesCount?: number;
          } | null>(),
        ]);
      return {
        endpoints,
        members,
        eventsThisMonth: Math.max(eventsThisMonth, counter?.eventsCount ?? 0),
        deliveriesThisMonth: Math.max(deliveriesThisMonth, counter?.deliveriesCount ?? 0),
        activeProcessing,
      };
    }

    const counter = this.snapshot.workspaceUsageCounters.find((c) => c.key === counterKey);
    return {
      endpoints: this.snapshot.endpoints.filter((e) => e.workspaceId === workspaceId).length,
      members: this.snapshot.memberships.filter((m) => m.workspaceId === workspaceId).length,
      eventsThisMonth: Math.max(
        this.snapshot.events.filter(
          (e) => e.workspaceId === workspaceId && e.createdAt >= startIso
        ).length,
        counter?.eventsCount ?? 0
      ),
      deliveriesThisMonth: Math.max(
        this.snapshot.deliveries.filter(
          (d) => d.workspaceId === workspaceId && d.createdAt >= startIso
        ).length,
        counter?.deliveriesCount ?? 0
      ),
      activeProcessing: this.snapshot.deliveries.filter(
        (d) => d.workspaceId === workspaceId && d.status === 'processing'
      ).length,
    };
  }

  // ---------------- TEST RECEIVER ----------------

  async upsertTestReceiverConfig(cfg: TestReceiverConfigDoc): Promise<TestReceiverConfigDoc> {
    if (this.useMongo) {
      await Models.TestReceiverConfig.findOneAndUpdate(
        { token: cfg.token },
        { $set: cfg },
        { upsert: true, new: true }
      );
      return cfg;
    }
    return this.runSerialized(async () => {
      const existing = this.snapshot.testReceiverConfigs.find((c) => c.token === cfg.token);
      if (existing) Object.assign(existing, cfg);
      else this.snapshot.testReceiverConfigs.push(cfg);
      return structuredClone(cfg);
    });
  }

  async getTestReceiverConfig(token: string): Promise<TestReceiverConfigDoc | null> {
    if (this.useMongo) {
      const found = await Models.TestReceiverConfig.findOne({ token }).lean();
      return found ? stripMongoFields<TestReceiverConfigDoc>(found) : null;
    }
    const found = this.snapshot.testReceiverConfigs.find((c) => c.token === token);
    return found ? structuredClone(found) : null;
  }

  async addTestReceiverCapture(
    capture: Omit<TestReceiverCaptureDoc, 'id'>
  ): Promise<TestReceiverCaptureDoc> {
    const doc: TestReceiverCaptureDoc = {
      ...capture,
      id: `cap_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    };
    if (this.useMongo) {
      await Models.TestReceiverCapture.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.testReceiverCaptures.unshift(doc);
      if (this.snapshot.testReceiverCaptures.length > 200) {
        this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.slice(0, 200);
      }
      return structuredClone(doc);
    });
  }

  async listTestReceiverCaptures(workspaceId: string, token?: string): Promise<TestReceiverCaptureDoc[]> {
    if (this.useMongo) {
      const query: Record<string, unknown> = { workspaceId };
      if (token) query.token = token;
      const rows = await Models.TestReceiverCapture.find(query).sort({ receivedAt: -1 }).limit(50).lean();
      return rows.map((r) => stripMongoFields<TestReceiverCaptureDoc>(r));
    }
    return this.snapshot.testReceiverCaptures
      .filter((c) => c.workspaceId === workspaceId && (!token || c.token === token))
      .slice(0, 50)
      .map((c) => structuredClone(c));
  }

  // ---------------- ALERTS & NOTIFICATIONS ----------------

  private buildDefaultAlertRules(
    workspaceId: string,
    createdByUserId: string,
    now = new Date().toISOString()
  ): AlertRuleDoc[] {
    return [
      {
        id: `alr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId,
        name: 'Retry Exhaustion (Moved to DLQ)',
        ruleType: 'retry_exhausted',
        enabled: true,
        endpointId: null,
        consecutiveFailuresThreshold: 1,
        failureRateThresholdPercent: null,
        windowMinutes: 15,
        cooldownMinutes: 0,
        channels: { inApp: true, email: true },
        lastTriggeredAt: null,
        createdByUserId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `alr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId,
        name: 'Delivery Failure Alert',
        ruleType: 'delivery_failed',
        enabled: true,
        endpointId: null,
        consecutiveFailuresThreshold: 1,
        failureRateThresholdPercent: null,
        windowMinutes: 15,
        cooldownMinutes: 5,
        channels: { inApp: true, email: true },
        lastTriggeredAt: null,
        createdByUserId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `alr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId,
        name: 'Endpoint Degraded / Failing',
        ruleType: 'endpoint_failing',
        enabled: true,
        endpointId: null,
        consecutiveFailuresThreshold: 3,
        failureRateThresholdPercent: null,
        windowMinutes: 15,
        cooldownMinutes: 15,
        channels: { inApp: true, email: true },
        lastTriggeredAt: null,
        createdByUserId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `alr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId,
        name: 'Endpoint Recovered',
        ruleType: 'endpoint_recovered',
        enabled: true,
        endpointId: null,
        consecutiveFailuresThreshold: 1,
        failureRateThresholdPercent: null,
        windowMinutes: 15,
        cooldownMinutes: 5,
        channels: { inApp: true, email: true },
        lastTriggeredAt: null,
        createdByUserId,
        createdAt: now,
        updatedAt: now,
      },
    ];
  }

  async seedDefaultAlertRules(workspaceId: string, createdByUserId: string): Promise<AlertRuleDoc[]> {
    const now = new Date().toISOString();
    const rules = this.buildDefaultAlertRules(workspaceId, createdByUserId, now);
    if (this.useMongo) {
      const count = await Models.AlertRule.countDocuments({ workspaceId });
      if (count > 0) {
        const existing = await Models.AlertRule.find({ workspaceId }).sort({ createdAt: 1 }).lean();
        return existing.map((r) => stripMongoFields<AlertRuleDoc>(r));
      }
      await Models.AlertRule.insertMany(rules);
      return rules;
    }
    return this.runSerialized(async () => {
      const existing = this.snapshot.alertRules.filter((r) => r.workspaceId === workspaceId);
      if (existing.length > 0) return structuredClone(existing);
      this.snapshot.alertRules.push(...rules);
      return structuredClone(rules);
    });
  }

  async listAlertRules(workspaceId: string): Promise<AlertRuleDoc[]> {
    if (this.useMongo) {
      const rows = await Models.AlertRule.find({ workspaceId }).sort({ createdAt: 1 }).lean();
      return rows.map((r) => stripMongoFields<AlertRuleDoc>(r));
    }
    return this.snapshot.alertRules
      .filter((r) => r.workspaceId === workspaceId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => structuredClone(r));
  }

  async findAlertRuleById(workspaceId: string, ruleId: string): Promise<AlertRuleDoc | null> {
    if (this.useMongo) {
      const found = await Models.AlertRule.findOne({ id: ruleId, workspaceId }).lean();
      return found ? stripMongoFields<AlertRuleDoc>(found) : null;
    }
    const found = this.snapshot.alertRules.find((r) => r.id === ruleId && r.workspaceId === workspaceId);
    return found ? structuredClone(found) : null;
  }

  async createAlertRule(
    input: Omit<AlertRuleDoc, 'id' | 'createdAt' | 'updatedAt' | 'lastTriggeredAt'>
  ): Promise<AlertRuleDoc> {
    const now = new Date().toISOString();
    const doc: AlertRuleDoc = {
      ...input,
      id: `alr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      lastTriggeredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    if (this.useMongo) {
      await Models.AlertRule.create(doc);
      return doc;
    }
    return this.runSerialized(async () => {
      this.snapshot.alertRules.push(doc);
      return structuredClone(doc);
    });
  }

  async updateAlertRule(
    workspaceId: string,
    ruleId: string,
    patch: Partial<
      Pick<
        AlertRuleDoc,
        | 'name'
        | 'enabled'
        | 'endpointId'
        | 'consecutiveFailuresThreshold'
        | 'failureRateThresholdPercent'
        | 'windowMinutes'
        | 'cooldownMinutes'
        | 'channels'
        | 'lastTriggeredAt'
      >
    >
  ): Promise<AlertRuleDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.AlertRule.findOneAndUpdate(
        { id: ruleId, workspaceId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<AlertRuleDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const rule = this.snapshot.alertRules.find((r) => r.id === ruleId && r.workspaceId === workspaceId);
      if (!rule) return null;
      Object.assign(rule, patch, { updatedAt: now });
      return structuredClone(rule);
    });
  }

  async deleteAlertRule(workspaceId: string, ruleId: string): Promise<boolean> {
    if (this.useMongo) {
      const res = await Models.AlertRule.deleteOne({ id: ruleId, workspaceId });
      return (res.deletedCount || 0) > 0;
    }
    return this.runSerialized(async () => {
      const before = this.snapshot.alertRules.length;
      this.snapshot.alertRules = this.snapshot.alertRules.filter(
        (r) => !(r.id === ruleId && r.workspaceId === workspaceId)
      );
      return this.snapshot.alertRules.length < before;
    });
  }

  async tryAcquireAlertDedupe(params: {
    workspaceId: string;
    dedupeKey: string;
    category: AlertRuleType;
    ttlMinutes: number;
  }): Promise<boolean> {
    const now = new Date();
    const nowIso = now.toISOString();
    const ttlMs = Math.max(1, params.ttlMinutes) * 60_000;
    const expiresAtDate = new Date(now.getTime() + ttlMs);
    const expiresAt = expiresAtDate.toISOString();

    if (this.useMongo) {
      await Models.AlertDedupe.deleteMany({
        workspaceId: params.workspaceId,
        dedupeKey: params.dedupeKey,
        expiresAt: { $lte: nowIso },
      });
      try {
        await Models.AlertDedupe.create({
          id: `ded_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          workspaceId: params.workspaceId,
          dedupeKey: params.dedupeKey,
          category: params.category,
          expiresAt,
          expiresAtDate,
        });
        return true;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          return false;
        }
        throw err;
      }
    }

    return this.runSerialized(async () => {
      this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter((d) => d.expiresAt > nowIso);
      const exists = this.snapshot.alertDedupes.some(
        (d) => d.workspaceId === params.workspaceId && d.dedupeKey === params.dedupeKey
      );
      if (exists) return false;
      this.snapshot.alertDedupes.push({
        id: `ded_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: params.workspaceId,
        dedupeKey: params.dedupeKey,
        category: params.category,
        expiresAt,
        createdAt: nowIso,
      });
      return true;
    });
  }

  async countRecentEndpointDeliveryOutcomes(
    workspaceId: string,
    endpointId: string,
    sinceIso: string
  ): Promise<{ total: number; failed: number; succeeded: number }> {
    if (this.useMongo) {
      const rows = await Models.DeliveryAttempt.find({
        workspaceId,
        endpointId,
        createdAt: { $gte: new Date(sinceIso) },
      })
        .select({ success: 1 })
        .lean();
      const succeeded = rows.filter((r) => Boolean(r.success)).length;
      return { total: rows.length, failed: rows.length - succeeded, succeeded };
    }
    const rows = this.snapshot.deliveryAttempts.filter(
      (a) => a.workspaceId === workspaceId && a.endpointId === endpointId && a.createdAt >= sinceIso
    );
    const succeeded = rows.filter((r) => r.success).length;
    return { total: rows.length, failed: rows.length - succeeded, succeeded };
  }

  async createNotifications(
    inputs: Array<Omit<NotificationDoc, 'id' | 'createdAt'>>
  ): Promise<NotificationDoc[]> {
    if (inputs.length === 0) return [];
    const now = new Date().toISOString();
    const docs: NotificationDoc[] = inputs.map((item) => ({
      ...item,
      id: `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      createdAt: now,
    }));
    if (this.useMongo) {
      await Models.Notification.insertMany(docs);
      return docs;
    }
    return this.runSerialized(async () => {
      this.snapshot.notifications.unshift(...docs);
      if (this.snapshot.notifications.length > 5000) {
        this.snapshot.notifications = this.snapshot.notifications.slice(0, 5000);
      }
      return structuredClone(docs);
    });
  }

  async listNotifications(params: {
    workspaceId: string;
    userId: string;
    unreadOnly?: boolean;
    category?: string;
    severity?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: NotificationDoc[]; nextCursor: string | null; unreadCount: number }> {
    const limit = Math.min(Math.max(params.limit || 30, 1), 100);
    if (this.useMongo) {
      const baseFilter: Record<string, unknown> = {
        workspaceId: params.workspaceId,
        userId: params.userId,
      };
      const query: Record<string, unknown> = { ...baseFilter };
      if (params.unreadOnly) query.readAt = null;
      if (params.category) query.category = params.category;
      if (params.severity) query.severity = params.severity;
      if (params.cursor) query.createdAt = { $lt: new Date(params.cursor) };

      const [rows, unreadCount] = await Promise.all([
        Models.Notification.find(query).sort({ createdAt: -1 }).limit(limit + 1).lean(),
        Models.Notification.countDocuments({ ...baseFilter, readAt: null }),
      ]);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => stripMongoFields<NotificationDoc>(r));
      return {
        items,
        nextCursor: hasMore ? items[items.length - 1].createdAt : null,
        unreadCount,
      };
    }

    const userAll = this.snapshot.notifications.filter(
      (n) => n.workspaceId === params.workspaceId && n.userId === params.userId
    );
    const unreadCount = userAll.filter((n) => !n.readAt).length;
    let list = userAll;
    if (params.unreadOnly) list = list.filter((n) => !n.readAt);
    if (params.category) list = list.filter((n) => n.category === params.category);
    if (params.severity) list = list.filter((n) => n.severity === params.severity);
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (params.cursor) list = list.filter((n) => n.createdAt < params.cursor!);
    const hasMore = list.length > limit;
    const items = list.slice(0, limit).map((n) => structuredClone(n));
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].createdAt : null,
      unreadCount,
    };
  }

  async countUnreadNotifications(workspaceId: string, userId: string): Promise<number> {
    if (this.useMongo) {
      return Models.Notification.countDocuments({ workspaceId, userId, readAt: null });
    }
    return this.snapshot.notifications.filter(
      (n) => n.workspaceId === workspaceId && n.userId === userId && !n.readAt
    ).length;
  }

  async markNotificationRead(
    workspaceId: string,
    userId: string,
    notificationId: string
  ): Promise<NotificationDoc | null> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const updated = await Models.Notification.findOneAndUpdate(
        { id: notificationId, workspaceId, userId },
        { $set: { readAt: now } },
        { new: true }
      ).lean();
      return updated ? stripMongoFields<NotificationDoc>(updated) : null;
    }
    return this.runSerialized(async () => {
      const item = this.snapshot.notifications.find(
        (n) => n.id === notificationId && n.workspaceId === workspaceId && n.userId === userId
      );
      if (!item) return null;
      if (!item.readAt) item.readAt = now;
      return structuredClone(item);
    });
  }

  async markAllNotificationsRead(workspaceId: string, userId: string): Promise<number> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const res = await Models.Notification.updateMany(
        { workspaceId, userId, readAt: null },
        { $set: { readAt: now } }
      );
      return res.modifiedCount || 0;
    }
    return this.runSerialized(async () => {
      let count = 0;
      for (const n of this.snapshot.notifications) {
        if (n.workspaceId === workspaceId && n.userId === userId && !n.readAt) {
          n.readAt = now;
          count++;
        }
      }
      return count;
    });
  }

  async getNotificationPreferences(
    workspaceId: string,
    userId: string
  ): Promise<NotificationPreferenceDoc> {
    const now = new Date().toISOString();
    const defaultDoc = (): NotificationPreferenceDoc => ({
      id: `npref_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      workspaceId,
      userId,
      inAppEnabled: true,
      emailEnabled: true,
      notifyOnDeliveryFailed: true,
      notifyOnRetryExhausted: true,
      notifyOnEndpointFailing: true,
      notifyOnEndpointRecovered: true,
      createdAt: now,
      updatedAt: now,
    });

    if (this.useMongo) {
      const existing = await Models.NotificationPreference.findOne({ workspaceId, userId }).lean();
      return existing ? stripMongoFields<NotificationPreferenceDoc>(existing) : defaultDoc();
    }
    const existing = this.snapshot.notificationPreferences.find(
      (p) => p.workspaceId === workspaceId && p.userId === userId
    );
    return existing ? structuredClone(existing) : defaultDoc();
  }

  async upsertNotificationPreferences(
    workspaceId: string,
    userId: string,
    patch: Partial<
      Pick<
        NotificationPreferenceDoc,
        | 'inAppEnabled'
        | 'emailEnabled'
        | 'notifyOnDeliveryFailed'
        | 'notifyOnRetryExhausted'
        | 'notifyOnEndpointFailing'
        | 'notifyOnEndpointRecovered'
      >
    >
  ): Promise<NotificationPreferenceDoc> {
    const now = new Date().toISOString();
    if (this.useMongo) {
      const existing = await Models.NotificationPreference.findOne({ workspaceId, userId }).lean();
      if (!existing) {
        const doc: NotificationPreferenceDoc = {
          id: `npref_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          workspaceId,
          userId,
          inAppEnabled: patch.inAppEnabled ?? true,
          emailEnabled: patch.emailEnabled ?? true,
          notifyOnDeliveryFailed: patch.notifyOnDeliveryFailed ?? true,
          notifyOnRetryExhausted: patch.notifyOnRetryExhausted ?? true,
          notifyOnEndpointFailing: patch.notifyOnEndpointFailing ?? true,
          notifyOnEndpointRecovered: patch.notifyOnEndpointRecovered ?? true,
          createdAt: now,
          updatedAt: now,
        };
        await Models.NotificationPreference.create(doc);
        return doc;
      }
      const updated = await Models.NotificationPreference.findOneAndUpdate(
        { workspaceId, userId },
        { $set: { ...patch, updatedAt: now } },
        { new: true }
      ).lean();
      return stripMongoFields<NotificationPreferenceDoc>(updated!);
    }

    return this.runSerialized(async () => {
      const existing = this.snapshot.notificationPreferences.find(
        (p) => p.workspaceId === workspaceId && p.userId === userId
      );
      if (existing) {
        Object.assign(existing, patch, { updatedAt: now });
        return structuredClone(existing);
      }
      const doc: NotificationPreferenceDoc = {
        id: `npref_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
        workspaceId,
        userId,
        inAppEnabled: patch.inAppEnabled ?? true,
        emailEnabled: patch.emailEnabled ?? true,
        notifyOnDeliveryFailed: patch.notifyOnDeliveryFailed ?? true,
        notifyOnRetryExhausted: patch.notifyOnRetryExhausted ?? true,
        notifyOnEndpointFailing: patch.notifyOnEndpointFailing ?? true,
        notifyOnEndpointRecovered: patch.notifyOnEndpointRecovered ?? true,
        createdAt: now,
        updatedAt: now,
      };
      this.snapshot.notificationPreferences.push(doc);
      return structuredClone(doc);
    });
  }

  // ---------------- PERMANENT ACCOUNT DELETION ----------------

  async markUserDeletingImmediate(userId: string): Promise<void> {
    this.revokedUserIds.add(userId);
    const now = new Date().toISOString();
    if (this.useMongo) {
      await Promise.all([
        Models.User.updateOne(
          { id: userId },
          { $set: { deletionStatus: 'deleting', deletionStartedAt: now, updatedAt: now } }
        ),
        Models.RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now } }),
      ]);
      return;
    }
    await this.runSerialized(async () => {
      const user = this.snapshot.users.find((u) => u.id === userId);
      if (user) {
        user.deletionStatus = 'deleting';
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
      const rows = await Models.User.find({ deletionStatus: 'deleting' }).lean();
      return rows.map((r) => stripMongoFields<UserDoc>(r));
    }
    return this.snapshot.users
      .filter((u) => u.deletionStatus === 'deleting')
      .map((u) => structuredClone(u));
  }

  async listActiveDeliveryIdsForWorkspaces(workspaceIds: string[]): Promise<string[]> {
    if (workspaceIds.length === 0) return [];
    const activeStatuses = ['queued', 'processing', 'retrying'];
    if (this.useMongo) {
      const rows = await Models.Delivery.find(
        { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
        { id: 1 }
      ).lean();
      return rows.map((r) => String(r.id));
    }
    const wsSet = new Set(workspaceIds);
    return this.snapshot.deliveries
      .filter((d) => wsSet.has(d.workspaceId) && activeStatuses.includes(d.status))
      .map((d) => d.id);
  }

  async cancelDeliveriesForWorkspaces(workspaceIds: string[]): Promise<number> {
    if (workspaceIds.length === 0) return 0;
    const now = new Date().toISOString();
    const activeStatuses = ['queued', 'processing', 'retrying'];
    if (this.useMongo) {
      const res = await Models.Delivery.updateMany(
        { workspaceId: { $in: workspaceIds }, status: { $in: activeStatuses } },
        {
          $set: {
            status: 'cancelled',
            completedAt: now,
            nextAttemptAt: null,
            lastError: 'Workspace deleted',
            updatedAt: now,
          },
        }
      );
      return res.modifiedCount || 0;
    }
    return this.runSerialized(async () => {
      const wsSet = new Set(workspaceIds);
      let count = 0;
      for (const del of this.snapshot.deliveries) {
        if (wsSet.has(del.workspaceId) && activeStatuses.includes(del.status)) {
          del.status = 'cancelled';
          del.completedAt = now;
          del.nextAttemptAt = null;
          del.lastError = 'Workspace deleted';
          del.updatedAt = now;
          count++;
        }
      }
      return count;
    });
  }

  async getAccountDeletionPreflight(userId: string): Promise<AccountDeletionPreflight> {
    const user = await this.findUserById(userId);
    let memberships: WorkspaceMembershipDoc[] = [];
    let ownedWorkspaces: WorkspaceDoc[] = [];

    if (this.useMongo) {
      const [memRows, ownedRows] = await Promise.all([
        Models.WorkspaceMembership.find({ userId }).lean(),
        Models.Workspace.find({ ownerId: userId }).lean(),
      ]);
      memberships = memRows.map((m) => stripMongoFields<WorkspaceMembershipDoc>(m));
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
    const affectedSharedWorkspaceApiKeys: AffectedSharedWorkspaceApiKeySummary[] = [];

    for (const wsId of wsIdSet) {
      const ws = await this.getWorkspaceById(wsId);
      if (!ws) continue;
      const members = await this.listWorkspaceMembers(wsId);
      const userMem = memberships.find((m) => m.workspaceId === wsId);
      const isOwner = ws.ownerId === userId || userMem?.role === 'Owner';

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

        const wsKeys = await this.listApiKeys(ws.id);
        const createdByDeletingUser = wsKeys.filter((k) => k.createdByUserId === userId);
        if (createdByDeletingUser.length > 0) {
          const ownerMember = members.find((m) => m.user.id === ws.ownerId);
          const ownerUser = ownerMember?.user || (await this.findUserById(ws.ownerId));
          affectedSharedWorkspaceApiKeys.push({
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspaceSlug: ws.slug,
            newOwnerUserId: ws.ownerId,
            newOwnerName: ownerUser?.name || 'Workspace Owner',
            apiKeys: createdByDeletingUser.map((k) => ({
              id: k.id,
              name: k.name,
              keyPrefix: k.keyPrefix,
              revokedAt: k.revokedAt || null,
            })),
          });
        }
      }
    }

    const hasPassword = Boolean(user && user.passwordHash && !user.passwordHash.startsWith('!'));
    const oauthProviders = (user?.oauthProviders || []).map((p) => p.provider);
    const canUseEmailOtp = Boolean(user?.email && user.emailVerified);

    return {
      canDelete: blockingOwnedSharedWorkspaces.length === 0,
      blockingOwnedSharedWorkspaces,
      soloWorkspacesToDelete,
      sharedMemberWorkspacesToLeave,
      affectedSharedWorkspaceApiKeys,
      authMethods: {
        hasPassword,
        oauthProviders,
        canUseEmailOtp,
      },
    };
  }

  private sanitizeAuditMetadataForDeletedUser(
    metadata: Record<string, unknown>,
    userId: string,
    userEmail: string
  ): Record<string, unknown> {
    const cleaned: Record<string, unknown> = {};
    const lowerEmail = userEmail.toLowerCase();
    for (const [k, v] of Object.entries(metadata || {})) {
      const keyLower = k.toLowerCase();
      if (keyLower.includes('email') || keyLower === 'name' || keyLower === 'username') {
        continue;
      }
      if (typeof v === 'string' && (v.toLowerCase() === lowerEmail || v === userId)) {
        cleaned[k] = '[deleted]';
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
    const { userId, soloWorkspaceIds, sharedMemberWorkspaceIds, hooks } = params;
    const normEmail = params.userEmail.toLowerCase().trim();
    const soloWsSet = new Set(soloWorkspaceIds);
    const sharedWsSet = new Set(sharedMemberWorkspaceIds);
    const now = new Date().toISOString();

    this.revokedUserIds.add(userId);

    if (this.useMongo) {
      const runMongoSteps = async (session: mongoose.ClientSession | null) => {
        const opt = session ? { session } : undefined;

        if (hooks?.onBeforeStep) await hooks.onBeforeStep('revoke_auth_and_tokens');
        await Models.User.updateOne(
          { id: userId },
          { $set: { deletionStatus: 'deleting', deletionStartedAt: now, updatedAt: now } },
          opt
        );
        await Promise.all([
          Models.RefreshToken.deleteMany({ userId }, opt),
          Models.EmailVerificationToken.deleteMany({ userId }, opt),
          Models.PasswordResetToken.deleteMany({ userId }, opt),
          Models.PendingRegistration.deleteMany({ email: normEmail }, opt),
          Models.AccountDeletionChallenge.deleteMany({ userId }, opt),
        ]);

        if (hooks?.onBeforeStep) await hooks.onBeforeStep('purge_solo_workspace_delivery_pipeline');
        if (soloWorkspaceIds.length > 0) {
          await Promise.all([
            Models.OutboxRecord.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.DeliveryJob.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.DeliveryAttempt.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.Delivery.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.Event.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.Endpoint.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.TestReceiverCapture.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.TestReceiverConfig.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.AlertRule.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
            Models.AlertDedupe.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt),
          ]);
        }

        if (hooks?.onBeforeStep) await hooks.onBeforeStep('purge_keys_invitations_memberships');
        const sharedKeysQuery = Models.ApiKey.find(
          soloWorkspaceIds.length > 0
            ? { createdByUserId: userId, workspaceId: { $nin: soloWorkspaceIds } }
            : { createdByUserId: userId }
        );
        if (session) sharedKeysQuery.session(session);
        const sharedKeysToTransfer = await sharedKeysQuery.lean<ApiKeyDoc[]>();

        const sharedInvitesQuery = Models.WorkspaceInvitation.find(
          soloWorkspaceIds.length > 0
            ? { invitedByUserId: userId, email: { $ne: normEmail }, workspaceId: { $nin: soloWorkspaceIds } }
            : { invitedByUserId: userId, email: { $ne: normEmail } }
        );
        if (session) sharedInvitesQuery.session(session);
        const sharedInvitesToTransfer = await sharedInvitesQuery.lean<WorkspaceInvitationDoc[]>();

        const transferWorkspaceIds = Array.from(
          new Set([
            ...sharedKeysToTransfer.map((k) => k.workspaceId),
            ...sharedInvitesToTransfer.map((i) => i.workspaceId),
          ])
        );
        const workspaceOwnerMap = new Map<string, string>();
        if (transferWorkspaceIds.length > 0) {
          const wsQuery = Models.Workspace.find({ id: { $in: transferWorkspaceIds } });
          if (session) wsQuery.session(session);
          const wsRows = await wsQuery.lean<WorkspaceDoc[]>();
          for (const wsRow of wsRows) {
            if (wsRow.ownerId && wsRow.ownerId !== userId) {
              workspaceOwnerMap.set(wsRow.id, wsRow.ownerId);
            }
          }
        }

        for (const sharedKey of sharedKeysToTransfer) {
          const targetOwnerId = workspaceOwnerMap.get(sharedKey.workspaceId);
          if (!targetOwnerId) continue;
          await Models.ApiKey.updateOne(
            { id: sharedKey.id },
            { $set: { createdByUserId: targetOwnerId } },
            opt
          );
          const transferAuditLog: AuditLogDoc = {
            id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            workspaceId: sharedKey.workspaceId,
            actorId: 'system',
            actorType: 'system',
            actorLabel: 'System',
            action: 'api_key.ownership_transferred_on_account_deletion',
            resourceType: 'api_key',
            resourceId: sharedKey.id,
            correlationId: `del_${crypto.randomUUID().slice(0, 8)}`,
            metadata: {
              keyPrefix: sharedKey.keyPrefix,
              newOwnerUserId: targetOwnerId,
              reason: 'creator_account_deleted',
            },
            createdAt: now,
          };
          if (session) {
            await Models.AuditLog.create([transferAuditLog], { session });
          } else {
            await Models.AuditLog.create(transferAuditLog);
          }
        }

        for (const sharedInvite of sharedInvitesToTransfer) {
          const targetOwnerId = workspaceOwnerMap.get(sharedInvite.workspaceId);
          if (!targetOwnerId) continue;
          await Models.WorkspaceInvitation.updateOne(
            { id: sharedInvite.id },
            { $set: { invitedByUserId: targetOwnerId } },
            opt
          );
        }

        await Promise.all([
          ...(soloWorkspaceIds.length > 0
            ? [Models.ApiKey.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt)]
            : []),
          Models.WorkspaceInvitation.deleteMany(
            soloWorkspaceIds.length > 0
              ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { email: normEmail }] }
              : { email: normEmail },
            opt
          ),
          Models.WorkspaceMembership.deleteMany(
            soloWorkspaceIds.length > 0
              ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
              : { userId },
            opt
          ),
          Models.Notification.deleteMany(
            soloWorkspaceIds.length > 0
              ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
              : { userId },
            opt
          ),
          Models.NotificationPreference.deleteMany(
            soloWorkspaceIds.length > 0
              ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
              : { userId },
            opt
          ),
        ]);

        if (hooks?.onBeforeStep) await hooks.onBeforeStep('sanitize_and_purge_audit_logs');
        if (soloWorkspaceIds.length > 0) {
          await Models.AuditLog.deleteMany({ workspaceId: { $in: soloWorkspaceIds } }, opt);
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
              normEmail
            );
            await Models.AuditLog.updateOne(
              { id: logRow.id },
              {
                $set: {
                  actorId: 'deleted_user',
                  actorLabel: '[deleted user]',
                  metadata: sanitizedMeta,
                },
              },
              opt
            );
          }
        }

        if (hooks?.onBeforeStep) await hooks.onBeforeStep('delete_solo_workspaces_and_user');
        if (soloWorkspaceIds.length > 0) {
          await Models.Workspace.deleteMany({ id: { $in: soloWorkspaceIds } }, opt);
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
        user.deletionStatus = 'deleting';
        user.deletionStartedAt = now;
        user.updatedAt = now;
      }
      this.snapshot.refreshTokens = this.snapshot.refreshTokens.filter((t) => t.userId !== userId);
      this.snapshot.emailVerificationTokens = this.snapshot.emailVerificationTokens.filter(
        (t) => t.userId !== userId
      );
      this.snapshot.passwordResetTokens = this.snapshot.passwordResetTokens.filter(
        (t) => t.userId !== userId
      );
      this.snapshot.pendingRegistrations = this.snapshot.pendingRegistrations.filter(
        (p) => p.email !== normEmail
      );
      this.snapshot.accountDeletionChallenges = this.snapshot.accountDeletionChallenges.filter(
        (c) => c.userId !== userId
      );
    };

    const executeLocalStep2 = () => {
      if (soloWsSet.size === 0) return;
      this.snapshot.outboxRecords = this.snapshot.outboxRecords.filter((o) => !soloWsSet.has(o.workspaceId));
      this.snapshot.deliveryJobs = this.snapshot.deliveryJobs.filter((j) => !soloWsSet.has(j.workspaceId));
      this.snapshot.deliveryAttempts = this.snapshot.deliveryAttempts.filter(
        (a) => !soloWsSet.has(a.workspaceId)
      );
      this.snapshot.deliveries = this.snapshot.deliveries.filter((d) => !soloWsSet.has(d.workspaceId));
      this.snapshot.events = this.snapshot.events.filter((e) => !soloWsSet.has(e.workspaceId));
      this.snapshot.endpoints = this.snapshot.endpoints.filter((e) => !soloWsSet.has(e.workspaceId));
      this.snapshot.testReceiverCaptures = this.snapshot.testReceiverCaptures.filter(
        (c) => !soloWsSet.has(c.workspaceId)
      );
      this.snapshot.testReceiverConfigs = this.snapshot.testReceiverConfigs.filter(
        (c) => !soloWsSet.has(c.workspaceId)
      );
      this.snapshot.alertRules = this.snapshot.alertRules.filter(
        (r) => !soloWsSet.has(r.workspaceId)
      );
      this.snapshot.alertDedupes = this.snapshot.alertDedupes.filter(
        (d) => !soloWsSet.has(d.workspaceId)
      );
    };

    const executeLocalStep3 = () => {
      this.snapshot.apiKeys = this.snapshot.apiKeys.filter((k) => !soloWsSet.has(k.workspaceId));
      for (const sharedKey of this.snapshot.apiKeys) {
        if (sharedKey.createdByUserId === userId) {
          const ws = this.snapshot.workspaces.find((w) => w.id === sharedKey.workspaceId);
          if (ws && ws.ownerId && ws.ownerId !== userId) {
            sharedKey.createdByUserId = ws.ownerId;
            this.snapshot.auditLogs.push({
              id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
              workspaceId: sharedKey.workspaceId,
              actorId: 'system',
              actorType: 'system',
              actorLabel: 'System',
              action: 'api_key.ownership_transferred_on_account_deletion',
              resourceType: 'api_key',
              resourceId: sharedKey.id,
              correlationId: `del_${crypto.randomUUID().slice(0, 8)}`,
              metadata: {
                keyPrefix: sharedKey.keyPrefix,
                newOwnerUserId: ws.ownerId,
                reason: 'creator_account_deleted',
              },
              createdAt: now,
            });
          }
        }
      }

      this.snapshot.invitations = this.snapshot.invitations.filter(
        (i) => !soloWsSet.has(i.workspaceId) && i.email.toLowerCase() !== normEmail
      );
      for (const sharedInvite of this.snapshot.invitations) {
        if (sharedInvite.invitedByUserId === userId) {
          const ws = this.snapshot.workspaces.find((w) => w.id === sharedInvite.workspaceId);
          if (ws && ws.ownerId && ws.ownerId !== userId) {
            sharedInvite.invitedByUserId = ws.ownerId;
          }
        }
      }

      this.snapshot.memberships = this.snapshot.memberships.filter(
        (m) => !soloWsSet.has(m.workspaceId) && m.userId !== userId
      );
      this.snapshot.notifications = this.snapshot.notifications.filter(
        (n) => !soloWsSet.has(n.workspaceId) && n.userId !== userId
      );
      this.snapshot.notificationPreferences = this.snapshot.notificationPreferences.filter(
        (p) => !soloWsSet.has(p.workspaceId) && p.userId !== userId
      );
    };

    const executeLocalStep4 = () => {
      this.snapshot.auditLogs = this.snapshot.auditLogs.filter((l) => !soloWsSet.has(l.workspaceId));
      if (sharedWsSet.size > 0) {
        for (const logEntry of this.snapshot.auditLogs) {
          if (sharedWsSet.has(logEntry.workspaceId) && logEntry.actorId === userId) {
            logEntry.actorId = 'deleted_user';
            logEntry.actorLabel = '[deleted user]';
            logEntry.metadata = this.sanitizeAuditMetadataForDeletedUser(
              logEntry.metadata || {},
              userId,
              normEmail
            );
          }
        }
      }
    };

    const executeLocalStep5 = () => {
      this.snapshot.workspaces = this.snapshot.workspaces.filter((w) => !soloWsSet.has(w.id));
      this.snapshot.users = this.snapshot.users.filter((u) => u.id !== userId);
    };

    if (hooks?.onBeforeStep) {
      await hooks.onBeforeStep('revoke_auth_and_tokens');
      await this.runSerialized(async () => executeLocalStep1());

      await hooks.onBeforeStep('purge_solo_workspace_delivery_pipeline');
      await this.runSerialized(async () => executeLocalStep2());

      await hooks.onBeforeStep('purge_keys_invitations_memberships');
      await this.runSerialized(async () => executeLocalStep3());

      await hooks.onBeforeStep('sanitize_and_purge_audit_logs');
      await this.runSerialized(async () => executeLocalStep4());

      await hooks.onBeforeStep('delete_solo_workspaces_and_user');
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
    soloWorkspaceIds: string[]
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
        notificationsByUserOrSolo,
        alertRulesInSolo,
        notificationPreferencesByUserOrSolo,
      ] = await Promise.all([
        Models.User.countDocuments({ id: userId }),
        Models.PendingRegistration.countDocuments({ email: normEmail }),
        Models.RefreshToken.countDocuments({ userId }),
        Models.EmailVerificationToken.countDocuments({ userId }),
        Models.PasswordResetToken.countDocuments({ userId }),
        Models.ApiKey.countDocuments(
          soloWorkspaceIds.length > 0
            ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { createdByUserId: userId }] }
            : { createdByUserId: userId }
        ),
        Models.WorkspaceMembership.countDocuments(
          soloWorkspaceIds.length > 0
            ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
            : { userId }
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
            : { $or: [{ email: normEmail }, { invitedByUserId: userId }] }
        ),
        soloWorkspaceIds.length > 0 ? Models.Workspace.countDocuments({ id: { $in: soloWorkspaceIds } }) : 0,
        soloWorkspaceIds.length > 0 ? Models.Endpoint.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
        soloWorkspaceIds.length > 0 ? Models.Event.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
        soloWorkspaceIds.length > 0 ? Models.Delivery.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
        soloWorkspaceIds.length > 0
          ? Models.DeliveryAttempt.countDocuments({ workspaceId: { $in: soloWorkspaceIds } })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.OutboxRecord.countDocuments({ workspaceId: { $in: soloWorkspaceIds } })
          : 0,
        soloWorkspaceIds.length > 0 ? Models.AuditLog.countDocuments({ workspaceId: { $in: soloWorkspaceIds } }) : 0,
        soloWorkspaceIds.length > 0
          ? Models.TestReceiverConfig.countDocuments({ workspaceId: { $in: soloWorkspaceIds } })
          : 0,
        soloWorkspaceIds.length > 0
          ? Models.TestReceiverCapture.countDocuments({ workspaceId: { $in: soloWorkspaceIds } })
          : 0,
        Models.Notification.countDocuments(
          soloWorkspaceIds.length > 0
            ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
            : { userId }
        ),
        soloWorkspaceIds.length > 0
          ? Models.AlertRule.countDocuments({ workspaceId: { $in: soloWorkspaceIds } })
          : 0,
        Models.NotificationPreference.countDocuments(
          soloWorkspaceIds.length > 0
            ? { $or: [{ workspaceId: { $in: soloWorkspaceIds } }, { userId }] }
            : { userId }
        ),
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
        notificationsByUserOrSolo,
        alertRulesInSolo,
        notificationPreferencesByUserOrSolo,
      };
    }

    return {
      users: this.snapshot.users.filter((u) => u.id === userId).length,
      pendingRegistrations: this.snapshot.pendingRegistrations.filter((p) => p.email === normEmail).length,
      refreshTokens: this.snapshot.refreshTokens.filter((t) => t.userId === userId).length,
      emailVerificationTokens: this.snapshot.emailVerificationTokens.filter((t) => t.userId === userId).length,
      passwordResetTokens: this.snapshot.passwordResetTokens.filter((t) => t.userId === userId).length,
      apiKeysByUserOrSolo: this.snapshot.apiKeys.filter(
        (k) => soloWsSet.has(k.workspaceId) || k.createdByUserId === userId
      ).length,
      membershipsByUserOrSolo: this.snapshot.memberships.filter(
        (m) => soloWsSet.has(m.workspaceId) || m.userId === userId
      ).length,
      invitationsByUserEmailOrSolo: this.snapshot.invitations.filter(
        (i) =>
          soloWsSet.has(i.workspaceId) ||
          i.email.toLowerCase() === normEmail ||
          i.invitedByUserId === userId
      ).length,
      soloWorkspaces: this.snapshot.workspaces.filter((w) => soloWsSet.has(w.id)).length,
      endpointsInSolo: this.snapshot.endpoints.filter((e) => soloWsSet.has(e.workspaceId)).length,
      eventsInSolo: this.snapshot.events.filter((e) => soloWsSet.has(e.workspaceId)).length,
      deliveriesInSolo: this.snapshot.deliveries.filter((d) => soloWsSet.has(d.workspaceId)).length,
      deliveryAttemptsInSolo: this.snapshot.deliveryAttempts.filter((a) => soloWsSet.has(a.workspaceId)).length,
      outboxInSolo: this.snapshot.outboxRecords.filter((o) => soloWsSet.has(o.workspaceId)).length,
      auditLogsInSolo: this.snapshot.auditLogs.filter((l) => soloWsSet.has(l.workspaceId)).length,
      testReceiverConfigsInSolo: this.snapshot.testReceiverConfigs.filter((c) => soloWsSet.has(c.workspaceId)).length,
      testReceiverCapturesInSolo: this.snapshot.testReceiverCaptures.filter((c) => soloWsSet.has(c.workspaceId)).length,
      notificationsByUserOrSolo: this.snapshot.notifications.filter(
        (n) => soloWsSet.has(n.workspaceId) || n.userId === userId
      ).length,
      alertRulesInSolo: this.snapshot.alertRules.filter((r) => soloWsSet.has(r.workspaceId)).length,
      notificationPreferencesByUserOrSolo: this.snapshot.notificationPreferences.filter(
        (p) => soloWsSet.has(p.workspaceId) || p.userId === userId
      ).length,
    };
  }
}
