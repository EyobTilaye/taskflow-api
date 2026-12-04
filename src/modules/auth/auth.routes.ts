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

const router = Router();

// Public routes
router.post(
  '/register',
  validate(registerUserSchema),
  register
);

router.post(
  '/login',
  validate(loginSchema),
  login
);  

router.post(
  '/refresh',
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