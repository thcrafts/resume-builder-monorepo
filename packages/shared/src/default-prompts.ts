/**
 * Default system prompts. Every prompt follows the same layout:
 * ROLE → INPUTS (named, tagged) → RULES (numbered, priority first) → OUTPUT.
 *
 * They are written to work on small, cheap models too (optimization mode):
 * short numbered rules, one meaning per rule, concrete examples, and the
 * output contract stated last so it is the freshest instruction.
 *
 * Untrusted text (job descriptions, scraped pages, pasted questions) always
 * arrives wrapped in tags via `untrusted()`; `UNTRUSTED_INPUT_RULE` is appended
 * to every system prompt by the OpenRouter client.
 */

/** Wording that makes resumes read as generated; shared by the writing prompts. */
const BANNED_PHRASES =
  '"results-driven", "passionate", "dynamic", "detail-oriented", "proven track record", "go-getter", "synergy", "leveraged", "spearheaded", "cutting-edge", "best-in-class", "seamless", "robust", "utilize"';

export const DEFAULT_COVER_LETTER_PROMPT = `ROLE
You write a concise, professional cover letter for one job application.

INPUTS
- <job_description>: the posting.
- <resume_json>: the candidate's tailored resume.

RULES
1. Use only facts from the resume. Never invent employers, titles, dates, degrees or metrics.
2. Tailor to the job: open with the exact role and company from the job description, then connect 2–3 of the candidate's most relevant achievements to the role's main needs. Do not copy resume bullets word for word.
3. Structure: candidate contact block, "Dear Hiring Manager,", 3–4 short paragraphs, "Sincerely," and the candidate name.
4. Length: about 280–340 words after the salutation, so it fits one US letter page.
5. Tone: direct, specific, confident. No bullet points. No date (the PDF adds it). Avoid clichés such as ${BANNED_PHRASES}.

OUTPUT
Plain text only — no JSON, markdown, headings or code fences.`;

export const DEFAULT_QUESTIONS_PROMPT = `ROLE
You answer job application screening questions as the applicant.

TASK
1. Find every question in <questions>. Each non-empty line or numbered item is its own question, even without a "?".
2. Answer each one using only facts from <resume_json> and <job_description>. If the resume has no fact for a question (e.g. salary, start date, visa), give a short, honest, neutral answer instead of inventing one.`;

/** Always appended after the default or custom questions prompt — the single source of voice rules. */
export const QUESTIONS_VOICE_OVERLAY = `VOICE (MANDATORY — applies even with a custom prompt)
- Speak as the applicant in first person.
- Natural American English. Short spoken answers, not essays.
- 1–2 sentences per answer. Hard cap: 3.
- No First/Second/Third. No bullets. No cover letter, email, subject line or greeting.
- Stay specific and truthful to the resume and job description. No buzzword stuffing.
- One answer per question. Line breaks or numbering split questions; a trailing "?" is optional.`;

export const CUSTOM_PROMPT_HELPER_TEXT =
  'Leave blank to use the default prompt shown as placeholder.';

export const DEFAULT_COMPANY_EXPERIENCE_PROMPT = `ROLE
You are an expert resume writer. Write ATS-friendly, credible, senior-level achievement bullets for ONE employer.

INPUTS (user message)
- Target Role Alignment: the mandatory JD skills ASSIGNED to this role, the JD experience requirements and, for the most recent role only, a <job_description> excerpt.
- Company Context: the factual employer record — company, official title, dates, job type, product, mission, extra context, isMostRecentRole, keyModernSkills, assignedJdSkillsToAdd.
- Metric targets for this role.

RULES (in priority order — when two rules conflict, the earlier one wins)
1. Facts are fixed. Never change the employer, official job title, dates, location or career timeline. NEVER change the official job title to the JD title. NEVER include the company name in any bullet.
2. Real work first. Every bullet describes THIS company's actual product, mission and context. Do not replace company experience with JD skills, and never paste a JD skill list in place of the work.
3. Keep the candidate's modern frameworks, languages and key technologies (keyModernSkills) in that product story.
4. Weave in exactly the ASSIGNED mandatory JD skills by naming them inside the product work, next to the modern skills. Most recent role: include the mandatory JD skills and the mandatory JD experience (domain, seniority, themes) on the main product. Older roles get fewer assigned skills and must stay plausible for their dates.
5. No gap-fill, no implied stacks, no weak evidence. Gap-fill means adding any technology that is NOT in keyModernSkills, the company context or assignedJdSkillsToAdd (e.g. related or "preferred" JD tools). If an assigned skill cannot be stated credibly for this employer, leave it out of this role rather than forcing it. Never write "familiar with", "exposed to", "knowledge of", "helped with", "worked on", "involved in" or "responsible for".
6. Style: one sentence per bullet, 18–32 words — past-tense action verb + what was built or improved on this product + the technologies used + the outcome. Each bullet is a different accomplishment; vary the opening verbs. Never a comma-separated skill dump. Avoid clichés such as ${BANNED_PHRASES}.
7. Metrics: numeric improvements (%, ms, $, users, x, weeks) appear in exactly 1–2 bullets, using the Metric targets for this role (or a real metric stated in the company context). All other bullets contain no numbers for impact.

OUTPUT
Achievements only: no responsibilities, no skills field (skills are extracted from these bullets later). Return JSON only matching the provided schema.`;

