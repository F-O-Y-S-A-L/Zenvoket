import { z } from 'zod';

export const createWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers, and hyphens')
    .optional(),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  dlqRetentionDays: z.number().int().min(1).max(365).optional(),
});

export const createInvitationSchema = z.object({
  email: z.string().email(),
  role: z.enum(['Admin', 'Developer', 'Viewer']),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(10),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['Admin', 'Developer', 'Viewer']),
});

export const transferOwnershipSchema = z.object({
  newOwnerUserId: z.string().min(4),
});

export const createApiKeySchema = z.object({
  name: z.string().min(2).max(80),
  scopes: z
    .array(z.enum(['*', 'events:write', 'events:read', 'endpoints:read', 'endpoints:write']))
    .min(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export type CreateWorkspaceDto = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceDto = z.infer<typeof updateWorkspaceSchema>;
export type CreateInvitationDto = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationDto = z.infer<typeof acceptInvitationSchema>;
export type UpdateMemberRoleDto = z.infer<typeof updateMemberRoleSchema>;
export type TransferOwnershipDto = z.infer<typeof transferOwnershipSchema>;
export type CreateApiKeyDto = z.infer<typeof createApiKeySchema>;
