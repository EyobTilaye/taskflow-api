import { z } from 'zod';


export const loginSchema = z.object({
  email: z.string()
    .email('Please provide a valid email address'),
  password: z.string()
    .min(1, 'Password is required'),
});


// Body token is optional because browser clients send the HttpOnly cookie
// instead. The controller rejects the request when neither source is present.
export const refreshTokenSchema = z.preprocess(
  (value) => value ?? {},
  z.object({
    refreshToken: z.string()
      .min(1, 'Refresh token cannot be empty')
      .optional(),
  }),
);


const strongPasswordSchema = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(100, 'Password is too long')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const changePasswordSchema = z.object({
  currentPassword: z.string()
    .min(1, 'Current password is required'),
  newPassword: strongPasswordSchema,
});

export const verifyEmailRequestSchema = z.object({
  email: z.string().email('Please provide a valid email address'),
}).strict();

export const verifyEmailConfirmSchema = z.object({
  token: z.string().min(1, 'Verification token is required'),
}).strict();

export const forgotPasswordSchema = z.object({
  email: z.string().email('Please provide a valid email address'),
}).strict();

export const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Reset token is required'),
  newPassword: strongPasswordSchema,
}).strict();


export type LoginDto = z.infer<typeof loginSchema>;
export type RefreshTokenDto = z.infer<typeof refreshTokenSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;
export type VerifyEmailRequestDto = z.infer<typeof verifyEmailRequestSchema>;
export type VerifyEmailConfirmDto = z.infer<typeof verifyEmailConfirmSchema>;
export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;