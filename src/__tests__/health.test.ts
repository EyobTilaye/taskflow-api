import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { app } from '../app';

describe('Health module', () => {
  it('keeps the root liveness alias', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('exposes health on the versioned API surface', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});
