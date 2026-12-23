import type { HeadlineMode } from '@resume-builder/shared';
import { selectResumeHeadlineDecision } from './resume-headline';

const selectResumeHeadline = (
  input: Parameters<typeof selectResumeHeadlineDecision>[0],
) => selectResumeHeadlineDecision(input).headline;

const experience = [
  {
    title: 'Frontend Engineer',
    achievements: ['Built React components for the customer dashboard.'],
  },
  {
    title: 'Backend Developer',
    achievements: ['Implemented Java backend APIs for payment processing.'],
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
      selectResumeHeadline({ profileTitle, postingTitle, experience, mode }),
    ).toBe(expected);
  });

  it('combines work across roles and falls back when support is incomplete', () => {
    expect(
      selectResumeHeadline({ profileTitle, postingTitle, experience }),
    ).toBe('Senior Full Stack Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: experience.slice(0, 1),
      }),
    ).toBe(profileTitle);
  });

  it('recognizes responsibility descriptions and ongoing work across employers', () => {
    const notes = [
      {
        title: 'Software Engineer',
        achievements: ['Responsible for frontend development using React.'],
      },
      {
        title: 'Software Engineer',
        responsibilities: ['Developing backend REST APIs using Node.js.'],
      },
    ];
    expect(
      selectResumeHeadline({ profileTitle, postingTitle, experience: notes }),
    ).toBe('Senior Full Stack Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior React Engineer',
        experience: notes,
      }),
    ).toBe('Senior React Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Backend Node.js Engineer',
        experience: notes,
      }),
    ).toBe('Senior Node.js Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Python Engineer',
        experience: notes,
      }),
    ).toBe(profileTitle);
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: [
          {
            title: 'Software Engineer',
            achievements: [
              'Integrated backend API responses into frontend components without backend development.',
            ],
          },
        ],
      }),
    ).toBe(profileTitle);
  });

  it('uses supported industry domains only in Adaptive mode', () => {
    const notes = [
      {
        title: 'Software Engineer',
        achievements: ['Maintained backend APIs for an e-commerce platform.'],
      },
    ];
    const target = 'Senior Backend Engineer, E-commerce';
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience: notes,
        mode: 'balanced',
      }),
    ).toBe('Senior Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience: notes,
        mode: 'adaptive',
      }),
    ).toBe('Senior Backend Engineer | E-commerce');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Backend Engineer, Healthcare',
        experience: notes,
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
          experience,
        }),
      ).toBe('Senior Backend Engineer');
    }
  });

  it('uses an evidenced technical specialty without copying the team', () => {
    const target = 'Senior Java Backend Engineer, Payments';
    expect(
      selectResumeHeadline({ profileTitle, postingTitle: target, experience }),
    ).toBe('Senior Java Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience,
        mode: 'adaptive',
      }),
    ).toBe('Senior Java Backend Engineer | Payments');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience: [
          {
            title: 'Backend Engineer',
            achievements: ['Implemented JavaScript APIs without Java.'],
          },
        ],
      }),
    ).toBe('Senior Backend Engineer');
  });

  it('uses role-level generated skills to corroborate experience in the same role', () => {
    const target = 'Senior Java Backend Engineer';
    const role = {
      title: 'Backend Engineer',
      skills: ['Java'],
      achievements: ['Developed REST APIs for merchant processing workflows.'],
    };
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience: [role],
      }),
    ).toBe('Senior Java Backend Engineer');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: target,
        experience: [{ ...role, achievements: [] }],
      }),
    ).toBe('Senior Backend Engineer');
  });

  it('requires documented evidence for an Adaptive occupation change or level', () => {
    const switching = (mode: HeadlineMode, bullet: string) =>
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Engineering Manager',
        mode,
        experience: [{ title: 'Software Engineer', achievements: [bullet] }],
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
        experience: [{ title: 'Senior User Researcher', achievements: [''] }],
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
          experience,
          mode: 'adaptive',
        }),
      ).toBe(profileTitle);
    }
    expect(selectResumeHeadline({ postingTitle, experience })).toBeUndefined();
  });
});

