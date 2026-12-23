/**
 * ATS match scoring, the way resume scanners (Jobscan-style) judge a resume
 * against one job: are the job's keywords and title in the resume, and are
 * the keywords used in context (summary / bullets) rather than only listed.
 *
 * Deterministic and AI-free, so it can score old resumes, run in the
 * frontend, and act as the feedback loop after generation.
 */

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Named technologies scanned for in job descriptions (job spelling wins). */
const TECH_TERMS = [
  // languages
  'TypeScript',
  'JavaScript',
  'Python',
  'Java',
  'Go',
  'Golang',
  'C#',
  'C++',
  'Ruby',
  'PHP',
  'Swift',
  'Kotlin',
  'Rust',
  'Scala',
  'SQL',
  'Elixir',
  'Clojure',
  'Haskell',
  'Dart',
  'Bash',
  'HTML',
  'CSS',
  'Solidity',
  'Objective-C',
  'Perl',
  'Lua',
  'MATLAB',
  // frontend
  'React',
  'React Native',
  'Next.js',
  'Angular',
  'Vue',
  'Nuxt',
  'Svelte',
  'Redux',
  'Tailwind CSS',
  'Webpack',
  'Vite',
  'jQuery',
  'Flutter',
  'SwiftUI',
  'Storybook',
  'Figma',
  // backend
  'Node.js',
  'NestJS',
  'Express',
  'Django',
  'Flask',
  'FastAPI',
  'Spring',
  'Spring Boot',
  'Rails',
  'Ruby on Rails',
  'Laravel',
  '.NET',
  'ASP.NET',
  '.NET Core',
  'GraphQL',
  'gRPC',
  'REST',
  'tRPC',
  'Deno',
  'Bun',
  'Phoenix',
  'Hibernate',
  // data & messaging
  'PostgreSQL',
  'MySQL',
  'SQL Server',
  'Oracle',
  'SQLite',
  'MongoDB',
  'Redis',
  'DynamoDB',
  'Cassandra',
  'Elasticsearch',
  'OpenSearch',
  'Snowflake',
  'BigQuery',
  'Redshift',
  'Databricks',
  'Kafka',
  'RabbitMQ',
  'SQS',
  'SNS',
  'Kinesis',
  'Pub/Sub',
  'Airflow',
  'Spark',
  'dbt',
  'Flink',
  'Hadoop',
  'Pandas',
  'NumPy',
  'ClickHouse',
  'Neo4j',
  'Supabase',
  'Firebase',
  'Prisma',
  'Celery',
  'Pinecone',
  'pgvector',
  'Weaviate',
  // cloud & devops
  'AWS',
  'Azure',
  'GCP',
  'Kubernetes',
  'Docker',
  'Terraform',
  'Ansible',
  'Pulumi',
  'Helm',
  'CloudFormation',
  'Jenkins',
  'GitHub Actions',
  'GitLab CI',
  'CircleCI',
  'Argo CD',
  'Git',
  'Linux',
  'Nginx',
  'Lambda',
  'EC2',
  'S3',
  'ECS',
  'EKS',
  'Fargate',
  'CloudWatch',
  'API Gateway',
  'Cloud Run',
  'GKE',
  'AKS',
  'Azure DevOps',
  'Vercel',
  'Cloudflare',
  'Serverless',
  'Datadog',
  'Prometheus',
  'Grafana',
  'OpenTelemetry',
  'New Relic',
  'Sentry',
  'Splunk',
  'ELK',
  // ai
  'Machine Learning',
  'Deep Learning',
  'LLMs',
  'Generative AI',
  'OpenAI',
  'Anthropic',
  'LangChain',
  'LlamaIndex',
  'RAG',
  'PyTorch',
  'TensorFlow',
  'scikit-learn',
  'Hugging Face',
  'NLP',
  'Computer Vision',
  'MLOps',
  'Vector Databases',
  'Prompt Engineering',
  'AI Agents',
  'Cursor',
  'Claude Code',
  'Copilot',
  // testing
  'Jest',
  'Cypress',
  'Playwright',
  'Selenium',
  'pytest',
  'JUnit',
  'Mocha',
  'Vitest',
  'React Testing Library',
  // security & misc platforms
  'OAuth',
  'OAuth2',
  'JWT',
  'SAML',
  'SSO',
  'Stripe',
  'Salesforce',
  'Shopify',
  'WebSockets',
  'WebRTC',
  'Jira',
] as const;

