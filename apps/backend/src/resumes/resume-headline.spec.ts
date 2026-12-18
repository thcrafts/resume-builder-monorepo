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

  it('recognizes responsibility descriptions and ongoing work across employers', () => {
    const notes = [
      {
        title: 'Software Engineer',
        mission: 'Responsible for frontend development using React.',
      },
      {
        title: 'Software Engineer',
        context: 'Developing backend REST APIs using Node.js.',
      },
    ];
    expect(
      selectResumeHeadline({ profileTitle, postingTitle, companies: notes }),
    ).toBe('Senior Full Stack Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior React Engineer',
        companies: notes,
      }),
    ).toBe('Senior React Software Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Backend Node.js Engineer',
        companies: notes,
      }),
    ).toBe('Senior Node.js Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Python Engineer',
        companies: notes,
      }),
    ).toBe(profileTitle);
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: [
          {
            title: 'Software Engineer',
            mission:
              'Integrated backend API responses into frontend components without backend development.',
          },
        ],
      }),
    ).toBe(profileTitle);
  });

  it('uses supported industry domains only in Adaptive mode', () => {
    const notes = [
      {
        title: 'Software Engineer',
        mission: 'Maintained backend APIs for an e-commerce platform.',
      },
    ];
    const target = 'Senior Backend Engineer, E-commerce';
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        companies: notes,
        mode: 'balanced',
      }),
    ).toBe('Senior Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        companies: notes,
        mode: 'adaptive',
      }),
    ).toBe('Senior Backend Engineer | E-commerce');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Backend Engineer, Healthcare',
        companies: notes,
        mode: 'adaptive',
      }),
    ).toBe('Senior Backend Engineer');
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

describe('software testing headlines', () => {
  const postingTitle = 'QA Tester - Manual, Automation & AI-Assisted Testing';
  const testingCompanies = [
    {
      title: 'Software Engineer',
      mission: 'Responsible for manual testing of customer workflows.',
    },
    {
      title: 'Senior Software Engineer',
      context: 'Developed automated UI tests using Playwright.',
    },
  ];

  it.each([
    ['strict', 'Senior Software Engineer'],
    ['balanced', 'Senior Software Engineer | Test Automation'],
    ['adaptive', 'QA Tester | Manual & Automated Testing'],
  ] as const)('uses %s for the reported QA title', (mode, expected) => {
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: testingCompanies,
        mode,
      }),
    ).toBe(expected);
  });

  it('requires actual software-testing work to tailor the occupation or specialty', () => {
    const unrelated = [
      {
        title: 'Software Engineer',
        mission:
          'Developed backend APIs and wrote unit tests for features. The QA team performed software testing.',
        context: 'Test automation, Selenium, Playwright',
      },
    ];
    const negative = [
      {
        title: 'Software Engineer',
        mission:
          'Built customer-facing applications without automated testing.',
        context: 'No experience in manual testing or AI-assisted testing.',
      },
    ];
    const learning = [
      {
        title: 'Software Engineer',
        mission:
          'Developed frontend features and learned test automation through tutorials.',
      },
    ];
    const noTesting = [
      {
        title: profileTitle,
        mission: 'Developed and deployed software features.',
      },
    ];
    const thirdParty = [
      {
        title: profileTitle,
        mission:
          'The platform relies on automated tests written by the QA team.',
      },
    ];
    for (const notes of [
      unrelated,
      negative,
      learning,
      noTesting,
      thirdParty,
    ]) {
      for (const mode of ['strict', 'balanced', 'adaptive'] as const) {
        expect(
          selectResumeHeadline({
            profileTitle,
            postingTitle,
            companies: notes,
            mode,
          }),
        ).toBe(profileTitle);
      }
    }
  });

  it.each([
    [
      'My role involved writing integration and end-to-end tests using Jest, Cypress, and Playwright.',
      'QA Tester | Test Automation',
    ],
    [
      'Ensuring product quality through automated and manual testing.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'In charge of end-to-end testing using Playwright.',
      'QA Tester | Test Automation',
    ],
    [
      'Designed and executed manual and automation testing for SaaS products.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'Implemented unit and integration tests using Jest and Cypress.',
      'QA Tester | Test Automation',
    ],
    [
      'As part of my role, I performed manual testing and automated regression testing.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'Creation and execution of manual test cases.',
      'QA Tester | Manual Testing',
    ],
  ] as const)(
    'recognizes the documented responsibility "%s"',
    (mission, expected) => {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle,
          companies: [{ title: profileTitle, mission }],
          mode: 'adaptive',
        }),
      ).toBe(expected);
    },
  );

  it('includes only the documented testing methods', () => {
    const manualOnly = testingCompanies.slice(0, 1);
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: manualOnly,
        mode: 'balanced',
      }),
    ).toBe('Senior Software Engineer | Software Testing');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: manualOnly,
        mode: 'adaptive',
      }),
    ).toBe('QA Tester | Manual Testing');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: testingCompanies.slice(1),
        mode: 'adaptive',
      }),
    ).toBe('QA Tester | Test Automation');
    const aiSupported = [
      ...testingCompanies,
      {
        title: 'Software Engineer',
        mission: 'Used AI to generate test cases for regression testing.',
      },
    ];
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        companies: aiSupported,
        mode: 'adaptive',
      }),
    ).toBe('QA Tester | Manual, Automated & AI-Assisted Testing');
  });

  it('preserves a QA professional identity in Balanced and avoids adding seniority on a transition', () => {
    expect(
      selectResumeHeadline({
        profileTitle: 'Senior QA Engineer',
        postingTitle,
        companies: testingCompanies,
        mode: 'balanced',
      }),
    ).toBe('Senior QA Engineer | Test Automation');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior QA Automation Engineer',
        companies: testingCompanies,
        mode: 'adaptive',
      }),
    ).toBe('QA Automation Engineer');
  });
});
