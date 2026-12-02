import { z } from 'zod';

export const ingestEventSchema = z.object({
  type: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Event type may contain letters, numbers, dots, underscores, hyphens'),
  data: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type IngestEventDto = z.infer<typeof ingestEventSchema>;
