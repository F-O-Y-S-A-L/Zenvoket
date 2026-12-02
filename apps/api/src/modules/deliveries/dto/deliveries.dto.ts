import { z } from 'zod';

export const bulkReplayDlqSchema = z.object({
  deliveryIds: z.array(z.string()).max(50).optional(),
  endpointId: z.string().optional(),
});

export type BulkReplayDlqDto = z.infer<typeof bulkReplayDlqSchema>;
