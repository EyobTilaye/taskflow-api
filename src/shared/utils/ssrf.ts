import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface LookupAddress {
  address: string;
  family: number;
}

export type DnsLookup = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<LookupAddress[]>;

export class BlockedAddressError extends Error {
  public readonly retryable = false;

  constructor(message = 'Webhook host resolves to a private or reserved address') {
    super(message);
    this.name = 'BlockedAddressError';
  }
}

const isBlockedIpv4 = ([first, second, third]: number[]): boolean =>
  first === 0 ||
  first === 10 ||
  first === 127 ||
  (first === 100 && second >= 64 && second <= 127) ||
  (first === 169 && second === 254) ||
  (first === 172 && second >= 16 && second <= 31) ||
  (first === 192 && second === 168) ||
  (first === 192 && second === 0 && third === 0) ||
  (first === 198 && (second === 18 || second === 19)) ||
  first === 192 && second === 0 && third === 2 ||
  first === 198 && second === 51 && third === 100 ||
  first === 203 && second === 0 && third === 113 ||
  first >= 224;

const parseIpv4Bytes = (parts: string[]): number[] | null => {
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
};

const parseIpv6Bytes = (input: string): number[] | null => {
  const address = input.includes('.')
    ? input.replace(/(\d+\.\d+\.\d+\.\d+)$/, (ipv4) => {
        const octets = parseIpv4Bytes(ipv4.split('.'));
        if (!octets) return ipv4;
        return `${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
      })
    : input;

  const halves = address.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === '') return [];
    const groups = side.split(':');
    const bytes: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
      const value = Number.parseInt(group, 16);
      bytes.push((value >> 8) & 0xff, value & 0xff);
    }
    return bytes;
  };

  if (halves.length === 1) {
    const bytes = parseSide(halves[0]);
    return bytes && bytes.length === 16 ? bytes : null;
  }

  const left = parseSide(halves[0]);
  const right = parseSide(halves[1]);
  if (!left || !right) return null;
  const missing = 16 - left.length - right.length;
  if (missing < 0) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
};

const isBlockedIpv6 = (bytes: number[]): boolean => {
  const allZero = bytes.every((byte) => byte === 0);
  if (allZero) return true;
  if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return true;

  // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d).
  if (bytes.slice(0, 10).every((byte) => byte === 0)) {
    const isMapped = bytes[10] === 0xff && bytes[11] === 0xff;
    const isCompatible = bytes[10] === 0 && bytes[11] === 0;
    if (isMapped || isCompatible) {
      return isBlockedIpv4(bytes.slice(12));
    }
  }

  // Link-local fe80::/10 and unique-local fc00::/7.
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  if ((bytes[0] & 0xfe) === 0xfc) return true;

  // Multicast ff00::/8 and deprecated site-local fec0::/10.
  if (bytes[0] === 0xff) return true;
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true;

  // Documentation 2001:db8::/32.
  if (
    bytes[0] === 0x20 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x0d &&
    bytes[3] === 0xb8
  ) {
    return true;
  }

  return false;
};

/** True for loopback, private, link-local, metadata, multicast or reserved IPs. */
export const isPrivateOrReservedIp = (address: string): boolean => {
  const version = isIP(address);
  if (version === 4) {
    const octets = parseIpv4Bytes(address.split('.'));
    return octets ? isBlockedIpv4(octets) : true;
  }
  if (version === 6) {
    const bytes = parseIpv6Bytes(address);
    return bytes ? isBlockedIpv6(bytes) : true;
  }
  // Non-IP strings are domain names; callers resolve them separately.
  return false;
};

const defaultLookup: DnsLookup = (hostname, options) => dnsLookup(hostname, options);

/**
 * Resolve every A/AAAA record and reject if ANY result is non-public. Returns
 * one validated address to pin the outbound connection to, so a later DNS
 * answer cannot rebind the request to a private host.
 */
export const resolvePublicAddress = async (
  hostname: string,
  lookup: DnsLookup = defaultLookup,
): Promise<LookupAddress> => {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isPrivateOrReservedIp(normalized)) {
    throw new BlockedAddressError('Webhook URL must point at a public host');
  }

  const family = isIP(normalized);
  if (family === 4 || family === 6) {
    return { address: normalized, family };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookup(normalized, { all: true, verbatim: true });
  } catch {
    throw new Error('Webhook host could not be resolved');
  }

  if (addresses.length === 0) {
    throw new Error('Webhook host could not be resolved');
  }
  if (addresses.some((record) => isPrivateOrReservedIp(record.address))) {
    throw new BlockedAddressError();
  }

  const [first] = addresses;
  return { address: first.address, family: first.family };
};
