import { z } from 'zod';

export const createEndpointSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  description: z.string().max(500).default(''),
  subscribedEventTypes: z.array(z.string().min(1).max(120)).min(1).default(['*']),
  metadata: z.record(z.string(), z.unknown()).default({}),
  rateLimitPerMinute: z.number().int().min(1).max(10000).default(120),
  timeoutMs: z.number().int().min(500).max(30000).default(5000),
  maxConcurrency: z.number().int().min(1).max(50).default(5),
  isBuiltInTestReceiver: z.boolean().default(false),
});

export const updateEndpointSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  description: z.string().max(500).optional(),
  status: z.enum(['enabled', 'disabled']).optional(),
  subscribedEventTypes: z.array(z.string().min(1).max(120)).min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  rateLimitPerMinute: z.number().int().min(1).max(10000).optional(),
  timeoutMs: z.number().int().min(500).max(30000).optional(),
  maxConcurrency: z.number().int().min(1).max(50).optional(),
});

export type CreateEndpointDto = z.infer<typeof createEndpointSchema>;
export type UpdateEndpointDto = z.infer<typeof updateEndpointSchema>;
