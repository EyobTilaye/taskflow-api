import { Router } from 'express';
import * as userController from './user.controller';
import { validate } from '../../shared/middleware/validate';
import { registerUserSchema, updateUserSchema } from './user.dto';
import { authenticate } from '../../shared/middleware/auth';

// Create router instance
const router = Router();


router.post(
  '/register',
  validate(registerUserSchema),  // Validate request body against schema
  userController.register
);


/**
 * Get current user profile
 * GET /api/v1/users/me
 *
 * Headers: Authorization: Bearer <token>
 * Response: Current user's profile
 *
 * The caller is resolved from the access token; user ids are never accepted
 * from the URL. `/profile` remains as an alias until identity is consolidated.
 */
router.get(
  '/me',
  authenticate,
  userController.getProfile
);

router.get(
  '/profile',
  authenticate,
  userController.getProfile
);

/**
 * Verify email
 * POST /api/v1/users/verify-email
 * 
 * Headers: Authorization: Bearer <token>
 * Verifies the authenticated user's email
 */
router.post(
  '/verify-email',
  authenticate,
  userController.verifyEmail
);

/**
 * Update current user
 * PATCH /api/v1/users/me
 *
 * Headers: Authorization: Bearer <token>
 * Request Body: { name?, email?, avatar? }
 * Note: The caller can only update their own profile. Privilege-bearing fields
 * (`password`, `isVerified`) are rejected by the strict schema.
 */
router.patch(
  '/me',
  authenticate,
  validate(updateUserSchema),  // Validate request body against schema
  userController.updateUser
);

/**
 * Delete current user
 * DELETE /api/v1/users/me
 *
 * Headers: Authorization: Bearer <token>
 * Note: The caller can only delete their own account.
 */
router.delete(
  '/me',
  authenticate,
  userController.deleteUser
);

/**
 * Update avatar
 * PATCH /api/v1/users/me/avatar
 *
 * Headers: Authorization: Bearer <token>
 * Request Body: { avatar: string | null }
 * Note: The caller can only update their own avatar.
 */
router.patch(
  '/me/avatar',
  authenticate,
  userController.updateAvatar
);

export const userRoutes = router;
