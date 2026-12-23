import { performance } from 'node:perf_hooks';
import type { HeadlineMode } from '@resume-builder/shared';
import { selectResumeHeadlineWithSemantics } from '../src/resumes/resume-headline';

interface Fixture {
  postingTitle: string;
  profileTitle: string;
  achievements: string[];
  expected: string;
  mode?: HeadlineMode;
  companyName?: string;
  history?: string;
  summary?: string;
  semanticTitle?: boolean;
}
const software = 'Senior Software Engineer';
const ai = [
  'Implemented artificial intelligence systems for customer workflows.',
  'Developed AI applications to automate document analysis.',
];
const security = [
  'Implemented input validation to prevent SQL injection attacks.',
  'Remediated cross-site scripting vulnerabilities in production applications.',
];
const finance = [
  'Analyzed balance sheets and cash flow statements to forecast investment returns.',
  'Built financial models to evaluate the valuation of investment opportunities.',
];
const plumbing = [
  'Installed water supply pipes and drainage systems in residential buildings.',
  'Repaired leaking valves and replaced broken pipe fittings.',
];
const electrical = [
  'Repaired electrical control panels and traced faults in circuits.',
  'Replaced faulty wiring and tested electrical systems using meters.',
];
const fixtures: Fixture[] = [
  {
    postingTitle: 'Machine Intelligence Systems Developer',
    profileTitle: software,
    achievements: ai,
    expected: 'AI Engineer',
    semanticTitle: true,
  },
  {
    postingTitle: 'Intelligent Systems Builder',
    profileTitle: software,
    achievements: ai,
    expected: 'AI Engineer',
    semanticTitle: true,
  },
  {
    postingTitle: 'DreamWorks Technology - Senior AI Software Engineer',
    companyName: 'DreamWorks Technology',
    profileTitle: software,
    achievements: ai,
    mode: 'strict',
    expected: software,
  },
  {
    postingTitle: 'DreamWorks Technology - Senior AI Software Engineer',
    companyName: 'DreamWorks Technology',
    profileTitle: software,
    achievements: ai,
    mode: 'balanced',
    expected: 'Senior Software Engineer | AI',
  },
  {
    postingTitle: 'DreamWorks Technology - Senior AI Software Engineer',
    profileTitle: software,
    achievements: ai,
    expected: 'AI Engineer',
  },
  {
    postingTitle: 'QA Engineer / Application Security Engineer',
    profileTitle: software,
    achievements: security,
    expected: 'Application Security Engineer',
  },
  {
    postingTitle: 'Frontend Engineer / Backend Engineer',
    profileTitle: software,
    achievements: [
      'Built React components for the customer dashboard.',
      'Developed responsive user interfaces for order management.',
    ],
    expected: 'Senior Frontend Engineer',
  },
  {
    postingTitle: 'Frontend Engineer / Backend Engineer',
    profileTitle: software,
    achievements: [
      'Built React components for the customer dashboard.',
      'Implemented Java backend APIs for payment processing.',
    ],
    expected: 'Senior Full Stack Engineer',
  },
  {
    postingTitle: 'Financial Analyst',
    profileTitle: 'Business Analyst',
    achievements: finance,
    expected: 'Financial Analyst',
  },
  {
    postingTitle: 'Financial Analyst',
    profileTitle: 'Business Analyst',
    achievements: finance,
    mode: 'balanced',
    expected: 'Business Analyst',
  },
  {
    postingTitle: 'Plumber',
    profileTitle: 'Construction Worker',
    achievements: plumbing,
    expected: 'Plumber',
  },
  {
    postingTitle: 'Electrical Maintenance Specialist',
    profileTitle: 'Maintenance Technician',
    achievements: electrical,
    expected: 'Electrician',
    semanticTitle: true,
  },
  {
    postingTitle: 'Primary School Teacher',
    profileTitle: 'School Assistant',
    achievements: [
      'Taught mathematics and reading to pupils in primary classrooms.',
      'Prepared lesson plans and assessed students learning progress.',
    ],
    expected: 'Primary School Teacher',
  },
  {
    postingTitle: 'Registered Nurse',
    profileTitle: 'Senior Healthcare Assistant',
    achievements: [],
    history: 'Registered Nurse',
    expected: 'Registered Nurse',
  },
  {
    postingTitle: 'Registered Nurse',
    profileTitle: 'Healthcare Assistant',
    achievements: [
      'Recorded patient vital signs and monitored changes in symptoms.',
      'Administered medications and documented patients reactions.',
    ],
    expected: 'Healthcare Assistant',
  },
  {
    postingTitle: 'Civil Engineer',
    profileTitle: software,
    achievements: [
      'Built applications for civil engineering teams.',
      'Developed software for civil engineering projects.',
    ],
    expected: software,
  },
  {
    postingTitle: 'Financial Analyst',
    profileTitle: software,
    achievements: [
      'Developed a financial reporting dashboard for financial analysts.',
      'Built APIs for bank customers.',
    ],
    expected: software,
  },
  {
    postingTitle: 'Financial Analyst',
    profileTitle: software,
    achievements: ['Built a customer dashboard.'],
    summary: finance.join(' '),
    expected: software,
  },
  {
    postingTitle: 'Electrical Maintenance Specialist',
    profileTitle: 'Maintenance Technician',
    achievements: [
      'Maintained office furniture and cleaned floors.',
      'Replaced light bulbs in common hallways.',
    ],
    expected: 'Maintenance Technician',
    semanticTitle: true,
  },
];

async function main() {
  let failed = 0;
  const times: number[] = [];
  for (const fixture of fixtures) {
    const start = performance.now();
    const decision = await selectResumeHeadlineWithSemantics({
      profileTitle: fixture.profileTitle,
      postingTitle: fixture.postingTitle,
      companyName: fixture.companyName,
      experience: [
        {
          title: fixture.history ?? fixture.profileTitle,
          achievements: fixture.achievements,
        },
      ],
      summary: fixture.summary,
      mode: fixture.mode ?? 'adaptive',
    });
    const elapsed = performance.now() - start;
    const passed =
      decision.headline === fixture.expected &&
      (!fixture.semanticTitle ||
        decision.titleClassification?.startsWith('semantic used'));
    if (!passed) failed += 1;
    times.push(elapsed);
    console.log(
      `${passed ? 'PASS' : 'FAIL'} ${fixture.postingTitle} (${fixture.mode ?? 'adaptive'}) -> ${decision.headline} [${elapsed.toFixed(1)}ms]${passed ? '' : ` expected ${fixture.expected}, ${decision.titleClassification}, ${decision.semanticDetail}`}`,
    );
  }
  const warm = times.slice(1).sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      cases: fixtures.length,
      failed,
      coldMs: Math.round(times[0]),
      warmP95Ms: Math.round(warm[Math.ceil(warm.length * 0.95) - 1]),
    }),
  );
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