describe('software testing headlines', () => {
  const postingTitle = 'QA Tester - Manual, Automation & AI-Assisted Testing';
  const testingExperience = [
    {
      title: 'Software Engineer',
      achievements: ['Responsible for manual testing of customer workflows.'],
    },
    {
      title: 'Senior Software Engineer',
      responsibilities: ['Developed automated UI tests using Playwright.'],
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
        experience: testingExperience,
        mode,
      }),
    ).toBe(expected);
  });

  it('requires actual software-testing work to tailor the occupation or specialty', () => {
    const unrelated = [
      {
        title: 'Software Engineer',
        achievements: [
          'Developed backend APIs and wrote unit tests for features. The QA team performed software testing.',
        ],
        responsibilities: ['Test automation, Selenium, Playwright'],
      },
    ];
    const negative = [
      {
        title: 'Software Engineer',
        achievements: [
          'Built customer-facing applications without automated testing.',
        ],
        responsibilities: [
          'No experience in manual testing or AI-assisted testing.',
        ],
      },
    ];
    const learning = [
      {
        title: 'Software Engineer',
        achievements: [
          'Developed frontend features and learned test automation through tutorials.',
        ],
      },
    ];
    const noTesting = [
      {
        title: profileTitle,
        achievements: ['Developed and deployed software features.'],
      },
    ];
    const thirdParty = [
      {
        title: profileTitle,
        achievements: [
          'The platform relies on automated tests written by the QA team.',
        ],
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
            experience: notes,
            mode,
          }),
        ).toBe(profileTitle);
      }
    }
  });

  it.each([
    [
      'My role involved writing integration and end-to-end tests using Jest, Cypress, and Playwright.',
      'Senior Software Engineer | Test Automation',
    ],
    [
      'Ensuring product quality through automated and manual testing.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'In charge of end-to-end testing using Playwright.',
      'Senior Software Engineer | Test Automation',
    ],
    [
      'Designed and executed manual and automation testing for SaaS products.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'Implemented unit and integration tests using Jest and Cypress.',
      'Senior Software Engineer | Test Automation',
    ],
    [
      'As part of my role, I performed manual testing and automated regression testing.',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'Creation and execution of manual test cases.',
      'Senior Software Engineer | Software Testing',
    ],
  ] as const)(
    'recognizes the documented responsibility "%s"',
    (bullet, expected) => {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle,
          experience: [{ title: profileTitle, achievements: [bullet] }],
          mode: 'adaptive',
        }),
      ).toBe(expected);
    },
  );

  it('includes only the documented testing methods', () => {
    const manualOnly = testingExperience.slice(0, 1);
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: manualOnly,
        mode: 'balanced',
      }),
    ).toBe('Senior Software Engineer | Software Testing');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: manualOnly,
        mode: 'adaptive',
      }),
    ).toBe('Senior Software Engineer | Software Testing');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: testingExperience.slice(1),
        mode: 'adaptive',
      }),
    ).toBe('Senior Software Engineer | Test Automation');
    const aiSupported = [
      ...testingExperience,
      {
        title: 'Software Engineer',
        achievements: [
          'Used AI to generate test cases for regression testing.',
        ],
      },
    ];
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: aiSupported,
        mode: 'adaptive',
      }),
    ).toBe('QA Tester | Manual, Automated & AI-Assisted Testing');
  });

  it('uses generated testing tools only with testing work in the same role', () => {
    const role = {
      title: profileTitle,
      skills: ['Playwright', 'TypeScript'],
      achievements: [
        'Implemented end-to-end tests for merchant checkout workflows.',
      ],
    };
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: [role],
        mode: 'adaptive',
      }),
    ).toBe('Senior Software Engineer | Test Automation');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: [
          {
            ...role,
            achievements: [
              ...role.achievements,
              'Maintained regression tests for billing workflows.',
            ],
          },
        ],
        mode: 'adaptive',
      }),
    ).toBe('QA Tester | Test Automation');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle,
        experience: [
          { ...role, achievements: ['Developed checkout features.'] },
        ],
        mode: 'adaptive',
      }),
    ).toBe(profileTitle);
  });

  it('preserves a QA professional identity in Balanced and avoids adding seniority on a transition', () => {
    expect(
      selectResumeHeadline({
        profileTitle: 'Senior QA Engineer',
        postingTitle,
        experience: testingExperience,
        mode: 'balanced',
      }),
    ).toBe('Senior QA Engineer | Test Automation');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior QA Automation Engineer',
        experience: testingExperience,
        mode: 'adaptive',
      }),
    ).toBe('QA Automation Engineer');
  });
});

