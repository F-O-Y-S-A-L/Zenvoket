import { z } from 'zod';

export const updateTestReceiverConfigSchema = z.object({
  token: z.string().min(4),
  responseStatus: z.number().int().min(200).max(599),
  delayMs: z.number().int().min(0).max(10000).default(25),
  responseBody: z.string().max(4096).default('{"ok":true}'),
});

export type UpdateTestReceiverConfigDto = z.infer<typeof updateTestReceiverConfigSchema>;
