import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Module,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { InjectConnection, InjectModel, MongooseModule } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import * as argon2 from 'argon2';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Connection, Model } from 'mongoose';
import nodemailer from 'nodemailer';
import { getApiConfig, JwtAuthGuard, SecurityModelsImport, type AuthedRequest } from '../../common/security.js';
import {
  ApiKeySchema,
  AuditLogSchema,
  DeliveryAttemptSchema,
  DeliverySchema,
  EndpointSchema,
  EventSchema,
  MembershipSchema,
  OutboxRecordSchema,
  PendingRegistrationSchema,
  RefreshTokenSchema,
  TestReceiverCaptureSchema,
  TestReceiverConfigSchema,
  UserSchema,
  VerificationTokenSchema,
  WorkspaceInvitationSchema,
  WorkspaceSchema,
} from '../../schemas/index.js';

export class RegisterDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/[A-Z]/, { message: 'Password must include an uppercase letter' })
  @Matches(/[a-z]/, { message: 'Password must include a lowercase letter' })
  @Matches(/[0-9]/, { message: 'Password must include a number' })
  password!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;
}

export class VerifyOtpDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'Verification code must be a 6-digit number' })
  otp!: string;
}

export class ResendOtpDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class RefreshDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}

export class DeleteAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  confirmationText!: string;
}

interface PendingRegRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  otpHash: string;
  otpExpiresAt: string;
  attempts: number;
  maxAttempts: number;
  resendAvailableAt: string;
  otpIssuedAt: string;
}

