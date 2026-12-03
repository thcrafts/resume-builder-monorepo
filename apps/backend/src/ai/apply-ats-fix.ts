/**
 * ATS pass after generation: add supported job keywords to Skills, choose
 * which keywords the AI should work into the text, and apply its edits only
 * when they are safe (facts, numbers and length kept).
 */
import {
  categorizeJdSkill,
  isPracticeKeyword,
  profileSupportsKeyword,
  resolveSkillCategory,
  sameKeyword,
  textHasKeyword,
  type AtsScore,
  type SkillCategory,
} from '@resume-builder/shared';
import { scalarText } from './scalar-text';

export interface AtsFix {
  summary: string;
  bullets: Array<{ role: number; index: number; text: string }>;
}

export function parseAtsFix(raw: unknown): AtsFix {
  const data = (raw ?? {}) as Record<string, unknown>;
  const bullets = Array.isArray(data.bullets) ? data.bullets : [];
  return {
    summary: scalarText(data.summary).trim(),
    bullets: bullets
      .map((b) => {
        const item = (b ?? {}) as Record<string, unknown>;
        return {
          role: Number(item.role),
          index: Number(item.index),
          text: scalarText(item.text).trim(),
        };
      })
      .filter(
        (b) => Number.isInteger(b.role) && Number.isInteger(b.index) && b.text,
      ),
  };
}

const MAX_BULLET_EDITS = 3;

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function numbers(text: string): string[] {
  return text.match(/\d[\d,.]*/g) ?? [];
}

/** Category a keyword belongs to in the Skills section. */
export function skillCategoryForKeyword(keyword: string): SkillCategory {
  const k = keyword.toLowerCase();
  if (!isPracticeKeyword(keyword)) {
    return categorizeJdSkill(keyword);
  }
  if (/relational|nosql|data pipeline/.test(k)) return 'Data & Messaging';
  if (
    /container|cloud|infrastructure|observab|monitor|ci\/cd|devops|serverless/.test(
      k,
    )
  )
    return 'Cloud & DevOps';
  if (/test/.test(k)) return 'Testing';
  if (/rest|api design/.test(k)) return 'Backend';
  if (/machine learning|llm|generative|ai tools/.test(k)) return 'AI';
  if (/full stack/.test(k)) return 'Frontend';
  return 'Architecture';
}

/**
 * Put supported job keywords the resume does not mention yet into Skills,
 * at the front of their category so the PDF's per-category cap keeps them.
 */
export function addSupportedKeywordsToSkills(
  skills: Array<{ category: string; items: string[] }>,
  keywords: string[],
  options: {
    evidence: string;
    resumeText: string;
    enabled: SkillCategory[];
    max?: number;
  },
): { skills: Array<{ category: string; items: string[] }>; added: string[] } {
  const enabled = new Set(options.enabled);
  const result = skills.map((s) => ({
    category: s.category,
    items: [...(s.items ?? [])],
  }));
  const added: string[] = [];
  for (const keyword of keywords) {
    if (added.length >= (options.max ?? 10)) break;
    if (textHasKeyword(options.resumeText, keyword)) continue;
    if (!profileSupportsKeyword(keyword, options.evidence)) continue;
    const category = skillCategoryForKeyword(keyword);
    if (!enabled.has(category)) continue;
    let entry = result.find(
      (s) => resolveSkillCategory(s.category) === category,
    );
    if (!entry) {
      entry = { category, items: [] };
      result.push(entry);
    }
    if (entry.items.some((item) => sameKeyword(item, keyword))) continue;
    entry.items.unshift(keyword);
    added.push(keyword);
  }
  return { skills: result, added };
}

/**
 * Keywords worth working into the summary/bullets: required ones the profile
 * supports that are missing or only listed in Skills.
 */
export function selectFixKeywords(
  score: AtsScore,
  evidence: string,
  max = 6,
): string[] {
  const listedOnly = score.required.hit.filter(
    (k) => !score.inContext.includes(k),
  );
  return [...score.required.missing, ...listedOnly]
    .filter((k) => profileSupportsKeyword(k, evidence))
    .slice(0, max);
}

interface ResumeLike {
  summary?: string;
  experience?: Array<{ company?: string; achievements?: string[] }>;
}

/**
 * Apply the AI's edits that pass every check: real role/bullet, adds a
 * target keyword, keeps the bullet's numbers, sane length, no employer name.
 * `roleMap[r]` is the experience index of role `r` shown to the model.
 */
export function applyAtsFix<T extends ResumeLike>(
  resume: T,
  fix: AtsFix,
  options: { keywords: string[]; roleMap: number[] },
): { resume: T; applied: string[] } {
  const next = {
    ...resume,
    experience: (resume.experience ?? []).map((e) => ({
      ...e,
      achievements: [...(e.achievements ?? [])],
    })),
  } as T;
  const applied: string[] = [];
  const companies = (resume.experience ?? [])
    .map((e) => (e.company ?? '').trim())
    .filter((c) => c.length > 2);
  const addsKeyword = (before: string, after: string) =>
    options.keywords.filter(
      (k) => textHasKeyword(after, k) && !textHasKeyword(before, k),
    );
  const namesEmployer = (text: string) =>
    companies.some((c) => text.toLowerCase().includes(c.toLowerCase()));

  let edits = 0;
  for (const b of fix.bullets) {
    if (edits >= MAX_BULLET_EDITS) break;
    const expIndex = options.roleMap[b.role];
    const bullets = next.experience?.[expIndex]?.achievements;
    if (
      expIndex == null ||
      !bullets ||
      b.index < 0 ||
      b.index >= bullets.length
    )
      continue;
    const before = bullets[b.index];
    const gained = addsKeyword(before, b.text);
    const n = words(b.text);
    const keepsNumbers = numbers(before).every((num) => b.text.includes(num));
    if (
      !gained.length ||
      n < 12 ||
      n > 42 ||
      !keepsNumbers ||
      namesEmployer(b.text)
    )
      continue;
    bullets[b.index] = /[.!?]$/.test(b.text) ? b.text : `${b.text}.`;
    applied.push(...gained);
    edits += 1;
  }

  const summary = resume.summary ?? '';
  if (fix.summary) {
    const gained = addsKeyword(summary, fix.summary);
    const n = words(fix.summary);
    const years = summary.match(/\d+\+?\s+years/i)?.[0];
    const keepsYears = !years || fix.summary.includes(years);
    if (
      gained.length &&
      n >= 70 &&
      n <= 145 &&
      keepsYears &&
      !namesEmployerOnlyIfNew(summary, fix.summary, companies)
    ) {
      next.summary = fix.summary;
      applied.push(...gained);
    }
  }
  return { resume: next, applied: [...new Set(applied)] };
}

/** The summary may name employers it already named, but not new ones. */
function namesEmployerOnlyIfNew(
  before: string,
  after: string,
  companies: string[],
): boolean {
  return companies.some(
    (c) =>
      after.toLowerCase().includes(c.toLowerCase()) &&
      !before.toLowerCase().includes(c.toLowerCase()),
  );
}
