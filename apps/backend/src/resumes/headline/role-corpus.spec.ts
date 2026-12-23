import { selectResumeHeadlineDecision } from '../resume-headline';
import { parseRole } from './title';
import type { ResumeExperience } from './evidence';
import corpus from './role-corpus.fixture.json';

const profileTitle = 'Senior Software Engineer';
const modes = ['strict', 'balanced', 'adaptive'] as const;
const cases = corpus.flatMap((group) =>
  group.titles.map((postingTitle) => ({
    category: group.name,
    postingTitle,
    achievements: group.achievements,
  })),
);

describe('engineering headline corpus', () => {
  it('includes all supplied entries', () => {
    expect(corpus).toHaveLength(16);
    expect(cases).toHaveLength(374);
    expect(new Set(cases.map(({ postingTitle }) => postingTitle)).size).toBe(
      372,
    );
  });

  it.each(cases)(
    '$category: $postingTitle',
    ({ postingTitle, achievements }) => {
      const target = parseRole(postingTitle);
      expect(target).toBeDefined();
      const choose = (
        experience: ResumeExperience[],
        mode: (typeof modes)[number],
      ) =>
        selectResumeHeadlineDecision({
          profileTitle,
          postingTitle,
          experience,
          mode,
        });
      const matchedHistory = [{ title: postingTitle }];
      const generatedWork = [{ title: profileTitle, achievements }];
      for (const mode of modes) {
        expect(choose([], mode).headline).toBe(profileTitle);
        expect(
          choose([{ title: profileTitle, skills: [postingTitle] }], mode)
            .headline,
        ).toBe(profileTitle);
        expect(
          choose(
            [
              {
                title: profileTitle,
                achievements: ['Developed customer account forms.'],
              },
            ],
            mode,
          ).headline,
        ).toBe(profileTitle);
        const withHistory = choose(matchedHistory, mode);
        expect(withHistory.mode).toBe(mode);
        expect(withHistory.headline).toBeTruthy();
        const withWork = choose(generatedWork, mode);
        expect(withWork.headline).toBeTruthy();
        if (mode === 'strict') {
          expect(withHistory.headline).toBe(profileTitle);
          expect(withWork.headline).toBe(profileTitle);
        }
        if (mode === 'balanced') {
          expect(withHistory.headline).toMatch(/^Senior /);
          expect(withWork.headline).toMatch(/^Senior /);
        }
        if (mode === 'adaptive') {
          expect(
            parseRole(withHistory.headline?.split(' | ')[0])?.occupation,
          ).toBe(target?.occupation);
        }
        if (target?.authority && target.occupation === 'executive') {
          expect(withWork.headline).toBe(profileTitle);
          expect(withHistory.headline).toBe(
            mode === 'adaptive' ? target.authority : profileTitle,
          );
        }
      }
    },
  );
});

