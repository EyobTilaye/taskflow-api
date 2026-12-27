import { request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import {
  BlockedAddressError,
  resolvePublicAddress,
  type DnsLookup,
  type LookupAddress,
} from './ssrf';
import { webhookUrlError } from './webhook-url';

export const MAX_WEBHOOK_RESPONSE_BYTES = 8 * 1024;

export interface SafeWebhookRequest {
  method: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  maxResponseBytes?: number;
}

export interface SafeWebhookResponse {
  statusCode: number;
  body: string;
}

/**
 * Build http(s) request options that connect only to the already-validated IP
 * via a pinned `lookup`, while preserving the original Host header and TLS
 * SNI. Node's http.request never follows redirects.
 */
export const buildPinnedRequestOptions = (
  url: URL,
  pinned: LookupAddress,
  request: SafeWebhookRequest,
): RequestOptions => {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
    const wantsAll = typeof options === 'object' && options !== null && 'all' in options && options.all;
    if (wantsAll) {
      callback(null, [pinned]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };

  return {
    protocol: url.protocol,
    hostname,
    port,
    path: `${url.pathname}${url.search}`,
    method: request.method,
    headers: {
      ...request.headers,
      Host: url.host,
    },
    ...(url.protocol === 'https:' && isIP(hostname) === 0 ? { servername: hostname } : {}),
    lookup: pinnedLookup,
  };
};

export class WebhookHttpError extends Error {
  public readonly retryable: boolean;

  constructor(message: string, retryable = true) {
    super(message);
    this.name = 'WebhookHttpError';
    this.retryable = retryable;
  }
}

/**
 * Perform one bounded webhook POST with SSRF protections: reject non-public
 * URLs, resolve all addresses and reject any private/reserved record, pin the
 * connection to the validated IP, preserve Host/SNI, never follow redirects,
 * and cap the response bytes read.
 */
export const sendWebhookRequest = async (
  rawUrl: string,
  request: SafeWebhookRequest,
  deps: { lookup?: DnsLookup } = {},
): Promise<SafeWebhookResponse> => {
  const urlError = webhookUrlError(rawUrl);
  if (urlError) {
    throw new WebhookHttpError(urlError, false);
  }

  const url = new URL(rawUrl);
  let pinned: LookupAddress;
  try {
    pinned = await resolvePublicAddress(url.hostname, deps.lookup);
  } catch (error) {
    if (error instanceof BlockedAddressError) {
      throw new WebhookHttpError(error.message, false);
    }
    throw new WebhookHttpError((error as Error).message, true);
  }

  const cap = request.maxResponseBytes ?? MAX_WEBHOOK_RESPONSE_BYTES;
  const options = buildPinnedRequestOptions(url, pinned, request);

  return new Promise<SafeWebhookResponse>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, response?: SafeWebhookResponse): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else if (response) resolve(response);
    };

    const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = transport(options, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        if (size >= cap) return;
        const remaining = cap - size;
        const piece = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        chunks.push(piece);
        size += piece.length;
        if (size >= cap) {
          res.resume();
        }
      });
      res.on('end', () => {
        finish(null, {
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', (error) => finish(new WebhookHttpError(error.message)));
    });

    const timer = setTimeout(() => {
      req.destroy(new Error('Webhook request timed out'));
    }, request.timeoutMs);

    req.on('error', (error) => {
      finish(new WebhookHttpError(error.message));
    });

    if (request.body) req.write(request.body);
    req.end();
  });
};
