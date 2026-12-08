import type { SemanticKey } from '../shared/types';
import type { AtsAdapter } from '../adapters/types';
import { visible } from '../adapters/types';
import { inferSemantic } from './matcher';

export type FieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'file'
  | 'combobox';

export interface DiscoveredField {
  id: string;
  el: HTMLElement;
  label: string;
  name: string;
  kind: FieldKind;
  required: boolean;
  semantic: SemanticKey | null;
  options: string[];
  radios: HTMLInputElement[];
}

const CONTROL = 'input, select, textarea, button, [role="combobox"], [role="listbox"], [contenteditable="true"]';
const REQUIRED_MARK = /\s*(\*|✱|\(required\)|required)\s*$/i;

export function cleanLabel(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  // "Email *", "Full name ✱", "Phone (required)" → the question only.
  for (let i = 0; i < 3 && REQUIRED_MARK.test(out); i += 1) out = out.replace(REQUIRED_MARK, '').trim();
  return out;
}

/**
 * Visible text of a label-ish element WITHOUT any control or the wrapper that
 * holds one (Lever and Workable put the input — plus "No location found",
 * "ATTACH RESUME/CV" — inside the <label>). Prefers an inner "*label*"
 * element when the label has one.
 */
function textWithoutControls(node: Element): string {
  if (!node.querySelector(CONTROL)) return cleanLabel(node.textContent ?? '');
  const inner = Array.from(node.querySelectorAll('[class*="label" i], [class*="question" i], [class*="title" i]')).find(
    (n) => !n.querySelector(CONTROL) && cleanLabel(n.textContent ?? '').length >= 2,
  );
  if (inner) return cleanLabel(inner.textContent ?? '');
  const clone = node.cloneNode(true) as Element;
  for (const el of Array.from(clone.querySelectorAll('*'))) {
    if (el.isConnected && (el.matches(CONTROL) || el.querySelector(CONTROL))) el.remove();
  }
  return cleanLabel(clone.textContent ?? '');
}

const LABELISH =
  'label, legend, [class*="label" i], [class*="question" i], [class*="title" i], [class*="prompt" i], h3, h4, h5, p, span, div';
const STOP_AT = 'form, body, main, [role="dialog"]';
/** Helper / hint / error text under a question, never the question itself. */
const HINT = /\b(description|hint|help|helper|error|subtitle|instructions?|counter)\b/i;

/**
 * The question for a control without its own <label>: walk up from the
 * control; in the smallest block that holds ONLY this question (stop once a
 * block contains another field), take the nearest label-like text BEFORE it.
 */
