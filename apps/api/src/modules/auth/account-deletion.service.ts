import crypto from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import {
  AccountDeletionNotFoundError,
  AccountDeletionValidationError,
  InvalidReauthenticationError,
  OwnershipTransferRequiredError,
} from '../../common/errors.js';
import type {
  AccountDeletionExecutionHooks,
  AccountDeletionPreflight,
} from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';

export interface AccountDeletionResult {
  ok: true;
  deleted: true;
  deletedWorkspaceIds: string[];
  leftWorkspaceIds: string[];
  cancelledDeliveries: number;
  idempotentReplay: boolean;
}

interface CompletedChainResult {
  passwordHash: string;
  result: AccountDeletionResult;
}

interface UserLockChain {
  tail: Promise<void>;
  activeWaiters: number;
  completed?: CompletedChainResult;
}

@Injectable()
export class AccountDeletionService implements OnModuleInit {
  private userLockChains = new Map<string, UserLockChain>();

  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
  ) {}

  async onModuleInit(): Promise<void> {
    await this.recoverPendingDeletions().catch(() => undefined);
  }

  resetForTesting(): void {
    this.userLockChains.clear();
  }

  private redactUserRef(userId: string): string {
    return crypto
      .createHmac('sha256', this.config.apiKeyPepper)
      .update(`zenvoket:deletion_log:${userId}`)
      .digest('hex')
      .slice(0, 16);
  }

  private async withUserChain<T>(
    userId: string,
    fn: (chain: UserLockChain) => Promise<T>
  ): Promise<T> {
    let chain = this.userLockChains.get(userId);
    if (!chain) {
      chain = {
        tail: Promise.resolve(),
        activeWaiters: 0,
      };
      this.userLockChains.set(userId, chain);
    }

    chain.activeWaiters += 1;
    const prevTail = chain.tail;
    let release!: () => void;
    const myTurn = new Promise<void>((resolve) => {
      release = resolve;
    });
    chain.tail = prevTail.then(
      () => myTurn,
      () => myTurn
    );

    await prevTail;
    try {
      return await fn(chain);
    } finally {
      chain.activeWaiters -= 1;
      if (chain.activeWaiters === 0 && this.userLockChains.get(userId) === chain) {
        this.userLockChains.delete(userId);
      }
      release();
    }
  }

  async getPreflight(userId: string): Promise<AccountDeletionPreflight> {
    const user = await this.db.findUserById(userId);
    if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(userId)) {
      throw new AccountDeletionNotFoundError('User account not found');
    }
    return this.db.getAccountDeletionPreflight(userId);
  }

  async deleteAccount(params: {
    userId: string;
    password: string;
    confirmationText: string;
    correlationId?: string;
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<AccountDeletionResult> {
    if (params.confirmationText.trim() !== 'DELETE') {
      throw new AccountDeletionValidationError(
        'Type DELETE exactly to confirm permanent account deletion'
      );
    }
    if (!params.password) {
      throw new InvalidReauthenticationError('Current password is required');
    }

    return this.withUserChain(params.userId, async (chain) => {
      if (chain.completed) {
        const passwordOk = await this.cryptoService.verifyPassword(
          params.password,
          chain.completed.passwordHash
        );
        if (!passwordOk) {
          throw new InvalidReauthenticationError('Current password is incorrect');
        }
        return { ...chain.completed.result, idempotentReplay: true };
      }

      const user = await this.db.findUserById(params.userId);
      if (!user) {
        throw new AccountDeletionNotFoundError('User account not found');
      }

      const passwordOk = await this.cryptoService.verifyPassword(params.password, user.passwordHash);
      if (!passwordOk) {
        throw new InvalidReauthenticationError('Current password is incorrect');
      }

      const result = await this.performDeletion({
        userId: user.id,
        userEmail: user.email,
        alreadyMarkedDeleting: user.deletionStatus === 'deleting',
        correlationId: params.correlationId,
        hooks: params.hooks,
      });

      chain.completed = {
        passwordHash: user.passwordHash,
        result,
      };
      return result;
    });
  }

  async recoverIncompleteDeletion(
    userId: string,
    correlationId?: string
  ): Promise<AccountDeletionResult> {
    return this.withUserChain(userId, async (chain) => {
      if (chain.completed) {
        return { ...chain.completed.result, idempotentReplay: true };
      }

      const user = await this.db.findUserById(userId);
      if (!user) {
        throw new AccountDeletionNotFoundError('User account not found');
      }
      if (user.deletionStatus !== 'deleting') {
        throw new AccountDeletionValidationError('User account is not in a pending deletion state');
      }

      const result = await this.performDeletion({
        userId: user.id,
        userEmail: user.email,
        alreadyMarkedDeleting: true,
        correlationId,
      });

      chain.completed = {
        passwordHash: user.passwordHash,
        result,
      };
      return result;
    });
  }

  async recoverPendingDeletions(): Promise<number> {
    const pendingUsers = await this.db.findUsersPendingDeletion();
    let recovered = 0;
    for (const user of pendingUsers) {
      try {
        await this.recoverIncompleteDeletion(user.id);
        recovered += 1;
      } catch (err) {
        this.config.logger.warn(
          { userRef: this.redactUserRef(user.id), err: (err as Error).message },
          'Failed to recover pending account deletion'
        );
      }
    }
    return recovered;
  }

  private async performDeletion(params: {
    userId: string;
    userEmail: string;
    alreadyMarkedDeleting: boolean;
    correlationId?: string;
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<AccountDeletionResult> {
    const preflight = await this.db.getAccountDeletionPreflight(params.userId);
    if (!params.alreadyMarkedDeleting && !preflight.canDelete) {
      throw new OwnershipTransferRequiredError(preflight.blockingOwnedSharedWorkspaces);
    }

    const soloWorkspaceIds = preflight.soloWorkspacesToDelete.map((w) => w.workspaceId);
    const sharedMemberWorkspaceIds = preflight.sharedMemberWorkspacesToLeave.map(
      (w) => w.workspaceId
    );

    await this.db.markUserDeletingImmediate(params.userId);

    const cancelledDeliveries =
      await this.deliveryEngine.cancelDeliveriesForWorkspaces(soloWorkspaceIds);

    await this.db.executeAccountDeletionCleanup({
      userId: params.userId,
      userEmail: params.userEmail,
      soloWorkspaceIds,
      sharedMemberWorkspaceIds,
      hooks: params.hooks,
    });

    this.config.logger.info(
      {
        userRef: this.redactUserRef(params.userId),
        deletedWorkspaceCount: soloWorkspaceIds.length,
        leftWorkspaceCount: sharedMemberWorkspaceIds.length,
        cancelledDeliveries,
        correlationId: params.correlationId,
      },
      'Permanent account deletion completed'
    );

    return {
      ok: true,
      deleted: true,
      deletedWorkspaceIds: soloWorkspaceIds,
      leftWorkspaceIds: sharedMemberWorkspaceIds,
      cancelledDeliveries,
      idempotentReplay: false,
    };
  }
}