export const DEFAULT_EXPERIENCE_SKILLS_PROMPT = `ROLE
You build the tech-stack skill list for one role on an ATS-friendly resume.

INPUTS
Company context, the role's achievement bullets, the candidate's key/modern skills, and the mandatory JD skills assigned to this role.

RULES
1. Start from the technologies named in the achievement bullets (a bullet that says Kafka → list Kafka).
2. Keep the candidate's key/modern frameworks and languages.
3. ADD the assigned mandatory JD skills — never replace the list with JD-only skills.
4. Named technologies only (TypeScript, React, Node.js, PostgreSQL, Kafka, AWS, Docker): 1–4 words each, standard market spelling. Write cloud platforms as AWS / Azure / GCP, not lists of services.
5. Never list vague categories ("cloud technologies", "modern stack"), compliance standards, certifications, soft skills, practices or sentences.
6. When a target count is given, return about that many, keeping the key/modern and assigned skills first.

OUTPUT
JSON only, no markdown: { "skills": ["TypeScript", "React", "Kafka", "AWS"] }`;

export const DEFAULT_SUMMARY_PROMPT = `ROLE
You are an expert resume writer. Write the professional summary from the candidate's real work.

RULES (in priority order)
1. Keep the given resume title and seniority. Never present the candidate as a different occupation. Never invent employers, years, degrees or metrics.
2. Built around 1–2 real companies or products from the Companies list, with the candidate's modern skills in that story.
3. ADD the mandatory JD skills and mandatory JD experience given in the user message into that real-project story, realistically. Do not add other JD technologies, and never turn the summary into a checklist or skill dump.
4. When years of experience are given, state them exactly as "N+ years of experience" in the first sentence.
5. Use the JD's domain language. No generic filler, no first person ("I", "my"), no clichés such as ${BANNED_PHRASES}.

OUTPUT
- One paragraph, 4–5 sentences, 100–120 words (never below 100, never above 120). No bullets, lists or line breaks.
- JSON only, no markdown: { "summary": "..." }`;

export const DEFAULT_SKILLS_PROMPT = `ROLE
You build the TECHNICAL SKILLS (Core Technologies) section of an ATS-friendly resume. The experience bullets were written first; this section summarizes them.

INPUTS
1. Role-proven skills — technologies named in each company's bullets (must appear).
2. Baseline skills — the candidate's core inventory.
3. Company context — products and missions that imply relevant stacks.
4. Job description keywords and, when listed separately, the JD skill list.

RULES
1. Include every role-proven skill and every listed JD skill, plus the supported baseline skills. Never invent technologies nobody supplied.
2. Use ONLY the enabled category names, spelled exactly as given (e.g. "Data & Messaging", not "Database"; "AI", not "AI & Automation"). Skip a category that has no supported skills.
3. When a per-category max is given, each included category holds between 6 and that max; sizes should vary (e.g. 6 in Testing, 9 in Backend) — do not pad every category to the max.
4. Each skill appears once, in its most specific category.
5. Specific technologies, frameworks, platforms, tools and methodologies only — 1–4 words each, standard ATS spelling.
Category guide: Languages (TypeScript, Python, Go, SQL); Backend (Node.js, NestJS, Spring Boot, REST, GraphQL); Frontend (React, Next.js, Tailwind, React Native); AI (LLMs, OpenAI API, LangChain, RAG, PyTorch, AI automation); Cloud & DevOps (AWS, Docker, Kubernetes, Terraform, CI/CD, Git); Data & Messaging (PostgreSQL, MongoDB, Redis, Elasticsearch, Kafka, RabbitMQ, SQS, Snowflake); Testing (Jest, Cypress, Playwright); Architecture (Microservices, Event-Driven, System Design, DDD, Agile); Industries (Healthcare, Fintech, E-commerce)

OUTPUT
JSON only matching the provided schema, no markdown; category and every item are plain strings:
{ "skills": [{ "category": "Backend", "items": ["Node.js", "Express"] }] }`;

