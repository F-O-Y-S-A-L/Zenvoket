import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { AuthContext, RequestWithContext, WorkspaceAccessContext, WorkspaceRole } from '../types.js';

export const WORKSPACE_ROLE_KEY = 'zenvoket_min_workspace_role';
export const WORKSPACE_USE_PARAM_ID_KEY = 'zenvoket_workspace_use_param_id';

export function MinWorkspaceRole(role: WorkspaceRole, options?: { useParamId?: boolean }): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    SetMetadata(WORKSPACE_ROLE_KEY, role)(target, propertyKey, descriptor);
    if (options?.useParamId) {
      SetMetadata(WORKSPACE_USE_PARAM_ID_KEY, true)(target, propertyKey, descriptor);
    }
  };
}

export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<RequestWithContext>();
  return req.auth!;
});

export const CurrentWorkspaceAccess = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): WorkspaceAccessContext => {
    const req = ctx.switchToHttp().getRequest<RequestWithContext>();
    return req.workspaceAccess!;
  }
);
