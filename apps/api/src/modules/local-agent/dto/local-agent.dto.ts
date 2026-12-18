import { z } from 'zod';

export const localAgentPollSchema = z.object({
  limit: z.number().int().min(1).max(10).default(5),
});

export const localAgentAckSchema = z.object({
  deliveryId: z.string().min(1).max(120),
  attemptNumber: z.number().int().min(1).max(100).optional(),
  leaseToken: z.string().min(1).max(120).optional(),
  requestTimestamp: z.string().min(1).max(64).optional(),
  httpStatus: z.number().int().min(100).max(599).nullable().optional(),
  durationMs: z.number().int().min(0).max(120_000).default(0),
  responseBodyPreview: z.string().max(4096).nullable().optional(),
  responseHeadersPreview: z.record(z.string(), z.string()).nullable().optional(),
  errorMessage: z.string().max(1000).nullable().optional(),
});

export type LocalAgentPollDto = z.infer<typeof localAgentPollSchema>;
export type LocalAgentAckDto = z.infer<typeof localAgentAckSchema>;
