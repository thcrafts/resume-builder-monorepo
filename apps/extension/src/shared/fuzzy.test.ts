import { describe, expect, it } from 'vitest';
import { bestMatch, normalizeText, tokenOverlap } from './fuzzy';
import { isViteDevProxyUrl } from './types';

describe('fuzzy matching', () => {
  it('ignores accents, case and punctuation', () => {
    expect(normalizeText('País / Género')).toBe('pais genero');
    expect(tokenOverlap('Senior Software Engineer', 'senior software-engineer')).toBe(1);
  });

  it('scores partial overlaps and picks the best match above the threshold', () => {
    expect(tokenOverlap('Acme', 'Acme Inc')).toBeGreaterThanOrEqual(0.72);
    expect(tokenOverlap('Backend Engineer', 'Frontend Designer')).toBe(0);
    const options = ['United States', 'United Kingdom', 'Canada'];
    expect(bestMatch('united kingdom', options, (o) => o)).toBe('United Kingdom');
    expect(bestMatch('Japan', options, (o) => o)).toBeNull();
  });
});

describe('isViteDevProxyUrl', () => {
  it('spots the web app (5173/5174) so it is never used as the API', () => {
    expect(isViteDevProxyUrl('http://localhost:5173')).toBe(true);
    expect(isViteDevProxyUrl('https://192.168.1.20:5173/')).toBe(true);
    expect(isViteDevProxyUrl('http://127.0.0.1:3001')).toBe(false);
  });
});