/**
 * Practices and concepts scanners also match. Listed here with the named
 * technologies that are evidence for them, so a candidate whose profile has
 * PostgreSQL "supports" Relational Databases.
 */
const CONCEPT_EVIDENCE: Record<string, string[]> = {
  'Relational Databases': [
    'PostgreSQL',
    'MySQL',
    'SQL Server',
    'Oracle',
    'SQLite',
    'SQL',
    'Aurora',
  ],
  NoSQL: [
    'MongoDB',
    'DynamoDB',
    'Cassandra',
    'Redis',
    'Firestore',
    'Couchbase',
    'Elasticsearch',
  ],
  Containerization: [
    'Docker',
    'Kubernetes',
    'ECS',
    'EKS',
    'GKE',
    'AKS',
    'Fargate',
    'Podman',
  ],
  'Cloud Infrastructure': [
    'AWS',
    'Azure',
    'GCP',
    'Terraform',
    'CloudFormation',
    'Pulumi',
  ],
  'Infrastructure as Code': [
    'Terraform',
    'CloudFormation',
    'Pulumi',
    'AWS CDK',
    'Ansible',
    'Bicep',
  ],
  Observability: [
    'Datadog',
    'Prometheus',
    'Grafana',
    'OpenTelemetry',
    'New Relic',
    'CloudWatch',
    'Sentry',
    'Splunk',
    'ELK',
  ],
  Monitoring: [
    'Datadog',
    'Prometheus',
    'Grafana',
    'OpenTelemetry',
    'New Relic',
    'CloudWatch',
    'Sentry',
    'Splunk',
  ],
  'Automated Testing': [
    'Jest',
    'Cypress',
    'Playwright',
    'Selenium',
    'pytest',
    'JUnit',
    'Mocha',
    'Vitest',
  ],
  'Unit Testing': ['Jest', 'pytest', 'JUnit', 'Mocha', 'Vitest'],
  'RESTful APIs': [
    'REST',
    'Express',
    'NestJS',
    'FastAPI',
    'Django',
    'Flask',
    'Spring Boot',
    'Node.js',
    'OpenAPI',
  ],
  'API Design': ['REST', 'GraphQL', 'gRPC', 'OpenAPI'],
  Microservices: [
    'Kubernetes',
    'Docker',
    'Kafka',
    'RabbitMQ',
    'gRPC',
    'NestJS',
    'Spring Boot',
  ],
  'Distributed Systems': [
    'Kafka',
    'Kubernetes',
    'Microservices',
    'RabbitMQ',
    'Cassandra',
    'Redis',
    'gRPC',
  ],
  'Event-Driven Architecture': [
    'Kafka',
    'RabbitMQ',
    'SQS',
    'SNS',
    'Kinesis',
    'Pub/Sub',
    'EventBridge',
  ],
  'CI/CD': [
    'GitHub Actions',
    'GitLab CI',
    'Jenkins',
    'CircleCI',
    'Argo CD',
    'Azure DevOps',
  ],
  DevOps: [
    'Docker',
    'Kubernetes',
    'Terraform',
    'GitHub Actions',
    'Jenkins',
    'CI/CD',
  ],
  'Data Pipelines': [
    'Airflow',
    'Spark',
    'dbt',
    'Kafka',
    'Flink',
    'Databricks',
    'Kinesis',
  ],
  'Machine Learning': [
    'PyTorch',
    'TensorFlow',
    'scikit-learn',
    'Hugging Face',
    'MLOps',
  ],
  LLMs: [
    'OpenAI',
    'Anthropic',
    'LangChain',
    'LlamaIndex',
    'RAG',
    'Generative AI',
    'Prompt Engineering',
  ],
  'Generative AI': ['OpenAI', 'Anthropic', 'LangChain', 'LLMs', 'RAG'],
  'AI Tools': ['Cursor', 'Claude Code', 'Copilot', 'OpenAI', 'LLMs'],
  'Cloud-Native': ['Kubernetes', 'Docker', 'Serverless', 'Lambda', 'Cloud Run'],
  Serverless: [
    'Lambda',
    'Cloud Run',
    'Cloud Functions',
    'Azure Functions',
    'Vercel',
  ],
  'Full Stack': ['React', 'Node.js', 'Next.js', 'Angular', 'Vue'],
};

