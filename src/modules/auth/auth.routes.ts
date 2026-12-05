import { Router } from 'express';
import { validate } from '../../shared/middleware/validate';
import { authenticate } from '../../shared/middleware/auth';
import {
  loginSchema,
  refreshTokenSchema,
  changePasswordSchema,
} from './auth.dto';
import {
  register,
  login,
  refresh,
  logout,
  getMe,
  changePasswordController,
} from './auth.controller';
import { registerUserSchema } from '../user/user.dto';
import {
  loginRateLimiter,
  registerRateLimiter,
  refreshRateLimiter,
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