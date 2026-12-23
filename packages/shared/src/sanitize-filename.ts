/** Longest file name part kept, so full paths stay well under Windows limits. */
const MAX_PART_LENGTH = 80;

/**
 * One readable part of a file name: keeps spaces, accents and non-Latin
 * letters; drops what Windows forbids (\ / : * ? " < > |), control
 * characters and "_" (the separator between parts); trims trailing dots.
 */
export function cleanNamePart(value: string | null | undefined): string {
  const cleaned = (value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|_\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');
  return cleaned.slice(0, MAX_PART_LENGTH).trim();
}

function joinParts(parts: Array<string | null | undefined>): string {
  return parts.map(cleanNamePart).filter(Boolean).join('_');
}

/**
 * Name of a resume saved on disk: "Eric Wang_Software Engineer_Acme.pdf".
 * Empty role or company parts are left out.
 */
export function resumeFileName(
  name: string | null | undefined,
  role?: string | null,
  company?: string | null,
  extension = 'pdf',
): string {
  return `${joinParts([name, role, company]) || 'Resume'}.${extension}`;
}

/** Name of the file sent to employers: just the person, "Eric Wang.pdf". */
export function uploadFileName(
  name: string | null | undefined,
  extension = 'pdf',
): string {
  return `${cleanNamePart(name) || 'Resume'}.${extension}`;
}

/** "Eric Wang Cover Letter_Software Engineer_Acme.pdf" on disk. */
export function coverLetterFileName(
  name: string | null | undefined,
  role?: string | null,
  company?: string | null,
  extension = 'pdf',
): string {
  const person = cleanNamePart(name);
  return resumeFileName(
    person ? `${person} Cover Letter` : 'Cover Letter',
    role,
    company,
    extension,
  );
}

/** "Eric Wang Cover Letter.pdf" for uploads. */
export function coverLetterUploadName(
  name: string | null | undefined,
  extension = 'pdf',
): string {
  const person = cleanNamePart(name);
  return uploadFileName(
    person ? `${person} Cover Letter` : 'Cover Letter',
    extension,
  );
}

/**
 * File name from a Content-Disposition header, or null. Prefers the UTF-8
 * `filename*=UTF-8''…` form (spaces, accents, non-Latin letters), then the
 * plain `filename="…"` or unquoted `filename=…`.
 */
export function filenameFromContentDisposition(
  header: string | null | undefined,
): string | null {
  if (!header) return null;
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (extended?.[2]) {
    try {
      return decodeURIComponent(extended[2].trim());
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;\n]*)/i.exec(header);
  return (plain?.[2] ?? plain?.[1] ?? '').trim() || null;
}

/**
 * The file name for a resume or its cover letter: with the role and company
 * ("Eric Wang_Software Engineer_Acme.pdf") when `labels` are given (the
 * extension's own copies), else the name sent to employers ("Eric Wang.pdf").
 */
export function downloadFileName(
  kind: 'resume' | 'cover-letter',
  name: string | null | undefined,
  labels?: { role?: string | null; company?: string | null } | null,
  extension = 'pdf',
): string {
  if (kind === 'cover-letter')
    return labels
      ? coverLetterFileName(name, labels.role, labels.company, extension)
      : coverLetterUploadName(name, extension);
  return labels
    ? resumeFileName(name, labels.role, labels.company, extension)
    : uploadFileName(name, extension);
}
