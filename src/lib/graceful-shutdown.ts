import type { Server } from 'node:http';

/**
 * Stop accepting new connections and resolve `true` once existing in-flight
 * requests finish, or `false` when `timeoutMs` elapses first. Idle keep-alive
 * connections are closed immediately so they do not hold the drain open.
 *
 * Callers that receive `false` should force-close remaining connections
 * (`server.closeAllConnections()`) and exit non-zero.
 */
export const closeServerGracefully = (server: Server, timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs);

    server.close(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(true);
    });
    server.closeIdleConnections();
  });
