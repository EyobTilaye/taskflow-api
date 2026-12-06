import { Request, Response } from 'express';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../../shared/utils/response';
import * as commentService from './comment.service';
import { CommentListDto, CreateCommentDto, UpdateCommentDto } from './comment.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const listComments = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const { page, limit, sort, order } = req.query as unknown as CommentListDto;

  const result = await commentService.listComments(taskId, {
    page: page ? Number(page) : 1,
    limit: limit ? Number(limit) : 20,
    sort,
    order,
  });

  sendSuccess(res, result, 'Comments retrieved successfully');
});

export const createComment = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const userId = req.user!.userId;
  const data = req.body as CreateCommentDto;

  const comment = await commentService.createComment(taskId, userId, data);
  sendCreated(res, comment, `/api/v1/comments/${comment.id}`, 'Comment created successfully');
});

export const updateComment = asyncHandler(async (req: Request, res: Response) => {
  const commentId = getParam(req.params.id);
  const data = req.body as UpdateCommentDto;

  const comment = await commentService.updateComment(
    commentId,
    { userId: req.user!.userId, role: req.membership!.role },
    data,
  );
  sendSuccess(res, comment, 'Comment updated successfully');
});

export const deleteComment = asyncHandler(async (req: Request, res: Response) => {
  const commentId = getParam(req.params.id);

  await commentService.deleteComment(commentId, {
    userId: req.user!.userId,
    role: req.membership!.role,
  });
  sendNoContent(res);
});
