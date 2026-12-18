import { z } from 'zod';

export const passwordRule = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[0-9]/, 'Password must include a number');

export const registerSchema = z.object({
  email: z.string().email().max(254),
  password: passwordRule,
  name: z.string().min(2).max(100),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

export const verifyOtpSchema = z.object({
  email: z.string().email().max(254),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be a 6-digit number'),
});

export const resendOtpSchema = z.object({
  email: z.string().email().max(254),
});

export const updateProfileSchema = z.object({
  name: z.string().min(2).max(100),
});

export const verifyEmailTokenSchema = z.object({
  token: z.string().min(10),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(10, 'Password reset token is invalid or missing'),
    newPassword: passwordRule,
    confirmPassword: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.newPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
  });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordRule,
});

export const deleteAccountSchema = z
  .object({
    password: z.string().min(1, 'Current password is required').max(128).optional(),
    otp: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Verification code must be a 6-digit number')
      .optional(),
    reauthToken: z.string().trim().min(16).max(256).optional(),
    confirmationText: z.string().trim().min(1, 'Confirmation text is required').max(32),
  })
  .superRefine((data, ctx) => {
    const providedCount = [
      Boolean(data.password && data.password.length > 0),
      Boolean(data.otp && data.otp.length > 0),
      Boolean(data.reauthToken && data.reauthToken.length > 0),
    ].filter(Boolean).length;
    if (providedCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Provide exactly one verification method: current password, 6-digit email OTP, or OAuth re-authentication token.',
      });
    }
  });

export const deleteAccountReauthExchangeSchema = z.object({
  exchangeCode: z.string().min(10).max(128),
});

export type RegisterDto = z.infer<typeof registerSchema>;
export type LoginDto = z.infer<typeof loginSchema>;
export type VerifyOtpDto = z.infer<typeof verifyOtpSchema>;
export type ResendOtpDto = z.infer<typeof resendOtpSchema>;
export type UpdateProfileDto = z.infer<typeof updateProfileSchema>;
export type VerifyEmailTokenDto = z.infer<typeof verifyEmailTokenSchema>;
export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;
export type DeleteAccountDto = z.infer<typeof deleteAccountSchema>;
export type DeleteAccountReauthExchangeDto = z.infer<typeof deleteAccountReauthExchangeSchema>;