describe('specialties supported by the completed résumé', () => {
  const securityPosting = 'Senior Security Engineer, Application Security';
  const securityWork = [
    {
      title: 'Senior Software Engineer',
      achievements: [
        'Conducted application security reviews and remediated vulnerabilities in the web application.',
        'Performed threat modeling for authentication and authorization workflows.',
      ],
    },
  ];

  it.each([
    ['strict', 'Senior Software Engineer'],
    ['balanced', 'Senior Software Engineer | Application Security'],
    ['adaptive', 'Application Security Engineer'],
  ] as const)(
    'selects the security headline from generated work in %s mode',
    (mode, expected) => {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle: securityPosting,
          experience: securityWork,
          mode,
        }),
      ).toBe(expected);
    },
  );

  it('preserves the professional identity when only one specialty responsibility is present', () => {
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: securityPosting,
        experience: [
          {
            title: profileTitle,
            achievements: [securityWork[0].achievements[0]],
          },
        ],
        mode: 'adaptive',
      }),
    ).toBe('Senior Software Engineer | Application Security');
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: securityPosting,
        experience: [{ title: 'Senior Application Security Engineer' }],
        mode: 'adaptive',
      }),
    ).toBe('Senior Application Security Engineer');
  });

  it('recognizes an unlisted related profession through its generated work', () => {
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Machine Learning Engineer',
        experience: [
          {
            title: profileTitle,
            achievements: [
              'Developed machine learning models for ranking search results.',
              'Deployed machine learning pipelines for model evaluation.',
            ],
          },
        ],
        mode: 'adaptive',
      }),
    ).toBe('Machine Learning Engineer');
    expect(
      selectResumeHeadline({
        profileTitle: 'Senior Data Analyst',
        postingTitle: 'Senior Data Privacy Analyst',
        experience: [
          {
            title: 'Data Analyst',
            achievements: [
              'Conducted data privacy assessments for reporting systems.',
              'Implemented data privacy controls for analytics workflows.',
            ],
          },
        ],
        mode: 'balanced',
      }),
    ).toBe('Senior Data Analyst | Data Privacy');
  });

  it('does not infer an occupation from a posting, skill list, team collaboration, or unrelated domain', () => {
    for (const experience of [
      [],
      [{ title: profileTitle, skills: ['Application Security', 'OWASP'] }],
      [
        {
          title: profileTitle,
          achievements: [
            'Developed a dashboard for the application security team.',
            'Built a reporting service for application security engineers.',
          ],
        },
      ],
    ]) {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle: securityPosting,
          experience,
          mode: 'adaptive',
        }),
      ).toBe(profileTitle);
    }
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Civil Engineer',
        experience: [
          {
            title: profileTitle,
            achievements: [
              'Built applications for civil engineering teams.',
              'Developed software for civil engineering projects.',
            ],
          },
        ],
        mode: 'adaptive',
      }),
    ).toBe(profileTitle);
  });
});