/** Ways of working any experienced engineer can truthfully claim. */
const GENERIC_PRACTICES = [
  'Agile',
  'Scrum',
  'Kanban',
  'Code Review',
  'System Design',
  'Software Architecture',
  'Technical Documentation',
  'Mentoring',
  'Cross-Functional Collaboration',
  'Debugging',
  'Performance Optimization',
  'Scalability',
  'Test-Driven Development',
  'Design Patterns',
  'Object-Oriented Programming',
  'Data Structures',
  'Algorithms',
  'SDLC',
] as const;

/** Spelling variants treated as the same keyword (all lower case). */
const ALIASES: Record<string, string[]> = {
  'node.js': ['nodejs', 'node js'],
  postgresql: ['postgres', 'postgre sql'],
  kubernetes: ['k8s'],
  'ci/cd': [
    'ci cd',
    'ci-cd',
    'continuous integration',
    'continuous delivery',
    'continuous deployment',
  ],
  react: ['react.js', 'reactjs'],
  'next.js': ['nextjs', 'next js'],
  vue: ['vue.js', 'vuejs'],
  nuxt: ['nuxt.js', 'nuxtjs'],
  angular: ['angularjs', 'angular.js'],
  express: ['express.js', 'expressjs'],
  nestjs: ['nest.js'],
  golang: ['go'],
  go: ['golang'],
  'restful apis': [
    'restful api',
    'rest apis',
    'rest api',
    'restful services',
    'restful',
  ],
  rest: ['restful', 'rest api', 'rest apis', 'restful apis'],
  llms: ['llm', 'large language models', 'large language model'],
  gcp: ['google cloud', 'google cloud platform'],
  aws: ['amazon web services'],
  '.net': ['dotnet', '.net core', 'asp.net'],
  'c#': ['csharp', 'c sharp'],
  'machine learning': ['ml'],
  microservices: [
    'microservice',
    'micro-services',
    'microservices architecture',
  ],
  'distributed systems': ['distributed system', 'distributed computing'],
  'automated testing': [
    'test automation',
    'automated tests',
    'automation testing',
  ],
  'unit testing': ['unit tests'],
  'infrastructure as code': ['iac'],
  'relational databases': ['relational database', 'rdbms'],
  nosql: ['no-sql', 'nosql databases'],
  containerization: ['containers', 'containerized', 'container orchestration'],
  'tailwind css': ['tailwind', 'tailwindcss'],
  mongodb: ['mongo'],
  elasticsearch: ['elastic search'],
  'github actions': ['gh actions'],
  'event-driven architecture': [
    'event-driven',
    'event driven',
    'event-driven systems',
  ],
  'generative ai': ['genai', 'gen ai'],
  'test-driven development': ['tdd'],
  'pub/sub': ['pubsub'],
  'spring boot': ['springboot'],
  'ruby on rails': ['rails'],
  'react native': ['react-native'],
  'object-oriented programming': ['oop', 'object oriented programming'],
  'cross-functional collaboration': ['cross-functional', 'cross functional'],
  'full stack': ['full-stack', 'fullstack'],
  'cloud-native': ['cloud native'],
  'scikit-learn': ['sklearn', 'scikit learn'],
  'hugging face': ['huggingface'],
  sdlc: ['software development lifecycle', 'software development life cycle'],
};

/** Short terms that are ordinary words in lower case: match them case-sensitively. */
const CASE_SENSITIVE = new Set([
  'Go',
  'Rust',
  'Swift',
  'Spark',
  'Express',
  'Lambda',
  'Bun',
  'Deno',
  'Git',
  'Cursor',
  'ELK',
  'SNS',
  'SQS',
  'RAG',
  'ML',
  'REST',
  'Rails',
  'Helm',
  'Vite',
]);

/** Phrases that mark a sentence or section as optional. */
const PREFERRED_MARKER =
  /\b(nice[- ]to[- ]have|preferred|bonus|a plus|is a plus|plus if|desired|desirable|ideally|nice to see|extra credit|familiarity with|exposure to)\b/i;
