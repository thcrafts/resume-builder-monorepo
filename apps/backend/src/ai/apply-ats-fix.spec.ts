import { scoreResume } from '@resume-builder/shared';
import {
  addSupportedKeywordsToSkills,
  applyAtsFix,
  parseAtsFix,
  selectFixKeywords,
  skillCategoryForKeyword,
} from './apply-ats-fix';

const resume = {
  title: 'Senior Backend Engineer',
  summary:
    'Senior engineer with 8+ years of experience building payment APIs in TypeScript and Node.js for high-volume merchants, owning services end to end and working closely with product teams to ship reliable features quickly.',
  skills: [{ category: 'Backend', items: ['Node.js', 'TypeScript'] }],
  experience: [
    {
      company: 'Acme',
      title: 'Senior Software Engineer',
      achievements: [
        'Built a settlement service in TypeScript that cut payout delays by 40% for merchants across three regions.',
        'Designed webhook delivery with retries and idempotency keys so partners received every payment event once.',
      ],
    },
  ],
};

describe('parseAtsFix', () => {
  it('keeps only well-formed bullet edits', () => {
    const fix = parseAtsFix({
      summary: ' New summary ',
      bullets: [
        { role: 0, index: 1, text: 'x' },
        { role: 'a', index: 0, text: 'y' },
        { role: 0, index: 0 },
      ],
    });
    expect(fix.summary).toBe('New summary');
    expect(fix.bullets).toEqual([{ role: 0, index: 1, text: 'x' }]);
  });
});

describe('applyAtsFix', () => {
  it('applies a bullet edit that adds a keyword and keeps numbers', () => {
    const { resume: next, applied } = applyAtsFix(
      resume,
      {
        summary: '',
        bullets: [
          {
            role: 0,
            index: 0,
            text: 'Built a settlement service in TypeScript on PostgreSQL that cut payout delays by 40% for merchants across three regions',
          },
        ],
      },
      { keywords: ['PostgreSQL'], roleMap: [0] },
    );
    expect(applied).toEqual(['PostgreSQL']);
    expect(next.experience[0].achievements[0]).toMatch(
      /PostgreSQL .* 40%.*\.$/,
    );
    // The input is not mutated.
    expect(resume.experience[0].achievements[0]).not.toContain('PostgreSQL');
  });

  it('rejects edits that drop a number, name the employer, add nothing or are too short', () => {
    const { applied } = applyAtsFix(
      resume,
      {
        summary: '',
        bullets: [
          {
            role: 0,
            index: 0,
            text: 'Built a settlement service in TypeScript on PostgreSQL that cut payout delays for merchants across regions.',
          },
          {
            role: 0,
            index: 1,
            text: 'Designed webhook delivery at Acme with PostgreSQL retries and idempotency keys so partners received every payment event once.',
          },
          {
            role: 0,
            index: 1,
            text: 'Designed webhook delivery with retries and idempotency keys so partners received every payment event exactly once.',
          },
          { role: 0, index: 1, text: 'Used PostgreSQL.' },
          {
            role: 3,
            index: 0,
            text: 'Wrong role with PostgreSQL in a long enough sentence to pass the length check easily.',
          },
        ],
      },
      { keywords: ['PostgreSQL'], roleMap: [0] },
    );
    expect(applied).toEqual([]);
  });

  it('accepts a summary edit only when it keeps the years phrase', () => {
    const long = (extra: string) =>
      `Senior engineer with ${extra} building payment APIs in TypeScript, Node.js and PostgreSQL for high-volume merchants. ${'Owned services end to end with product teams. '.repeat(9)}`;
    expect(
      applyAtsFix(
        resume,
        { summary: long('8+ years of experience'), bullets: [] },
        { keywords: ['PostgreSQL'], roleMap: [0] },
      ).applied,
    ).toEqual(['PostgreSQL']);
    expect(
      applyAtsFix(
        resume,
        { summary: long('many years'), bullets: [] },
        { keywords: ['PostgreSQL'], roleMap: [0] },
      ).applied,
    ).toEqual([]);
  });
});

describe('Skills additions', () => {
  it('adds supported keywords at the front of their category, never unsupported ones', () => {
    const { skills, added } = addSupportedKeywordsToSkills(
      resume.skills,
      ['Relational Databases', 'Kubernetes', 'Agile', 'Node.js'],
      {
        evidence: 'Node.js, TypeScript, PostgreSQL',
        resumeText: JSON.stringify(resume),
        enabled: [
          'Backend',
          'Data & Messaging',
          'Architecture',
          'Cloud & DevOps',
        ],
      },
    );
    expect(added).toEqual(['Relational Databases', 'Agile']);
    expect(
      skills.find((s) => s.category === 'Data & Messaging')?.items[0],
    ).toBe('Relational Databases');
    expect(skills.find((s) => s.category === 'Architecture')?.items[0]).toBe(
      'Agile',
    );
  });

  it('places practice keywords in a sensible category', () => {
    expect(skillCategoryForKeyword('Containerization')).toBe('Cloud & DevOps');
    expect(skillCategoryForKeyword('Automated Testing')).toBe('Testing');
    expect(skillCategoryForKeyword('Code Review')).toBe('Architecture');
    expect(skillCategoryForKeyword('PostgreSQL')).toBe('Data & Messaging');
  });
});

describe('selectFixKeywords', () => {
  it('targets supported keywords that are missing or only listed in Skills', () => {
    const score = scoreResume(resume, 'Senior Backend Engineer', {
      required: ['TypeScript', 'Node.js', 'PostgreSQL', 'Kafka', 'Agile'],
      preferred: [],
    });
    const targets = selectFixKeywords(score, 'TypeScript Node.js PostgreSQL');
    expect(targets).toEqual(['PostgreSQL', 'Agile']);
  });
});
