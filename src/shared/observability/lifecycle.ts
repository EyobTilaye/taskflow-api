/**
 * Process lifecycle state shared by the API entrypoint and health checks.
 * Once shutdown starts, readiness must fail so load balancers stop sending new
 * traffic while in-flight requests drain.
 */
let draining = false;

export const isDraining = (): boolean => draining;

export const setDraining = (value: boolean): void => {
  draining = value;
};
