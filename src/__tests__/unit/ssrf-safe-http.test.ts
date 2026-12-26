import { describe, expect, it, vi } from 'vitest';
import {
  BlockedAddressError,
  isPrivateOrReservedIp,
  resolvePublicAddress,
  type DnsLookup,
} from '../../shared/utils/ssrf';
import {
  buildPinnedRequestOptions,
  sendWebhookRequest,
  WebhookHttpError,
} from '../../shared/utils/ssrf-safe-http';
import { webhookUrlError } from '../../shared/utils/webhook-url';

describe('SSRF address classification', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd00:ec2::254',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.1',
  ])('blocks %s', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])(
    'allows public address %s',
    (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    },
  );

  it('rejects non-80/443 ports and private literal URLs', () => {
    expect(webhookUrlError('https://example.com/hook')).toBeNull();
    expect(webhookUrlError('http://example.com:80/hook')).toBeNull();
    expect(webhookUrlError('https://example.com:443/hook')).toBeNull();
    expect(webhookUrlError('https://example.com:8443/hook')).toMatch(/port 80 or 443/);
    expect(webhookUrlError('http://example.com:3000/hook')).toMatch(/port 80 or 443/);
    expect(webhookUrlError('http://169.254.169.254/latest/meta-data')).toMatch(/public host/);
    expect(webhookUrlError('http://[::1]/hook')).toMatch(/public host/);
    expect(webhookUrlError('ftp://example.com/hook')).toMatch(/http or https/);
  });
});

describe('DNS resolution and pinned connector', () => {
  it('pins one public address after validating every A/AAAA result', async () => {
    const lookup = vi.fn<DnsLookup>(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);

    await expect(resolvePublicAddress('hooks.example.com', lookup)).resolves.toEqual({
      address: '93.184.216.34',
      family: 4,
    });
    expect(lookup).toHaveBeenCalledWith('hooks.example.com', {
      all: true,
      verbatim: true,
    });
  });

  it('rejects if ANY resolved record is private or reserved', async () => {
    const mixed = vi.fn<DnsLookup>(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    await expect(resolvePublicAddress('rebind.example.com', mixed)).rejects.toBeInstanceOf(
      BlockedAddressError,
    );

    const mapped = vi.fn<DnsLookup>(async () => [
      { address: '::ffff:127.0.0.1', family: 6 },
    ]);
    await expect(resolvePublicAddress('mapped.example.com', mapped)).rejects.toBeInstanceOf(
      BlockedAddressError,
    );

    const unresolved = vi.fn<DnsLookup>(async () => []);
    await expect(resolvePublicAddress('empty.example.com', unresolved)).rejects.toThrow(
      /could not be resolved/,
    );
  });

  it('handles literal IPs without DNS and rejects private literals', async () => {
    const lookup = vi.fn<DnsLookup>();
    await expect(resolvePublicAddress('8.8.8.8', lookup)).resolves.toEqual({
      address: '8.8.8.8',
      family: 4,
    });
    expect(lookup).not.toHaveBeenCalled();
    await expect(resolvePublicAddress('127.0.0.1', lookup)).rejects.toBeInstanceOf(
      BlockedAddressError,
    );
    await expect(resolvePublicAddress('::1', lookup)).rejects.toBeInstanceOf(
      BlockedAddressError,
    );
  });

  it('builds pinned request options preserving Host/SNI and no redirects', () => {
    const url = new URL('https://hooks.example.com:443/deliver?x=1');
    const options = buildPinnedRequestOptions(
      url,
      { address: '93.184.216.34', family: 4 },
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        timeoutMs: 5000,
      },
    );

    expect(options).toMatchObject({
      protocol: 'https:',
      hostname: 'hooks.example.com',
      port: 443,
      path: '/deliver?x=1',
      method: 'POST',
      servername: 'hooks.example.com',
      headers: {
        'content-type': 'application/json',
        Host: 'hooks.example.com',
      },
    });

    const lookup = options.lookup as (
      hostname: string,
      opts: { all?: boolean },
      callback: (...args: unknown[]) => void,
    ) => void;
    const single = vi.fn();
    lookup('hooks.example.com', {}, single);
    expect(single).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    const all = vi.fn();
    lookup('hooks.example.com', { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]);
  });

  it('refuses to even connect to a hostname resolving to a private IP', async () => {
    const lookup = vi.fn<DnsLookup>(async () => [
      { address: '169.254.169.254', family: 4 },
    ]);
    const send = () =>
      sendWebhookRequest(
        'https://metadata.example.com/latest',
        { method: 'POST', headers: {}, body: '{}', timeoutMs: 1000 },
        { lookup },
      );

    await expect(send()).rejects.toMatchObject({
      name: 'WebhookHttpError',
      retryable: false,
      message: expect.stringMatching(/private or reserved/),
    });
    await expect(
      sendWebhookRequest(
        'http://127.0.0.1/hook',
        { method: 'POST', headers: {}, body: '{}', timeoutMs: 1000 },
        { lookup },
      ),
    ).rejects.toBeInstanceOf(WebhookHttpError);
  });
});
