import request from 'supertest';
import { describe, it, expect, beforeAll } from 'vitest';
import { app } from '../../app';
import {
  assertTestDatabase,
  createOrganization,
  createProject,
  registerAndLogin,
  TestUser,
} from './helpers';

/**
 * P2-2: archive is an explicit action; DELETE is permanent removal. Archive
 * stays a recoverable soft delete, while DELETE frees the row for good.
 */
describe('project archive and permanent delete', () => {
  let owner: TestUser;
  let org: string;

  const auth = (req: request.Test) => req.set('authorization', `Bearer ${owner.token}`);

  beforeAll(async () => {
    assertTestDatabase();
    owner = await registerAndLogin('Project Lifecycle Owner');
    org = await createOrganization(owner.token, `Lifecycle Org ${Date.now()}`);
  });

  it('archives a project and restores it', async () => {
    const project = await createProject(owner.token, org, 'Archivable Project');

    const archived = await auth(request(app).post(`/api/v1/projects/${project}/archive`));
    expect(archived.status).toBe(204);

    const hidden = await auth(request(app).get(`/api/v1/projects/${project}`));
    expect(hidden.status).toBe(404);

    const restored = await auth(request(app).post(`/api/v1/projects/${project}/restore`));
    expect(restored.status).toBe(200);
    expect(restored.body.data.id).toBe(project);
    expect(restored.body.data.status).toBe('ACTIVE');

    const visible = await auth(request(app).get(`/api/v1/projects/${project}`));
    expect(visible.status).toBe(200);
  });

  it('permanently deletes an active project', async () => {
    const project = await createProject(owner.token, org, 'Delete Active Project');

    const deleted = await auth(request(app).delete(`/api/v1/projects/${project}`));
    expect(deleted.status).toBe(204);

    const missing = await auth(request(app).get(`/api/v1/projects/${project}`));
    expect(missing.status).toBe(404);

    // A hard-deleted row cannot be restored, unlike an archived one.
    const restore = await auth(request(app).post(`/api/v1/projects/${project}/restore`));
    expect(restore.status).toBe(404);
  });

  it('permanently deletes an archived project', async () => {
    const project = await createProject(owner.token, org, 'Delete Archived Project');

    const archived = await auth(request(app).post(`/api/v1/projects/${project}/archive`));
    expect(archived.status).toBe(204);

    const deleted = await auth(request(app).delete(`/api/v1/projects/${project}`));
    expect(deleted.status).toBe(204);

    const restore = await auth(request(app).post(`/api/v1/projects/${project}/restore`));
    expect(restore.status).toBe(404);
  });
});
