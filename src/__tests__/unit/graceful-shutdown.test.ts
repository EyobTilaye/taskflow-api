import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { closeServerGracefully } from '../../lib/graceful-shutdown';

const listen = (server: http.Server): Promise<number> =>
  new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    });
  });

const request = (options: http.RequestOptions): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });

describe('graceful HTTP server shutdown', () => {
  it('finishes in-flight requests and stops accepting new connections', async () => {
    let release: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    const server = http.createServer((_req, res) => {
      markStarted?.();
      release = () => {
        res.statusCode = 200;
        res.end('done');
      };
    });
    const port = await listen(server);

    const inFlight = request({
      host: '127.0.0.1',
      port,
      path: '/',
      method: 'GET',
      agent: false,
    });
    await started;

    const closing = closeServerGracefully(server, 2000);
    expect(server.listening).toBe(false);

    await expect(
      request({
        host: '127.0.0.1',
        port,
        path: '/',
        method: 'GET',
        agent: false,
      }),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });

    release?.();
    await expect(inFlight).resolves.toEqual({ status: 200, body: 'done' });
    await expect(closing).resolves.toBe(true);
  });

  it('returns false when an in-flight request exceeds the drain timeout', async () => {
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let pendingResponse: http.ServerResponse | undefined;

    const server = http.createServer((_req, res) => {
      pendingResponse = res;
      markStarted?.();
    });
    const port = await listen(server);

    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/',
      method: 'GET',
      agent: false,
    });
    req.on('error', () => undefined);
    req.end();
    await started;

    await expect(closeServerGracefully(server, 50)).resolves.toBe(false);

    server.closeAllConnections();
    pendingResponse?.end();
    req.destroy();
  });
});
