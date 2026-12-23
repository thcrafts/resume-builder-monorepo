import { describe, expect, it } from 'vitest';
import { webAppUrl } from './webAppUrl';

describe('webAppUrl', () => {
  it('links to the https dev server, under localhost where the web sign-in lives', () => {
    expect(webAppUrl('http://127.0.0.1:3001', '/resumes/new')).toBe('https://localhost:5173/resumes/new');
    expect(webAppUrl('http://localhost:3001/', '/resumes')).toBe('https://localhost:5173/resumes');
  });

  it('keeps a LAN host', () => {
    expect(webAppUrl('http://192.168.1.20:3001', '/resumes')).toBe('https://192.168.1.20:5173/resumes');
  });

  it('leaves an API that is not on the dev port alone', () => {
    expect(webAppUrl('https://rolefit.example.com/', '/resumes')).toBe('https://rolefit.example.com/resumes');
  });

  it('falls back for an unreadable address', () => {
    expect(webAppUrl('not a url', '/resumes')).toBe('https://localhost:5173/resumes');
  });
});
