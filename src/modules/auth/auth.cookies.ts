import { Response } from 'express';
import { config } from '../../config/env';

/**
 * Browser refresh-token storage (P3-2).
 *
 * The cookie is HttpOnly (unreadable by JS, so XSS cannot exfiltrate it),
 * Secure (HTTPS only; browsers also accept it on localhost), SameSite=Strict
 * (not sent on cross-site navigations), and scoped to the auth endpoints.
 *
 * Mobile/API clients keep using the `refreshToken` field in the JSON body; the
 * server accepts either the body or this cookie on POST /auth/refresh.
 */
export const REFRESH_COOKIE_NAME = 'tf_refresh_token';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: REFRESH_COOKIE_PATH,
};

export const setRefreshCookie = (res: Response, refreshToken: string): void => {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...cookieOptions,
    maxAge: config.jwt.refreshExpiryMs,
  });
};

export const clearRefreshCookie = (res: Response): void => {
  res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions);
};
