import { asyncHandler } from '../../shared/middleware/asyncHandler';
import { Request, Response } from 'express';
import { sendSuccess, sendCreated, sendNoContent } from '../../shared/utils/response';
import * as projectService from './project.service';
import { CreateProjectDto, UpdateProjectDto } from './project.dto';

const getParam = (param: string | string[]): string => {
  if (Array.isArray(param)) {
    throw new Error('Invalid parameter format');
  }
  return param;
};

export const createProject = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const userId = req.user!.userId;
  const data = req.body as CreateProjectDto;

  const project = await projectService.createProject(organizationId, userId, data);
  sendCreated(res, project, `/api/v1/projects/${project.id}`, 'Project created successfully');
});

export const getProjectById = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;

  const project = await projectService.getProjectById(projectId, userId);
  sendSuccess(res, project, 'Project retrieved successfully');
});

export const listProjects = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const userId = req.user!.userId;
  const { page, limit, status, search, sort, order } = req.query;

  const result = await projectService.listProjects(organizationId, userId, {
    page: page ? parseInt(page as string) : 1,
    limit: limit ? parseInt(limit as string) : 10,
    status: status as any,
    search: search as string,
    sort: sort as string,
    order: order as 'asc' | 'desc',
  });

  sendSuccess(res, result, 'Projects retrieved successfully');
});

export const updateProject = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;
  const data = req.body as UpdateProjectDto;

  const project = await projectService.updateProject(projectId, userId, data);
  sendSuccess(res, project, 'Project updated successfully');
});

export const archiveProject = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;

  await projectService.archiveProject(projectId, userId);
  sendNoContent(res);
});

export const restoreProject = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;

  const project = await projectService.restoreProject(projectId, userId);
  sendSuccess(res, project, 'Project restored successfully');
});

export const deleteProject = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;

  await projectService.deleteProject(projectId, userId);
  sendNoContent(res);
});

export const getProjectStats = asyncHandler(async (req: Request, res: Response) => {
  const organizationId = getParam(req.params.organizationId);
  const userId = req.user!.userId;

  const stats = await projectService.getProjectStats(organizationId, userId);
  sendSuccess(res, stats, 'Project statistics retrieved successfully');
});

export const getProjectMetrics = asyncHandler(async (req: Request, res: Response) => {
  const projectId = getParam(req.params.id);
  const userId = req.user!.userId;

  const metrics = await projectService.getProjectProgressMetrics(projectId, userId);
  sendSuccess(res, metrics, 'Project metrics retrieved successfully');
});
