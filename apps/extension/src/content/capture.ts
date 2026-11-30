import { detectAdapter } from '../adapters';
import type { PageCapture, QuestionCapture } from '../shared/types';
import { discoverFields, isQuestionField } from './discover';
import { shouldLeaveField } from './skip';

const PAGE_TEXT_LIMIT = 20000;
/** Education / work-history row fields: filled from the profile, not answered. */
const PROFILE_ROW =
  /^(school|degree|discipline|major|field of study|university|institution|company( name)?|employer|job title|title|start date|end date|from|to|escola|universidade|faculdade|curso|gradua[çc][ãa]o|escuela|universidad|carrera|t[íi]tulo)$/i;
const MAX_QUESTIONS = 40;

const JOB_BODY_SELECTORS = [
  '[data-qa="job-description"]',
  '[data-testid="job-description"]',
  '.job-description',
  '#job-description',
  '.job__description',
  '.posting-page',
  'article',
  'main',
  '#content',
];

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function companyFromUrl(href: string): string {
  try {
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    if (host.endsWith('lever.co') || host.includes('ashbyhq.com')) {
      return decodeURIComponent(parts[0] || '').replace(/-/g, ' ');
    }
    if (host.includes('greenhouse.io') || host.includes('workable.com')) {
      return decodeURIComponent(parts[0] || '').replace(/-/g, ' ');
    }
    return '';
  } catch {
    return '';
  }
}

function jobBodyText(): string {
  for (const selector of JOB_BODY_SELECTORS) {
    const el = document.querySelector(selector);
    const text = el instanceof HTMLElement ? collapse(el.innerText || '') : '';
    if (text.length > 200) return text.slice(0, PAGE_TEXT_LIMIT);
  }
  return '';
}

export function scrapeJobPage(): PageCapture {
  const adapter = detectAdapter();
  const focused = jobBodyText();
  const body = collapse(document.body?.innerText || '');
  const pageText = (focused || body).slice(0, PAGE_TEXT_LIMIT);
  const companyGuess =
    adapter.guessCompany() || companyFromUrl(location.href) || '';
  const roleGuess = adapter.guessRole() || document.title || '';

  return {
    pageText,
    pageTitle: document.title || '',
    pageUrl: location.href,
    companyGuess,
    roleGuess,
    hasForm: Boolean(
      document.querySelector(
        'form, input[type="email"], input[type="file"], textarea',
      ),
    ),
  };
}

/** Options worth listing for the AI (skip placeholders like "Select..."). */
function optionList(options: string[]): string[] {
  return options
    .map((o) => collapse(o))
    .filter((o) => o && !/^(select|choose|please select|--)/i.test(o))
    .slice(0, 12);
}

/**
 * One entry per application question, in page order, using the question's
 * <label> / legend. Contact fields (name, email, phone, LinkedIn…) are left
 * to the profile; choice questions carry their options so answers match one.
 */
export function captureQuestions(): QuestionCapture {
  const adapter = detectAdapter();
  const fields = discoverFields(adapter).sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  const seen = new Set<string>();
  const questions: string[] = [];

  for (const field of fields) {
    if (!isQuestionField(field)) continue;
    if (shouldLeaveField(field.label, field.name)) continue;
    const label = collapse(field.label);
    if (label.length < 2 || PROFILE_ROW.test(label)) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const options = field.kind === 'select' || field.kind === 'radio' || field.kind === 'checkbox' ? optionList(field.options) : [];
    questions.push(options.length > 1 ? `${label} [Options: ${options.join(' | ')}]` : label);
    if (questions.length >= MAX_QUESTIONS) break;
  }

  return {
    questions,
    pageText: scrapeJobPage().pageText,
    hasForm: fields.length > 0,
  };
}
