import { MembershipRole } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import * as commentRepository from './comment.repository';
import * as taskRepository from '../task/task.repository';
import * as activityRepository from '../activity/activity.repository';
import { CommentListParams, CommentResponse } from './comment.type';
import { CreateCommentDto, UpdateCommentDto } from './comment.dto';
import type { RecordActivityInput } from '../activity/activity.types';
import { AuthorizationError, NotFoundError } from '../../shared/types/errors';
import { PaginatedResponse } from '../../shared/types';
import { buildPaginatedResponse } from '../../shared/utils/pagination';
import { logger } from '../../shared/utils/logger/logger';

interface CommentActor {
  userId: string;
  role: MembershipRole;
}

const MODERATOR_ROLES: readonly MembershipRole[] = [MembershipRole.OWNER, MembershipRole.ADMIN];

// The audit input union predates the comment entity while the activity table
// stores a free-form string. Widen locally rather than edit another module.
const COMMENT_ENTITY_TYPE = 'comment' as unknown as RecordActivityInput['entityType'];

type CommentRecord = {
  id: string;
  taskId: string;
  authorId: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  author?: { id: string; name: string; email: string } | null;
};

const toCommentResponse = (comment: CommentRecord): CommentResponse => {
  const { deletedAt: _deletedAt, ...rest } = comment;
  return rest;
};

/**
 * Author owns their comment; OWNER/ADMIN may moderate any comment in the org.
 * Membership is already resolved by the tenant middleware before this runs.
 */
const assertCanModify = (comment: { authorId: string }, actor: CommentActor): void => {
  if (comment.authorId === actor.userId) return;
  if (!MODERATOR_ROLES.includes(actor.role)) {
    throw new AuthorizationError('You do not have permission to modify this comment');
  }
};

const loadCommentOrThrow = async (commentId: string) => {
  const comment = await commentRepository.findByIdWithTask(commentId);
  if (!comment || !comment.task || !comment.task.project) {
    throw new NotFoundError('Comment');
  }
  return comment;
};

export const createComment = async (
  taskId: string,
  actorId: string,
  data: CreateCommentDto,
): Promise<CommentResponse> => {
  const task = await taskRepository.findByIdWithProject(taskId);
  if (!task || !task.project || task.project.deletedAt) {
    throw new NotFoundError('Task');
  }

  const organizationId = task.project.organizationId;

  const comment = await prisma.$transaction(async (tx) => {
    const created = await commentRepository.create(tx, {
      taskId,
      authorId: actorId,
      content: data.content,
    });

    await activityRepository.record(tx, {
      organizationId,
      actorId,
      entityType: COMMENT_ENTITY_TYPE,
      entityId: created.id,
      action: 'comment.created',
      metadata: { taskId },
    });

    return created;
  });

  logger.info(`Comment created: ${comment.id}`, { commentId: comment.id, taskId, actorId });
  return toCommentResponse(comment);
};

export const listComments = async (
  taskId: string,
  params: CommentListParams,
): Promise<PaginatedResponse<CommentResponse>> => {
  const page = params.page || 1;
  const limit = Math.min(params.limit || 20, 100);
  const skip = (page - 1) * limit;

  const { comments, total } = await commentRepository.findByTask(taskId, {
    skip,
    take: limit,
    sort: params.sort,
    order: params.order,
  });

  return buildPaginatedResponse(comments.map(toCommentResponse), total, page, limit);
};

export const updateComment = async (
  commentId: string,
  actor: CommentActor,
  data: UpdateCommentDto,
): Promise<CommentResponse> => {
  const comment = await loadCommentOrThrow(commentId);
  assertCanModify(comment, actor);

  const organizationId = comment.task!.project!.organizationId;

  await prisma.$transaction(async (tx) => {
    const result = await commentRepository.update(tx, commentId, data.content);
    if (result.count === 0) {
      throw new NotFoundError('Comment');
    }

    await activityRepository.record(tx, {
      organizationId,
      actorId: actor.userId,
      entityType: COMMENT_ENTITY_TYPE,
      entityId: commentId,
      action: 'comment.updated',
      metadata: { taskId: comment.taskId },
    });
  });

  const updated = await commentRepository.findById(commentId);
  if (!updated) {
    throw new NotFoundError('Comment');
  }

  logger.info(`Comment updated: ${commentId}`, { commentId, actorId: actor.userId });
  return toCommentResponse(updated);
};

export const deleteComment = async (commentId: string, actor: CommentActor): Promise<void> => {
  const comment = await loadCommentOrThrow(commentId);
  assertCanModify(comment, actor);

  const organizationId = comment.task!.project!.organizationId;

  await prisma.$transaction(async (tx) => {
    const result = await commentRepository.softDelete(tx, commentId);
    if (result.count === 0) {
      throw new NotFoundError('Comment');
    }

    await activityRepository.record(tx, {
      organizationId,
      actorId: actor.userId,
      entityType: COMMENT_ENTITY_TYPE,
      entityId: commentId,
      action: 'comment.deleted',
      metadata: { taskId: comment.taskId },
    });
  });

  logger.info(`Comment deleted: ${commentId}`, { commentId, actorId: actor.userId });
};