function hashOtp(pepper: string, email: string, otp: string): string {
  return crypto
    .createHmac('sha256', pepper)
    .update(`hookrelay:reg_otp:v1:${email.toLowerCase().trim()}:${otp.trim()}`)
    .digest('hex');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function dispatchOtpEmail(params: {
  to: string;
  name: string;
  otp: string;
  expiryMinutes: number;
}): Promise<void> {
  const cfg = getApiConfig();
  const transporter = cfg.smtpHost
    ? nodemailer.createTransport({
        host: cfg.smtpHost,
        port: cfg.smtpPort,
        secure: cfg.smtpSecure,
        auth: cfg.smtpUser ? { user: cfg.smtpUser, pass: cfg.smtpPass } : undefined,
      })
    : cfg.nodeEnv === 'production'
      ? (() => {
          throw new Error('SMTP_HOST must be configured in production');
        })()
      : nodemailer.createTransport({ jsonTransport: true });

  const safeName = params.name.trim() || 'there';
  await transporter.sendMail({
    from: cfg.emailFrom,
    to: params.to,
    subject: `Your HookRelay verification code: ${params.otp}`,
    text: `Hi ${safeName},\n\nYour HookRelay 6-digit verification code is: ${params.otp}\n\nThis code expires in ${params.expiryMinutes} minutes.\nNever share this code with anyone.`,
  });
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel('User') private readonly userModel: Model<Record<string, unknown>>,
    @InjectModel('PendingRegistration') private readonly pendingModel: Model<Record<string, unknown>>,
    @InjectModel('RefreshToken') private readonly refreshModel: Model<Record<string, unknown>>,
    @InjectModel('EmailVerificationToken') private readonly emailVerifyModel: Model<Record<string, unknown>>,
    @InjectModel('PasswordResetToken') private readonly pwResetModel: Model<Record<string, unknown>>,
    @InjectModel('Workspace') private readonly wsModel: Model<Record<string, unknown>>,
    @InjectModel('Membership') private readonly memModel: Model<Record<string, unknown>>,
    @InjectModel('WorkspaceInvitation') private readonly invModel: Model<Record<string, unknown>>,
    @InjectModel('ApiKey') private readonly apiKeyModel: Model<Record<string, unknown>>,
    @InjectModel('Endpoint') private readonly endpointModel: Model<Record<string, unknown>>,
    @InjectModel('Event') private readonly eventModel: Model<Record<string, unknown>>,
    @InjectModel('Delivery') private readonly deliveryModel: Model<Record<string, unknown>>,
    @InjectModel('DeliveryAttempt') private readonly attemptModel: Model<Record<string, unknown>>,
    @InjectModel('OutboxRecord') private readonly outboxModel: Model<Record<string, unknown>>,
    @InjectModel('AuditLog') private readonly auditModel: Model<Record<string, unknown>>,
    @InjectModel('TestReceiverConfig') private readonly testCfgModel: Model<Record<string, unknown>>,
    @InjectModel('TestReceiverCapture') private readonly testCapModel: Model<Record<string, unknown>>
  ) {}

  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(@Body() dto: RegisterDto) {
    const cfg = getApiConfig();
    const email = dto.email.toLowerCase().trim();
    const nowIso = new Date().toISOString();

    await this.pendingModel.deleteMany({ otpExpiresAt: { $lte: nowIso } });

    const existing = await this.userModel.findOne({ email }).lean();
    if (existing) throw new ConflictException('Email already registered');

    const existingPending = (await this.pendingModel.findOne({ email }).lean()) as unknown as PendingRegRecord | null;
    if (existingPending) {
      throw new ConflictException({
        error: 'PendingVerificationExists',
        message: 'A verification code has already been sent to this email.',
        email,
        expiresAt: existingPending.otpExpiresAt,
        resendAvailableAt: existingPending.resendAvailableAt,
      });
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const rawOtp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const otpHash = hashOtp(cfg.apiKeyPepper, email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + cfg.otpExpiryMinutes * 60_000).toISOString();
    const resendAvailableAt = new Date(nowMs + cfg.otpResendCooldownSeconds * 1000).toISOString();

    await this.pendingModel.create({
      id: `preg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      email,
      name: dto.name.trim(),
      passwordHash,
      otpHash,
      otpExpiresAt,
      attempts: 0,
      maxAttempts: cfg.otpMaxAttempts,
      resendAvailableAt,
      otpIssuedAt: nowIso,
      expiresAtDate: new Date(nowMs + cfg.otpExpiryMinutes * 60_000 + 24 * 60 * 60 * 1000),
    });

    try {
      await dispatchOtpEmail({
        to: email,
        name: dto.name.trim(),
        otp: rawOtp,
        expiryMinutes: cfg.otpExpiryMinutes,
      });
    } catch (err) {
      await this.pendingModel.deleteOne({ email });
      throw err;
    }

    return {
      ok: true,
      verificationRequired: true,
      email,
      expiresInSeconds: cfg.otpExpiryMinutes * 60,
      resendCooldownSeconds: cfg.otpResendCooldownSeconds,
      expiresAt: otpExpiresAt,
      resendAvailableAt,
      message: 'A 6-digit verification code has been sent to your email address.',
    };
  }

  @Post('verify-otp')
  @HttpCode(HttpStatus.CREATED)
  async verifyOtp(@Body() dto: VerifyOtpDto, @Res({ passthrough: true }) res: Response) {
    const cfg = getApiConfig();
    const email = dto.email.toLowerCase().trim();
    const nowIso = new Date().toISOString();

    const existingUser = await this.userModel.findOne({ email }).lean();
    if (existingUser) throw new ConflictException('Email already registered');

    const pending = (await this.pendingModel.findOne({ email }).lean()) as unknown as PendingRegRecord | null;
    if (!pending) {
      throw new BadRequestException('Verification code has expired or no pending registration exists.');
    }
    if (pending.otpExpiresAt <= nowIso) {
      await this.pendingModel.deleteOne({ id: pending.id });
      throw new BadRequestException('Verification code has expired. Please register again.');
    }
    if (pending.attempts >= pending.maxAttempts) {
      throw new HttpException(
        'Maximum verification attempts exceeded. Please request a new verification code.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const candidateHash = hashOtp(cfg.apiKeyPepper, email, dto.otp);
    if (!constantTimeHexEqual(candidateHash, pending.otpHash)) {
      const updated = (await this.pendingModel
        .findOneAndUpdate(
          { id: pending.id, attempts: { $lt: pending.maxAttempts } },
          { $inc: { attempts: 1 } },
          { new: true }
        )
        .lean()) as unknown as PendingRegRecord | null;
      const attempts = updated ? updated.attempts : pending.maxAttempts;
      if (attempts >= pending.maxAttempts) {
        throw new HttpException(
          'Maximum verification attempts exceeded. Please request a new verification code.',
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
      const remaining = Math.max(0, pending.maxAttempts - attempts);
      throw new BadRequestException(`Invalid verification code. ${remaining} attempt(s) remaining.`);
    }

    const session = await this.connection.startSession();
    let userId = '';
    let wsId = '';
    try {
      await session.withTransaction(async () => {
        const consumed = await this.pendingModel
          .findOneAndDelete({
            id: pending.id,
            otpHash: pending.otpHash,
            otpExpiresAt: { $gt: nowIso },
            attempts: { $lt: pending.maxAttempts },
          })
          .session(session)
          .lean();
        if (!consumed) {
          throw new BadRequestException('Verification code is invalid, expired, or already used.');
        }

        userId = `usr_${crypto.randomUUID().slice(0, 16)}`;
        wsId = `ws_${crypto.randomUUID().slice(0, 16)}`;
        const wsName = `${pending.name}'s Workspace`;
        const wsSlug = `ws-${crypto.randomBytes(3).toString('hex')}`;

        await this.userModel.create(
          [
            {
              id: userId,
              email: pending.email,
              name: pending.name,
              passwordHash: pending.passwordHash,
              emailVerified: true,
              emailVerifiedAt: nowIso,
            },
          ],
          { session }
        );
        await this.wsModel.create(
          [
            {
              id: wsId,
              name: wsName,
              slug: wsSlug,
              ownerId: userId,
            },
          ],
          { session }
        );
        await this.memModel.create(
          [
            {
              id: `mem_${crypto.randomUUID().slice(0, 16)}`,
              workspaceId: wsId,
              userId,
              role: 'Owner',
            },
          ],
          { session }
        );
      });
    } finally {
      await session.endSession();
    }

    const familyId = `fam_${crypto.randomUUID().slice(0, 12)}`;
    const tokenId = `rt_${crypto.randomUUID().slice(0, 12)}`;
    const refreshToken = jwt.sign(
      { sub: userId, familyId, tokenId, type: 'refresh' },
      cfg.jwtRefreshSecret,
      { expiresIn: '7d' }
    );
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    await this.refreshModel.create({
      id: tokenId,
      userId,
      familyId,
      tokenHash,
      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
    });
    const accessToken = jwt.sign({ sub: userId, email, type: 'access' }, cfg.jwtAccessSecret, {
      expiresIn: '15m',
    });
    res.cookie('hr_refresh_token', refreshToken, {
      httpOnly: true,
      secure: cfg.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 7 * 86400_000,
    });

    const createdWs = (await this.wsModel.findOne({ id: wsId }).lean()) as Record<string, unknown> | null;
    const defaultWorkspace = {
      id: wsId,
      name: typeof createdWs?.name === 'string' ? createdWs.name : `${pending.name}'s Workspace`,
      slug: typeof createdWs?.slug === 'string' ? createdWs.slug : wsId,
      ownerId: userId,
      role: 'Owner' as const,
      createdAt: nowIso,
    };

    return {
      user: { id: userId, email, name: pending.name, emailVerified: true, emailVerifiedAt: nowIso },
      accessToken,
      refreshToken,
      defaultWorkspaceId: wsId,
      defaultWorkspace,
      workspaces: [defaultWorkspace],
    };
  }

  @Post('resend-otp')
  async resendOtp(@Body() dto: ResendOtpDto) {
    const cfg = getApiConfig();
    const email = dto.email.toLowerCase().trim();
    const nowIso = new Date().toISOString();
    const retentionCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    await this.pendingModel.deleteMany({ otpExpiresAt: { $lte: retentionCutoff } });

    const existingUser = await this.userModel.findOne({ email }).lean();
    if (existingUser) throw new ConflictException('Account is already verified');

    const pending = (await this.pendingModel.findOne({ email }).lean()) as unknown as PendingRegRecord | null;
    if (!pending) {
      throw new NotFoundException('No active pending registration found for this email.');
    }

    if (pending.resendAvailableAt > nowIso) {
      const retryAfterSeconds = Math.max(1, Math.ceil((Date.parse(pending.resendAvailableAt) - Date.now()) / 1000));
      throw new HttpException(
        {
          error: 'CooldownActive',
          message: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    const rawOtp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const newOtpHash = hashOtp(cfg.apiKeyPepper, email, rawOtp);
    const nowMs = Date.now();
    const otpExpiresAt = new Date(nowMs + cfg.otpExpiryMinutes * 60_000).toISOString();
    const resendAvailableAt = new Date(nowMs + cfg.otpResendCooldownSeconds * 1000).toISOString();

    await this.pendingModel.updateOne(
      { id: pending.id },
      {
        $set: {
          otpHash: newOtpHash,
          otpExpiresAt,
          expiresAtDate: new Date(nowMs + cfg.otpExpiryMinutes * 60_000 + 24 * 60 * 60 * 1000),
          attempts: 0,
          resendAvailableAt,
          otpIssuedAt: nowIso,
        },
      }
    );

    await dispatchOtpEmail({
      to: email,
      name: pending.name,
      otp: rawOtp,
      expiryMinutes: cfg.otpExpiryMinutes,
    });

    return {
      ok: true,
      email,
      expiresInSeconds: cfg.otpExpiryMinutes * 60,
      resendCooldownSeconds: cfg.otpResendCooldownSeconds,
      expiresAt: otpExpiresAt,
      resendAvailableAt,
      message: 'A new 6-digit verification code has been sent to your email address.',
    };
  }

  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const cfg = getApiConfig();
    const user = (await this.userModel.findOne({ email: dto.email.toLowerCase().trim() }).lean()) as unknown as {
      id: string;
      email: string;
      name: string;
      passwordHash: string;
      emailVerified?: boolean;
      deletionStatus?: string | null;
    } | null;
    if (!user || user.deletionStatus === 'deleting' || !(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const familyId = `fam_${crypto.randomUUID().slice(0, 12)}`;
    const tokenId = `rt_${crypto.randomUUID().slice(0, 12)}`;
    const refreshToken = jwt.sign(
      { sub: user.id, familyId, tokenId, type: 'refresh' },
      cfg.jwtRefreshSecret,
      { expiresIn: '7d' }
    );
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    await this.refreshModel.create({
      id: tokenId,
      userId: user.id,
      familyId,
      tokenHash,
      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
    });
    const accessToken = jwt.sign({ sub: user.id, email: user.email, type: 'access' }, cfg.jwtAccessSecret, {
      expiresIn: '15m',
    });
    res.cookie('hr_refresh_token', refreshToken, {
      httpOnly: true,
      secure: cfg.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 7 * 86400_000,
    });
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: Boolean(user.emailVerified),
      },
      accessToken,
      refreshToken,
    };
  }

  @Post('refresh')
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cfg = getApiConfig();
    const rawToken =
      dto.refreshToken ||
      ((req as Request & { cookies?: Record<string, string> }).cookies?.hr_refresh_token ?? '');
    if (!rawToken) throw new BadRequestException('refreshToken required');

    try {
      const decoded = jwt.verify(rawToken, cfg.jwtRefreshSecret) as { sub?: string; type?: string };
      if (!decoded.sub || decoded.type !== 'refresh') {
        throw new UnauthorizedException('Invalid refresh token');
      }
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const stored = (await this.refreshModel.findOne({ tokenHash }).lean()) as unknown as {
      id: string;
      userId: string;
      familyId: string;
      revokedAt?: string | null;
      expiresAt: string;
    } | null;
    if (!stored) throw new UnauthorizedException('Unknown refresh token');
    if (stored.revokedAt) {
      await this.refreshModel.updateMany(
        { familyId: stored.familyId },
        { $set: { revokedAt: new Date().toISOString() } }
      );
      throw new UnauthorizedException('Refresh token reuse detected; family revoked');
    }
    if (stored.expiresAt <= new Date().toISOString()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    const user = (await this.userModel.findOne({ id: stored.userId }).lean()) as unknown as {
      id: string;
      email: string;
      deletionStatus?: string | null;
    } | null;
    if (!user || user.deletionStatus === 'deleting') throw new UnauthorizedException('User account not found');

    const nextId = `rt_${crypto.randomUUID().slice(0, 12)}`;
    const nextRaw = jwt.sign(
      { sub: stored.userId, familyId: stored.familyId, tokenId: nextId, type: 'refresh' },
      cfg.jwtRefreshSecret,
      { expiresIn: '7d' }
    );
    await this.refreshModel.updateOne({ id: stored.id }, { $set: { revokedAt: new Date().toISOString() } });
    await this.refreshModel.create({
      id: nextId,
      userId: stored.userId,
      familyId: stored.familyId,
      tokenHash: crypto.createHash('sha256').update(nextRaw).digest('hex'),
      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
    });
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email, type: 'access' },
      cfg.jwtAccessSecret,
      { expiresIn: '15m' }
    );
    res.cookie('hr_refresh_token', nextRaw, {
      httpOnly: true,
      secure: cfg.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 7 * 86400_000,
    });
    return { accessToken, refreshToken: nextRaw };
  }

  @Post('logout')
  async logout(@Body() dto: LogoutDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawToken =
      dto.refreshToken ||
      ((req as Request & { cookies?: Record<string, string> }).cookies?.hr_refresh_token ?? '');
    if (rawToken) {
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      await this.refreshModel.updateOne({ tokenHash }, { $set: { revokedAt: new Date().toISOString() } });
    }
    res.clearCookie('hr_refresh_token', { path: '/api/v1/auth' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: AuthedRequest) {
    return this.userModel.findOne({ id: req.auth!.userId }, { passwordHash: 0, _id: 0 }).lean();
  }

  private async computeDeletionPreflight(userId: string) {
    const [memberships, ownedWorkspaces] = await Promise.all([
      this.memModel.find({ userId }).lean() as unknown as Promise<Array<{ workspaceId: string; role: string }>>,
      this.wsModel.find({ ownerId: userId }).lean() as unknown as Promise<Array<{ id: string; name: string; slug: string; ownerId: string }>>,
    ]);

    const wsIds = Array.from(new Set([...memberships.map((m) => m.workspaceId), ...ownedWorkspaces.map((w) => w.id)]));
    const blockingOwnedSharedWorkspaces: Array<{
      workspaceId: string;
      workspaceName: string;
      workspaceSlug: string;
      memberCount: number;
      eligibleTransferTargets: Array<{ userId: string; name: string; email: string; role: string }>;
    }> = [];
    const soloWorkspacesToDelete: Array<{ workspaceId: string; workspaceName: string; workspaceSlug: string }> = [];
    const sharedMemberWorkspacesToLeave: Array<{
      workspaceId: string;
      workspaceName: string;
      workspaceSlug: string;
      role?: string;
    }> = [];

    for (const wsId of wsIds) {
      const ws = (await this.wsModel.findOne({ id: wsId }).lean()) as unknown as {
        id: string;
        name: string;
        slug: string;
        ownerId: string;
      } | null;
      if (!ws) continue;
      const wsMembers = (await this.memModel.find({ workspaceId: wsId }).lean()) as unknown as Array<{
        userId: string;
        role: string;
      }>;
      const mem = memberships.find((m) => m.workspaceId === wsId);
      const isOwner = ws.ownerId === userId || mem?.role === 'Owner';
      if (isOwner) {
        const otherMembers = wsMembers.filter((m) => m.userId !== userId);
        if (otherMembers.length > 0) {
          const users = (await this.userModel
            .find({ id: { $in: otherMembers.map((m) => m.userId) } }, { id: 1, name: 1, email: 1 })
            .lean()) as unknown as Array<{ id: string; name: string; email: string }>;
          const userMap = new Map(users.map((u) => [u.id, u]));
          blockingOwnedSharedWorkspaces.push({
            workspaceId: ws.id,
            workspaceName: ws.name,
            workspaceSlug: ws.slug,
            memberCount: wsMembers.length,
            eligibleTransferTargets: otherMembers
              .map((m) => {
                const target = userMap.get(m.userId);
                return target ? { userId: target.id, name: target.name, email: target.email, role: m.role } : null;
              })
              .filter((x): x is { userId: string; name: string; email: string; role: string } => Boolean(x)),
          });
        } else {
          soloWorkspacesToDelete.push({ workspaceId: ws.id, workspaceName: ws.name, workspaceSlug: ws.slug });
        }
      } else {
        sharedMemberWorkspacesToLeave.push({
          workspaceId: ws.id,
          workspaceName: ws.name,
          workspaceSlug: ws.slug,
          role: mem?.role,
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

  @Get('account/deletion-preflight')
  @UseGuards(JwtAuthGuard)
  async deletionPreflight(@Req() req: AuthedRequest) {
    return this.computeDeletionPreflight(req.auth!.userId!);
  }

  private async handleAccountDeletion(req: AuthedRequest, dto: DeleteAccountDto, res: Response) {
    if (dto.confirmationText.trim() !== 'DELETE') {
      throw new BadRequestException('Type DELETE exactly to confirm permanent account deletion');
    }
    const userId = req.auth!.userId!;
    const user = (await this.userModel.findOne({ id: userId }).lean()) as unknown as {
      id: string;
      email: string;
      passwordHash: string;
      deletionStatus?: string | null;
    } | null;
    if (!user) throw new NotFoundException('User account not found');
    if (!(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const preflight = await this.computeDeletionPreflight(userId);
    if (!preflight.canDelete && user.deletionStatus !== 'deleting') {
      throw new ConflictException({
        error: 'OwnershipTransferRequired',
        message: 'Transfer ownership of shared workspaces before deleting your account.',
        blockingWorkspaces: preflight.blockingOwnedSharedWorkspaces,
      });
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      this.userModel.updateOne({ id: userId }, { $set: { deletionStatus: 'deleting', deletionStartedAt: nowIso } }),
      this.refreshModel.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: nowIso } }),
    ]);

    const soloIds = preflight.soloWorkspacesToDelete.map((w) => w.workspaceId);
    const sharedIds = preflight.sharedMemberWorkspacesToLeave.map((w) => w.workspaceId);
    const normEmail = user.email.toLowerCase().trim();

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await Promise.all([
          this.refreshModel.deleteMany({ userId }, { session }),
          this.emailVerifyModel.deleteMany({ userId }, { session }),
          this.pwResetModel.deleteMany({ userId }, { session }),
          this.pendingModel.deleteMany({ email: normEmail }, { session }),
          this.apiKeyModel.deleteMany(
            soloIds.length > 0 ? { $or: [{ workspaceId: { $in: soloIds } }, { createdByUserId: userId }] } : { createdByUserId: userId },
            { session }
          ),
          this.invModel.deleteMany(
            soloIds.length > 0
              ? { $or: [{ workspaceId: { $in: soloIds } }, { email: normEmail }, { invitedByUserId: userId }] }
              : { $or: [{ email: normEmail }, { invitedByUserId: userId }] },
            { session }
          ),
          this.memModel.deleteMany(
            soloIds.length > 0 ? { $or: [{ workspaceId: { $in: soloIds } }, { userId }] } : { userId },
            { session }
          ),
          ...(soloIds.length > 0
            ? [
                this.outboxModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.attemptModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.deliveryModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.eventModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.endpointModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.testCapModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.testCfgModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.auditModel.deleteMany({ workspaceId: { $in: soloIds } }, { session }),
                this.wsModel.deleteMany({ id: { $in: soloIds } }, { session }),
              ]
            : []),
        ]);
        if (sharedIds.length > 0) {
          await this.auditModel.updateMany(
            { workspaceId: { $in: sharedIds }, actorId: userId },
            { $set: { actorId: 'deleted_user', actorLabel: '[deleted user]', metadata: {} } },
            { session }
          );
        }
        await this.userModel.deleteOne({ id: userId }, { session });
      });
    } finally {
      await session.endSession();
    }

    res.clearCookie('hr_refresh_token', { path: '/api/v1/auth' });
    return { ok: true, deleted: true, deletedWorkspaceIds: soloIds, leftWorkspaceIds: sharedIds };
  }

  @Delete('account')
  @UseGuards(JwtAuthGuard)
  async deleteAccount(@Req() req: AuthedRequest, @Body() dto: DeleteAccountDto, @Res({ passthrough: true }) res: Response) {
    return this.handleAccountDeletion(req, dto, res);
  }

  @Post('account/delete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async deleteAccountPost(@Req() req: AuthedRequest, @Body() dto: DeleteAccountDto, @Res({ passthrough: true }) res: Response) {
    return this.handleAccountDeletion(req, dto, res);
  }
}

@Module({
  imports: [
    SecurityModelsImport,
    MongooseModule.forFeature([
      { name: 'User', schema: UserSchema },
      { name: 'PendingRegistration', schema: PendingRegistrationSchema },
      { name: 'RefreshToken', schema: RefreshTokenSchema },
      { name: 'EmailVerificationToken', schema: VerificationTokenSchema },
      { name: 'PasswordResetToken', schema: VerificationTokenSchema },
      { name: 'Workspace', schema: WorkspaceSchema },
      { name: 'Membership', schema: MembershipSchema },
      { name: 'WorkspaceInvitation', schema: WorkspaceInvitationSchema },
      { name: 'ApiKey', schema: ApiKeySchema },
      { name: 'Endpoint', schema: EndpointSchema },
      { name: 'Event', schema: EventSchema },
      { name: 'Delivery', schema: DeliverySchema },
      { name: 'DeliveryAttempt', schema: DeliveryAttemptSchema },
      { name: 'OutboxRecord', schema: OutboxRecordSchema },
      { name: 'AuditLog', schema: AuditLogSchema },
      { name: 'TestReceiverConfig', schema: TestReceiverConfigSchema },
      { name: 'TestReceiverCapture', schema: TestReceiverCaptureSchema },
    ]),
  ],
  controllers: [AuthController],
  providers: [JwtAuthGuard],
})
export class AuthModule {}
