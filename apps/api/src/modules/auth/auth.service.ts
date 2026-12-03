import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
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
    const normalizeValidUrl = (candidate: string): string | null => {
      if (!candidate) return null;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.origin;
      } catch {
        return null;
      }
    };

    const explicitFrontend = normalizeValidUrl((process.env.FRONTEND_URL || '').trim());
    if (explicitFrontend) {
      return explicitFrontend;
    }

    if (clientOrigin) {
      const parsedOrigin = normalizeValidUrl(clientOrigin.trim());
      if (parsedOrigin) {
        const urlObj = new URL(parsedOrigin);
        const isConfiguredOrigin = this.config.corsOrigins.includes(parsedOrigin);
        const isAllowedLocal =
          !this.config.isProd &&
          urlObj.protocol === 'http:' &&
          (urlObj.hostname === 'localhost' || urlObj.hostname === '127.0.0.1');
        const isAllowedPreview =
          urlObj.protocol === 'https:' &&
          (urlObj.hostname.endsWith('.run.app') || urlObj.hostname.endsWith('.vercel.app'));
        if (isConfiguredOrigin || isAllowedLocal || isAllowedPreview) {
          return parsedOrigin;
        }
      }
    }

    const configuredBase = normalizeValidUrl(this.config.frontendUrl);
    if (configuredBase) {
      return configuredBase;
    }

    if (this.config.isProd) {
      throw new Error('FRONTEND_URL or APP_URL must be configured in production for password reset links');
    }

    return `http://localhost:${this.config.port}`;
  }

  async forgotPassword(dto: ForgotPasswordDto, clientOrigin?: string) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.db.findUserByEmail(email);

    if (user && user.deletionStatus !== 'deleting' && !this.db.isUserRevokedOrDeleting(user.id)) {
      let createdTokenId: string | null = null;
      try {
        const frontendBaseUrl = this.resolveFrontendBaseUrl(clientOrigin);
        const rawToken = this.cryptoService.generateSecureToken(32);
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
        this.config.logger.error(
          { error: err instanceof Error ? err.message : 'Password reset dispatch failed' },
          'Failed to process password reset email delivery'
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
