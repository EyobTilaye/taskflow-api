import { Router } from 'express';
import { getHealth, getReady } from './health.controller';

const router = Router();

/**
 * Health is the one deliberate exception to the API response envelope: probes
 * read `{ status: 'ok' }` directly. The root `/health` path and the versioned
 * `/api/v1/health` mount share these liveness/readiness aliases.
 */
router.get('/', getHealth);
router.get('/live', getHealth);
router.get('/ready', getReady);

export { router as healthRouter };
