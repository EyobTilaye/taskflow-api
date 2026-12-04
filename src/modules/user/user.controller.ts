import { Request, Response } from 'express';
import * as userService from './user.service';
import { sendSuccess } from '../../shared/utils/response';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { RegisterUserDto, UpdateUserDto } from './user.dto';
import { AuthenticationError, BadRequestError } from '../../shared/types/errors';

// Type for authenticated request (will be extended later)
interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    email: string;
  };
}


/**
 * POST /api/v1/users/register
 *
 * Creates the account only. Registration is intentionally NOT authentication:
 * this endpoint does not mint tokens. The client obtains an access/refresh
 * token pair from POST /api/v1/auth/login after the account exists.
 */
export const register = asyncHandler(async (req: Request, res: Response) => {

  const userData = req.body as RegisterUserDto;

  const user = await userService.registerUser(userData);

  sendSuccess(
    res,
    user,
    'User registered successfully. Use POST /api/v1/auth/login to obtain tokens.',
    201,
  );
});

/**
 * Get current user profile
 * GET /api/v1/users/me (also served at /api/v1/users/profile until consolidation)
 *
 * Response: { success, data: UserResponse }
 * Requires: Authentication (userId from token)
 */
export const getProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  // 1. Get userId from authenticated request (set by auth middleware)
  const userId = req.user?.userId;
  
  if (!userId) {
    throw new AuthenticationError('Not authenticated');
  }

  const user = await userService.getUserById(userId);

  sendSuccess(res, user, 'Profile retrieved successfully');
});


/**
 * Update current user
 * PATCH /api/v1/users/me
 *
 * Request Body: { name?, email?, avatar? }
 * Response: { success, data: UserResponse }
 * Requires: Authentication (self only, resolved from the token)
 */
export const updateUser = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AuthenticationError('Not authenticated');
  }

  const updateData = req.body as UpdateUserDto;

  const user = await userService.updateUser(userId, updateData);

  sendSuccess(res, user, 'User updated successfully');
});

/**
 * Delete current user
 * DELETE /api/v1/users/me
 *
 * Response: { success, data: null }
 * Requires: Authentication (self only, resolved from the token)
 */
export const deleteUser = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AuthenticationError('Not authenticated');
  }

  await userService.deleteUser(userId);

  sendSuccess(res, null, 'User deleted successfully', 204);
});

/**
 * Verify email
 * POST /api/v1/users/verify-email
 * 
 * Response: { success, data: UserResponse }
 * Requires: Authentication
 */
export const verifyEmail = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  // 1. Get userId from authenticated request
  const userId = req.user?.userId;

  if (!userId) {
    throw new AuthenticationError('Not authenticated');
  }

  // 2. Call service to verify email
  const user = await userService.verifyEmail(userId);

  // 3. Send success response
  sendSuccess(res, user, 'Email verified successfully');
});


/**
 * Update avatar
 * PATCH /api/v1/users/me/avatar
 *
 * Request Body: { avatar: string | null }
 * Response: { success, data: UserResponse }
 * Requires: Authentication (self only, resolved from the token)
 */
export const updateAvatar = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user?.userId;

  if (!userId) {
    throw new AuthenticationError('Not authenticated');
  }

  const { avatar } = req.body;

  if (avatar === undefined) {
    throw new BadRequestError('Avatar URL is required');
  }

  const user = await userService.updateAvatar(userId, avatar);

  sendSuccess(res, user, 'Avatar updated successfully');
});