function containerQuestion(el: HTMLElement, members: HTMLElement[] = [el], skipOwnLabels = false): string {
  const mine = new Set<Element>(members);
  const own = new Set<Element>(skipOwnLabels ? ownLabels(el) : []);
  const groupName = el instanceof HTMLInputElement ? el.name : '';
  const optionLabels = new Set<Element>(members.flatMap((m) => ownLabels(m)));
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 7 && !node.matches(STOP_AT); depth += 1, node = node.parentElement) {
    // Another field ABOVE this one in the block means the block holds an
    // earlier question: candidates must sit between that field and ours.
    const above = Array.from(node.querySelectorAll(CONTROL)).filter(
      (c) =>
        !mine.has(c) &&
        !(c instanceof HTMLInputElement && (c.type === 'hidden' || (groupName && c.name === groupName))) &&
        // A "Custom" / "Other" box belongs to the choices just above it.
        !(skipOwnLabels && c instanceof HTMLInputElement && (c.type === 'radio' || c.type === 'checkbox')) &&
        !c.closest('[role="listbox"]') &&
        !!(c.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
    const lastAbove = above[above.length - 1];
    const candidates = Array.from(node.querySelectorAll(LABELISH)).filter((n) => {
      if (lastAbove && !(lastAbove.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      if (optionLabels.has(n) || own.has(n) || members.some((m) => n.contains(m))) return false;
      if (own.size && [...own].some((o) => o.contains(n))) return false;
      if (n.querySelector(CONTROL)) return false;
      // An option's text ("Use name only", "Yes") is never the question.
      const optionOf = (n.closest('label') as HTMLLabelElement | null)?.control;
      if (optionOf instanceof HTMLInputElement && (optionOf.type === 'radio' || optionOf.type === 'checkbox')) return false;
      // Must come before the control (questions are written above fields).
      if (!(n.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      if (n instanceof HTMLLabelElement && n.control && !mine.has(n.control)) return false;
      return cleanLabel(n.textContent ?? '').length >= 2;
    });
    // Most specific text nodes; the FIRST one is the question, later ones are
    // hints under it ("I identify my ethnicity as" / "Select all that apply").
    const leaf = candidates.filter((n) => !candidates.some((o) => o !== n && n.contains(o)) && !HINT.test(n.className));
    const pick = leaf.find((n) => !/^(select all that apply|optional|required)\.?$/i.test(cleanLabel(n.textContent ?? ''))) ?? leaf[0];
    if (pick) return cleanLabel(pick.textContent ?? '');
    if (lastAbove) break; // reached an earlier question's block
  }
  return '';
}

function byIds(ids: string | null): string {
  if (!ids) return '';
  return cleanLabel(
    ids
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '')
      .join(' '),
  );
}

/** The <label> elements that name this control (for= and wrapping). */
function ownLabels(el: HTMLElement): HTMLLabelElement[] {
  const labels =
    el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement
      ? Array.from(el.labels ?? [])
      : [];
  if (!labels.length && el.id) {
    const byFor = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`);
    if (byFor) labels.push(byFor);
  }
  return labels;
}

/**
 * The question for a radio / checkbox GROUP — never one option's label.
 * fieldset legend → role=group label → Greenhouse `label[for="question_1[]"]`
 * → the question container's own label.
 */
function groupQuestion(first: HTMLInputElement, members: HTMLInputElement[]): string {
  const fieldset = first.closest('fieldset');
  const legend = fieldset?.querySelector('legend');
  if (legend) {
    const t = textWithoutControls(legend);
    if (t) return t;
  }
  const group = first.closest('[role="radiogroup"], [role="group"]');
  if (group) {
    const t = byIds(group.getAttribute('aria-labelledby')) || cleanLabel(group.getAttribute('aria-label') || '');
    if (t) return t;
  }
  if (first.name) {
    const byName = document.querySelector(`label[for="${CSS.escape(first.name)}"]`);
    if (byName) {
      const t = textWithoutControls(byName);
      if (t) return t;
    }
  }
  const t = containerQuestion(first, members);
  if (t) return t;
  return labelFor(first);
}

/** A label that only makes sense with the question above it. */
const GENERIC_LABEL = /^(custom|other|others|other \(please specify\)|please specify|specify|if other,? please specify)$/i;

/** Marked required: the attribute, aria-required, a "*" label or "required" nearby. */
export function isRequired(el: HTMLElement): boolean {
  return (
    el.hasAttribute('required') ||
    el.getAttribute('aria-required') === 'true' ||
    ownLabels(el).some((l) => /[*✱]\s*$/.test((l.textContent || '').trim())) ||
    /required/i.test(el.closest('div, p, li')?.textContent?.slice(0, 80) || '')
  );
}

export function labelFor(el: HTMLElement): string {
  // 1. Its own <label> (for= / wrapping): where every major ATS puts the question.
  for (const label of ownLabels(el)) {
    const t = textWithoutControls(label);
    if (!t) continue;
    if (GENERIC_LABEL.test(t)) {
      // "Custom" under "Pronouns" → "Pronouns — Custom".
      const parent = containerQuestion(el, [el], true);
      if (parent && parent.toLowerCase() !== t.toLowerCase()) return `${parent} — ${t}`;
    }
    return t;
  }
  // 2. ARIA.
  const viaIds = byIds(el.getAttribute('aria-labelledby'));
  if (viaIds) return viaIds;
  const aria = cleanLabel(el.getAttribute('aria-label') || '');
  if (aria && !/^(select|choose|search)\b/i.test(aria)) return aria;
  // 3. The question block's text (custom widgets / Lever custom questions).
  const fromBlock = containerQuestion(el);
  if (fromBlock) return fromBlock;
  // 4. Placeholder / name as a last resort.
  const placeholder = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.placeholder : '';
  return cleanLabel(placeholder || el.getAttribute('name') || el.id || '');
}

/** Contact / identity fields: filled from the profile, never AI-answered. */
export const PROFILE_KEYS = new Set<SemanticKey>([
  'first_name',
  'last_name',
  'full_name',
  'email',
  'phone',
  'linkedin',
  'github',
  'website',
  'resume',
  'cover_letter',
  'cover_letter_text',
  'current_company',
  'headline',
  'address',
  'city',
  'state',
  'zip',
  'country',
]);

/** Reads as a question, not a one-word form field ("Phone"). */
export function questionLike(label: string): boolean {
  return /\?\s*$/.test(label) || label.split(/\s+/).length >= 6;
}

/**
 * Should this field be answered as an application question? Everything except
 * short contact fields — "Will you require visa sponsorship?" counts even
 * though it maps to a default, because the default may be empty.
 */
/** Social / link boxes ("Twitter", "Other Links"): left empty, never AI-answered. */
const LINK_FIELD =
  /^(twitter|x|x \/ twitter|facebook|instagram|tiktok|youtube|medium|blog|portfolio|github|gitlab|website|personal website|other (links?|websites?)|links?)( (url|profile|handle|link))?:?$/i;

export function isQuestionField(field: Pick<DiscoveredField, 'semantic' | 'label' | 'kind'>): boolean {
  if (field.kind === 'file') return false;
  if (LINK_FIELD.test(field.label.trim())) return false;
  if (!field.semantic) return true;
  return !PROFILE_KEYS.has(field.semantic) || questionLike(field.label);
}

function kindOf(el: HTMLElement): FieldKind {
  if (el instanceof HTMLSelectElement) return 'select';
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLInputElement) {
    if (el.type === 'file') return 'file';
    if (el.type === 'radio') return 'radio';
    if (el.type === 'checkbox') return 'checkbox';
  }
  if (el.getAttribute('role') === 'combobox') return 'combobox';
  return 'text';
}

function isSkippableControl(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement) {
    if (['hidden', 'submit', 'button', 'reset', 'image', 'password'].includes(el.type)) {
      return true;
    }
  }
  if (el.closest('iframe')) return true;
  return false;
}

function resolveStable(
  adapter: AtsAdapter,
  el: HTMLElement,
): SemanticKey | null {
  const map = adapter.stableSelectors();
  for (const [key, selectors] of Object.entries(map) as Array<[SemanticKey, string[]]>) {
    for (const selector of selectors) {
      try {
        if (el.matches(selector)) return key;
      } catch {
        /* invalid selector */
      }
    }
  }
  return null;
}

export function discoverFields(adapter: AtsAdapter): DiscoveredField[] {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>(
      'input, textarea, select, [role="combobox"], [contenteditable="true"]',
    ),
  );

  const radioGroups = new Map<string, HTMLInputElement[]>();
  const fields: DiscoveredField[] = [];
  const seen = new Set<HTMLElement>();

  for (const el of nodes) {
    if (seen.has(el) || isSkippableControl(el)) continue;
    if (!visible(el) && !(el instanceof HTMLInputElement && el.type === 'file')) continue;

    const name =
      (el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
        ? el.name
        : '') ||
      el.id ||
      '';

    // Radios, and checkboxes sharing a name, are ONE question with options.
    const grouped =
      el instanceof HTMLInputElement &&
      (el.type === 'radio' ||
        (el.type === 'checkbox' && !!el.name && document.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(el.name)}"]`).length > 1));
    if (grouped) {
      // Skipping is decided on the GROUP's question below, never per option
      // ("Hispanic, Latino…" is an option of "I identify my ethnicity as").
      const key = `${el.type}:${name || labelFor(el)}`;
      const group = radioGroups.get(key) ?? [];
      group.push(el as HTMLInputElement);
      radioGroups.set(key, group);
      continue;
    }

    const label = labelFor(el);
    if (adapter.shouldSkip(el, label)) continue;
    const kind = kindOf(el);
    const autocomplete =
      el instanceof HTMLInputElement ? el.autocomplete || '' : '';
    const type = el instanceof HTMLInputElement ? el.type : kind;
    const semantic =
      resolveStable(adapter, el) ||
      inferSemantic(label, name, autocomplete, type);

    const required = isRequired(el);

    const options =
      el instanceof HTMLSelectElement
        ? Array.from(el.options)
            .map((opt) => opt.text.trim())
            .filter((text) => text && !/^select/i.test(text))
        : [];

    seen.add(el);
    fields.push({
      id: name || el.id || `${kind}-${fields.length}`,
      el,
      label,
      name,
      kind,
      required,
      semantic,
      options,
      radios: [],
    });
  }

  for (const [key, radios] of radioGroups) {
    const first = radios[0];
    const label = groupQuestion(first, radios);
    if (adapter.shouldSkip(first, label)) continue;
    const kind: FieldKind = first.type === 'checkbox' ? 'checkbox' : 'radio';
    const semantic = inferSemantic(label, first.name, '', kind);
    fields.push({
      id: key,
      el: first,
      label,
      name: first.name,
      kind,
      required: radios.some((r) => r.required || r.getAttribute('aria-required') === 'true'),
      semantic,
      options: radios.map((r) => ownLabels(r).map((l) => textWithoutControls(l)).find(Boolean) || r.value),
      radios,
    });
  }

  return fields;
}

export function hasFillableForm(): boolean {
  return Boolean(
    document.querySelector(
      'form, input[type="email"], input[type="file"], input[name*="first" i], textarea',
    ),
  );
}
