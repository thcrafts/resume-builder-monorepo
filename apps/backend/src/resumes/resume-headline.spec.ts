import type { HeadlineMode } from '@resume-builder/shared';
import { selectResumeHeadline } from './resume-headline';

const companies = [
  {
    title: 'Frontend Engineer',
    mission: 'Built React components for the customer dashboard.',
  },
  {
    title: 'Backend Developer',
    mission: 'Implemented Java backend APIs for payment processing.',
  },
];
const profileTitle = 'Senior Software Engineer';
const postingTitle = 'Full-stack Engineer 5, Shopping Tech';

describe('export headline selection', () => {
  it.each([
    ['strict', 'Senior Software Engineer'],
    ['balanced', 'Senior Full Stack Engineer'],
    ['adaptive', 'Senior Full Stack Engineer'],
  ] as const)('applies %s to the original posting', (mode, expected) => {
    expect(
      selectResumeHeadline({ profileTitle, postingTitle, companies, mode }),
    ).toBe(expected);
  });

  it('combines work across roles and falls back when support is incomplete', () => {
    expect(
      selectResumeHeadline({ profileTitle, postingTitle, companies }),
    ).toBe('Senior Full Stack Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: companies.slice(0, 1),
      }),
    ).toBe(profileTitle);
  });

  it('keeps the candidate’s level for higher and lower target seniority', () => {
    for (const posting of [
      'Principal Backend Engineer IV',
      'Junior Backend Engineer 2',
    ]) {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle: posting,
          companies,
        }),
      ).toBe('Senior Backend Engineer');
    }
  });

  it('uses an evidenced technical specialty without copying the team', () => {
    const target = 'Senior Java Backend Engineer, Payments';
    expect(
      selectResumeHeadline({ profileTitle, postingTitle: target, companies }),
    ).toBe('Senior Java Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        companies,
        mode: 'adaptive',
      }),
    ).toBe('Senior Java Backend Engineer | Payments');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        companies: [
          {
            title: 'Backend Engineer',
            mission: 'Implemented JavaScript APIs without Java.',
          },
        ],
      }),
    ).toBe(profileTitle);
  });

  it('requires documented evidence for an Adaptive occupation change or level', () => {
    const switching = (mode: HeadlineMode, mission: string) =>
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Engineering Manager',
        mode,
        companies: [{ title: 'Software Engineer', mission }],
      });
    expect(
      switching('adaptive', 'Mentored engineers and led project delivery.'),
    ).toBe(profileTitle);
    expect(switching('adaptive', 'Managed a team of engineers.')).toBe(
      'Engineering Manager',
    );
    expect(switching('balanced', 'Managed a team of engineers.')).toBe(
      profileTitle,
    );
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior UX Researcher',
        companies: [{ title: 'Senior User Researcher', mission: '' }],
        mode: 'adaptive',
      }),
    ).toBe('Senior UX Researcher');
  });

  it('falls back for unrelated and ambiguous roles', () => {
    for (const posting of [
      'Civil Engineer',
      'Software Engineer, Product Manager',
      'Software Engineer, Backend, Frontend',
      undefined,
    ]) {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle: posting,
          companies,
          mode: 'adaptive',
        }),
      ).toBe(profileTitle);
    }
    expect(selectResumeHeadline({ postingTitle, companies })).toBeUndefined();
  });
});
