import { resolveJwtSecret } from './constants';

describe('resolveJwtSecret', () => {
  it('uses the configured secret', () => {
    expect(resolveJwtSecret('  long-random-secret ')).toBe(
      'long-random-secret',
    );
  });

  it('refuses to run without one (no built-in fallback)', () => {
    expect(() => resolveJwtSecret(undefined)).toThrow('JWT_SECRET is not set');
    expect(() => resolveJwtSecret('   ')).toThrow('JWT_SECRET is not set');
  });
});
