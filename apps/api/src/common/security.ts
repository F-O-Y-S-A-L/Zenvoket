import crypto from 'node:crypto';
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import jwt from 'jsonwebtoken';
import type { Model } from 'mongoose';
import { loadConfig, type HookRelayEnvConfig } from '@hookrelay/config';
import type { WorkspaceRole } from '@hookrelay/shared';
import { ApiKeySchema, MembershipSchema, UserSchema } from '../schemas/index.js';

export const WORKSPACE_ROLE_KEY = 'hookrelay:workspace_role';
export const RequireWorkspaceRole = (role: WorkspaceRole) => SetMetadata(WORKSPACE_ROLE_KEY, role);

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  Viewer: 1,
  Developer: 2,
  Admin: 3,
  Owner: 4,
};

export interface RequestAuthContext {
  kind: 'user' | 'api_key';
  userId?: string;
  userEmail?: string;
  workspaceId?: string;
  role?: WorkspaceRole;
  apiKeyId?: string;
  apiKeyScopes?: string[];
}

export interface AuthedRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string>;
  auth?: RequestAuthContext;
}

export function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const val = headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0];
  return val;
}

export function getApiConfig(): HookRelayEnvConfig {
  return loadConfig();
}

export function parseIsoDateOrThrow(raw: string | undefined, field: string): Date | undefined {
  if (!raw) return undefined;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) {
    throw new BadRequestException(`Query parameter "${field}" must be a valid ISO-8601 timestamp`);
  }
  return new Date(parsed);
}

export function parsePositiveIntOrDefault(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new BadRequestException(`Query parameter "limit" must be an integer between 1 and ${max}`);
  }
  return Math.min(n, max);
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@InjectModel('User') private readonly userModel: Model<Record<string, unknown>>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const authHeader = getHeaderValue(req.headers, 'authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Bearer access token required');
    }
    const token = authHeader.slice(7).trim();
    if (!token || token.startsWith('hr_live_')) {
      throw new UnauthorizedException('User JWT required');
    }
    const cfg = getApiConfig();
    let decoded: { sub?: string; email?: string; type?: string };
    try {
      decoded = jwt.verify(token, cfg.jwtAccessSecret) as { sub?: string; email?: string; type?: string };
      if (!decoded.sub || (decoded.type && decoded.type !== 'access')) {
        throw new UnauthorizedException('Invalid access token');
      }
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const user = (await this.userModel
      .findOne({ id: decoded.sub }, { id: 1, email: 1, deletionStatus: 1 })
      .lean()) as unknown as { id: string; email: string; deletionStatus?: string | null } | null;

    if (!user || user.deletionStatus === 'deleting') {
      throw new UnauthorizedException('User account not found');
    }

    req.auth = {
      kind: 'user',
      userId: user.id,
      userEmail: user.email,
    };
    return true;
  }
}

@Injectable()
export class WorkspaceRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectModel('Membership') private readonly memModel: Model<Record<string, unknown>>
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const minRole =
      this.reflector.getAllAndOverride<WorkspaceRole>(WORKSPACE_ROLE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) || 'Viewer';

    if (req.auth?.kind === 'api_key' && req.auth.workspaceId) {
      return ROLE_WEIGHT['Developer'] >= ROLE_WEIGHT[minRole];
    }

    if (!req.auth?.userId) {
      throw new UnauthorizedException('Authentication required');
    }

    const workspaceId = getHeaderValue(req.headers, 'x-workspace-id')?.trim() || req.params?.workspaceId?.trim();
    if (!workspaceId) {
      throw new BadRequestException('X-Workspace-Id header is required');
    }

    const membership = (await this.memModel
      .findOne({ workspaceId, userId: req.auth.userId })
      .lean()) as unknown as { role?: WorkspaceRole } | null;

    if (!membership || !membership.role) {
      throw new ForbiddenException('Workspace access denied');
    }

    if (ROLE_WEIGHT[membership.role] < ROLE_WEIGHT[minRole]) {
      throw new ForbiddenException(`Role ${minRole} or higher is required`);
    }

    req.auth.workspaceId = workspaceId;
    req.auth.role = membership.role;
    return true;
  }
}

@Injectable()
export class EventIngestorGuard implements CanActivate {
  constructor(
    @InjectModel('ApiKey') private readonly keyModel: Model<Record<string, unknown>>,
    @InjectModel('Membership') private readonly memModel: Model<Record<string, unknown>>
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const cfg = getApiConfig();
    const xApiKey = getHeaderValue(req.headers, 'x-api-key')?.trim();
    const authHeader = getHeaderValue(req.headers, 'authorization')?.trim();
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const candidateKey = xApiKey || (bearer.startsWith('hr_live_') ? bearer : '');

    if (candidateKey) {
      const keyHash = crypto.createHmac('sha256', cfg.apiKeyPepper).update(candidateKey).digest('hex');
      const keyDoc = (await this.keyModel
        .findOne({ keyHash, revokedAt: null })
        .lean()) as unknown as {
        id: string;
        workspaceId: string;
        scopes?: string[];
        expiresAt?: string | null;
      } | null;

      if (!keyDoc) {
        throw new UnauthorizedException('Invalid or revoked API key');
      }
      if (keyDoc.expiresAt && keyDoc.expiresAt <= new Date().toISOString()) {
        throw new UnauthorizedException('API key has expired');
      }
      const scopes = keyDoc.scopes || [];
      if (!scopes.includes('*') && !scopes.includes('events:write')) {
        throw new ForbiddenException('API key lacks events:write scope');
      }

      void this.keyModel.updateOne({ id: keyDoc.id }, { $set: { lastUsedAt: new Date().toISOString() } }).catch(() => undefined);
      req.auth = {
        kind: 'api_key',
        workspaceId: keyDoc.workspaceId,
        role: 'Developer',
        apiKeyId: keyDoc.id,
        apiKeyScopes: scopes,
      };
      return true;
    }

    if (!bearer) {
      throw new UnauthorizedException('Valid workspace API key or bearer JWT required');
    }

    let userId: string;
    try {
      const decoded = jwt.verify(bearer, cfg.jwtAccessSecret) as { sub?: string; type?: string };
      if (!decoded.sub || (decoded.type && decoded.type !== 'access')) {
        throw new UnauthorizedException('Invalid access token');
      }
      userId = decoded.sub;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const workspaceId = getHeaderValue(req.headers, 'x-workspace-id')?.trim();
    if (!workspaceId) {
      throw new BadRequestException('X-Workspace-Id header is required');
    }

    const membership = (await this.memModel
      .findOne({ workspaceId, userId })
      .lean()) as unknown as { role?: WorkspaceRole } | null;

    if (!membership || !membership.role) {
      throw new ForbiddenException('Workspace access denied');
    }
    if (ROLE_WEIGHT[membership.role] < ROLE_WEIGHT['Developer']) {
      throw new ForbiddenException('Developer role or higher is required to ingest events');
    }

    req.auth = {
      kind: 'user',
      userId,
      workspaceId,
      role: membership.role,
    };
    return true;
  }
}

export const SecurityModelsImport = MongooseModule.forFeature([
  { name: 'Membership', schema: MembershipSchema },
  { name: 'ApiKey', schema: ApiKeySchema },
  { name: 'User', schema: UserSchema },
]);
