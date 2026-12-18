import { z } from 'zod';

export const bulkReplayDlqSchema = z.object({
  deliveryIds: z.array(z.string()).max(50).optional(),
  endpointId: z.string().optional(),
  eventType: z.string().optional(),
  recoveryStatus: z.enum(['in_dlq', 're_failed']).optional(),
});

export const dlqRetentionSchema = z.object({
  retentionDays: z.number().int().min(1).max(365),
});

export const dlqCleanupSchema = z.object({
  olderThanDays: z.number().int().min(1).max(365).optional(),
});

export type BulkReplayDlqDto = z.infer<typeof bulkReplayDlqSchema>;
export type DlqRetentionDto = z.infer<typeof dlqRetentionSchema>;
export type DlqCleanupDto = z.infer<typeof dlqCleanupSchema>;
