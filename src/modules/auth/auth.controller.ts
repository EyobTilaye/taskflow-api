import { Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/response';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import {
  LoginDto,
  ChangePasswordDto,
  VerifyEmailRequestDto,
  VerifyEmailConfirmDto,
  ForgotPasswordDto,
  ResetPasswordDto,
} from './auth.dto';
import { AuthenticationError } from '../../shared/types/errors';
import {
  generateTokens,
  refreshAccessToken,
  validateCredentials,
  changePassword,
  revokeRefreshToken,
  requestEmailVerification,
  confirmEmailVerification,
  forgotPassword,
  resetPassword,
} from './auth.service';
import { logger } from '../../shared/utils/logger/logger';
import { recordAuthFailure } from '../../shared/observability/metrics';
import { getUserById, registerUser } from '../user/user.service';
import { RegisterUserDto } from '../user/user.dto';
import {
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
  clearRefreshCookie,
} from './auth.cookies';

const presentedRefreshToken = (req: Request): string | undefined => {
  const bodyToken = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
  if (typeof bodyToken === 'string' && bodyToken.length > 0) {
    return bodyToken;
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[REFRESH_COOKIE_NAME];
  return typeof cookieToken === 'string' && cookieToken.length > 0 ? cookieToken : undefined;
};

/**
 * Register controller
 * POST /api/v1/auth/register
 *
 * Creates the account only. Registration is intentionally NOT authentication:
 * this endpoint does not mint tokens. The client obtains an access/refresh
 * token pair from POST /api/v1/auth/login after the account exists.
 */
export const register = asyncHandler(async (req: Request, res: Response) => {
  const user = await registerUser(req.body as RegisterUserDto);

  sendSuccess(
    res,
    user,
    'User registered successfully. Use POST /api/v1/auth/login to obtain tokens.',
    201,
  );
});

/**
 * Login controller
 * POST /api/v1/auth/login
 *
 * Returns the same token pair to API/mobile clients in the body and sets the
 * browser refresh token as an HttpOnly cookie.
 */
export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body as LoginDto;

  const user = await validateCredentials(email, password);

  const tokens = await generateTokens(user);

  setRefreshCookie(res, tokens.refreshToken);

  // Log login
  logger.info(`User logged in: ${user.email}`, {
    userId: user.id,
    email: user.email,
  });

  // Send response
  sendSuccess(res, { user, tokens }, 'Login successful');
});

/**
 * Refresh token controller
 * POST /api/v1/auth/refresh
 *
 * Rotates the refresh token: the response contains a new access AND refresh
 * token, and the presented token is revoked. Accepts the token from the body
 * (mobile/API) or the HttpOnly cookie (browser).
 */
export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = presentedRefreshToken(req);

  if (!refreshToken) {
    recordAuthFailure('missing_refresh_token');
    throw new AuthenticationError('Refresh token required');
  }

  const tokens = await refreshAccessToken(refreshToken);
  setRefreshCookie(res, tokens.refreshToken);

  sendSuccess(res, tokens, 'Token refreshed successfully');
});

/**
 * Logout controller
 * POST /api/v1/auth/logout
 *
 * Revokes the presented refresh token (body or cookie) and clears the cookie.
 */
export const logout = asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = presentedRefreshToken(req);

  if (refreshToken) {
    await revokeRefreshToken(refreshToken);
  }

  clearRefreshCookie(res);
  sendSuccess(res, null, 'Logout successful');
});

/**
 * Get current user controller
 * GET /auth/me
 */
export const getMe = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user;

  if (!user) {
    throw new AuthenticationError('Not authenticated');
  }

  const userDetails = await getUserById(user.userId);

  sendSuccess(res, userDetails, 'User profile retrieved');
});

/**
 * Change password controller
 * POST /auth/change-password
 *
 * Changing the password revokes every refresh token for the user, so all other
 * sessions must log in again.
 */
export const changePasswordController = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user;

  if (!user) {
    throw new AuthenticationError('Not authenticated');
  }

  const { currentPassword, newPassword } = req.body as ChangePasswordDto;

  await changePassword(user.userId, currentPassword, newPassword);

  clearRefreshCookie(res);
  sendSuccess(res, null, 'Password changed successfully. Please log in again.');
});

/**
 * Request/resend a verification link. Always returns the same generic message
 * whether or not the address belongs to an unverified account.
 */
export const requestVerifyEmail = asyncHandler(async (req: Request, res: Response) => {
  const { email } = req.body as VerifyEmailRequestDto;
  await requestEmailVerification(email);
  sendSuccess(
    res,
    null,
    'If an account with that email exists, a verification email has been sent',
  );
});

export const confirmVerifyEmail = asyncHandler(async (req: Request, res: Response) => {
  const { token } = req.body as VerifyEmailConfirmDto;
  await confirmEmailVerification(token);
  sendSuccess(res, null, 'Email verified successfully');
});

export const requestPasswordReset = asyncHandler(async (req: Request, res: Response) => {
  const { email } = req.body as ForgotPasswordDto;
  await forgotPassword(email);
  sendSuccess(
    res,
    null,
    'If an account with that email exists, a password reset email has been sent',
  );
});

export const resetPasswordController = asyncHandler(async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as ResetPasswordDto;
  await resetPassword(token, newPassword);
  clearRefreshCookie(res);
  sendSuccess(res, null, 'Password reset successfully. Please log in again.');
});