describe('employer metadata in posting titles', () => {
  const aiExperience = [
    {
      title: 'Senior Software Engineer',
      achievements: [
        'Implemented artificial intelligence systems for customer workflows.',
        'Developed AI applications to automate document analysis.',
      ],
    },
  ];
  it.each([
    [
      'DreamWorks Technology - Senior AI Software Engineer',
      'DreamWorks Technology',
    ],
    [
      'Senior AI Software Engineer - DreamWorks Technology',
      'DreamWorks Technology',
    ],
    ['Acme, Inc. - Senior AI Software Engineer', 'Acme, Inc.'],
    ['Senior AI Software Engineer (Acme, Inc.)', 'Acme, Inc.'],
  ])(
    'classifies %s independently of the company label',
    (postingTitle, companyName) => {
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle,
          companyName,
          mode: 'balanced',
          experience: aiExperience,
        }),
      ).toBe('Senior Software Engineer | AI');
      expect(
        selectResumeHeadline({
          profileTitle,
          postingTitle,
          companyName,
          mode: 'adaptive',
          experience: aiExperience,
        }),
      ).toBe('AI Engineer');
    },
  );
});

describe('evidence written the way generated bullets read', () => {
  const run = (
    postingTitle: string,
    achievements: string[],
    mode: HeadlineMode = 'balanced',
    companyName?: string,
  ) =>
    selectResumeHeadline({
      profileTitle,
      postingTitle,
      companyName,
      experience: [{ title: 'Software Engineer', achievements }],
      mode,
    });

  it('counts applied work that names a framework of the specialty', () => {
    expect(
      run('Full-stack Engineer 5, Shopping Tech', [
        'Built React and TypeScript dashboards used by 40 internal teams.',
        'Developed Node.js services and PostgreSQL schemas for order management.',
        'Implemented end-to-end features across the React frontend and Express backend.',
      ]),
    ).toBe('Senior Full Stack Engineer');
  });

  it('keeps the posting technology when the work uses it for that specialty', () => {
    const java = [
      'Built Java Spring Boot payment services processing card transactions.',
      'Designed backend APIs for refunds and payment reconciliation.',
    ];
    expect(run('Senior Java Backend Engineer, Payments', java)).toBe(
      'Senior Java Backend Engineer',
    );
    expect(
      run('Senior Java Backend Engineer, Payments', java, 'adaptive'),
    ).toBe('Senior Java Backend Engineer | Payments');
  });

  it('treats machine learning work as AI work', () => {
    expect(
      run(
        'DreamWorks Technology - Senior AI Software Engineer',
        [
          'Trained and deployed PyTorch machine learning models for demand forecasting.',
          'Deployed LLM-based document classification into production.',
        ],
        'balanced',
        'DreamWorks Technology',
      ),
    ).toBe('Senior Software Engineer | AI');
  });

  it('needs two statements when only a technology name supports the specialty', () => {
    const one = ['Maintained a React admin page.', 'Improved billing reports.'];
    expect(run('Senior Frontend Engineer', one)).toBe(profileTitle);
    expect(
      run('Senior Frontend Engineer', [
        ...one,
        'Built React dashboards for support agents.',
      ]),
    ).toBe('Senior Frontend Engineer');
  });

  it('does not read TypeScript as frontend work', () => {
    expect(
      run('Senior Frontend Engineer', [
        'Built TypeScript services for billing.',
        'Maintained TypeScript workers for webhooks.',
      ]),
    ).toBe(profileTitle);
  });
});

describe("the posting's own words", () => {
  const backend = [
    'Designed backend services for checkout and refunds.',
    'Built Node.js APIs with Express for the payments platform.',
  ];

  it('keeps Developer when the posting says Developer', () => {
    expect(
      selectResumeHeadline({
        profileTitle: 'Software Developer',
        postingTitle: 'Senior Backend Developer',
        experience: [{ title: 'Software Developer', achievements: backend }],
      }),
    ).toBe('Backend Developer');
  });

  it('does not insert Software into a technology title', () => {
    expect(
      selectResumeHeadline({
        profileTitle,
        postingTitle: 'Senior Node.js Engineer',
        experience: [{ title: 'Software Engineer', achievements: backend }],
      }),
    ).toBe('Senior Node.js Engineer');
  });
});
