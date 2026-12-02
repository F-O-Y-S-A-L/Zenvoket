import crypto from 'node:crypto';
import { config, logger } from './config.ts';
import { verifyPassword } from './crypto.ts';
import { deliveryEngine } from './delivery-engine.ts';
import {
  store,
  type AccountDeletionExecutionHooks,
  type AccountDeletionPreflight,
  type BlockingWorkspaceInfo,
} from './store.ts';

export class AccountDeletionValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'ValidationError';

  constructor(message: string) {
    super(message);
    this.name = 'AccountDeletionValidationError';
  }
}

export class InvalidReauthenticationError extends Error {
  readonly statusCode = 401;
  readonly code = 'InvalidCredentials';

  constructor(message = 'Current password is incorrect') {
    super(message);
    this.name = 'InvalidReauthenticationError';
  }
}

export class OwnershipTransferRequiredError extends Error {
  readonly statusCode = 409;
  readonly code = 'OwnershipTransferRequired';
  readonly blockingWorkspaces: BlockingWorkspaceInfo[];

  constructor(blockingWorkspaces: BlockingWorkspaceInfo[]) {
    const names = blockingWorkspaces.map((w) => w.workspaceName).join(', ');
    super(
      `Transfer ownership or remove other members from shared workspace(s) before deleting your account: ${names}`
    );
    this.name = 'OwnershipTransferRequiredError';
    this.blockingWorkspaces = blockingWorkspaces;
  }
}

export class AccountDeletionNotFoundError extends Error {
  readonly statusCode = 404;
  readonly code = 'AccountNotFound';

  constructor(message = 'User account not found') {
    super(message);
    this.name = 'AccountDeletionNotFoundError';
  }
}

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

function redactUserRef(userId: string): string {
  return crypto
    .createHmac('sha256', config.apiKeyPepper)
    .update(`hookrelay:deletion_log:${userId}`)
    .digest('hex')
    .slice(0, 16);
}

export class AccountDeletionService {
  private userLockChains = new Map<string, UserLockChain>();

  resetForTesting(): void {
    this.userLockChains.clear();
  }

  private async withUserChain<T>(userId: string, fn: (chain: UserLockChain) => Promise<T>): Promise<T> {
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
    const user = await store.findUserById(userId);
    if (!user || user.deletionStatus === 'deleting' || store.isUserRevokedOrDeleting(userId)) {
      throw new AccountDeletionNotFoundError('User account not found');
    }
    return store.getAccountDeletionPreflight(userId);
  }

  async deleteAccount(params: {
    userId: string;
    password: string;
    confirmationText: string;
    correlationId?: string;
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<AccountDeletionResult> {
    if (params.confirmationText.trim() !== 'DELETE') {
      throw new AccountDeletionValidationError('Type DELETE exactly to confirm permanent account deletion');
    }
    if (!params.password) {
      throw new InvalidReauthenticationError('Current password is required');
    }

    return this.withUserChain(params.userId, async (chain) => {
      if (chain.completed) {
        const passwordOk = await verifyPassword(params.password, chain.completed.passwordHash);
        if (!passwordOk) {
          throw new InvalidReauthenticationError('Current password is incorrect');
        }
        return { ...chain.completed.result, idempotentReplay: true };
      }

      const user = await store.findUserById(params.userId);
      if (!user) {
        throw new AccountDeletionNotFoundError('User account not found');
      }

      const passwordOk = await verifyPassword(params.password, user.passwordHash);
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

  async recoverIncompleteDeletion(userId: string, correlationId?: string): Promise<AccountDeletionResult> {
    return this.withUserChain(userId, async (chain) => {
      if (chain.completed) {
        return { ...chain.completed.result, idempotentReplay: true };
      }

      const user = await store.findUserById(userId);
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
    const pendingUsers = await store.findUsersPendingDeletion();
    let recovered = 0;
    for (const user of pendingUsers) {
      try {
        await this.recoverIncompleteDeletion(user.id);
        recovered += 1;
      } catch (err) {
        logger.warn(
          { userRef: redactUserRef(user.id), err: (err as Error).message },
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
    const preflight = await store.getAccountDeletionPreflight(params.userId);
    if (!params.alreadyMarkedDeleting && !preflight.canDelete) {
      throw new OwnershipTransferRequiredError(preflight.blockingOwnedSharedWorkspaces);
    }

    const soloWorkspaceIds = preflight.soloWorkspacesToDelete.map((w) => w.workspaceId);
    const sharedMemberWorkspaceIds = preflight.sharedMemberWorkspacesToLeave.map((w) => w.workspaceId);

    // Point of no return: immediately block all sessions, refresh tokens, and access
    await store.markUserDeletingImmediate(params.userId);

    // Cancel pending/active outbound webhook deliveries & local/BullMQ jobs for solo workspaces
    const cancelledDeliveries = await deliveryEngine.cancelDeliveriesForWorkspaces(soloWorkspaceIds);

    await store.executeAccountDeletionCleanup({
      userId: params.userId,
      userEmail: params.userEmail,
      soloWorkspaceIds,
      sharedMemberWorkspaceIds,
      hooks: params.hooks,
    });

    logger.info(
      {
        userRef: redactUserRef(params.userId),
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

export const accountDeletionService = new AccountDeletionService();
