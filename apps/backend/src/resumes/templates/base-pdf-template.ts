import type { ResumeData } from '.';

/** Coerce model/user JSON into the shapes the PDF templates render. */
export function normalizeResumeData(data: ResumeData): ResumeData {
  const coerceBullet = (value: unknown): string => {
    if (typeof value === 'string') {
      return value.trim();
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      for (const key of [
        'text',
        'bullet',
        'achievement',
        'description',
        'content',
        'value',
        'item',
        'summary',
        'name',
        'skill',
        'label',
      ]) {
        const candidate = record[key];
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim();
        }
      }
      for (const candidate of Object.values(record)) {
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim();
        }
      }
    }
    // Never stringify booleans — "false" was rendering as a resume bullet.
    if (typeof value === 'boolean' || value == null) {
      return '';
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
    return '';
  };

  return {
    name: data.name || '',
    title: data.title || '',
    contact: data.contact || {},
    summary: data.summary || '',
    skills: data.skills,
    experience: (data.experience || []).map((entry) => ({
      ...entry,
      responsibilities: Array.isArray(entry.responsibilities)
        ? entry.responsibilities.map(coerceBullet).filter(Boolean)
        : [],
      achievements: Array.isArray(entry.achievements)
        ? entry.achievements.map(coerceBullet).filter(Boolean)
        : [],
      skills: Array.isArray(entry.skills)
        ? entry.skills.map(coerceBullet).filter(Boolean)
        : entry.skills,
    })),
    education: data.education || [],
    certifications: Array.isArray(data.certifications)
      ? data.certifications
      : [],
  };
}
