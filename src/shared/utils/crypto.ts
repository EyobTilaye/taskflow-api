import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM secret envelope: `v1:<keyId>:<iv>:<tag>:<ciphertext>`, all binary
 * fields base64url encoded. The key id is derived from the configured key so a
 * key mismatch fails closed with a clear error instead of a decrypt failure.
 */
const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

const decodeKey = (keyBase64: string): Buffer => {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error('Encryption key must be a base64-encoded 32-byte key');
  }
  return key;
};

export const encryptionKeyId = (keyBase64: string): string => {
  const key = decodeKey(keyBase64);
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
};

export const encryptSecret = (plaintext: string, keyBase64: string): string => {
  const key = decodeKey(keyBase64);
  const kid = encryptionKeyId(keyBase64);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    kid,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
};

export const isSecretEnvelope = (value: string): boolean =>
  /^v1:[0-9a-f]{16}:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]*$/.test(value);

export const decryptSecret = (envelope: string, keyBase64: string): string => {
  const key = decodeKey(keyBase64);
  const parts = envelope.split(':');
  if (parts.length !== 5 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Unsupported secret envelope');
  }

  const [, kid, ivPart, tagPart, ciphertextPart] = parts;
  if (kid !== encryptionKeyId(keyBase64)) {
    throw new Error('Secret envelope was encrypted with a different key id');
  }

  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const ciphertext = Buffer.from(ciphertextPart, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid secret envelope');
  }

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
};
