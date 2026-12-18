import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CryptoService } from '../../common/crypto.service.js';
import { ApiDomainError, NotFoundError } from '../../common/errors.js';
import type { UserDoc, WorkspaceRole } from '../../common/types.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { DeliveryEngineService } from '../../infrastructure/queues/delivery-engine.service.js';
import type {
  CreateApiKeyDto,
  CreateInvitationDto,
  CreateWorkspaceDto,
} from './dto/workspaces.dto.js';

@Injectable()
export class WorkspacesService {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(CryptoService) private readonly cryptoService: CryptoService,
    @Inject(DatabaseService) private readonly db: DatabaseService,
    @Inject(DeliveryEngineService) private readonly deliveryEngine: DeliveryEngineService
  ) {}

  async listForUser(userId: string) {
    return this.db.listWorkspacesForUser(userId);
  }

  async createWorkspace(user: UserDoc, dto: CreateWorkspaceDto, correlationId: string) {
    const baseSlug =
      dto.slug ||
      dto.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      'ws';
    const slug = dto.slug ? baseSlug : `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    const { workspace, membership } = await this.db.createWorkspaceWithOwner({
      name: dto.name,
      slug,
      ownerId: user.id,
    });
    await this.db.appendAuditLog({
      workspaceId: workspace.id,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'workspace.created',
      resourceType: 'workspace',
      resourceId: workspace.id,
      correlationId,
      metadata: { name: workspace.name, slug: workspace.slug },
    });
    return { workspace: { ...workspace, role: membership.role } };
  }

  async getWorkspaceDetails(workspaceId: string, role: WorkspaceRole) {
    const [workspace, usage] = await Promise.all([
      this.db.getWorkspaceById(workspaceId),
      this.db.getWorkspaceUsageThisMonth(workspaceId),
    ]);
    return { workspace, role, usage };
  }

  async updateWorkspace(
    workspaceId: string,
    user: UserDoc,
    patch: { name?: string; dlqRetentionDays?: number },
    correlationId: string
  ) {
    const updated = await this.db.updateWorkspace(workspaceId, patch);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'workspace.updated',
      resourceType: 'workspace',
      resourceId: workspaceId,
      correlationId,
      metadata: { name: updated.name, dlqRetentionDays: updated.dlqRetentionDays },
    });
    return { workspace: updated };
  }

  async deleteWorkspace(workspaceId: string) {
    await this.deliveryEngine.cancelDeliveriesForWorkspaces([workspaceId]);
    await this.db.deleteWorkspace(workspaceId);
    return { ok: true };
  }

  async listMembersAndInvitations(workspaceId: string) {
    const [members, invitations] = await Promise.all([
      this.db.listWorkspaceMembers(workspaceId),
      this.db.listWorkspaceInvitations(workspaceId),
    ]);
    return { members, invitations };
  }

  async createInvitation(
    workspaceId: string,
    user: UserDoc,
    dto: CreateInvitationDto,
    correlationId: string
  ) {
    const ws = await this.db.getWorkspaceById(workspaceId);
    const usage = await this.db.getWorkspaceUsageThisMonth(workspaceId);
    if (ws && usage.members >= ws.quotas.maxMembers) {
      throw new ApiDomainError(403, 'QuotaExceeded', 'Workspace member quota reached');
    }

    const rawToken = this.cryptoService.generateSecureToken(24);
    const invitation = await this.db.createInvitation({
      workspaceId,
      email: dto.email,
      role: dto.role,
      invitedByUserId: user.id,
      tokenHash: this.cryptoService.hashOpaqueToken(rawToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });

    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'member.invited',
      resourceType: 'invitation',
      resourceId: invitation.id,
      correlationId,
      metadata: { email: invitation.email, role: invitation.role },
    });

    return {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
      },
      inviteToken: this.config.isProd ? undefined : rawToken,
    };
  }

  async acceptInvitation(user: UserDoc, token: string, correlationId: string) {
    const result = await this.db.acceptInvitation(
      this.cryptoService.hashOpaqueToken(token),
      user.id,
      user.email
    );
    await this.db.appendAuditLog({
      workspaceId: result.invitation.workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'member.joined',
      resourceType: 'membership',
      resourceId: result.membership.id,
      correlationId,
      metadata: { role: result.membership.role },
    });
    return result;
  }

  async updateMemberRole(
    workspaceId: string,
    actor: UserDoc,
    targetUserId: string,
    newRole: 'Admin' | 'Developer' | 'Viewer',
    correlationId: string
  ) {
    const targetMembership = await this.db.getWorkspaceMembership(workspaceId, targetUserId);
    if (!targetMembership) {
      throw new NotFoundError('Member not found');
    }
    if (targetMembership.role === 'Owner') {
      throw new ApiDomainError(400, 'BadRequest', 'Use ownership transfer to change Owner role');
    }
    const updated = await this.db.updateMemberRole(workspaceId, targetUserId, newRole);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: actor.id,
      actorType: 'user',
      actorLabel: actor.email,
      action: 'member.role_changed',
      resourceType: 'membership',
      resourceId: updated.id,
      correlationId,
      metadata: { targetUserId, newRole },
    });
    return { membership: updated };
  }

  async removeMember(workspaceId: string, actor: UserDoc, targetUserId: string, correlationId: string) {
    const target = await this.db.getWorkspaceMembership(workspaceId, targetUserId);
    if (!target) {
      throw new NotFoundError('Member not found');
    }
    if (target.role === 'Owner') {
      throw new ApiDomainError(400, 'BadRequest', 'Cannot remove workspace owner');
    }
    await this.db.removeMember(workspaceId, targetUserId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: actor.id,
      actorType: 'user',
      actorLabel: actor.email,
      action: 'member.removed',
      resourceType: 'membership',
      resourceId: target.id,
      correlationId,
      metadata: { targetUserId },
    });
    return { ok: true };
  }

  async transferOwnership(
    workspaceId: string,
    currentOwner: UserDoc,
    newOwnerUserId: string,
    correlationId: string
  ) {
    await this.db.transferOwnership(workspaceId, currentOwner.id, newOwnerUserId);
    await this.db.appendAuditLog({
      workspaceId,
      actorId: currentOwner.id,
      actorType: 'user',
      actorLabel: currentOwner.email,
      action: 'workspace.ownership_transferred',
      resourceType: 'workspace',
      resourceId: workspaceId,
      correlationId,
      metadata: { newOwnerUserId },
    });
    return { ok: true };
  }

  async listApiKeys(workspaceId: string) {
    const keys = await this.db.listApiKeys(workspaceId);
    return {
      items: keys.map((k) => ({
        id: k.id,
        workspaceId: k.workspaceId,
        name: k.name,
        keyPrefix: k.keyPrefix,
        scopes: k.scopes,
        createdByUserId: k.createdByUserId,
        expiresAt: k.expiresAt,
        revokedAt: k.revokedAt,
        lastUsedAt: k.lastUsedAt,
        createdAt: k.createdAt,
      })),
    };
  }

  async createApiKey(workspaceId: string, user: UserDoc, dto: CreateApiKeyDto, correlationId: string) {
    const generated = this.cryptoService.generateApiKey();
    const expiresAt = dto.expiresInDays
      ? new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;
    const apiKey = await this.db.createApiKey({
      workspaceId,
      name: dto.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: dto.scopes,
      createdByUserId: user.id,
      expiresAt,
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: apiKey.id,
      correlationId,
      metadata: { name: apiKey.name, keyPrefix: apiKey.keyPrefix, scopes: apiKey.scopes },
    });
    return {
      apiKey: {
        id: apiKey.id,
        name: apiKey.name,
        keyPrefix: apiKey.keyPrefix,
        scopes: apiKey.scopes,
        expiresAt: apiKey.expiresAt,
        createdAt: apiKey.createdAt,
      },
      rawKey: generated.rawKey,
    };
  }

  async revokeApiKey(workspaceId: string, user: UserDoc, keyId: string, correlationId: string) {
    const revoked = await this.db.revokeApiKey(workspaceId, keyId);
    if (!revoked) {
      return null;
    }
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: revoked.id,
      correlationId,
      metadata: { keyPrefix: revoked.keyPrefix },
    });
    return { ok: true };
  }

  async rotateApiKey(workspaceId: string, user: UserDoc, keyId: string, correlationId: string) {
    const existing = await this.db.findApiKeyById(workspaceId, keyId);
    if (!existing) {
      return null;
    }
    await this.db.revokeApiKey(workspaceId, existing.id);
    const generated = this.cryptoService.generateApiKey();
    const nextKey = await this.db.createApiKey({
      workspaceId,
      name: existing.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes: existing.scopes,
      createdByUserId: user.id,
      expiresAt: existing.expiresAt || null,
    });
    await this.db.appendAuditLog({
      workspaceId,
      actorId: user.id,
      actorType: 'user',
      actorLabel: user.email,
      action: 'api_key.rotated',
      resourceType: 'api_key',
      resourceId: nextKey.id,
      correlationId,
      metadata: { previousKeyId: existing.id, newPrefix: nextKey.keyPrefix },
    });
    return {
      apiKey: {
        id: nextKey.id,
        name: nextKey.name,
        keyPrefix: nextKey.keyPrefix,
        scopes: nextKey.scopes,
        expiresAt: nextKey.expiresAt,
        createdAt: nextKey.createdAt,
      },
      rawKey: generated.rawKey,
    };
  }
}
