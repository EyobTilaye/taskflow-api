import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { app } from '../../app';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  registerAndLogin,
  TestUser,
} from './helpers';

/**
 * P3-4/P3-5/P3-6/P3-7: OpenAPI contract, idempotent creates, request ids, and
 * partial unique project keys after archival.
 */
describe('production hardening', () => {
  let owner: TestUser;
  let org: string;

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Hardening Owner');
    org = await createOrganization(owner.token, `Hardening Org ${Date.now()}`);
  });

  it('echoes X-Request-Id and includes it in error bodies', async () => {
    const requestId = `trace-${randomUUID()}`;

    const ok = await request(app).get('/api/v1/health').set('X-Request-Id', requestId);
    expect(ok.status).toBe(200);
    expect(ok.headers['x-request-id']).toBe(requestId);

    const missing = await request(app).get('/api/v1/does-not-exist').set('X-Request-Id', requestId);
    expect(missing.status).toBe(404);
    expect(missing.headers['x-request-id']).toBe(requestId);
    expect(missing.body.requestId).toBe(requestId);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it('serves the committed OpenAPI contract at /api/v1/docs', async () => {
    const res = await request(app).get('/api/v1/docs');

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.servers?.[0]?.url).toBe('/api/v1');
    expect(res.body.paths?.['/auth/login']?.post).toBeDefined();
    expect(res.body.paths?.['/tasks/{taskId}']?.patch).toBeDefined();
    expect(res.body.components?.securitySchemes?.bearerAuth).toBeDefined();
  });

  it('replays the original response for a repeated Idempotency-Key', async () => {
    const key = randomUUID();
    const body = { name: `Idempotent Org ${randomUUID().slice(0, 8)}` };

    const first = await request(app)
      .post('/api/v1/organizations')
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v1/organizations')
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);

    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);

    const conflicting = await request(app)
      .post('/api/v1/organizations')
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send({ name: `${body.name} changed` });
    expect(conflicting.status).toBe(409);
    expect(conflicting.body.code).toBe('CONFLICT');
  });

  it('applies idempotency to nested task creation', async () => {
    const project = await createProject(owner.token, org, 'Idempotent Task Project');
    const key = randomUUID();
    const body = { title: `Idempotent Task ${randomUUID().slice(0, 8)}` };

    const first = await request(app)
      .post(`/api/v1/projects/${project}/tasks`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post(`/api/v1/projects/${project}/tasks`)
      .set('authorization', `Bearer ${owner.token}`)
      .set('Idempotency-Key', key)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);
    expect(replay.headers['idempotent-replayed']).toBe('true');
  });

  it('lets an archived project release its key for a new project', async () => {
    const key = `REUSE${randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()}`;

    const first = await request(app)
      .post(`/api/v1/organizations/${org}/projects`)
      .set('authorization', `Bearer ${owner.token}`)
      .send({ name: 'Key Reuse One', key });
    expect(first.status).toBe(201);
    expect(first.body.data.key).toBe(key);

    const archived = await request(app)
      .post(`/api/v1/projects/${first.body.data.id}/archive`)
      .set('authorization', `Bearer ${owner.token}`);
    expect(archived.status).toBe(204);

    const second = await request(app)
      .post(`/api/v1/organizations/${org}/projects`)
      .set('authorization', `Bearer ${owner.token}`)
      .send({ name: 'Key Reuse Two', key });
    expect(second.status).toBe(201);
    expect(second.body.data.key).toBe(key);
    expect(second.body.data.id).not.toBe(first.body.data.id);
  });
});
