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


export const changePasswordSchema = z.object({
  currentPassword: z.string()
    .min(1, 'Current password is required'),
  newPassword: z.string()
    .min(8, 'New password must be at least 8 characters')
    .max(100, 'New password is too long')
    .regex(/[A-Z]/, 'New password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'New password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'New password must contain at least one number'),
});


export type LoginDto = z.infer<typeof loginSchema>;
export type RefreshTokenDto = z.infer<typeof refreshTokenSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;