/** A whole line that is only a heading phrase, e.g. "Nice to have:" or "Skills & Experience". */
function headingPattern(phrases: string): RegExp {
  return new RegExp(
    `^(?:${phrases})(?:\\s*(?:&|and|/)\\s*[\\w'’ ]{1,30})?\\s*:?$`,
    'i',
  );
}
const PREFERRED_HEADING = headingPattern(
  'nice[- ]to[- ]haves?|preferred(?: qualifications| skills| experience)?|bonus(?: points)?|good to have|desired(?: skills| qualifications)?|pluses|extra credit|what would make you stand out|it would be great if you (?:have|had)',
);
const REQUIRED_HEADING = headingPattern(
  "requirements?|qualifications?|minimum qualifications|basic qualifications|required(?: skills| qualifications| experience)?|must[- ]haves?|what you(?:'|’)ll (?:need|bring)|what we(?:'|’)re looking for|who you are|about you|you have|you bring|skills|experience|responsibilities|what you(?:'|’)ll do|the role|about the role",
);

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function variantsOf(term: string): string[] {
  const lower = term.toLowerCase().trim();
  const out = new Set<string>([lower, ...(ALIASES[lower] ?? [])]);
  // Reverse aliases: "postgres" also finds "PostgreSQL".
  for (const [key, list] of Object.entries(ALIASES)) {
    if (list.includes(lower)) {
      out.add(key);
    }
  }
  // Singular / plural.
  for (const v of [...out]) {
    if (v.length > 3 && /[a-z]s$/.test(v) && !/(ss|us|is)$/.test(v)) {
      out.add(v.slice(0, -1));
    } else if (/[a-z]$/.test(v) && v.length > 2) {
      out.add(`${v}s`);
    }
  }
  return [...out].filter(Boolean);
}

/** Lower-case spelling → canonical spelling, for the case-sensitive terms. */
const CASE_SENSITIVE_BY_LOWER = new Map(
  [...CASE_SENSITIVE].map((t) => [t.toLowerCase(), t]),
);

const patternCache = new Map<string, RegExp[]>();

function alternation(variants: string[]): string {
  return variants
    .sort((a, b) => b.length - a.length)
    .map((v) => escapeRegExp(v).replace(/ /g, '[\\s-]+'))
    .join('|');
}

function termPatterns(term: string): RegExp[] {
  const cached = patternCache.get(term);
  if (cached) {
    return cached;
  }
  const insensitive: string[] = [];
  const sensitive: string[] = [];
  for (const variant of variantsOf(term)) {
    const canonical = CASE_SENSITIVE_BY_LOWER.get(variant);
    if (canonical) {
      sensitive.push(canonical);
    } else if (!CASE_SENSITIVE_BY_LOWER.has(variant.replace(/s$/, ''))) {
      insensitive.push(variant);
    }
  }
  const wrap = (body: string, flags: string) =>
    new RegExp(`(?<![A-Za-z0-9])(?:${body})(?![A-Za-z0-9+#])`, flags);
  const patterns: RegExp[] = [];
  if (insensitive.length) {
    patterns.push(wrap(alternation(insensitive), 'i'));
  }
  if (sensitive.length) {
    patterns.push(wrap(alternation([...new Set(sensitive)]), ''));
  }
  patternCache.set(term, patterns);
  return patterns;
}

/** True when `text` mentions `term` (aliases, plurals, word boundaries). */
export function textHasKeyword(text: string, term: string): boolean {
  if (!text || !term.trim()) {
    return false;
  }
  return termPatterns(term.trim()).some((pattern) => pattern.test(text));
}

/** True when two skill names are the same keyword (aliases, plurals). */
export function sameKeyword(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) {
    return false;
  }
  return textHasKeyword(b, a) && textHasKeyword(a, b);
}

