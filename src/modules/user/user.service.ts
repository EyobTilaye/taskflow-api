
import bcrypt from 'bcrypt';
import { User } from '@prisma/client';
import * as userRepository from './user.repository';
import { CreateUserInput, UpdateUserInput, UserResponse } from './user.types';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/types/errors';
import { logger } from '../../shared/utils/logger/logger';
import { sendVerificationEmail } from '../auth/auth.service';


const SALT_ROUNDS = 12;


const toUserResponse = (user: User): UserResponse => {
  // Destructure to remove password
  const { password: _password, ...safeUser } = user;
  return safeUser;
};


const normalizeEmail = (email: string): string => {
  return email.toLowerCase().trim();
};


const validateName = (name: string): string => {
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    throw new BadRequestError('Name must be at least 2 characters');
  }
  if (trimmed.length > 100) {
    throw new BadRequestError('Name is too long');
  }
  return trimmed;
};


export const registerUser = async (data: CreateUserInput): Promise<UserResponse> => {
  // 1. Validate and normalize inputs
  const normalizedEmail = normalizeEmail(data.email);
  const trimmedName = validateName(data.name);

  // 2. Check if user already exists
  const existingUser = await userRepository.findByEmail(normalizedEmail);
  if (existingUser) {
    throw new ConflictError('User with this email already exists');
  }

  // 3. Hash the password
  const hashedPassword = await bcrypt.hash(data.password, SALT_ROUNDS);

  // 4. Create user in database
  const user = await userRepository.create({
    name: trimmedName,
    email: normalizedEmail,
    password: hashedPassword,
  });

  // 5. Send the verification link best-effort: mail/queue outages must never
  // fail account creation; the user can request another link later.
  try {
    await sendVerificationEmail(user);
  } catch (error) {
    logger.warn('Failed to send verification email after registration', {
      userId: user.id,
      message: (error as Error).message,
    });
  }

  // 6. Log the event
  logger.info(`User registered: ${user.email}`, {
    userId: user.id,
    email: user.email,
    name: user.name,
  });

  // 7. Return safe user data (exclude password)
  return toUserResponse(user);
};


export const getUserById = async (id: string): Promise<UserResponse> => {
  const user = await userRepository.findById(id);
  
  if (!user) {
    throw new NotFoundError('User');
  }

  return toUserResponse(user);
};


export const getUserByEmail = async (email: string): Promise<UserResponse> => {
  const normalizedEmail = normalizeEmail(email);
  const user = await userRepository.findByEmail(normalizedEmail);
  
  if (!user) {
    throw new NotFoundError('User');
  }

  return toUserResponse(user);
};


export const updateUser = async (
  id: string, 
  data: UpdateUserInput
): Promise<UserResponse> => {
  // 1. Check if user exists
  const existingUser = await userRepository.findById(id);
  if (!existingUser) {
    throw new NotFoundError('User');
  }

  // 2. Prepare update data
  const updateData: UpdateUserInput = {};

  // Handle name update
  if (data.name !== undefined) {
    updateData.name = validateName(data.name);
  }

  // Handle email update (check uniqueness)
  if (data.email !== undefined) {
    const normalizedEmail = normalizeEmail(data.email);
    
    // Check if email is different from current
    if (normalizedEmail !== existingUser.email) {
      const emailExists = await userRepository.exists(normalizedEmail);
      if (emailExists) {
        throw new ConflictError('Email already taken');
      }
      updateData.email = normalizedEmail;
      // A new address is unverified until the new mailbox confirms its link.
      updateData.isVerified = false;
    }
  }

  // Handle avatar update
  if (data.avatar !== undefined) {
    updateData.avatar = data.avatar;
  }

  // Password changes and email verification are deliberately not handled here.
  // Passwords go through POST /api/v1/auth/change-password (current-password
  // check); isVerified is written only by the server-side verification flow.

  // 3. If no fields to update, return existing user
  if (Object.keys(updateData).length === 0) {
    return toUserResponse(existingUser);
  }

  // 4. Update user in database
  const updatedUser = await userRepository.update(id, updateData);

  // 5. A changed email address needs a fresh verification link (best-effort).
  if (updateData.email !== undefined) {
    try {
      await sendVerificationEmail(updatedUser);
    } catch (error) {
      logger.warn('Failed to send verification email after email change', {
        userId: updatedUser.id,
        message: (error as Error).message,
      });
    }
  }

  // 6. Log the event
  logger.info(`User updated: ${updatedUser.email}`, {
    userId: updatedUser.id,
    email: updatedUser.email,
    changes: Object.keys(updateData),
  });

  // 7. Return safe user data
  return toUserResponse(updatedUser);
};


export const deleteUser = async (id: string): Promise<void> => {
  // 1. Check if user exists
  const user = await userRepository.findById(id);
  if (!user) {
    throw new NotFoundError('User');
  }

  // 2. Delete user from database
  await userRepository.deleteUser(id);

  // 3. Log the event
  logger.info(`User deleted: ${user.email}`, {
    userId: user.id,
    email: user.email,
  });
};

export const updateAvatar = async (
  id: string, 
  avatarUrl: string | null
): Promise<UserResponse> => {
  // 1. Check if user exists
  const user = await userRepository.findById(id);
  if (!user) {
    throw new NotFoundError('User');
  }

  // 2. Update avatar
  const updatedUser = await userRepository.updateAvatar(id, avatarUrl);

  // 3. Log the event
  logger.info(`Avatar updated: ${updatedUser.email}`, {
    userId: updatedUser.id,
    email: updatedUser.email,
    hasAvatar: !!avatarUrl,
  });

  // 4. Return safe user data
  return toUserResponse(updatedUser);
};