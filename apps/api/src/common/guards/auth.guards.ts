import {
  Injectable,
  Inject,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { CryptoService } from '../crypto.service.js';
import { WORKSPACE_ROLE_KEY, WORKSPACE_USE_PARAM_ID_KEY } from '../decorators/auth.decorators.js';
import { ROLE_WEIGHT, type RequestWithContext, type WorkspaceRole } from '../types.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';

@Injectable()
export class UserAuthGuard implements CanActivate {
  constructor(
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest<RequestWithContext>();
    const res = httpCtx.getResponse<Response>();

    const authHeader = req.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized', message: 'Bearer access token required' });
      return false;
    }

    const token = authHeader.slice(7).trim();
    if (token.startsWith('hr_live_')) {
      res.status(401).json({ error: 'Unauthorized', message: 'User JWT required for this route' });
      return false;
    }

    try {
      const payload = this.cryptoService.verifyAccessToken(token);
      if (this.db.isUserRevokedOrDeleting(payload.sub)) {
        res.status(401).json({ error: 'Unauthorized', message: 'User account has been deleted' });
        return false;
      }

      const user = await this.db.findUserById(payload.sub);
      if (!user || user.deletionStatus === 'deleting' || this.db.isUserRevokedOrDeleting(user.id)) {
        res.status(401).json({ error: 'Unauthorized', message: 'User account not found' });
        return false;
      }

      req.auth = {
        kind: 'user',
        user,
        correlationId: req.correlationId || '',
      };
      return true;
    } catch {
      res.status(401).json({ error: 'Unauthorized', message: 'Invalid or expired access token' });
      return false;
    }
  }
}

@Injectable()
export class EventIngestorAuthGuard implements CanActivate {
  constructor(
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(UserAuthGuard) private readonly userAuthGuard: UserAuthGuard
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest<RequestWithContext>();
    const res = httpCtx.getResponse<Response>();

    const xApiKey = req.get('x-api-key');
    const authHeader = req.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const candidateKey = xApiKey || (bearer.startsWith('hr_live_') ? bearer : '');

    if (candidateKey) {
      const keyHash = this.cryptoService.hashApiKey(candidateKey);
      const keyDoc = await this.db.findApiKeyByHash(keyHash);
      if (!keyDoc || keyDoc.revokedAt) {
        res.status(401).json({ error: 'Unauthorized', message: 'Invalid or revoked API key' });
        return false;
      }
      if (keyDoc.expiresAt && keyDoc.expiresAt <= new Date().toISOString()) {
        res.status(401).json({ error: 'Unauthorized', message: 'API key has expired' });
        return false;
      }
      if (!keyDoc.scopes.includes('*') && !keyDoc.scopes.includes('events:write')) {
        res.status(403).json({ error: 'Forbidden', message: 'API key lacks events:write scope' });
        return false;
      }
      void this.db.touchApiKeyLastUsed(keyDoc.id);
      req.auth = {
        kind: 'api_key',
        apiKey: {
          id: keyDoc.id,
          workspaceId: keyDoc.workspaceId,
          name: keyDoc.name,
          scopes: keyDoc.scopes,
        },
        correlationId: req.correlationId || '',
      };
      return true;
    }

    return this.userAuthGuard.canActivate(context);
  }
}

@Injectable()
export class WorkspaceAccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DatabaseService) private readonly db: DatabaseService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest<RequestWithContext>();
    const res = httpCtx.getResponse<Response>();

    if (req.auth?.kind === 'api_key' && req.auth.apiKey) {
      req.workspaceAccess = {
        workspaceId: req.auth.apiKey.workspaceId,
        role: 'Developer',
      };
      return true;
    }

    const user = req.auth?.user;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized', message: 'Authentication required' });
      return false;
    }

    const minRole =
      this.reflector.getAllAndOverride<WorkspaceRole>(WORKSPACE_ROLE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) || 'Viewer';
    const useParamId = Boolean(
      this.reflector.getAllAndOverride<boolean>(WORKSPACE_USE_PARAM_ID_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    );

    const workspaceId = (useParamId ? String(req.params.id || '') : req.get('x-workspace-id')?.trim()) || '';
    if (!workspaceId) {
      res.status(400).json({ error: 'Bad Request', message: 'X-Workspace-Id header is required' });
      return false;
    }

    const membership = await this.db.getWorkspaceMembership(workspaceId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'Forbidden', message: 'Workspace access denied' });
      return false;
    }

    if (ROLE_WEIGHT[membership.role] < ROLE_WEIGHT[minRole]) {
      res.status(403).json({
        error: 'Forbidden',
        message: `Role ${minRole} or higher is required for this action`,
      });
      return false;
    }

    req.workspaceAccess = {
      workspaceId,
      role: membership.role,
    };
    return true;
  }
}