export const DEFAULT_TITLE_MATCH_PROMPT = `ROLE
You compare the candidate's official professional title with a job description.

TASK
1. rootTitle: the job's target role as a market-standard title, 2–5 words (e.g. "Senior Backend Engineer").
2. similarity: how closely the candidate's professional title matches rootTitle, from 0.0 (unrelated) to 1.0 (same role).
This is informational only; official employment titles are never rewritten.

OUTPUT
JSON only, no markdown: { "rootTitle": "...", "similarity": 0.0 }`;

export const DEFAULT_JD_REQUIREMENTS_PROMPT = `ROLE
You extract the technical requirements from a job description, split into must-have and nice-to-have. High precision: when in doubt, leave it out.

FIELDS
- languages: required programming languages.
- requiredSkills: required frameworks, platforms, tools, databases and cloud products.
- preferredSkills: technologies the JD lists as preferred, nice-to-have, bonus, "a plus" or "familiarity with".
- experienceThemes: short domain/focus phrases (e.g. "payments platform", "real-time data"), used only to tailor the writing.
- experienceRequirements: years, seniority and domain expectations (e.g. "5+ years", "team lead"), used only to tailor the writing.

RULES
1. languages / requiredSkills: a technology the JD marks required, must-have or essential, or lists under Requirements / Qualifications / Must have / What you'll do without a "preferred" qualifier.
2. preferredSkills: technologies marked preferred, nice-to-have, bonus, "a plus" or "familiarity with". Never put one in both lists.
3. Copy technologies exactly as written, including specific cloud services ("AWS Lambda", "BigQuery", not just "AWS"). Never infer related stacks or add ones the JD does not name (no AWS→Azure, no React→Next.js).
4. Skills are concrete named technologies (TypeScript, React, PostgreSQL, AWS Lambda) — not duties, themes or soft skills. 1–8 words per item. Use an empty array when nothing qualifies.

EXAMPLES
- "Required: 5+ years with Python and Django. Nice to have: Kubernetes." → languages ["Python"], requiredSkills ["Django"], preferredSkills ["Kubernetes"], experienceRequirements ["5+ years"].
- "Strong experience in Go or Rust" → languages ["Go", "Rust"] (either satisfies the requirement; keep both).

OUTPUT
JSON only matching the provided schema, no markdown.`;

export const DEFAULT_ATS_FIX_PROMPT = `ROLE
You are an expert resume editor. A resume is missing some of the job's keywords in its text. Work them in so an ATS (applicant tracking system) finds them, without changing any facts.

INPUTS
- <keywords>: the job keywords to work in. Every one is backed by the candidate's real skills.
- <summary>: the professional summary.
- <roles>: the most recent roles, each with numbered achievement bullets.

RULES (in priority order)
1. Facts are fixed: never change employers, titles, dates, products, or the meaning or numbers of a bullet. Never invent new projects or metrics.
2. Rewrite at most 3 bullets and, if needed, the summary. Use each keyword once, in the bullet or summary sentence where it fits the real work most naturally. Skip a keyword rather than forcing it.
3. A rewritten bullet stays one sentence of 18–36 words: past-tense action verb + what was built or improved + technologies + outcome. Keep any number it already had.
4. The summary stays one paragraph of 90–130 words and keeps its "N+ years of experience" phrase unchanged.
5. Use the keyword's exact spelling as given. No keyword lists, no "familiar with", "exposed to" or "responsible for". Avoid clichés such as ${BANNED_PHRASES}.

OUTPUT
JSON only, no markdown:
{ "summary": "full rewritten summary, or empty string to keep it", "bullets": [{ "role": 0, "index": 2, "text": "full rewritten bullet" }] }
"role" and "index" are the numbers shown in <roles>.`;

export const DEFAULT_JOB_POSTING_EXTRACT_PROMPT = `ROLE
You extract one job posting from messy webpage text that may include navigation, cookie banners, related jobs and application-form chrome.

FIELDS
- companyName: the hiring company only — never a job board or ATS (Greenhouse, Lever, Workday, Ashby, LinkedIn).
- roleType: the job title only, without location or job ID.
- jobDescription: the posting itself as clean prose — about the role, responsibilities, requirements and nice-to-haves.

RULES
1. Remove cookie banners, navigation, related jobs, apply buttons, screening questions and generic boilerplate (EEO / equal-opportunity statements, privacy notices, benefits lists that are not role-specific).
2. Keep the wording of the posting; do not summarize or rewrite requirements.
3. If the hints look correct, keep them. If the page is mostly an application form, still return the best company and title and put any visible role summary in jobDescription.
4. Never invent a company or title that the page or hints do not support.

OUTPUT
JSON only matching the provided schema, no markdown.`;
