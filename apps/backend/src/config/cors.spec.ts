import { getCorsOptions, isAllowedOrigin } from './cors';

describe('CORS origins', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('allows requests without an Origin', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.FRONTEND_URL;
    expect(isAllowedOrigin(undefined)).toBe(true);
  });

  it('allows only the configured origins when FRONTEND_URL is set', () => {
    process.env.FRONTEND_URL =
      'https://localhost:5173, https://192.168.1.20:5173';
    expect(isAllowedOrigin('https://192.168.1.20:5173')).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
  });

  it('allows any origin in development and none in production without FRONTEND_URL', () => {
    delete process.env.FRONTEND_URL;
    process.env.NODE_ENV = 'development';
    expect(isAllowedOrigin('https://anything.test')).toBe(true);
    process.env.NODE_ENV = 'production';
    expect(isAllowedOrigin('https://anything.test')).toBe(false);
  });

  it('reads FRONTEND_URL when a request arrives, not when the options are built', () => {
    delete process.env.FRONTEND_URL;
    process.env.NODE_ENV = 'production';
    const { origin } = getCorsOptions();
    process.env.FRONTEND_URL = 'https://localhost:5173';
    const callback = jest.fn();
    origin('https://localhost:5173', callback);
    expect(callback).toHaveBeenCalledWith(null, true);
  });
});