function dedupe(terms: string[]): string[] {
  const out: string[] = [];
  for (const t of terms) {
    const term = t.trim();
    if (term && !out.some((o) => sameKeyword(o, term))) {
      out.push(term);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Job keywords
// ---------------------------------------------------------------------------

export interface JdKeywords {
  /** Must-have keywords, in the job's spelling. */
  required: string[];
  /** Optional keywords ("nice to have", "a plus"). */
  preferred: string[];
}

/** Lines of the job description, each tagged required/preferred by its section and wording. */
function classifyLines(
  jd: string,
): Array<{ text: string; preferred: boolean }> {
  const lines = jd.split(/\r?\n|(?<=[.;])\s+(?=[A-Z•\-*])/);
  let sectionPreferred = false;
  return lines.map((raw) => {
    const bulleted = /^\s*[•\-*·▪◦]/.test(raw);
    const text = raw.replace(/^[\s•\-*·▪◦#]+/, '').trim();
    const heading = text.replace(/[*_]+/g, '').trim();
    if (!bulleted && heading.length <= 60) {
      if (PREFERRED_HEADING.test(heading)) {
        sectionPreferred = true;
      } else if (REQUIRED_HEADING.test(heading)) {
        sectionPreferred = false;
      }
    }
    return { text, preferred: sectionPreferred || PREFERRED_MARKER.test(text) };
  });
}

/** Every vocabulary keyword the job mentions, split into required and preferred. */
export function extractJdKeywords(
  jobDescription: string,
  extracted?: { required?: string[]; preferred?: string[] },
): JdKeywords {
  const jd = jobDescription ?? '';
  const lines = classifyLines(jd);
  const vocabulary = [
    ...TECH_TERMS,
    ...Object.keys(CONCEPT_EVIDENCE),
    ...GENERIC_PRACTICES,
  ];
  const required: string[] = [];
  const preferred: string[] = [];

  for (const term of vocabulary) {
    const hits = lines.filter((line) => textHasKeyword(line.text, term));
    if (hits.length === 0) {
      continue;
    }
    if (hits.some((line) => !line.preferred)) {
      required.push(term);
    } else {
      preferred.push(term);
    }
  }

  const req = dedupe([...(extracted?.required ?? []), ...required]);
  const pref = dedupe([...(extracted?.preferred ?? []), ...preferred]).filter(
    (p) => !req.some((r) => sameKeyword(r, p)),
  );
  // "Go" inside "Golang" etc.: drop a keyword already covered by a longer one.
  return {
    required: dropShadowed(req).slice(0, 30),
    preferred: dropShadowed(pref).slice(0, 20),
  };
}

function dropShadowed(terms: string[]): string[] {
  return terms.filter(
    (t) =>
      !terms.some(
        (other) =>
          other !== t && other.length > t.length && sameKeyword(other, t),
      ),
  );
}

// ---------------------------------------------------------------------------
// Evidence: can the candidate truthfully claim a keyword?
// ---------------------------------------------------------------------------

/**
 * True when the profile backs `keyword`: it is listed in the candidate's
 * skills/context, is a concept implied by a listed technology, or is a
 * generic engineering practice.
 */
export function profileSupportsKeyword(
  keyword: string,
  evidenceText: string,
): boolean {
  if (textHasKeyword(evidenceText, keyword)) {
    return true;
  }
  if (GENERIC_PRACTICES.some((p) => sameKeyword(p, keyword))) {
    return true;
  }
  const concept = Object.keys(CONCEPT_EVIDENCE).find((c) =>
    sameKeyword(c, keyword),
  );
  if (concept) {
    return CONCEPT_EVIDENCE[concept].some((tech) =>
      textHasKeyword(evidenceText, tech),
    );
  }
  return false;
}

/** True for practice/concept keywords (not a named technology). */
export function isPracticeKeyword(keyword: string): boolean {
  return (
    GENERIC_PRACTICES.some((p) => sameKeyword(p, keyword)) ||
    Object.keys(CONCEPT_EVIDENCE).some((c) => sameKeyword(c, keyword))
  );
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

const ROLE_NOUN =
  /\b(engineer|developer|programmer|architect|scientist|analyst|manager|designer|lead|counsel|specialist|consultant|administrator|sre|devops|director|head|officer|researcher|tester|technologist|owner)\b/i;
const LOCATION_OR_MODE =
  /\b(remote|hybrid|on[- ]?site|onsite|in[- ]office|anywhere|worldwide|usa?|us only|uk|eu|emea|latam|apac|canada|europe|americas|united states|full[- ]time|part[- ]time|contract|contractor|freelance|\d+\s*(months?|mos?))\b/i;

/**
 * Title words written one way: "Sr." → "Senior", "Jr." → "Junior",
 * "Fullstack"/"Full-stack" → "Full Stack", "Front-end" → "Frontend",
 * "Back-end" → "Backend". Shared by ATS scoring and headline selection.
 */
export function expandTitleAbbreviations(title: string): string {
  return title
    .replace(/\bSr\b\.?/gi, 'Senior')
    .replace(/\bJr\b\.?/gi, 'Junior')
    .replace(/\bFull[\s-]?stack\b/gi, 'Full Stack')
    .replace(/\bFront[\s-]?end\b/gi, 'Frontend')
    .replace(/\bBack[\s-]?end\b/gi, 'Backend');
}

/**
 * A job posting title cleaned for a resume headline: no parentheses,
 * location, work mode or team suffix; "Sr." → "Senior".
 *   "Senior AI Fullstack Developer (Python focused)" → "Senior AI Full Stack Developer"
 *   "Sr. Data Scientist - Marketing Experimentation" → "Senior Data Scientist"
 */
export function cleanJobTitle(raw: string): string {
  let title = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!title) {
    return '';
  }
  title = title.replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ').trim();
  // Split on dash / pipe separators; keep the part that names the role.
  const parts = title
    .split(/\s+[-–—|]\s+|\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    const roleParts = parts.filter(
      (p) => ROLE_NOUN.test(p) && !LOCATION_OR_MODE.test(p),
    );
    title = roleParts[0] ?? parts[0];
  }
  // Comma suffix: drop when it is a location / work mode, keep a specialization.
  const comma = title.split(/\s*,\s*/);
  if (comma.length > 1) {
    title = [
      comma[0],
      ...comma.slice(1).filter((p) => !LOCATION_OR_MODE.test(p)),
    ].join(', ');
  }
  title = expandTitleAbbreviations(title)
    .replace(/\s*[:/]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return title;
}

const TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'of',
  'for',
  'a',
  'an',
  'to',
  'in',
  'with',
  'at',
  'iii',
  'ii',
  'iv',
  'i',
  'l1',
  'l2',
  'l3',
  'l4',
  'l5',
]);

function titleTokens(title: string): string[] {
  return cleanJobTitle(title)
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !TITLE_STOPWORDS.has(t));
}

/** 0–1: how much of the job title the resume headline carries. */
export function titleMatchScore(resumeTitle: string, jobTitle: string): number {
  const job = titleTokens(jobTitle);
  if (job.length === 0) {
    return 1;
  }
  const resume = new Set(titleTokens(resumeTitle));
  return job.filter((t) => resume.has(t)).length / job.length;
}

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

export interface AtsResumeLike {
  title?: string;
  summary?: string;
  contact?: {
    email?: string;
    phone?: string;
    linkedin?: string;
    address?: string;
  } | null;
  skills?: Array<{ category?: string; items?: string[] }>;
  experience?: Array<{
    title?: string;
    company?: string;
    achievements?: string[];
    skills?: string | string[];
  }>;
  education?: Array<{ degree?: string; institution?: string }>;
  certifications?: unknown[];
}

export interface AtsScore {
  /** 0–100. */
  score: number;
  /** 0–1 share of the job title found in the headline. */
  titleMatch: number;
  required: { hit: string[]; missing: string[] };
  preferred: { hit: string[]; missing: string[] };
  /** Required keywords that appear in the summary or bullets, not only in Skills. */
  inContext: string[];
  /** Points per component, for explaining the score. */
  breakdown: {
    keywords: number;
    title: number;
    context: number;
    preferred: number;
    format: number;
  };
}

/** Sections as text, for keyword lookups. */
export function resumeSectionsText(resume: AtsResumeLike): {
  all: string;
  context: string;
} {
  const bullets = (resume.experience ?? []).flatMap(
    (e) => e.achievements ?? [],
  );
  const skills = (resume.skills ?? []).flatMap((s) => s.items ?? []);
  const roleSkills = (resume.experience ?? []).flatMap((e) =>
    Array.isArray(e.skills) ? e.skills : e.skills ? [e.skills] : [],
  );
  const roleTitles = (resume.experience ?? []).map((e) => e.title ?? '');
  const education = (resume.education ?? []).map(
    (e) => `${e.degree ?? ''} ${e.institution ?? ''}`,
  );
  const certs = (resume.certifications ?? []).map((c) =>
    typeof c === 'string' ? c : JSON.stringify(c),
  );
  const context = [resume.summary ?? '', ...bullets].join('\n');
  const all = [
    resume.title ?? '',
    context,
    ...skills,
    ...roleSkills,
    ...roleTitles,
    ...education,
    ...certs,
  ].join('\n');
  return { all, context };
}

export function scoreResume(
  resume: AtsResumeLike,
  jobTitle: string,
  keywords: JdKeywords,
): AtsScore {
  const { all, context } = resumeSectionsText(resume);
  const reqHit = keywords.required.filter((k) => textHasKeyword(all, k));
  const reqMissing = keywords.required.filter((k) => !reqHit.includes(k));
  const prefHit = keywords.preferred.filter((k) => textHasKeyword(all, k));
  const prefMissing = keywords.preferred.filter((k) => !prefHit.includes(k));
  const inContext = reqHit.filter((k) => textHasKeyword(context, k));

  const reqRatio = keywords.required.length
    ? reqHit.length / keywords.required.length
    : 1;
  const ctxRatio = keywords.required.length
    ? inContext.length / keywords.required.length
    : 1;
  const prefRatio = keywords.preferred.length
    ? prefHit.length / keywords.preferred.length
    : 1;
  const titleMatch = titleMatchScore(resume.title ?? '', jobTitle);

  const summaryWords = (resume.summary ?? '')
    .split(/\s+/)
    .filter(Boolean).length;
  const format =
    (resume.summary ? 1 : 0) +
    ((resume.skills ?? []).some((s) => (s.items ?? []).length) ? 1 : 0) +
    ((resume.experience ?? []).length ? 1 : 0) +
    ((resume.education ?? []).length ? 1 : 0) +
    (summaryWords >= 60 && summaryWords <= 140 ? 3 : summaryWords > 0 ? 1 : 0) +
    (resume.contact?.email ? 1.5 : 0) +
    (resume.contact?.phone ? 1.5 : 0);

  const breakdown = {
    keywords: Math.round(50 * reqRatio),
    title: Math.round(15 * titleMatch),
    context: Math.round(15 * ctxRatio),
    preferred: Math.round(10 * prefRatio),
    format: Math.round(format),
  };
  return {
    score: Math.min(
      100,
      breakdown.keywords +
        breakdown.title +
        breakdown.context +
        breakdown.preferred +
        breakdown.format,
    ),
    titleMatch: Math.round(titleMatch * 100) / 100,
    required: { hit: reqHit, missing: reqMissing },
    preferred: { hit: prefHit, missing: prefMissing },
    inContext,
    breakdown,
  };
}

// ---------------------------------------------------------------------------
// Job description focus
// ---------------------------------------------------------------------------

const FOCUS_HEADING =
  /^(requirements?|qualifications?|minimum qualifications|basic qualifications|preferred qualifications|responsibilities|key responsibilities|what you('|’)ll (do|need|bring|work on)|what we('|’)re looking for|who you are|about you|you have|you bring|you will|must[- ]haves?|nice[- ]to[- ]haves?|skills|experience|tech stack|our stack|technologies|the role|about the role|your role|in this role)\b/i;
const OTHER_HEADING =
  /^(benefits|perks|compensation|salary|about us|about the company|who we are|our values|why join|equal opportunity|eeo|diversity|how to apply|interview process|location|what we offer)\b/i;

/**
 * The part of a job description that matters for tailoring: role,
 * responsibilities, requirements and nice-to-haves (found by headings),
 * at most `maxChars`. Falls back to the start of the text.
 */
export function jdFocus(jobDescription: string, maxChars = 4000): string {
  const text = (jobDescription ?? '').trim();
  if (text.length <= maxChars) {
    return text;
  }
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let inFocus = false;
  for (const raw of lines) {
    const line = raw.trim();
    const heading = line.replace(/^[#*\s]+|[:*\s]+$/g, '');
    const isShort = heading.length > 0 && heading.length <= 60;
    if (isShort && FOCUS_HEADING.test(heading)) {
      inFocus = true;
    } else if (isShort && OTHER_HEADING.test(heading)) {
      inFocus = false;
    }
    if (inFocus && line) {
      kept.push(line);
    }
  }
  const focus = kept.join('\n');
  if (focus.length >= 300) {
    return focus.slice(0, maxChars);
  }
  return text.slice(0, maxChars);
}
