import { z } from 'zod';

export const alertRuleTypeSchema = z.enum([
  'delivery_failed',
  'retry_exhausted',
  'endpoint_failing',
  'endpoint_recovered',
]);

export const createAlertRuleSchema = z.object({
  name: z.string().min(2).max(100),
  ruleType: alertRuleTypeSchema,
  enabled: z.boolean().default(true),
  endpointId: z.string().min(4).nullable().optional(),
  consecutiveFailuresThreshold: z.number().int().min(1).max(100).default(3),
  failureRateThresholdPercent: z.number().min(1).max(100).nullable().optional(),
  windowMinutes: z.number().int().min(1).max(1440).default(15),
  cooldownMinutes: z.number().int().min(0).max(1440).default(15),
  channels: z
    .object({
      inApp: z.boolean().default(true),
      email: z.boolean().default(true),
    })
    .default({ inApp: true, email: true }),
});

export const updateAlertRuleSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  enabled: z.boolean().optional(),
  endpointId: z.string().min(4).nullable().optional(),
  consecutiveFailuresThreshold: z.number().int().min(1).max(100).optional(),
  failureRateThresholdPercent: z.number().min(1).max(100).nullable().optional(),
  windowMinutes: z.number().int().min(1).max(1440).optional(),
  cooldownMinutes: z.number().int().min(0).max(1440).optional(),
  channels: z
    .object({
      inApp: z.boolean(),
      email: z.boolean(),
    })
    .optional(),
});

export const updateNotificationPreferencesSchema = z.object({
  inAppEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  notifyOnDeliveryFailed: z.boolean().optional(),
  notifyOnRetryExhausted: z.boolean().optional(),
  notifyOnEndpointFailing: z.boolean().optional(),
  notifyOnEndpointRecovered: z.boolean().optional(),
});

export type CreateAlertRuleDto = z.infer<typeof createAlertRuleSchema>;
export type UpdateAlertRuleDto = z.infer<typeof updateAlertRuleSchema>;
export type UpdateNotificationPreferencesDto = z.infer<typeof updateNotificationPreferencesSchema>;
