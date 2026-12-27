import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  encryptionKeyId,
  isSecretEnvelope,
} from '../../shared/utils/crypto';

const KEY = Buffer.alloc(32, 7).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');

describe('secret envelope encryption', () => {
  it('encrypts with AES-256-GCM and decrypts the original plaintext', () => {
    const plaintext = 'webhook-signing-secret-value';
    const envelope = encryptSecret(plaintext, KEY);

    expect(envelope).toMatch(/^v1:/);
    expect(isSecretEnvelope(envelope)).toBe(true);
    expect(envelope).not.toContain(plaintext);
    expect(envelope.split(':')[1]).toBe(encryptionKeyId(KEY));
    expect(decryptSecret(envelope, KEY)).toBe(plaintext);
  });

  it('uses a fresh random IV per encryption', () => {
    expect(encryptSecret('same', KEY)).not.toBe(encryptSecret('same', KEY));
  });

  it('fails when encrypted with a different key id and rejects tampering', () => {
    const envelope = encryptSecret('secret', KEY);
    expect(() => decryptSecret(envelope, OTHER_KEY)).toThrow(/different key id/);

    const parts = envelope.split(':');
    const tamperedCiphertext = [...parts];
    tamperedCiphertext[4] = `${parts[4].startsWith('A') ? 'B' : 'A'}${parts[4].slice(1)}`;
    expect(() => decryptSecret(tamperedCiphertext.join(':'), KEY)).toThrow();

    const tamperedTag = [...parts];
    tamperedTag[3] = `${parts[3].startsWith('A') ? 'B' : 'A'}${parts[3].slice(1)}`;
    expect(() => decryptSecret(tamperedTag.join(':'), KEY)).toThrow();
  });

  it('rejects malformed envelopes and keys', () => {
    expect(() => decryptSecret('plaintext', KEY)).toThrow(/Unsupported secret envelope/);
    expect(() => decryptSecret('v1:abc:def:ghi:jkl', KEY)).toThrow(/different key id/);
    expect(() => encryptSecret('x', Buffer.alloc(16).toString('base64'))).toThrow(
      /32-byte/,
    );
    expect(isSecretEnvelope('plaintext')).toBe(false);
  });
});
