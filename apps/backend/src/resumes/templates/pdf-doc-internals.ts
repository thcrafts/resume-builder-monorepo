import * as PDFKitModule from 'pdfkit';

/**
 * PDFKit keeps the active font on private fields that its typings omit.
 * Templates read them to restore state after measuring text.
 */
type PdfDocInternals = PDFKit.PDFDocument & {
  _font?: { name?: string };
  _fontSize?: number;
};

function currentFontName(doc: PDFKit.PDFDocument): string | null {
  return (doc as PdfDocInternals)._font?.name ?? null;
}

function currentFontSize(doc: PDFKit.PDFDocument, fallback = 12): number {
  return (doc as PdfDocInternals)._fontSize || fallback;
}

/**
 * Document properties for a resume PDF. Some ATS parsers and recruiters'
 * file viewers read Title/Author/Keywords; without them the file only says
 * "PDFKit".
 */
export function resumePdfInfo(data: {
  name?: string;
  title?: string;
  skills?: Array<{ items?: string[] }>;
}): Pick<PDFKit.PDFDocumentOptions, 'info' | 'lang' | 'displayTitle'> {
  const name = (data.name ?? '').trim();
  const headline = (data.title ?? '').trim();
  const keywords = (data.skills ?? [])
    .flatMap((s) => (s.items ?? []).slice(0, 4))
    .slice(0, 20)
    .join(', ');
  return {
    info: {
      Title: [name, headline].filter(Boolean).join(' – ') || 'Resume',
      Author: name || undefined,
      Subject: headline ? `Resume – ${headline}` : 'Resume',
      Keywords: keywords || undefined,
      Creator: 'Rolefit',
    },
    lang: 'en-US',
    displayTitle: true,
  };
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * "Aug 2016" / "2016" from an education date range's end ("08/2012 - 05/2016",
 * "2012 – 2016", "Sep 2012 - May 2016"); '' when it has no year.
 */
export function graduationLabel(dateRange: string): string {
  const parts = (dateRange ?? '')
    .split(/\s*(?:-|–|—|\bto\b)\s*/i)
    .filter(Boolean);
  const end = (parts[parts.length - 1] ?? '').trim();
  const year = end.match(/\b(19|20)\d{2}\b/)?.[0];
  if (!year) {
    return '';
  }
  const numericMonth = end.match(/^(\d{1,2})[/.-]\d{4}$/)?.[1];
  const namedMonth = end.match(/^([A-Za-z]{3,})\.?\s+\d{4}$/)?.[1];
  const month = numericMonth
    ? MONTHS[Number(numericMonth) - 1]
    : namedMonth
      ? namedMonth.slice(0, 3).replace(/^./, (c) => c.toUpperCase())
      : undefined;
  return month ? `${month} ${year}` : year;
}

const PLACEHOLDER = /^(n\/?a|none|-|—|null|undefined)$/i;

/** Contact fields that are actually filled in, in display order. */
export function contactParts(contact?: {
  address?: string;
  phone?: string;
  email?: string;
  linkedin?: string;
}): Array<{ text: string; kind: 'address' | 'phone' | 'email' | 'linkedin' }> {
  const c = contact ?? {};
  const parts: Array<{
    text: string;
    kind: 'address' | 'phone' | 'email' | 'linkedin';
  }> = [];
  for (const kind of ['address', 'phone', 'email', 'linkedin'] as const) {
    const text = (c[kind] ?? '').trim();
    if (text && !PLACEHOLDER.test(text)) {
      parts.push({ text: kind === 'linkedin' ? displayUrl(text) : text, kind });
    }
  }
  return parts;
}

function displayUrl(url: string): string {
  return url
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');
}

/**
 * One contact line — "City | phone | email | linkedin.com/in/…" — with only
 * the fields that exist (no stray separators), the email as a mailto link.
 */
export function drawContactLine(
  doc: PDFKit.PDFDocument,
  contact: Parameters<typeof contactParts>[0],
  options: {
    x: number;
    y: number;
    width: number;
    align: 'left' | 'center';
    color: string;
    linkColor?: string;
    underlineLinks?: boolean;
  },
): void {
  const parts = contactParts(contact);
  if (parts.length === 0) {
    return;
  }
  // PDFKit garbles centered text written in pieces, so center by hand:
  // measure the whole line and write it left-aligned from the start point.
  let x = options.x;
  let width = options.width;
  if (options.align === 'center') {
    const full = parts.map((p) => p.text).join(' | ');
    const total = doc.widthOfString(full);
    if (total < options.width) {
      x = options.x + (options.width - total) / 2;
      width = options.width - (x - options.x);
    }
  }
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    const link =
      part.kind === 'email'
        ? `mailto:${part.text}`
        : part.kind === 'linkedin'
          ? `https://${part.text}`
          : undefined;
    doc.fillColor(
      link && options.linkColor ? options.linkColor : options.color,
    );
    const fragment = {
      continued: true,
      link: link ?? null,
      underline: Boolean(link && options.underlineLinks),
    };
    if (i === 0) {
      doc.text(part.text, x, options.y, {
        ...fragment,
        width,
        align: 'left',
      });
    } else {
      doc.text(part.text, fragment);
    }
    doc.fillColor(options.color);
    if (!last) {
      doc.text(' | ', { continued: true, link: null, underline: false });
    }
  });
  // Close the line, then put the cursor below it: the closing call of a
  // "continued" run does not advance y, so the next section would start on
  // top of the contact line's spacing.
  doc.text('', { continued: false });
  const full = parts.map((p) => p.text).join(' | ');
  doc.x = options.x;
  doc.y = options.y + doc.heightOfString(full, { width });
  doc.fillColor(options.color);
}

