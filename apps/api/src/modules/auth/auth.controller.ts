import crypto from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CryptoService } from '../../common/crypto.service.js';
import { CurrentAuth } from '../../common/decorators/auth.decorators.js';
import { ApiDomainError } from '../../common/errors.js';
import { UserAuthGuard } from '../../common/guards/auth.guards.js';
import {
  clearRefreshCookie,
  getClientIp,
  setRefreshCookie,
  verifyCsrfForCookieRequest,
} from '../../common/http-helpers.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthContext, OAuthProvider, RequestWithContext } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { RateLimiterService } from '../../infrastructure/rate-limit/rate-limiter.service.js';
import { OAuthService } from '../oauth/oauth.service.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AuthService } from './auth.service.js';
import {
  changePasswordSchema,
  deleteAccountReauthExchangeSchema,
  deleteAccountSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendOtpSchema,
  resetPasswordSchema,
  updateProfileSchema,
  verifyEmailTokenSchema,
  verifyOtpSchema,
  type ChangePasswordDto,
  type DeleteAccountDto,
  type DeleteAccountReauthExchangeDto,
  type ForgotPasswordDto,
  type LoginDto,
  type RegisterDto,
  type ResendOtpDto,
  type ResetPasswordDto,
  type UpdateProfileDto,
  type VerifyEmailTokenDto,
  type VerifyOtpDto,
} from './dto/auth.dto.js';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(AccountDeletionService) private readonly accountDeletionService: AccountDeletionService,
    @Inject(OAuthService) private readonly oauthService: OAuthService,
    @Inject(RateLimiterService) private readonly rateLimiter: RateLimiterService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService
  ) {}

  @Post('register')
  @HttpCode(202)
  async register(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (!(await this.rateLimiter.applyRateLimit(req, res, `auth:reg:${getClientIp(req)}`, 20, 60_000))) {
      return;
    }
    const dto: RegisterDto = new ZodValidationPipe(registerSchema).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (!(await this.rateLimiter.applyRateLimit(req, res, `auth:reg:email:${email}`, 10, 60_000))) {
      return;
    }
    return this.authService.register(dto);
  }

  @Post('verify-otp')
  @HttpCode(201)
  async verifyOtp(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:verify-otp:${getClientIp(req)}`,
        30,
        60_000
      ))
    ) {
      return;
    }
    const dto: VerifyOtpDto = new ZodValidationPipe(
      verifyOtpSchema,
      (first) => first || 'Valid email and 6-digit OTP are required'
    ).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:verify-otp:email:${email}`,
        15,
        60_000
      ))
    ) {
      return;
    }
    const result = await this.authService.verifyOtp(dto, {
      userAgent: req.get('user-agent') || 'unknown',
      ipAddress: getClientIp(req),
      correlationId: req.correlationId || '',
    });
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
    return result;
  }

  @Post('resend-otp')
  @HttpCode(200)
  async resendOtp(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:resend-otp:${getClientIp(req)}`,
        15,
        60_000
      ))
    ) {
      return;
    }
    const dto: ResendOtpDto = new ZodValidationPipe(
      resendOtpSchema,
      () => 'Valid email address is required'
    ).transform(rawBody);
    const email = dto.email.toLowerCase().trim();
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:resend-otp:email:${email}`,
        10,
        60_000
      ))
    ) {
      return;
    }
    return this.authService.resendOtp(dto);
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(req, res, `auth:login:${getClientIp(req)}`, 30, 60_000))
    ) {
      return;
    }
    const dto: LoginDto = new ZodValidationPipe(loginSchema).transform(rawBody);
    const result = await this.authService.login(dto, {
      userAgent: req.get('user-agent') || 'unknown',
      ipAddress: getClientIp(req),
      correlationId: req.correlationId || '',
    });
    setRefreshCookie(res, result.refreshToken, this.config.refreshTokenTtlSeconds);
    return result;
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: unknown }
  ) {
    const cookieToken = req.cookies?.hr_refresh_token as string | undefined;
    const bodyToken = typeof body?.refreshToken === 'string' ? body.refreshToken : undefined;
    if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      res.status(403);
      return { error: 'Forbidden', message: 'CSRF origin verification failed' };
    }

    const rawToken = bodyToken || cookieToken;
    if (!rawToken) {
      res.status(401);
      return { error: 'Unauthorized', message: 'Refresh token required' };
    }

    const outcome = await this.authService.refresh({
      rawToken,
      userAgent: req.get('user-agent') || 'unknown',
      ipAddress: getClientIp(req),
    });

    if (!outcome.ok) {
      if (outcome.clearCookie) clearRefreshCookie(res);
      res.status(outcome.statusCode);
      return { error: outcome.error, message: outcome.message };
    }

    setRefreshCookie(res, outcome.refreshToken, this.config.refreshTokenTtlSeconds);
    return { accessToken: outcome.accessToken, refreshToken: outcome.refreshToken };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: unknown }
  ) {
    const cookieToken = req.cookies?.hr_refresh_token as string | undefined;
    const bodyToken = typeof body?.refreshToken === 'string' ? body.refreshToken : undefined;
    if (cookieToken && !bodyToken && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      res.status(403);
      return { error: 'Forbidden', message: 'CSRF origin verification failed' };
    }

    await this.authService.logout(bodyToken || cookieToken);
    clearRefreshCookie(res);
    return { ok: true };
  }

  @Post('logout-all')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async logoutAll(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.authService.logoutAll(auth.user!.id);
    clearRefreshCookie(res);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(UserAuthGuard)
  getMe(@CurrentAuth() auth: AuthContext) {
    const u = auth.user!;
    return {
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        emailVerifiedAt: u.emailVerifiedAt,
        hasPassword: !u.passwordHash.startsWith('!'),
        oauthProviders: (u.oauthProviders || []).map((p) => ({
          provider: p.provider,
          linkedAt: p.linkedAt,
        })),
        createdAt: u.createdAt,
      },
    };
  }

  @Patch('me')
  @UseGuards(UserAuthGuard)
  async updateMe(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(updateProfileSchema)) dto: UpdateProfileDto
  ) {
    return this.authService.updateProfile(auth.user!.id, dto);
  }

  @Get('sessions')
  @UseGuards(UserAuthGuard)
  async listSessions(@CurrentAuth() auth: AuthContext) {
    return this.authService.listSessions(auth.user!.id);
  }

  @Delete('sessions/:id')
  @UseGuards(UserAuthGuard)
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id') sessionId: string,
    @Res({ passthrough: true }) res: Response
  ) {
    const ok = await this.authService.revokeSession(auth.user!.id, sessionId);
    if (!ok) {
      res.status(404);
      return { error: 'NotFound', message: 'Session not found' };
    }
    return { ok: true };
  }

  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:verify-email:${getClientIp(req)}`,
        20,
        60_000
      ))
    ) {
      return;
    }
    const dto: VerifyEmailTokenDto = new ZodValidationPipe(
      verifyEmailTokenSchema,
      () => 'Verification token is required'
    ).transform(rawBody);
    return this.authService.verifyEmailToken(dto);
  }

  @Post('resend-verification')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async resendVerification(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext
  ) {
    if (!(await this.rateLimiter.applyRateLimit(req, res, `auth:verify:${auth.user!.id}`, 5, 60_000))) {
      return;
    }
    return this.authService.resendVerification(auth.user!.id);
  }

  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(req, res, `auth:forgot:${getClientIp(req)}`, 10, 60_000))
    ) {
      return;
    }
    const dto: ForgotPasswordDto = new ZodValidationPipe(
      forgotPasswordSchema,
      () => 'Valid email required'
    ).transform(rawBody);
    const normalizedEmail = dto.email.toLowerCase().trim();
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:forgot:email:${normalizedEmail}`,
        5,
        60_000
      ))
    ) {
      return;
    }
    return this.authService.forgotPassword(dto, req.get('origin'));
  }

  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @Body() rawBody: unknown
  ) {
    if (
      !(await this.rateLimiter.applyRateLimit(req, res, `auth:reset-pw:${getClientIp(req)}`, 20, 60_000))
    ) {
      return;
    }
    const dto: ResetPasswordDto = new ZodValidationPipe(resetPasswordSchema).transform(rawBody);
    const tokHashPrefix = this.cryptoService.hashOpaqueToken(dto.token.trim()).slice(0, 16);
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:reset-pw:tok:${tokHashPrefix}`,
        10,
        60_000
      ))
    ) {
      return;
    }
    return this.authService.resetPassword(dto, req.correlationId || '');
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(changePasswordSchema)) dto: ChangePasswordDto
  ) {
    return this.authService.changePassword(auth.user!, dto);
  }

  @Get('account/deletion-preflight')
  @UseGuards(UserAuthGuard)
  async getAccountDeletionPreflight(@CurrentAuth() auth: AuthContext) {
    return this.accountDeletionService.getPreflight(auth.user!.id);
  }

  @Post('account/delete-otp')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async requestAccountDeletionOtp(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext
  ) {
    const userId = auth.user!.id;
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:delete-otp:${userId}:${getClientIp(req)}`,
        10,
        60_000
      ))
    ) {
      return;
    }

    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, 'Forbidden', 'CSRF origin verification failed');
    }

    return this.accountDeletionService.requestDeletionEmailOtp(userId);
  }

  @Post('account/delete-reauth/:provider/url')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async createAccountDeletionReauthUrl(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext,
    @Param('provider') rawProvider: string,
    @Query('origin') queryOrigin?: string
  ) {
    const userId = auth.user!.id;
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:delete-reauth-url:${userId}:${getClientIp(req)}`,
        20,
        60_000
      ))
    ) {
      return;
    }

    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, 'Forbidden', 'CSRF origin verification failed');
    }

    const provider: OAuthProvider | null =
      rawProvider === 'google' || rawProvider === 'github' ? rawProvider : null;
    if (!provider) {
      res.status(400);
      return { error: 'ValidationError', message: 'Unsupported OAuth provider' };
    }

    const clientOrigin =
      (typeof queryOrigin === 'string' && queryOrigin.trim()) || req.get('origin') || undefined;
    const stateNonce = crypto.randomBytes(16).toString('base64url');
    const result = await this.oauthService.createAuthorizationUrl({
      provider,
      clientOrigin,
      purpose: 'delete_reauth',
      userId,
      stateNonce,
    });

    res.cookie('hr_oauth_nonce', stateNonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/api/v1/auth/oauth',
      maxAge: 10 * 60_000,
    });

    return {
      url: result.url,
      provider: result.provider,
      redirectUri: result.redirectUri,
    };
  }

  @Post('account/delete-reauth/exchange')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async exchangeAccountDeletionReauthCode(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext,
    @Body() rawBody: unknown
  ) {
    const userId = auth.user!.id;
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:delete-reauth-exch:${userId}:${getClientIp(req)}`,
        20,
        60_000
      ))
    ) {
      return;
    }

    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, 'Forbidden', 'CSRF origin verification failed');
    }

    const dto: DeleteAccountReauthExchangeDto = new ZodValidationPipe(
      deleteAccountReauthExchangeSchema,
      () => 'Valid OAuth re-authentication exchange code is required'
    ).transform(rawBody);

    return this.oauthService.consumeReauthExchangeCode(dto.exchangeCode, userId);
  }

  @Delete('account')
  @UseGuards(UserAuthGuard)
  async deleteAccount(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext,
    @Body() rawBody: unknown
  ) {
    return this.handleAccountDelete(req, res, auth, rawBody);
  }

  @Post('account/delete')
  @HttpCode(200)
  @UseGuards(UserAuthGuard)
  async deleteAccountPost(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
    @CurrentAuth() auth: AuthContext,
    @Body() rawBody: unknown
  ) {
    return this.handleAccountDelete(req, res, auth, rawBody);
  }

  private async handleAccountDelete(
    req: RequestWithContext,
    res: Response,
    auth: AuthContext,
    rawBody: unknown
  ) {
    const userId = auth.user!.id;
    if (
      !(await this.rateLimiter.applyRateLimit(
        req,
        res,
        `auth:delete-account:${userId}:${getClientIp(req)}`,
        10,
        60_000
      ))
    ) {
      return;
    }

    if (req.cookies?.hr_refresh_token && !verifyCsrfForCookieRequest(req, this.config.trustProxy)) {
      throw new ApiDomainError(403, 'Forbidden', 'CSRF origin verification failed');
    }

    const dto: DeleteAccountDto = new ZodValidationPipe(
      deleteAccountSchema,
      (first) => first || 'Verification and confirmation text "DELETE" are required'
    ).transform(rawBody);

    const result = await this.accountDeletionService.deleteAccount({
      userId,
      password: dto.password,
      otp: dto.otp,
      reauthToken: dto.reauthToken,
      confirmationText: dto.confirmationText,
      correlationId: req.correlationId,
    });

    clearRefreshCookie(res);
    return {
      ...result,
      message: 'Your account and associated personal data have been permanently deleted.',
    };
  }
}
