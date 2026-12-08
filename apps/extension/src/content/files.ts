import { isRequired, labelFor } from './discover';

export type FileRole = 'resume' | 'cover' | 'other';

export interface FileSlot {
  input: HTMLInputElement;
  role: FileRole;
  label: string;
  required: boolean;
}

// Letter lookarounds, not \b: "\b" breaks next to accented letters ("résumé").
const COVER =
  /(?<![a-z])(?:cover\s*letter|motivation(?:al)?\s*letter|letter of (?:motivation|interest)|anschreiben|lettre de motivation)(?![a-z])/i;
const RESUME = /(?<![a-zà-ÿ])(?:r[eé]sum[eé]|cv|curriculum(?:\s+vitae)?|lebenslauf)(?![a-zà-ÿ])/i;
/** Labels that say nothing about what the file is ("Attach", "Upload file"). */
const GENERIC = /^(?:attach(?:ment)?s?|upload(?:\s+(?:a\s+)?file)?|file|choose file|browse|drop files? here)?$/i;

/** Which document a file field asks for, from its label, name, id and hints. */
export function classifyFileField(text: string): FileRole {
  const words = text.replace(/[_\-.]+/g, ' ');
  if (COVER.test(words)) return 'cover';
  if (RESUME.test(words)) return 'resume';
  return 'other';
}

function describe(input: HTMLInputElement): string {
  const bits = [
    labelFor(input),
    input.name,
    input.id,
    input.getAttribute('aria-label') || '',
    input.getAttribute('data-testid') || '',
    input.closest('[data-ui], [data-qa], [data-testid]')?.getAttribute('data-ui') || '',
  ];
  return bits.filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
}

/**
 * Every file field on the page (hidden ones too: most upload widgets keep a
 * hidden <input type=file> behind a button), with what it asks for.
 * A form's only file field with no telling label is taken as the resume.
 */
export function fileSlots(root: ParentNode = document): FileSlot[] {
  const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="file"]')).filter(
    (el) => !el.disabled,
  );
  const slots = inputs.map((input) => {
    const label = labelFor(input);
    return {
      input,
      role: classifyFileField(describe(input)),
      label: label || 'File upload',
      required: isRequired(input),
    };
  });
  if (slots.length === 1 && slots[0].role === 'other' && GENERIC.test(slots[0].label.trim())) {
    slots[0].role = 'resume';
  }
  return slots;
}

export function hasFile(input: HTMLInputElement): boolean {
  return Boolean(input.files && input.files.length > 0);
}

/**
 * A drag-and-drop upload area with no usable file input (rare): drop the file
 * on it the way a person would.
 */
export function findDropZone(role: Exclude<FileRole, 'other'>, root: ParentNode = document): HTMLElement | null {
  const want = role === 'cover' ? COVER : RESUME;
  const zones = Array.from(
    root.querySelectorAll<HTMLElement>('[class*="drop" i], [data-testid*="drop" i], [aria-label*="drop" i]'),
  );
  return zones.find((zone) => want.test(zone.closest('fieldset, section, div')?.textContent?.slice(0, 200) || zone.textContent || '')) ?? null;
}

export function dropFile(zone: HTMLElement, file: File): void {
  const data = new DataTransfer();
  data.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop'] as const) {
    zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  }
}