type PdfDocumentCtor = new (
  options?: PDFKit.PDFDocumentOptions,
) => PDFKit.PDFDocument;

/** pdfkit is CommonJS; under some loaders the class sits on `.default`. */
export function createPdfDocument(
  options: PDFKit.PDFDocumentOptions,
): PDFKit.PDFDocument {
  const mod = PDFKitModule as unknown as {
    default?: PdfDocumentCtor;
  } & PdfDocumentCtor;
  const Ctor: PdfDocumentCtor = mod.default ?? mod;
  return new Ctor(options);
}

/** Estimate wrapped text height while restoring the active font. */
export function estimateTextHeight(
  doc: PDFKit.PDFDocument,
  text: string,
  width: number,
  fontSize: number,
  lineHeight?: number,
): number {
  const effectiveLineHeight = lineHeight || fontSize * 1.2;

  // Save current font and font size
  const savedFont = currentFontName(doc);
  const savedFontSize = currentFontSize(doc);

  // Temporarily set font size for measurement
  doc.fontSize(fontSize);

  try {
    // Try to use PDFKit's widthOfString to calculate wrapping
    const words = text.split(' ');
    let currentLine = '';
    let lines = 1;

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      let lineWidth: number;

      try {
        lineWidth = doc.widthOfString(testLine);
      } catch {
        // Fallback: estimate based on average character width
        // Average character width is approximately 0.6 * fontSize for most fonts
        const avgCharWidth = fontSize * 0.6;
        lineWidth = testLine.length * avgCharWidth;
      }

      if (lineWidth > width) {
        if (currentLine) {
          lines++;
          currentLine = word;
        } else {
          // Single word is too long, estimate how many lines it needs
          let wordWidth: number;
          try {
            wordWidth = doc.widthOfString(word);
          } catch {
            const avgCharWidth = fontSize * 0.6;
            wordWidth = word.length * avgCharWidth;
          }
          lines += Math.max(1, Math.ceil(wordWidth / width));
          currentLine = '';
        }
      } else {
        currentLine = testLine;
      }
    }

    // Restore font state
    if (savedFont) {
      doc.font(savedFont).fontSize(savedFontSize);
    } else {
      doc.fontSize(savedFontSize);
    }

    return lines * effectiveLineHeight;
  } catch {
    // If all else fails, use a simple character-based estimation
    // Restore font state
    if (savedFont) {
      doc.font(savedFont).fontSize(savedFontSize);
    } else {
      doc.fontSize(savedFontSize);
    }

    // Estimate: average 80 characters per line for 11pt font at standard width
    const avgCharsPerLine = Math.floor(width / (fontSize * 0.6));
    const estimatedLines = Math.max(
      1,
      Math.ceil(text.length / avgCharsPerLine),
    );
    return estimatedLines * effectiveLineHeight;
  }
}

const MONTH_NAME_TO_ABBREV: Record<string, string> = {
  jan: 'Jan',
  january: 'Jan',
  feb: 'Feb',
  february: 'Feb',
  mar: 'Mar',
  march: 'Mar',
  apr: 'Apr',
  april: 'Apr',
  may: 'May',
  jun: 'Jun',
  june: 'Jun',
  jul: 'Jul',
  july: 'Jul',
  aug: 'Aug',
  august: 'Aug',
  sep: 'Sep',
  sept: 'Sep',
  september: 'Sep',
  oct: 'Oct',
  october: 'Oct',
  nov: 'Nov',
  november: 'Nov',
  dec: 'Dec',
  december: 'Dec',
};

function formatDatePart(part: string): string {
  const text = part.trim();
  if (!text) {
    return '';
  }

  if (/^(present|current|now)$/i.test(text)) {
    return 'Present';
  }

  const slashMonthYearMatch = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (slashMonthYearMatch) {
    const month = Number.parseInt(slashMonthYearMatch[1], 10);
    const year = slashMonthYearMatch[2];
    const monthName = MONTHS[month - 1];
    if (monthName) {
      return `${monthName} ${year}`;
    }
  }

  const slashFullDateMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashFullDateMatch) {
    const month = Number.parseInt(slashFullDateMatch[1], 10);
    const year = slashFullDateMatch[3];
    const monthName = MONTHS[month - 1];
    if (monthName) {
      return `${monthName} ${year}`;
    }
  }

  const monthYearMatch = text.match(/^([A-Za-z.]+)\s+(\d{4})$/);
  if (monthYearMatch) {
    const monthName =
      MONTH_NAME_TO_ABBREV[monthYearMatch[1].replace(/\./g, '').toLowerCase()];
    if (monthName) {
      return `${monthName} ${monthYearMatch[2]}`;
    }
  }

  return text;
}

export function formatResumeDateRange(dateRange: string): string {
  const trimmed = dateRange.trim();
  if (!trimmed) {
    return '';
  }

  const rangeMatch = trimmed.match(/^(.+?)\s*(?:-|–|—|\sto\s)\s*(.+)$/i);
  if (!rangeMatch) {
    return formatDatePart(trimmed);
  }

  const start = formatDatePart(rangeMatch[1]);
  const end = formatDatePart(rangeMatch[2]);

  if (start && end) {
    return `${start} – ${end}`;
  }

  return start || end || trimmed;
}

export function formatResumeGraduationDate(dateRange: string): string {
  const trimmed = dateRange.trim();
  if (!trimmed) {
    return '';
  }

  const rangeMatch = trimmed.match(/^(.+?)\s*(?:-|–|—|\sto\s)\s*(.+)$/i);
  if (rangeMatch) {
    return formatDatePart(rangeMatch[2]);
  }

  return formatDatePart(trimmed);
}
