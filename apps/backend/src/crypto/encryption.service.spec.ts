import { EncryptionService } from './encryption.service';

function service(secret: () => string | undefined) {
  return new EncryptionService({ get: secret } as never);
}

describe('EncryptionService', () => {
  it('round-trips a value and rejects a tampered one', () => {
    const encryption = service(() => 'test-secret');
    const blob = encryption.encrypt('sk-or-v1-secret');
    expect(blob).not.toContain('sk-or');
    expect(encryption.decrypt(blob)).toBe('sk-or-v1-secret');
    const [iv, tag, data] = blob.split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() =>
      encryption.decrypt([iv, tag, flipped.toString('base64')].join(':')),
    ).toThrow();
  });

  it('derives the key once per secret', () => {
    let secret = 'first';
    const encryption = service(() => secret);
    const key = () =>
      (encryption as unknown as { derived?: { key: Buffer } }).derived?.key;
    encryption.decrypt(encryption.encrypt('a'));
    const first = key();
    encryption.decrypt(encryption.encrypt('b'));
    expect(key()).toBe(first);
    secret = 'second';
    encryption.encrypt('c');
    expect(key()).not.toBe(first);
  });

  it('refuses to work without ENCRYPTION_KEY', () => {
    expect(() => service(() => undefined).encrypt('a')).toThrow(
      'ENCRYPTION_KEY is not configured',
    );
  });
});
