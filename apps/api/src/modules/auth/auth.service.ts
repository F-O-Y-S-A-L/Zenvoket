import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { validateOriginUrl } from '@zenvoket/config';
import { CryptoService } from '../../common/crypto.service.js';
import { ApiDomainError } from '../../common/errors.js';
import type { UserDoc } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { EmailService } from '../../infrastructure/mail/email.service.js';
import type {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResendOtpDto,
  ResetPasswordDto,
  UpdateProfileDto,
  VerifyEmailTokenDto,
  VerifyOtpDto,
} from './dto/auth.dto.js';

@Injectable()
export class AuthService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(EmailService) private readonly emailService: EmailService
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase().trim();
    const name = dto.name.trim();

    const passwordHash = await this.cryptoService.hashPassword(dto.password);
    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const otpHash = this.cryptoService.hashRegistrationOtp(email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 60_000).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1000
    ).toISOString();

    await this.db.createPendingRegistration({
      email,
      name,
      passwordHash,
      otpHash,
      otpExpiresAt,
      resendAvailableAt,
      maxAttempts: this.config.otpMaxAttempts,
    });

    try {
      await this.emailService.sendRegistrationOtpEmail({
        to: email,
        name,
        otp: rawOtp,
        expiryMinutes: this.config.otpExpiryMinutes,
      });
    } catch (mailErr) {
      await this.db.deletePendingRegistrationByEmail(email).catch(() => undefined);
      throw mailErr;
    }

    return {
      ok: true,
      verificationRequired: true,
      email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt: otpExpiresAt,
      resendAvailableAt,
      message: 'A 6-digit verification code has been sent to your email address.',
    };
  }

  async verifyOtp(dto: VerifyOtpDto, ctx: { userAgent: string; ipAddress: string; correlationId: string }) {
    const email = dto.email.toLowerCase().trim();
    const { user, workspace } = await this.db.verifyAndPromotePendingRegistration({
      email,
      verifyOtp: (expectedHash) => this.cryptoService.verifyRegistrationOtp(email, dto.otp, expectedHash),
    });

    const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);

    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1000).toISOString(),
    });

    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);

    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'user.registered',
      resourceType: 'user',
      resourceId: user.id,
      correlationId: ctx.correlationId,
      metadata: { workspaceId: workspace.id, emailVerified: true },
    });

    const defaultWorkspaceWithRole = { ...workspace, role: 'Owner' as const };
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        emailVerifiedAt: user.emailVerifiedAt,
        hasPassword: !user.passwordHash.startsWith('!'),
        oauthProviders: (user.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt,
        })),
        createdAt: user.createdAt,
      },
      accessToken,
      refreshToken,
      defaultWorkspace: defaultWorkspaceWithRole,
      workspaces: [defaultWorkspaceWithRole],
    };
  }

  async resendOtp(dto: ResendOtpDto) {
    const email = dto.email.toLowerCase().trim();
    const rawOtp = this.cryptoService.generateNumericOtp(6);
    const newOtpHash = this.cryptoService.hashRegistrationOtp(email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + this.config.otpExpiryMinutes * 60_000).toISOString();
    const resendAvailableAt = new Date(
      nowMs + this.config.otpResendCooldownSeconds * 1000
    ).toISOString();

    const updated = await this.db.resendPendingRegistrationOtp({
      email,
      newOtpHash,
      otpExpiresAt,
      resendAvailableAt,
    });

    await this.emailService.sendRegistrationOtpEmail({
      to: email,
      name: updated.name,
      otp: rawOtp,
      expiryMinutes: this.config.otpExpiryMinutes,
    });

    return {
      ok: true,
      email,
      expiresInSeconds: this.config.otpExpiryMinutes * 60,
      resendCooldownSeconds: this.config.otpResendCooldownSeconds,
      expiresAt: updated.otpExpiresAt,
      resendAvailableAt: updated.resendAvailableAt,
      message: 'A new 6-digit verification code has been sent to your email address.',
    };
  }

  async login(dto: LoginDto, ctx: { userAgent: string; ipAddress: string; correlationId: string }) {
    const user = await this.db.findUserByEmail(dto.email);
    if (
      !user ||
      user.deletionStatus === 'deleting' ||
      this.db.isUserRevokedOrDeleting(user.id) ||
      user.passwordHash.startsWith('!') ||
      !(await this.cryptoService.verifyPassword(dto.password, user.passwordHash))
    ) {
      throw new ApiDomainError(401, 'Unauthorized', 'Invalid email or password');
    }

    const familyId = `fam_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const tokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const refreshToken = this.cryptoService.signRefreshToken(user.id, familyId, tokenId);

    await this.db.createRefreshToken({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash: this.cryptoService.hashOpaqueToken(refreshToken),
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1000).toISOString(),
    });

    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    const workspaces = await this.db.listWorkspacesForUser(user.id);

    if (workspaces[0]) {
      await this.db.appendAuditLog({
        workspaceId: workspaces[0].id,
        actorId: user.id,
        actorType: 'user',
        actorLabel: user.email,
        action: 'user.logged_in',
        resourceType: 'session',
        resourceId: tokenId,
        correlationId: ctx.correlationId,
        metadata: {},
      });
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        hasPassword: !user.passwordHash.startsWith('!'),
        oauthProviders: (user.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt,
        })),
        createdAt: user.createdAt,
      },
      accessToken,
      refreshToken,
      workspaces,
    };
  }

  async refresh(params: {
    rawToken: string;
    userAgent: string;
    ipAddress: string;
  }): Promise<
    | { ok: true; accessToken: string; refreshToken: string }
    | { ok: false; statusCode: number; error: string; message: string; clearCookie: boolean }
  > {
    let decoded;
    try {
      decoded = this.cryptoService.verifyRefreshToken(params.rawToken);
    } catch {
      return {
        ok: false,
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or expired refresh token',
        clearCookie: false,
      };
    }

    const tokenHash = this.cryptoService.hashOpaqueToken(params.rawToken);
    const stored = await this.db.findRefreshTokenByHash(tokenHash);
    if (!stored) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Refresh session not recognized',
        clearCookie: false,
      };
    }

    if (stored.revokedAt) {
      await this.db.revokeRefreshTokenFamily(stored.familyId);
      this.config.logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        'Refresh token reuse detected'
      );
      return {
        ok: false,
        statusCode: 401,
        error: 'TokenReuseDetected',
        message: 'Refresh token reuse detected. Session family has been revoked.',
        clearCookie: true,
      };
    }

    if (stored.expiresAt <= new Date().toISOString()) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Refresh token expired',
        clearCookie: false,
      };
    }

    const user = await this.db.findUserById(decoded.sub);
    if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Unauthorized',
        message: 'User not found',
        clearCookie: true,
      };
    }

    const nextTokenId = `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const nextRefreshToken = this.cryptoService.signRefreshToken(user.id, stored.familyId, nextTokenId);
    await this.db.rotateRefreshToken({
      oldTokenId: stored.id,
      newToken: {
        id: nextTokenId,
        userId: user.id,
        familyId: stored.familyId,
        tokenHash: this.cryptoService.hashOpaqueToken(nextRefreshToken),
        userAgent: params.userAgent || stored.userAgent,
        ipAddress: params.ipAddress,
        expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1000).toISOString(),
      },
    });

    const accessToken = this.cryptoService.signAccessToken(user.id, user.email);
    return { ok: true, accessToken, refreshToken: nextRefreshToken };
  }

  async logout(rawToken?: string): Promise<void> {
    if (rawToken) {
      const stored = await this.db.findRefreshTokenByHash(this.cryptoService.hashOpaqueToken(rawToken));
      if (stored) {
        await this.db.revokeSessionById(stored.userId, stored.id);
      }
    }
  }

  async logoutAll(userId: string): Promise<void> {
    await this.db.revokeAllUserRefreshTokens(userId);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const updated = await this.db.updateUser(userId, { name: dto.name });
    return {
      user: {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        emailVerified: updated.emailVerified,
      },
    };
  }

  async listSessions(userId: string) {
    const sessions = await this.db.listUserActiveSessions(userId);
    return {
      items: sessions.map((s) => ({
        id: s.id,
        familyId: s.familyId,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
      })),
    };
  }

  async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    return this.db.revokeSessionById(userId, sessionId);
  }

  async verifyEmailToken(dto: VerifyEmailTokenDto) {
    const consumed = await this.db.consumeOneTimeToken(
      'email_verify',
      this.cryptoService.hashOpaqueToken(dto.token)
    );
    if (!consumed) {
      throw new ApiDomainError(400, 'InvalidToken', 'Verification token is invalid or expired');
    }
    const updated = await this.db.updateUser(consumed.userId, {
      emailVerified: true,
      emailVerifiedAt: new Date().toISOString(),
    });
    return { ok: true, emailVerified: updated.emailVerified };
  }

  async resendVerification(userId: string) {
    const raw = this.cryptoService.generateSecureToken(24);
    await this.db.createOneTimeToken(
      'email_verify',
      userId,
      this.cryptoService.hashOpaqueToken(raw),
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    );
    return {
      ok: true,
      message: 'Verification email queued',
      devVerificationToken: this.config.isProd ? undefined : raw,
    };
  }

  private resolveFrontendBaseUrl(clientOrigin?: string): string {
    const tryParseOrigin = (candidate: string): string | null => {
      const cleaned = candidate.trim();
      if (!cleaned || cleaned.includes('*')) return null;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (!parsed.hostname || parsed.username || parsed.password) return null;
        return parsed.origin;
      } catch {
        return null;
      }
    };

    const rawTrustedOrigins = (process.env.TRUSTED_ORIGINS || '').trim();
    if (rawTrustedOrigins) {
      for (const entry of rawTrustedOrigins.split(',')) {
        const trimmedEntry = entry.trim();
        if (trimmedEntry) {
          validateOriginUrl(trimmedEntry, 'TRUSTED_ORIGINS');
        }
      }
    }

    const rawFrontend = (process.env.FRONTEND_URL || '').trim();
    if (rawFrontend) {
      return validateOriginUrl(rawFrontend, 'FRONTEND_URL');
    }

    if (clientOrigin) {
      const parsedOrigin = tryParseOrigin(clientOrigin);
      if (parsedOrigin && this.config.trustedOrigins.includes(parsedOrigin)) {
        return parsedOrigin;
      }
    }

    const rawAppUrl = (process.env.APP_URL || '').trim();
    if (rawAppUrl) {
      return validateOriginUrl(rawAppUrl, 'APP_URL');
    }

    const rawPublicUrl = (process.env.PUBLIC_URL || '').trim();
    if (rawPublicUrl) {
      return validateOriginUrl(rawPublicUrl, 'PUBLIC_URL');
    }

    const rawVercelUrl = (process.env.VERCEL_URL || '').trim();
    if (rawVercelUrl) {
      return validateOriginUrl(
        `https://${rawVercelUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`,
        'VERCEL_URL'
      );
    }

    if (this.config.isProd) {
      throw new Error(
        'FRONTEND_URL (or APP_URL / PUBLIC_URL) must be configured as a valid http(s) origin in production for password reset links'
      );
    }

    const configuredBase = this.config.frontendUrl
      ? validateOriginUrl(this.config.frontendUrl, 'FRONTEND_URL')
      : '';
    if (configuredBase) {
      return configuredBase;
    }

    return `http://localhost:${this.config.port}`;
  }

  private sanitizePasswordResetError(err: unknown, rawToken: string | null): string {
    let message = err instanceof Error ? err.message : 'Password reset dispatch failed';
    if (rawToken) {
      message = message.split(rawToken).join('[REDACTED]');
    }
    message = message
      .replace(/token=[^&\s]+/gi, 'token=[REDACTED]')
      .replace(/https?:\/\/\S+\/reset-password\S*/gi, '[REDACTED_URL]')
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    return message.slice(0, 300) || 'Password reset dispatch failed';
  }

  async forgotPassword(dto: ForgotPasswordDto, clientOrigin?: string) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.db.findUserByEmail(email);

    if (user && user.deletionStatus !== 'deleting' && !this.db.isUserRevokedOrDeleting(user.id)) {
      let stage: 'resolve_url' | 'db_token' | 'smtp_send' = 'resolve_url';
      let createdTokenId: string | null = null;
      let rawToken: string | null = null;
      try {
        stage = 'resolve_url';
        const frontendBaseUrl = this.resolveFrontendBaseUrl(clientOrigin);

        stage = 'db_token';
        rawToken = this.cryptoService.generateSecureToken(32);
        const tokenHash = this.cryptoService.hashOpaqueToken(rawToken);
        const expiryMinutes = 60;
        const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000).toISOString();

        await this.db.invalidateUnusedOneTimeTokens('password_reset', user.id);
        const created = await this.db.createOneTimeToken(
          'password_reset',
          user.id,
          tokenHash,
          expiresAt
        );
        createdTokenId = created.id;

        stage = 'smtp_send';
        const resetUrl = `${frontendBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
        await this.emailService.sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
          expiryMinutes,
        });
      } catch (err) {
        if (createdTokenId) {
          await this.db.deleteOneTimeTokenById('password_reset', createdTokenId).catch(() => undefined);
        }
        const safeError = this.sanitizePasswordResetError(err, rawToken);
        const errorCode =
          err &&
          typeof err === 'object' &&
          'code' in err &&
          typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : undefined;
        this.config.logger.error(
          {
            stage,
            errorName: err instanceof Error ? err.name : 'UnknownError',
            errorCode,
            error: safeError,
          },
          'Failed to process password reset email delivery'
        );

        if (stage === 'resolve_url') {
          throw new ApiDomainError(
            500,
            'PasswordResetConfigurationError',
            this.config.isProd
              ? 'Password reset is temporarily unavailable due to a configuration error.'
              : safeError
          );
        }
        if (stage === 'db_token') {
          throw new ApiDomainError(
            500,
            'PasswordResetStorageError',
            'Unable to create a password reset request right now. Please try again later.'
          );
        }
        throw new ApiDomainError(
          503,
          'PasswordResetEmailDeliveryError',
          'Unable to send the password reset email right now. Please try again later.'
        );
      }
    }

    return {
      ok: true,
      message: 'If an account matches that email, a password reset link has been sent.',
    };
  }

  async resetPassword(dto: ResetPasswordDto, correlationId = '') {
    const tokenHash = this.cryptoService.hashOpaqueToken(dto.token.trim());
    const consumed = await this.db.consumeOneTimeToken('password_reset', tokenHash);
    if (!consumed) {
      throw new ApiDomainError(400, 'InvalidToken', 'Password reset token is invalid or expired');
    }

    const user = await this.db.findUserById(consumed.userId);
    if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
      throw new ApiDomainError(400, 'InvalidToken', 'Password reset token is invalid or expired');
    }

    const passwordHash = await this.cryptoService.hashPassword(dto.newPassword);
    await this.db.updateUser(consumed.userId, { passwordHash });
    await this.db.revokeAllUserRefreshTokens(consumed.userId);

    const workspaces = await this.db.listWorkspacesForUser(consumed.userId);
    if (workspaces[0]) {
      await this.db.appendAuditLog({
        workspaceId: workspaces[0].id,
        actorId: consumed.userId,
        actorType: 'user',
        actorLabel: user.email,
        action: 'user.password_reset',
        resourceType: 'user',
        resourceId: consumed.userId,
        correlationId,
        metadata: { sessionsRevoked: true },
      });
    }

    return {
      ok: true,
      message: 'Your password has been updated. All existing sessions have been signed out.',
    };
  }

  async changePassword(user: UserDoc, dto: ChangePasswordDto) {
    if (user.passwordHash.startsWith('!')) {
      throw new ApiDomainError(
        400,
        'PasswordNotSet',
        'This account uses OAuth sign-in and has no password yet. Use Forgot Password to set one.'
      );
    }
    if (!(await this.cryptoService.verifyPassword(dto.currentPassword, user.passwordHash))) {
      throw new ApiDomainError(401, 'Unauthorized', 'Current password is incorrect');
    }
    const passwordHash = await this.cryptoService.hashPassword(dto.newPassword);
    await this.db.updateUser(user.id, { passwordHash });
    await this.db.revokeAllUserRefreshTokens(user.id);
    return { ok: true };
  }
}
