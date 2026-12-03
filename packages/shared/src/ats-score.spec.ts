import {
  chooseResumeHeadline,
  cleanJobTitle,
  extractJdKeywords,
  isHeadlineCompatible,
  jdFocus,
  profileSupportsKeyword,
  sameKeyword,
  scoreResume,
  textHasKeyword,
  titleMatchScore,
} from './ats-score';

describe('textHasKeyword', () => {
  it('matches aliases, plurals and word boundaries', () => {
    expect(textHasKeyword('Built APIs in NodeJS', 'Node.js')).toBe(true);
    expect(textHasKeyword('Ran on k8s clusters', 'Kubernetes')).toBe(true);
    expect(textHasKeyword('Postgres and Redis', 'PostgreSQL')).toBe(true);
    expect(textHasKeyword('designed RESTful APIs', 'RESTful APIs')).toBe(true);
    expect(textHasKeyword('designed a REST API', 'RESTful APIs')).toBe(true);
    expect(textHasKeyword('shipped LLM features', 'LLMs')).toBe(true);
    expect(textHasKeyword('CI/CD with GitHub Actions', 'CI/CD')).toBe(true);
    expect(textHasKeyword('C# and .NET 8', 'C#')).toBe(true);
  });

  it('does not match inside other words or ordinary lower-case words', () => {
    expect(textHasKeyword('PostgreSQL and MySQL', 'SQL')).toBe(false);
    expect(textHasKeyword('the rest of the team', 'REST')).toBe(false);
    expect(textHasKeyword('go-to-market strategy', 'Go')).toBe(false);
    expect(textHasKeyword('Services written in Go', 'Go')).toBe(true);
    expect(textHasKeyword('Services written in Golang', 'Go')).toBe(true);
    expect(textHasKeyword('ReactNative', 'React')).toBe(false);
    expect(textHasKeyword('Java and JavaScript', 'Java')).toBe(true);
    expect(textHasKeyword('JavaScript only', 'Java')).toBe(false);
  });

  it('treats aliases as the same keyword', () => {
    expect(sameKeyword('Node.js', 'NodeJS')).toBe(true);
    expect(sameKeyword('React', 'React Native')).toBe(false);
  });
});

describe('extractJdKeywords', () => {
  const jd = [
    'About the role',
    'You will build our payments platform.',
    'Requirements',
    '- 5+ years with TypeScript and Node.js',
    '- Experience with PostgreSQL and distributed systems',
    '- Agile / Scrum teams',
    'Nice to have',
    '- Kubernetes',
    '- Experience with GraphQL',
    'Benefits',
    '- Remote first',
  ].join('\n');

  it('splits required and preferred keywords by section', () => {
    const k = extractJdKeywords(jd);
    expect(k.required).toEqual(
      expect.arrayContaining(['TypeScript', 'Node.js', 'PostgreSQL', 'Distributed Systems', 'Agile', 'Scrum']),
    );
    expect(k.preferred).toEqual(expect.arrayContaining(['Kubernetes', 'GraphQL']));
    expect(k.required).not.toContain('Kubernetes');
  });

  it('marks a sentence with "a plus" as preferred', () => {
    const k = extractJdKeywords('Strong Python skills. Experience with Terraform is a plus.');
    expect(k.required).toContain('Python');
    expect(k.preferred).toContain('Terraform');
  });

  it('merges keywords extracted by the model', () => {
    const k = extractJdKeywords('We use Python.', { required: ['FastAPI'], preferred: ['Python'] });
    expect(k.required).toEqual(expect.arrayContaining(['FastAPI', 'Python']));
    expect(k.preferred).not.toContain('Python');
  });
});

describe('profileSupportsKeyword', () => {
  const evidence = 'TypeScript, Node.js, PostgreSQL, Docker, AWS, Jest';
  it('accepts listed skills, implied concepts and generic practices', () => {
    expect(profileSupportsKeyword('Node.js', evidence)).toBe(true);
    expect(profileSupportsKeyword('Relational Databases', evidence)).toBe(true);
    expect(profileSupportsKeyword('Containerization', evidence)).toBe(true);
    expect(profileSupportsKeyword('Automated Testing', evidence)).toBe(true);
    expect(profileSupportsKeyword('Agile', evidence)).toBe(true);
  });
  it('rejects technologies the profile never mentions', () => {
    expect(profileSupportsKeyword('Kubernetes', evidence)).toBe(false);
    expect(profileSupportsKeyword('Observability', evidence)).toBe(false);
  });
});

