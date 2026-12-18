import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Inject, Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type mongoose from 'mongoose';
import { AppConfigService } from '../config/app-config.service.js';
import { DatabaseService } from '../infrastructure/database/database.service.js';
import { Models } from '../infrastructure/database/schemas.js';
import type { DeliveryDoc, EventDoc, NotificationDoc } from './types.js';

export type WorkspaceRealtimeMessage =
  | {
      kind: 'event.created';
      workspaceId: string;
      event: EventDoc;
      deliveries: DeliveryDoc[];
      timestamp: string;
    }
  | {
      kind: 'event.updated';
      workspaceId: string;
      event: EventDoc;
      timestamp: string;
    }
  | {
      kind: 'delivery.updated';
      workspaceId: string;
      delivery: DeliveryDoc;
      timestamp: string;
    }
  | {
      kind: 'notification.created';
      workspaceId: string;
      userId: string;
      notification: NotificationDoc;
      timestamp: string;
    };

interface PersistedRealtimeDoc {
  _id?: unknown;
  id: string;
  workspaceId: string;
  kind: string;
  originInstanceId: string;
  payload: WorkspaceRealtimeMessage;
  createdAtDate?: Date;
}

export function isInvalidResumeTokenError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: number }).code;
  const codeName = String((err as { codeName?: string }).codeName || '');
  const msg = String((err as { message?: string }).message || '');
  if (code === 260 || code === 280 || code === 286 || code === 40573) return true;
  if (codeName === 'ChangeStreamHistoryLost' || codeName === 'InvalidResumeToken') return true;
  return /resume token|ChangeStreamHistoryLost|oplog|not found in oplog|cannot resume/i.test(msg);
}

