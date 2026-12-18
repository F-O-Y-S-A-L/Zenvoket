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
  AccountDeletionChallengeDoc,
  AccountDeletionExecutionHooks,
  AccountDeletionPreflight,
} from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { EmailService } from '../../infrastructure/mail/email.service.js';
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
  usedPassword: boolean;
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
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService,
    @Inject(EmailService) private readonly emailService: EmailService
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

  async requestDeletionEmailOtp(userId: string): Promise<{
    ok: true;
    email: string;
    expiresInSeconds: number;
    resendCooldownSeconds: number;
    expiresAt: string;
    resendAvailableAt: string;
    message: string;
  }> {
    const user = await this.db.findUserById(userId);
    if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(userId)) {
      throw new AccountDeletionNotFoundError('User account not found');
    }
    if (!user.emailVerified) {
      throw new AccountDeletionValidationError(
        'Your email address must be verified before using email OTP verification.'
      );
    }

    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const secretHash = this.cryptoService.hashAccountDeletionOtp(user.id, rawOtp);
    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 60_000).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1000
    ).toISOString();

    const challenge = await this.db.createAccountDeletionEmailOtpChallenge({
      userId: user.id,
      secretHash,
      expiresAt,
      resendAvailableAt,
      maxAttempts: this.config.otpMaxAttempts,
    });

    try {
      await this.emailService.sendAccountDeletionOtpEmail({
        to: user.email,
        name: user.name,
        otp: rawOtp,
        expiryMinutes: this.config.otpExpiryMinutes,
      });
    } catch (mailErr) {
      await this.db.deleteAccountDeletionChallengeById(challenge.id).catch(() => undefined);
      throw mailErr;
    }

    return {
      ok: true,
      email: user.email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt,
      resendAvailableAt,
      message: 'A 6-digit account deletion verification code has been sent to your email address.',
    };
  }

  async deleteAccount(params: {
    userId: string;
    password?: string;
    otp?: string;
    reauthToken?: string;
    confirmationText: string;
    correlationId?: string;
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<AccountDeletionResult> {
    if (params.confirmationText.trim() !== 'DELETE') {
      throw new AccountDeletionValidationError(
        'Type DELETE exactly to confirm permanent account deletion'
      );
    }

    const providedMethods = [
      Boolean(params.password && params.password.length > 0),
      Boolean(params.otp && params.otp.trim().length > 0),
      Boolean(params.reauthToken && params.reauthToken.trim().length > 0),
    ].filter(Boolean).length;

    if (providedMethods !== 1) {
      throw new InvalidReauthenticationError(
        'Provide exactly one verification method: current password, email OTP, or OAuth re-authentication token'
      );
    }

    return this.withUserChain(params.userId, async (chain) => {
      if (chain.completed) {
        if (params.password && chain.completed.usedPassword) {
          const passwordOk = await this.cryptoService.verifyPassword(
            params.password,
            chain.completed.passwordHash
          );
          if (!passwordOk) {
            throw new InvalidReauthenticationError('Current password is incorrect');
          }
          return { ...chain.completed.result, idempotentReplay: true };
        }
        throw new InvalidReauthenticationError(
          'This verification challenge has already been consumed.'
        );
      }

      const user = await this.db.findUserById(params.userId);
      if (!user) {
        throw new AccountDeletionNotFoundError('User account not found');
      }

      let challengeToConsume: AccountDeletionChallengeDoc | null = null;
      let usedPassword = false;

      if (params.password) {
        if (user.passwordHash.startsWith('!')) {
          throw new InvalidReauthenticationError(
            'This account uses OAuth sign-in without a password. Verify deletion using an Email OTP or OAuth re-authentication.'
          );
        }
        const passwordOk = await this.cryptoService.verifyPassword(params.password, user.passwordHash);
        if (!passwordOk) {
          throw new InvalidReauthenticationError('Current password is incorrect');
        }
        usedPassword = true;
      } else if (params.otp) {
        if (!user.emailVerified) {
          throw new InvalidReauthenticationError(
            'Your email address must be verified to use email OTP verification.'
          );
        }
        challengeToConsume = await this.db.verifyAccountDeletionEmailOtpChallenge({
          userId: user.id,
          verifySecret: (secretHash) =>
            this.cryptoService.verifyAccountDeletionOtp(user.id, params.otp!.trim(), secretHash),
        });
      } else if (params.reauthToken) {
        const tokenHash = this.cryptoService.hashOpaqueToken(params.reauthToken.trim());
        const found = await this.db.findValidAccountDeletionOAuthReauthChallenge({
          userId: user.id,
          secretHash: tokenHash,
        });
        if (!found) {
          throw new InvalidReauthenticationError(
            'OAuth re-authentication token is invalid or expired.'
          );
        }
        challengeToConsume = found;
      }

      const result = await this.performDeletion({
        userId: user.id,
        userEmail: user.email,
        alreadyMarkedDeleting: user.deletionStatus === 'deleting',
        challengeToConsume,
        correlationId: params.correlationId,
        hooks: params.hooks,
      });

      chain.completed = {
        passwordHash: user.passwordHash,
        usedPassword,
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
        usedPassword: !user.passwordHash.startsWith('!'),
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
    challengeToConsume?: AccountDeletionChallengeDoc | null;
    correlationId?: string;
    hooks?: AccountDeletionExecutionHooks;
  }): Promise<AccountDeletionResult> {
    const preflight = await this.db.getAccountDeletionPreflight(params.userId);
    if (!params.alreadyMarkedDeleting && !preflight.canDelete) {
      throw new OwnershipTransferRequiredError(preflight.blockingOwnedSharedWorkspaces);
    }

    if (params.challengeToConsume) {
      const consumed = await this.db.consumeAccountDeletionChallengeById(
        params.challengeToConsume.id,
        params.userId
      );
      if (!consumed) {
        throw new InvalidReauthenticationError(
          'Verification challenge is expired or has already been used.'
        );
      }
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
