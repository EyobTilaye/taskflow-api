import { Request, Response } from 'express';
import { getLiveness, getReadiness } from './health.service';

export const getHealth = (_req: Request, res: Response): void => {
  res.json(getLiveness());
};

export const getReady = async (_req: Request, res: Response): Promise<void> => {
  const readiness = await getReadiness();
  res.status(readiness.status === 'ok' ? 200 : 503).json(readiness);
};
