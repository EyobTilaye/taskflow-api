import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'node:crypto';
import { config } from '../../config/env';
import { TokenPayload, AuthTokens, TokenValidationResult } from './auth.types';
import { UserResponse } from '../user/user.types';
import * as userRepository from '../user/user.repository';
import * as authRepository from './auth.repository';
import {
  AppError,
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
} from '../../shared/types/errors';
import { logger } from '../../shared/utils/logger/logger';

const hashRefreshToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const signAccessToken = (user: UserResponse): string => {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
  };

  return jwt.sign(payload, config.jwt.accessSecret, {
    expiresIn: config.jwt.accessExpiry as jwt.SignOptions['expiresIn'],
    jwtid: randomUUID(),
  });
};

const signRefreshToken = (user: UserResponse): string => {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
  };

  return jwt.sign(payload, config.jwt.refreshSecret, {
    expiresIn: config.jwt.refreshExpiry as jwt.SignOptions['expiresIn'],
    jwtid: randomUUID(),
  });
};

const refreshTokenExpiry = (token: string): Date => {
  const decoded = jwt.decode(token) as { exp?: number } | null;
  if (decoded?.exp) {
    return new Date(decoded.exp * 1000);
  }
  return new Date(Date.now() + config.jwt.refreshExpiryMs);
};

/**
 * Sign a token pair and persist the refresh token's hash. The raw refresh token
 * is never stored; the server can only match a presented token by hashing it.
 */
const issueTokens = async (
  user: UserResponse,
  familyId: string = randomUUID(),
): Promise<{ tokens: AuthTokens; recordId: string }> => {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);

  const record = await authRepository.createRefreshToken({
    tokenHash: hashRefreshToken(refreshToken),
    familyId,
    userId: user.id,
    expiresAt: refreshTokenExpiry(refreshToken),
  });

  return { tokens: { accessToken, refreshToken }, recordId: record.id };
};

export const generateTokens = async (user: UserResponse): Promise<AuthTokens> => {
  const { tokens } = await issueTokens(user);
  return tokens;
};

export const verifyToken = (token: string, type: 'access' | 'refresh'): TokenValidationResult => {
  try {
    const secret = type === 'access' ? config.jwt.accessSecret : config.jwt.refreshSecret;

    const payload = jwt.verify(token, secret) as TokenPayload;

    return {
      valid: true,
      payload,
    };
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return {
        valid: false,
        error: 'Token has expired',
      };
    }
    if (error instanceof jwt.JsonWebTokenError) {
      return {
        valid: false,
        error: 'Invalid token',
      };
    }
    return {
      valid: false,
      error: 'Token validation failed',
    };
  }
};

/**
 * Exchange a refresh token for a new pair. The presented token is rotated: it
 * is revoked and replaced by a new token in the same family. Presenting an
 * already-revoked token is treated as replay and revokes the whole family.
 */
export const refreshAccessToken = async (refreshToken: string): Promise<AuthTokens> => {
  const result = verifyToken(refreshToken, 'refresh');

  if (!result.valid || !result.payload) {
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  const stored = await authRepository.findByHash(hashRefreshToken(refreshToken));
  if (!stored) {
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  if (stored.revokedAt) {
    // Reuse detection: someone is replaying a token that was already rotated or
    // revoked. Kill every still-active token in that login family.
    await authRepository.revokeFamily(stored.familyId);
    logger.warn('Refresh token reuse detected; revoked token family', {
      userId: stored.userId,
      familyId: stored.familyId,
    });
    throw new AuthenticationError('Refresh token has already been used');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    await authRepository.revokeIfActive(stored.id);
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  const user = await userRepository.findById(stored.userId);
  if (!user) {
    throw new NotFoundError('User');
  }

  const { password: _, ...safeUser } = user;
  const issued = await issueTokens(safeUser as UserResponse, stored.familyId);

  // Conditional revoke closes the race between two concurrent refreshes: only
  // one request can rotate the token. The loser has its new token withdrawn and
  // the family is revoked as replay.
  const revoked = await authRepository.revokeIfActive(stored.id, issued.recordId);
  if (revoked === 0) {
    await authRepository.revokeIfActive(issued.recordId);
    await authRepository.revokeFamily(stored.familyId);
    logger.warn('Concurrent refresh token rotation detected; revoked token family', {
      userId: stored.userId,
      familyId: stored.familyId,
    });
    throw new AuthenticationError('Refresh token has already been used');
  }

  logger.info(`Token refreshed for user: ${user.email}`, {
    userId: user.id,
    email: user.email,
  });

  return issued.tokens;
};

/** Revoke one presented refresh token (logout). Unknown/revoked tokens are a no-op. */
export const revokeRefreshToken = async (refreshToken: string): Promise<void> => {
  const stored = await authRepository.findByHash(hashRefreshToken(refreshToken));
  if (stored && !stored.revokedAt) {
    await authRepository.revokeIfActive(stored.id);
  }
};

export const validateCredentials = async (
  email: string,
  password: string,
): Promise<UserResponse> => {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await userRepository.findByEmail(normalizedEmail);
  if (!user) {
    throw new AuthenticationError('Invalid email or password');
  }

  // Verify password
  const isValid = await bcrypt.compare(password, user.password);
  if (!isValid) {
    throw new AuthenticationError('Invalid email or password');
  }

  // Checked only after the password so verification state is never revealed
  // to someone who does not know the credentials. Disabled by default until an
  // email-delivery / verification-link flow exists (see config.auth).
  if (config.auth.requireEmailVerification && !user.isVerified) {
    throw new AuthorizationError('Email address is not verified');
  }

  // Return safe user data
  const { password: _, ...safeUser } = user;
  return safeUser as UserResponse;
};

export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> => {
  // Get user with password
  const user = await userRepository.findById(userId);
  if (!user) {
    throw new NotFoundError('User');
  }

  // Verify current password
  const isValid = await bcrypt.compare(currentPassword, user.password);
  if (!isValid) {
    throw new AppError('Current password is incorrect', 400);
  }

  // Hash new password
  const saltRounds = 12;
  const hashedPassword = await bcrypt.hash(newPassword, saltRounds);

  // Update password
  await userRepository.update(userId, { password: hashedPassword });

  // Every session is now untrusted: force a fresh login everywhere.
  const revoked = await authRepository.revokeAllForUser(userId);

  logger.info(`Password changed for user: ${user.email}`, {
    userId: user.id,
    email: user.email,
    revokedRefreshTokens: revoked,
  });
};

/**
 * Check if token is expired
 */
export const isTokenExpired = (token: string): boolean => {
  try {
    const decoded = jwt.decode(token) as TokenPayload;
    if (!decoded || !decoded.exp) {
      return true;
    }
    return Date.now() >= decoded.exp * 1000;
  } catch {
    return true;
  }
};

/**
 * Get user from token
 */
export const getUserFromToken = async (
  token: string,
  type: 'access' | 'refresh',
): Promise<UserResponse> => {
  const result = verifyToken(token, type);

  if (!result.valid || !result.payload) {
    throw new AuthenticationError('Invalid token');
  }

  const user = await userRepository.findById(result.payload.userId);
  if (!user) {
    throw new NotFoundError('User');
  }

  const { password: _, ...safeUser } = user;
  return safeUser as UserResponse;
};