describe('job titles', () => {
  it('cleans posting titles for a headline', () => {
    expect(cleanJobTitle('Senior AI Fullstack Developer (Python focused)')).toBe('Senior AI Full Stack Developer');
    expect(cleanJobTitle('Sr. Data Scientist - Marketing Experimentation')).toBe('Senior Data Scientist');
    expect(cleanJobTitle('Senior Python Engineer (On-site or Remote)')).toBe('Senior Python Engineer');
    expect(cleanJobTitle('Sr. Full Stack Engineer')).toBe('Senior Full Stack Engineer');
    expect(cleanJobTitle('Software Engineer, Full-Stack (Remote)')).toBe('Software Engineer, Full Stack');
    expect(cleanJobTitle('Backend Engineer, Remote - US')).toBe('Backend Engineer');
    expect(cleanJobTitle('Remote - Senior Backend Engineer')).toBe('Senior Backend Engineer');
  });

  it('adopts the job title only for the same kind of role', () => {
    const profile = 'Senior Software Engineer';
    expect(isHeadlineCompatible(profile, 'Sr. Full Stack Engineer')).toBe(true);
    expect(isHeadlineCompatible(profile, 'Senior AI Engineer')).toBe(true);
    expect(isHeadlineCompatible(profile, 'Lead Product Counsel (AI, Data & Privacy)')).toBe(false);
    expect(isHeadlineCompatible(profile, 'Sr. Data Scientist - Marketing Experimentation')).toBe(false);
    expect(isHeadlineCompatible(profile, 'Ascertain')).toBe(false);
    expect(chooseResumeHeadline(profile, 'Sr. Full Stack Engineer')).toBe('Senior Full Stack Engineer');
    expect(chooseResumeHeadline(profile, 'Lead Product Counsel')).toBe(profile);
    expect(chooseResumeHeadline(profile, undefined)).toBe(profile);
  });

  it('scores how much of the job title the headline carries', () => {
    expect(titleMatchScore('Senior Full Stack Engineer', 'Sr. Full Stack Engineer')).toBe(1);
    expect(titleMatchScore('Senior Software Engineer', 'Software Engineer III')).toBe(1);
    expect(titleMatchScore('Senior Software Engineer', 'Senior Full Stack Engineer')).toBe(0.5);
  });
});

describe('scoreResume', () => {
  const keywords = { required: ['TypeScript', 'PostgreSQL', 'Kafka', 'Agile'], preferred: ['GraphQL', 'Terraform'] };
  const resume = {
    title: 'Senior Backend Engineer',
    summary: Array(80).fill('word').join(' ') + ' TypeScript',
    contact: { email: 'a@b.c', phone: '1' },
    skills: [{ category: 'Backend', items: ['TypeScript', 'PostgreSQL', 'GraphQL'] }],
    experience: [{ title: 'Engineer', company: 'X', achievements: ['Built services with PostgreSQL and TypeScript.'] }],
    education: [{ degree: 'BS', institution: 'U' }],
  };

  it('reports hits, misses and context use', () => {
    const s = scoreResume(resume, 'Senior Backend Engineer', keywords);
    expect(s.required.hit).toEqual(['TypeScript', 'PostgreSQL']);
    expect(s.required.missing).toEqual(['Kafka', 'Agile']);
    expect(s.inContext).toEqual(['TypeScript', 'PostgreSQL']);
    expect(s.preferred.hit).toEqual(['GraphQL']);
    expect(s.titleMatch).toBe(1);
    // 25 keywords + 15 title + 8 context + 5 preferred + 10 format
    expect(s.score).toBe(63);
  });

  it('gives full keyword points when everything is there', () => {
    const full = {
      ...resume,
      summary: `${resume.summary} Kafka Agile`,
      skills: [{ category: 'Backend', items: ['TypeScript', 'PostgreSQL', 'GraphQL', 'Terraform'] }],
    };
    expect(scoreResume(full, 'Senior Backend Engineer', keywords).score).toBe(100);
  });
});

describe('jdFocus', () => {
  it('keeps role and requirement sections of a long posting', () => {
    const jd = [
      'About us',
      'x'.repeat(3000),
      'Requirements',
      ...Array(20).fill('- Strong TypeScript and Node.js experience building services'),
      'Benefits',
      'y'.repeat(3000),
    ].join('\n');
    const focus = jdFocus(jd, 4000);
    expect(focus).toContain('Requirements');
    expect(focus).toContain('TypeScript');
    expect(focus).not.toContain('xxxx');
    expect(focus).not.toContain('yyyy');
  });

  it('returns short postings unchanged', () => {
    expect(jdFocus('Short posting', 4000)).toBe('Short posting');
  });
});