@Injectable()
export class RealtimeBusService implements OnModuleInit, OnModuleDestroy {
  private readonly emitter = new EventEmitter();
  private readonly instanceId = `rt_${crypto.randomBytes(6).toString('hex')}`;
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];
  private activeSubscribers = 0;
  private changeStream: mongoose.mongo.ChangeStream | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private startingStream = false;
  private pollingInFlight = false;
  private lastCursorDate = new Date();
  private lastCursorId: unknown = null;
  private resumeToken: unknown = null;
  private stopped = false;

  constructor(
    @Optional() @Inject(AppConfigService) private readonly config?: AppConfigService,
    @Optional() @Inject(DatabaseService) private readonly db?: DatabaseService
  ) {
    this.emitter.setMaxListeners(500);
  }

  private get streamKey(): string {
    return `realtime_events:${this.config?.serviceRole || 'all'}`;
  }

  onModuleInit(): void {
    this.stopped = false;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async close(): Promise<void> {
    this.stopped = true;
    await this.stopMongoWatcher();
  }

  private rememberEventId(id: string): boolean {
    if (this.seenIds.has(id)) return false;
    this.seenIds.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 5000) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenIds.delete(oldest);
    }
    return true;
  }

  private advanceKeysetCursor(createdAtDate: Date | string | undefined, rawId: unknown): void {
    if (!createdAtDate) return;
    const ts = createdAtDate instanceof Date ? createdAtDate : new Date(createdAtDate);
    if (Number.isNaN(ts.getTime())) return;
    const prevMs = this.lastCursorDate.getTime();
    const nextMs = ts.getTime();
    if (nextMs > prevMs) {
      this.lastCursorDate = ts;
      this.lastCursorId = rawId ?? null;
    } else if (nextMs === prevMs && rawId !== undefined && rawId !== null) {
      if (
        this.lastCursorId === null ||
        String(rawId).localeCompare(String(this.lastCursorId)) > 0
      ) {
        this.lastCursorId = rawId;
      }
    }
  }

  private emitLocal(message: WorkspaceRealtimeMessage): void {
    this.emitter.emit(`ws:${message.workspaceId}`, message);
  }

  publish(message: WorkspaceRealtimeMessage): void {
    this.emitLocal(message);

    if (this.db?.isUsingMongo()) {
      const eventId = `rte_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      this.rememberEventId(eventId);
      void Models.RealtimeEvent.create({
        id: eventId,
        workspaceId: message.workspaceId,
        kind: message.kind,
        originInstanceId: this.instanceId,
        payload: message,
        createdAtDate: new Date(),
      }).catch((err: unknown) => {
        this.config?.logger.debug(
          { err: (err as Error).message },
          'Failed to persist cross-process realtime event'
        );
      });
    }
  }

  subscribeWorkspace(
    workspaceId: string,
    listener: (message: WorkspaceRealtimeMessage) => void
  ): () => void {
    const channel = `ws:${workspaceId}`;
    this.emitter.on(channel, listener);
    this.activeSubscribers += 1;
    if (this.activeSubscribers === 1) {
      this.ensureMongoWatcher();
    }
    return () => {
      this.emitter.off(channel, listener);
      this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
      if (this.activeSubscribers === 0) {
        void this.stopMongoWatcher();
      }
    };
  }

  private ensureMongoWatcher(): void {
    if (
      this.stopped ||
      this.activeSubscribers <= 0 ||
      !this.db?.isUsingMongo() ||
      this.config?.isServerless
    ) {
      return;
    }

    if (this.db.isReplicaSet()) {
      if (!this.changeStream && !this.startingStream) {
        void this.openChangeStreamWithResume();
      }
      return;
    }

    this.startPollingFallback();
  }

  private async openChangeStreamWithResume(): Promise<void> {
    if (
      this.stopped ||
      this.activeSubscribers <= 0 ||
      !this.db?.isUsingMongo() ||
      !this.db.isReplicaSet() ||
      this.config?.isServerless ||
      this.changeStream ||
      this.startingStream
    ) {
      return;
    }
    this.startingStream = true;
    try {
      if (!this.resumeToken) {
        this.resumeToken = await this.db
          .getChangeStreamResumeToken(this.streamKey)
          .catch(() => null);
      }

      if (this.stopped || this.activeSubscribers <= 0) return;

      const options: Record<string, unknown> = { fullDocument: 'updateLookup' };
      if (this.resumeToken) {
        options.resumeAfter = this.resumeToken;
      }

      const stream = Models.RealtimeEvent.watch(
        [{ $match: { operationType: 'insert' } }],
        options
      ) as unknown as mongoose.mongo.ChangeStream;

      const handleDisconnectOrError = (err: unknown, reason: string) => {
        if (this.changeStream === stream) {
          this.changeStream = null;
        }
        void stream.close().catch(() => undefined);

        const invalidToken = isInvalidResumeTokenError(err);
        if (invalidToken) {
          this.resumeToken = null;
          void this.db?.clearChangeStreamResumeToken(this.streamKey).catch(() => undefined);
          this.config?.logger.warn(
            { err: (err as Error)?.message, reason },
            'Realtime Change Stream resume token invalidated; cleared token and catching up via poll'
          );
          void this.pollMongoEvents();
        } else if (!this.stopped && this.activeSubscribers > 0) {
          this.config?.logger.warn(
            { err: (err as Error)?.message, reason },
            'Realtime MongoDB change stream interrupted; activating polling fallback and scheduling reconnect'
          );
        }

        if (!this.stopped && this.activeSubscribers > 0) {
          this.startPollingFallback();
          this.scheduleChangeStreamReconnect(invalidToken);
        }
      };

      stream.on('change', (change: unknown) => {
        this.reconnectAttempt = 0;
        const changeObj = change as { _id?: unknown; fullDocument?: PersistedRealtimeDoc };
        if (changeObj._id) {
          this.resumeToken = changeObj._id;
          void this.db
            ?.saveChangeStreamResumeToken(this.streamKey, changeObj._id)
            .catch(() => undefined);
        }
        const fullDoc = changeObj.fullDocument;
        if (!fullDoc || !fullDoc.id || !fullDoc.payload) return;
        this.advanceKeysetCursor(fullDoc.createdAtDate, fullDoc._id);
        if (fullDoc.originInstanceId === this.instanceId) return;
        if (!this.rememberEventId(fullDoc.id)) return;
        this.emitLocal(fullDoc.payload);
      });

      stream.on('invalidate', () => {
        handleDisconnectOrError(new Error('ChangeStream invalidated'), 'invalidate');
      });

      stream.on('error', (err: unknown) => {
        handleDisconnectOrError(err, 'error');
      });

      stream.on('close', () => {
        if (!this.stopped && this.activeSubscribers > 0 && this.changeStream === stream) {
          handleDisconnectOrError(new Error('ChangeStream closed unexpectedly'), 'close');
        }
      });

      this.changeStream = stream;

      // Catch up on any events emitted while offline/transitioning, then retire polling timer if stream stayed healthy
      await this.pollMongoEvents();
      if (this.changeStream === stream && !this.stopped && this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
    } catch (err) {
      if (isInvalidResumeTokenError(err)) {
        this.resumeToken = null;
        await this.db?.clearChangeStreamResumeToken(this.streamKey).catch(() => undefined);
      }
      this.config?.logger.warn(
        { err: (err as Error).message },
        'Unable to open MongoDB change stream; using polling fallback and retrying'
      );
      this.startPollingFallback();
      this.scheduleChangeStreamReconnect(isInvalidResumeTokenError(err));
    } finally {
      this.startingStream = false;
    }
  }

  private scheduleChangeStreamReconnect(immediate = false): void {
    if (
      this.stopped ||
      this.activeSubscribers <= 0 ||
      !this.db?.isUsingMongo() ||
      !this.db.isReplicaSet() ||
      this.config?.isServerless ||
      this.reconnectTimer ||
      this.changeStream
    ) {
      return;
    }
    const baseMs = process.env.NODE_ENV === 'test' ? 60 : 500;
    const maxMs = process.env.NODE_ENV === 'test' ? 1000 : 30_000;
    const delayMs = immediate
      ? 25
      : Math.min(maxMs, baseMs * Math.pow(2, Math.min(this.reconnectAttempt, 7)));
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openChangeStreamWithResume();
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private startPollingFallback(): void {
    if (
      this.pollTimer ||
      this.stopped ||
      this.activeSubscribers <= 0 ||
      !this.db?.isUsingMongo() ||
      this.config?.isServerless
    ) {
      return;
    }
    this.pollTimer = setInterval(() => {
      void this.pollMongoEvents();
    }, 300);
    this.pollTimer.unref();
  }

  async pollMongoEvents(): Promise<number> {
    if (
      this.stopped ||
      this.activeSubscribers <= 0 ||
      !this.db?.isUsingMongo() ||
      this.pollingInFlight
    ) {
      return 0;
    }
    this.pollingInFlight = true;
    let emitted = 0;
    try {
      while (!this.stopped && this.activeSubscribers > 0) {
        const keysetFilter: Record<string, unknown> =
          this.lastCursorId !== null && this.lastCursorId !== undefined
            ? {
                $or: [
                  { createdAtDate: { $gt: this.lastCursorDate } },
                  { createdAtDate: this.lastCursorDate, _id: { $gt: this.lastCursorId } },
                ],
              }
            : { createdAtDate: { $gte: this.lastCursorDate } };

        const rows = (await Models.RealtimeEvent.find({
          ...keysetFilter,
          originInstanceId: { $ne: this.instanceId },
        })
          .sort({ createdAtDate: 1, _id: 1 })
          .limit(100)
          .lean()) as unknown as PersistedRealtimeDoc[];

        if (rows.length === 0) break;

        for (const row of rows) {
          this.advanceKeysetCursor(row.createdAtDate, row._id);
          if (!row.id || !row.payload) continue;
          if (!this.rememberEventId(row.id)) continue;
          this.emitLocal(row.payload);
          emitted += 1;
        }

        if (rows.length < 100) break;
      }
      return emitted;
    } catch {
      return emitted;
    } finally {
      this.pollingInFlight = false;
    }
  }

  getWatcherStateForTesting() {
    return {
      hasChangeStream: Boolean(this.changeStream),
      hasPollTimer: Boolean(this.pollTimer),
      hasReconnectTimer: Boolean(this.reconnectTimer),
      reconnectAttempt: this.reconnectAttempt,
      hasResumeToken: Boolean(this.resumeToken),
      lastCursorIso: this.lastCursorDate.toISOString(),
    };
  }

  private async stopMongoWatcher(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.changeStream) {
      const stream = this.changeStream;
      this.changeStream = null;
      await stream.close().catch(() => undefined);
    }
  }
}
