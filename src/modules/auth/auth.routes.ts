import { Router } from 'express';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import {
  loginSchema,
  refreshTokenSchema,
  changePasswordSchema,
  verifyEmailRequestSchema,
  verifyEmailConfirmSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.dto';
import {
  register,
  login,
  refresh,
  logout,
  getMe,
  changePasswordController,
  requestVerifyEmail,
  confirmVerifyEmail,
  requestPasswordReset,
  resetPasswordController,
} from './auth.controller';
import { registerUserSchema } from '../user/user.dto';
import {
  loginRateLimiter,
  registerRateLimiter,
  refreshRateLimiter,
  emailRateLimiter,
} from '../../shared/middleware/rateLimit';

const router = Router();

// Public routes. The strict per-IP limiters run before validation so failed
// credential guessing is throttled too.
router.post(
  '/register',
  registerRateLimiter,
  validate(registerUserSchema),
  register
);

router.post(
  '/login',
  loginRateLimiter,
  validate(loginSchema),
  login
);

router.post(
  '/refresh',
  refreshRateLimiter,
  validate(refreshTokenSchema),
  refresh
);

router.post(
  '/verify-email/request',
  emailRateLimiter,
  validate(verifyEmailRequestSchema),
  requestVerifyEmail
);

router.post(
  '/verify-email/confirm',
  emailRateLimiter,
  validate(verifyEmailConfirmSchema),
  confirmVerifyEmail
);

router.post(
  '/forgot-password',
  emailRateLimiter,
  validate(forgotPasswordSchema),
  requestPasswordReset
);

router.post(
  '/reset-password',
  emailRateLimiter,
  validate(resetPasswordSchema),
  resetPasswordController
);

// Protected routes
router.use(authenticate); 

router.get(
  '/me',
  getMe
);

router.post(
  '/logout',
  logout
);

router.post(
  '/change-password',
  validate(changePasswordSchema),
  changePasswordController
);

export const authRoutes = router;