import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuthTokenType } from '@prisma/client';
import { config } from '../../config/env';
import { TokenPayload, AuthTokens, TokenValidationResult } from './auth.types';
import { UserResponse } from '../user/user.types';
import * as userRepository from '../user/user.repository';
import * as authRepository from './auth.repository';
import * as authTokenRepository from './auth-token.repository';
import { prisma } from '../../lib/prisma';
import { enqueuePasswordReset, enqueueVerifyEmail } from '../../jobs/email.job';
import {
  AppError,
  AuthenticationError,
  AuthorizationError,
  BadRequestError,
  NotFoundError,
} from '../../shared/types/errors';
import { logger } from '../../shared/utils/logger/logger';
import { recordAuthFailure } from '../../shared/observability/metrics';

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
    recordAuthFailure('invalid_refresh_token');
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  const stored = await authRepository.findByHash(hashRefreshToken(refreshToken));
  if (!stored) {
    recordAuthFailure('invalid_refresh_token');
    throw new AuthenticationError('Invalid or expired refresh token');
  }

  if (stored.revokedAt) {
    // Reuse detection: someone is replaying a token that was already rotated or
    // revoked. Kill every still-active token in that login family.
    recordAuthFailure('refresh_token_reuse');
    await authRepository.revokeFamily(stored.familyId);
    logger.warn('Refresh token reuse detected; revoked token family', {
      userId: stored.userId,
      familyId: stored.familyId,
    });
    throw new AuthenticationError('Refresh token has already been used');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    recordAuthFailure('invalid_refresh_token');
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
    recordAuthFailure('refresh_token_reuse');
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
    recordAuthFailure('invalid_credentials');
    throw new AuthenticationError('Invalid email or password');
  }

  // Verify password
  const isValid = await bcrypt.compare(password, user.password);
  if (!isValid) {
    recordAuthFailure('invalid_credentials');
    throw new AuthenticationError('Invalid email or password');
  }

  // Checked only after the password so verification state is never revealed
  // to someone who does not know the credentials. Disabled by default until an
  // email-delivery / verification-link flow exists (see config.auth).
  if (config.auth.requireEmailVerification && !user.isVerified) {
    recordAuthFailure('email_not_verified');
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

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export const hashAuthToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const issueAuthToken = async (
  userId: string,
  type: AuthTokenType,
  ttlMs: number,
): Promise<string> => {
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashAuthToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);

  await prisma.$transaction(async (tx) => {
    await authTokenRepository.invalidateActive(tx, userId, type);
    await authTokenRepository.create(tx, { userId, type, tokenHash, expiresAt });
  });

  return rawToken;
};

/** Issue a single-use verification token and hand it to the email pipeline. */
export const sendVerificationEmail = async (user: {
  id: string;
  email: string;
}): Promise<void> => {
  const token = await issueAuthToken(user.id, AuthTokenType.VERIFY_EMAIL, VERIFY_TOKEN_TTL_MS);
  await enqueueVerifyEmail({ to: user.email, token });
};

/** Issue a single-use password-reset token and hand it to the email pipeline. */
export const sendPasswordResetEmail = async (user: {
  id: string;
  email: string;
}): Promise<void> => {
  const token = await issueAuthToken(user.id, AuthTokenType.RESET_PASSWORD, RESET_TOKEN_TTL_MS);
  await enqueuePasswordReset({ to: user.email, token });
};

/**
 * Public resend endpoint. Always resolves silently so callers cannot tell
 * whether an email exists or is already verified.
 */
export const requestEmailVerification = async (email: string): Promise<void> => {
  const user = await userRepository.findByEmail(email.toLowerCase().trim());
  if (!user || user.isVerified) return;
  try {
    await sendVerificationEmail(user);
  } catch (error) {
    logger.warn('Failed to send verification email', {
      userId: user.id,
      message: (error as Error).message,
    });
  }
};

export const confirmEmailVerification = async (token: string): Promise<void> => {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const consumed = await authTokenRepository.consume(
      tx,
      hashAuthToken(token),
      AuthTokenType.VERIFY_EMAIL,
      now,
    );
    if (!consumed) {
      recordAuthFailure('invalid_verification_token');
      throw new BadRequestError('Invalid or expired verification token');
    }
    await tx.user.update({
      where: { id: consumed.userId },
      data: { isVerified: true },
    });
  });
  logger.info('Email verified');
};

/**
 * Public forgot-password endpoint. Always resolves silently (no enumeration)
 * and never throws for mail/queue failures.
 */
export const forgotPassword = async (email: string): Promise<void> => {
  const user = await userRepository.findByEmail(email.toLowerCase().trim());
  if (!user) return;
  try {
    await sendPasswordResetEmail(user);
  } catch (error) {
    logger.warn('Failed to send password reset email', {
      userId: user.id,
      message: (error as Error).message,
    });
  }
};

export const resetPassword = async (token: string, newPassword: string): Promise<void> => {
  const now = new Date();
  const passwordHash = await bcrypt.hash(newPassword, config.security.bcryptRounds);

  let userId: string | undefined;
  await prisma.$transaction(async (tx) => {
    const consumed = await authTokenRepository.consume(
      tx,
      hashAuthToken(token),
      AuthTokenType.RESET_PASSWORD,
      now,
    );
    if (!consumed) {
      recordAuthFailure('invalid_reset_token');
      throw new BadRequestError('Invalid or expired reset token');
    }
    userId = consumed.userId;
    await tx.user.update({
      where: { id: consumed.userId },
      data: { password: passwordHash },
    });
    // One successful reset invalidates every other outstanding reset link and
    // every refresh token (all sessions must log in again).
    await authTokenRepository.invalidateActive(
      tx,
      consumed.userId,
      AuthTokenType.RESET_PASSWORD,
    );
    await authRepository.revokeAllForUser(consumed.userId, tx);
  });

  logger.info('Password reset completed', { userId });
};

/**
 * Mark the account unverified after an email change and send a fresh link.
 * Callers treat delivery as best-effort.
 */
export const issueEmailVerificationForChangedEmail = async (user: {
  id: string;
  email: string;
}): Promise<void> => {
  await sendVerificationEmail(user);
};
