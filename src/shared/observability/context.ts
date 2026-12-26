import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-scoped correlation data.
 *
 * The API keeps the context in AsyncLocalStorage so services never need a
 * `req` parameter. A worker process must carry `getContext()` in its job
 * payload and restore it with `runWithContext`; AsyncLocalStorage is
 * per-process and does not cross queue boundaries.
 */
export interface RequestContext {
  requestId: string;
  userId?: string;
  organizationId?: string;
  jobId?: string;
  attempt?: number;
  /** W3C trace id of the active span, copied onto structured logs. */
  traceId?: string;
  /** W3C span id of the active span, copied onto structured logs. */
  spanId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(context: RequestContext, fn: () => T): T =>
  storage.run(context, fn);

export const getContext = (): RequestContext | undefined => storage.getStore();

/**
 * Mutates the current store rather than replacing it, so an outer middleware
 * (for example the access logger) observes fields added later in the chain.
 */
export const patchContext = (patch: Partial<RequestContext>): void => {
  const context = storage.getStore();
  if (!context) return;
  Object.assign(context, patch);
};