describe('evidence-supported headline composition', () => {
  const examples = [
    [
      'Full Stack React Developer',
      [
        'Developed frontend interfaces for customers.',
        'Built backend APIs for customer workflows.',
      ],
      // The posting's noun is kept: a Developer posting gets Developer.
      'Senior Full Stack Developer',
      'Senior Full Stack Developer',
    ],
    [
      'Full Stack React Developer',
      [
        'Developed React frontend interfaces for customers.',
        'Built backend APIs for customer workflows.',
      ],
      'Senior React Full Stack Developer',
      'Senior React Full Stack Developer',
    ],
    [
      'UI Engineer',
      ['Developed frontend interfaces for customers.'],
      'Senior Frontend Engineer',
      'Senior Frontend Engineer',
    ],
    [
      'API Engineer',
      ['Developed REST APIs for merchant processing workflows.'],
      'Senior API Engineer',
      'Senior API Engineer',
    ],
    [
      'iOS Engineer',
      ['Developed iOS applications for customers.'],
      'Senior iOS Engineer',
      'Senior iOS Engineer',
    ],
    [
      'AI/ML Engineer II',
      [
        'Developed machine learning models for recommendations.',
        'Implemented artificial intelligence services using model inference.',
      ],
      'Senior Software Engineer | AI/ML',
      'AI/ML Engineer',
    ],
    [
      'AI/ML Engineer II',
      [
        'Trained machine learning models for recommendations.',
        'Evaluated machine learning models for production.',
      ],
      // Machine learning work is AI work, so it supports the whole AI/ML title.
      'Senior Software Engineer | AI/ML',
      'AI/ML Engineer',
    ],
    [
      'AI Backend Engineer',
      [
        'Built backend APIs for customers.',
        'Implemented AI services for inference.',
        'Developed artificial intelligence applications.',
      ],
      'Senior Software Engineer | AI Backend',
      'AI Backend Engineer',
    ],
    [
      'CI/CD Engineer',
      [
        'Built CI/CD pipelines for production.',
        'Maintained CI/CD workflows for releases.',
      ],
      'Senior Software Engineer | CI/CD',
      'CI/CD Engineer',
    ],
    [
      'Data Engineer',
      [
        'Built data pipelines for customer records.',
        'Developed ETL workflows for data warehouses.',
      ],
      'Senior Software Engineer | Data Engineering',
      'Data Engineer',
    ],
    [
      'Database Administrator (DBA)',
      [
        'Administered production databases and backups.',
        'Maintained database replication and restore procedures.',
      ],
      'Senior Software Engineer | Database Administration',
      'Database Administrator',
    ],
    [
      'QA Tester - Manual, Automation & AI-Assisted Testing',
      [
        'Performed manual testing of customer workflows.',
        'Developed automated UI tests using Playwright.',
      ],
      'Senior Software Engineer | Test Automation',
      'QA Tester | Manual & Automated Testing',
    ],
    [
      'Senior Security Engineer, Application Security role',
      [
        'Performed application security reviews.',
        'Remediated application security vulnerabilities.',
      ],
      'Senior Software Engineer | Application Security',
      'Application Security Engineer',
    ],
    [
      'Identity and Access Management Engineer',
      [
        'Implemented identity and access management workflows.',
        'Configured IAM policies for customer services.',
      ],
      'Senior Software Engineer | Identity and Access Management',
      'IAM Engineer',
    ],
    [
      'Embedded Software Engineer',
      ['Developed embedded software for devices.'],
      'Senior Embedded Software Engineer',
      'Senior Embedded Software Engineer',
    ],
    [
      'SAP Developer',
      ['Developed SAP integration services for customers.'],
      'Senior SAP Engineer',
      'Senior SAP Engineer',
    ],
    [
      'Unity Developer',
      ['Developed Unity gameplay features for players.'],
      'Senior Unity Engineer',
      'Senior Unity Engineer',
    ],
    [
      'Smart Contract Engineer',
      ['Developed smart contracts for Ethereum.'],
      'Senior Smart Contract Engineer',
      'Senior Smart Contract Engineer',
    ],
    [
      'Software Architect',
      [
        'Architected software systems for customers.',
        'Designed software architecture for production services.',
      ],
      'Senior Software Engineer | Software Architecture',
      'Software Architect',
    ],
    [
      'Search and Discovery Engineer',
      ['Developed search and discovery features for customers.'],
      'Senior Search Engineer',
      'Senior Search Engineer',
    ],
  ] as const;

  it.each(examples)(
    '%s uses the documented parts of the posting',
    (postingTitle, achievements, balanced, adaptive) => {
      for (const [mode, expected] of [
        ['strict', profileTitle],
        ['balanced', balanced],
        ['adaptive', adaptive],
      ] as const) {
        expect(
          selectResumeHeadlineDecision({
            profileTitle,
            postingTitle,
            experience: [
              { title: profileTitle, achievements: [...achievements] },
            ],
            mode,
          }).headline,
        ).toBe(expected);
      }
    },
  );

  it('uses experience from multiple entries and keeps seniority tied to a destination occupation', () => {
    const experience = [
      {
        title: 'Senior Software Engineer',
        achievements: [
          'Developed machine learning models for recommendations.',
        ],
      },
      {
        title: 'Software Engineer',
        achievements: ['Implemented AI services for inference.'],
      },
    ];
    const choose = (entries: ResumeExperience[]) =>
      selectResumeHeadlineDecision({
        profileTitle,
        postingTitle: 'Principal AI/ML Engineer II',
        experience: entries,
        mode: 'adaptive',
      }).headline;
    expect(choose(experience)).toBe('AI/ML Engineer');
    expect(choose([...experience, { title: 'Senior AI/ML Engineer' }])).toBe(
      'Senior AI/ML Engineer',
    );
    expect(
      choose([
        { title: 'Senior AI Engineer' },
        { title: 'Machine Learning Engineer' },
      ]),
    ).toBe('Senior AI/ML Engineer');
  });

  it('requires direct work for a new technology and separates similar language names', () => {
    const choose = (experience: ResumeExperience[]) =>
      selectResumeHeadlineDecision({
        profileTitle,
        postingTitle: 'C++ Software Engineer',
        experience,
      }).headline;
    expect(
      choose([
        {
          title: profileTitle,
          achievements: ['Developed C# applications for customers.'],
        },
      ]),
    ).toBe(profileTitle);
    expect(
      choose([
        {
          title: profileTitle,
          achievements: ['Developed C++ applications for customers.'],
        },
      ]),
    ).toBe('Senior C++ Software Engineer');
  });

  it('excludes training and work performed by a recipient team', () => {
    const experience = [
      {
        title: profileTitle,
        achievements: [
          'Trained in machine learning models for recommendations.',
          'Developed internal tools for the machine learning team.',
          'Built internal forms for the software testing team.',
        ],
      },
    ];
    for (const postingTitle of ['Machine Learning Engineer', 'QA Tester']) {
      expect(
        selectResumeHeadlineDecision({
          profileTitle,
          postingTitle,
          experience,
          mode: 'adaptive',
        }).headline,
      ).toBe(profileTitle);
    }
  });

  it.each([
    'AI Automation Engineer',
    'Conversational AI Engineer',
    'ML Platform Engineer',
    'Device Software Engineer',
  ])('recognizes distinct work in a historic %s title', (postingTitle) => {
    const headline = selectResumeHeadlineDecision({
      profileTitle,
      postingTitle,
      experience: [{ title: postingTitle }],
      mode: 'adaptive',
    }).headline;
    expect(headline).toBe(
      postingTitle === 'Device Software Engineer'
        ? 'Senior Device Software Engineer'
        : postingTitle,
    );
  });
});
