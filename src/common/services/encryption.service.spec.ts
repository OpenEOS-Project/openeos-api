import * as crypto from 'crypto';
import {
  decryptWithKey,
  deriveEncryptionKey,
  encryptWithKey,
} from './encryption.service';

describe('encryptWithKey / decryptWithKey', () => {
  const key = deriveEncryptionKey('test-only-key');

  it('round-trips', () => {
    expect(decryptWithKey(key, encryptWithKey(key, 'hallo'))).toBe('hallo');
  });

  it('rejects a modified ciphertext', () => {
    const raw = Buffer.from(encryptWithKey(key, 'hallo'), 'base64');
    raw[raw.length - 1] ^= 0x01;
    expect(() => decryptWithKey(key, raw.toString('base64'))).toThrow();
  });

  it('rejects a shortened authentication tag', () => {
    const raw = Buffer.from(encryptWithKey(key, ''), 'base64');
    // IV (16) + nur 4 Byte Tag, kein Chiffrat
    const short = Buffer.concat([raw.subarray(0, 16), raw.subarray(16, 20)]);
    expect(() => decryptWithKey(key, short.toString('base64'))).toThrow();
  });

  it('still decrypts values written before the explicit tag length', () => {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update('alt', 'utf8'), cipher.final()]);
    const old = Buffer.concat([iv, cipher.getAuthTag(), enc]).toString(
      'base64',
    );
    expect(decryptWithKey(key, old)).toBe('alt');
  });
});
