import { Request, Response } from 'express';
import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../../shared/utils/response';
import * as taskService from './task.service';
import { CreateTaskDto, UpdateTaskDto } from './task.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const createTask = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.projectId);
  const userId = req.user!.userId;
  const data = req.body as CreateTaskDto;

  const task = await taskService.createTask(projectId, userId, data);
  sendCreated(res, task, `/api/v1/tasks/${task.id}`, 'Task created successfully');
});

export const getTaskById = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const task = await taskService.getTaskById(taskId);
  sendSuccess(res, task, 'Task retrieved successfully');
});

export const listTasks = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.projectId);
  const { page, limit, status, priority, assigneeId, labelId, search, sort, order } =
    req.query as any;

  const result = await taskService.listTasks(projectId, {
    page: page ? parseInt(page, 10) : 1,
    limit: limit ? parseInt(limit, 10) : 10,
    status,
    priority,
    assigneeId,
    labelId,
    search,
    sort,
    order,
  });

  sendSuccess(res, result, 'Tasks retrieved successfully');
});

export const updateTask = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const data = req.body as UpdateTaskDto;

  const task = await taskService.updateTask(
    taskId,
    { userId: req.user!.userId, role: req.membership!.role },
    data,
  );
  sendSuccess(res, task, 'Task updated successfully');
});

export const deleteTask = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  await taskService.deleteTask(taskId, req.user!.userId);
  sendNoContent(res);
});

export const attachLabel = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const labelId = getParam(req.params.labelId);

  await taskService.attachLabel(taskId, labelId, req.organizationId!, req.user!.userId);
  sendSuccess(res, { taskId, labelId }, 'Label attached successfully');
});

export const detachLabel = asyncHandler(async (req: Request, res: Response) => {
  const taskId = getParam(req.params.id);
  const labelId = getParam(req.params.labelId);

  await taskService.detachLabel(taskId, labelId, req.organizationId!, req.user!.userId);
  sendSuccess(res, { taskId, labelId }, 'Label detached successfully');
});
