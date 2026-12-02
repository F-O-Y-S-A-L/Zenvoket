import { z } from 'zod';

export const oauthExchangeSchema = z.object({
  exchangeCode: z.string().min(10).max(128),
});

export type OAuthExchangeDto = z.infer<typeof oauthExchangeSchema>;
