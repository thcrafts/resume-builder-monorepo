import { clientAddress, isLocalRequest } from './local-request';
import { contentDisposition } from './download-headers';

const OWN = new Set(['127.0.0.1', '::1', '192.168.1.20']);

const req = (remoteAddress: string, forwardedFor?: string) => ({
  socket: { remoteAddress } as never,
  headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
});

describe('isLocalRequest', () => {
  it('accepts the browser on this computer, directly or through the dev proxy', () => {
    expect(isLocalRequest(req('127.0.0.1'), OWN)).toBe(true);
    expect(isLocalRequest(req('::ffff:192.168.1.20'), OWN)).toBe(true);
    // Vite proxy on this PC forwarding this PC's browser.
    expect(isLocalRequest(req('192.168.1.20', '192.168.1.20'), OWN)).toBe(true);
    expect(isLocalRequest(req('::1', '::1'), OWN)).toBe(true);
  });

  it('rejects other computers, directly or through the dev proxy', () => {
    expect(isLocalRequest(req('192.168.1.50'), OWN)).toBe(false);
    expect(isLocalRequest(req('192.168.1.20', '192.168.1.50'), OWN)).toBe(
      false,
    );
  });

  it('ignores a forged X-Forwarded-For', () => {
    // A remote client claims to be local; the proxy appends its real address.
    expect(
      isLocalRequest(req('192.168.1.20', '127.0.0.1, 192.168.1.50'), OWN),
    ).toBe(false);
    // Sent straight to the backend from another PC: the header is not trusted.
    expect(isLocalRequest(req('192.168.1.50', '127.0.0.1'), OWN)).toBe(false);
    expect(clientAddress(req('192.168.1.50', '127.0.0.1'), OWN)).toBe(
      '192.168.1.50',
    );
  });
});

describe('contentDisposition', () => {
  it('sends an ASCII fallback and the exact UTF-8 name', () => {
    expect(contentDisposition('Eric Wang_Software Engineer_Acme.pdf')).toBe(
      `attachment; filename="Eric Wang_Software Engineer_Acme.pdf"; filename*=UTF-8''Eric%20Wang_Software%20Engineer_Acme.pdf`,
    );
    expect(contentDisposition('José_Dev (AI)_Acme.pdf')).toBe(
      `attachment; filename="Jose_Dev (AI)_Acme.pdf"; filename*=UTF-8''Jos%C3%A9_Dev%20%28AI%29_Acme.pdf`,
    );
    expect(contentDisposition('王伟.pdf')).toContain(`filename=".pdf"`);
  });
});
