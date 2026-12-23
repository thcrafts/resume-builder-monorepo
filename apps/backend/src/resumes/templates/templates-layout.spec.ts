import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { createPdfDocument } from './pdf-doc-internals';
import {
  DEFAULT_RESUME_PDF_SETTINGS,
  ResumeData,
  ResumePDFTemplate1,
  ResumePDFTemplate2,
  ResumePDFTemplate3,
  ResumePDFTemplate4,
  ResumePDFTemplate5,
  ResumePDFTemplate6,
  ResumePDFTemplate7,
} from './index';

/*
 * Golden layout test: records every drawing call each template makes and
 * compares it with the stored snapshot. Text is kept readable (page,
 * position, font, size, colour, first words); all other drawing is
 * fingerprinted. Any change to layout, fonts, colours or page breaks fails
 * here; after an intended change, update with `jest -u` and review the diff.
 */

const sample = JSON.parse(
  readFileSync(
    join(__dirname, '..', '..', '..', 'assets', 'json', 'sample.json'),
    'utf-8',
  ),
) as ResumeData;
// Twice the experience: page breaks inside sections.
const long: ResumeData = {
  ...sample,
  experience: [...(sample.experience ?? []), ...(sample.experience ?? [])],
};

const templates = {
  template1: ResumePDFTemplate1,
  template2: ResumePDFTemplate2,
  template3: ResumePDFTemplate3,
  template4: ResumePDFTemplate4,
  template5: ResumePDFTemplate5,
  template6: ResumePDFTemplate6,
  template7: ResumePDFTemplate7,
};

const DRAWING = [
  'text',
  'image',
  'moveTo',
  'lineTo',
  'rect',
  'roundedRect',
  'circle',
  'stroke',
  'fill',
  'fillAndStroke',
  'fillColor',
  'strokeColor',
  'lineWidth',
  'font',
  'fontSize',
  'addPage',
  'opacity',
  'fillOpacity',
  'link',
  'dash',
  'undash',
] as const;

const round = (n: number) => Math.round(n * 100) / 100;
function plain(value: unknown): unknown {
  if (typeof value === 'number') return round(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (typeof v !== 'function') out[key] = plain(v);
    }
    return out;
  }
  return typeof value === 'function' ? 'fn' : String(value);
}

async function layout(
  Template: (typeof templates)[keyof typeof templates],
  data: ResumeData,
) {
  const proto = Object.getPrototypeOf(
    createPdfDocument({ autoFirstPage: false }),
  ) as Record<string, (...args: unknown[]) => unknown>;
  const calls: unknown[] = [];
  const text: string[] = [];
  const originals = new Map<string, (...args: unknown[]) => unknown>();
  let page = 0; // the constructor adds the first page
  for (const name of DRAWING) {
    const original = proto[name];
    if (typeof original !== 'function') continue;
    originals.set(name, original);
    proto[name] = function (
      this: PDFKit.PDFDocument & {
        _font?: { name?: string };
        _fontSize?: number;
        _fillColor?: unknown[];
      },
      ...args: unknown[]
    ) {
      if (name === 'addPage') page += 1;
      if (name === 'text' && typeof args[0] === 'string') {
        const [, x, y] = args;
        const pos = typeof x === 'number' ? [x, y] : [this.x, this.y];
        text.push(
          `p${page} ${pos.map((n) => round(Number(n))).join(',')} ${this._font?.name ?? '?'} ${round(this._fontSize ?? 0)} ${JSON.stringify(plain(this._fillColor))} ${args[0].slice(0, 48)}`,
        );
      } else if (name === 'image' && typeof args[0] === 'string') {
        // The file name only: the full path depends on where the repo lives.
        calls.push([name, basename(args[0]), plain(args.slice(1))]);
      } else calls.push([name, plain(args)]);
      return original.apply(this, args);
    };
  }
  try {
    await new Template(data, DEFAULT_RESUME_PDF_SETTINGS).generate();
  } finally {
    for (const [name, original] of originals) proto[name] = original;
  }
  return {
    pages: page,
    drawing: createHash('sha256')
      .update(JSON.stringify(calls))
      .digest('hex')
      .slice(0, 16),
    text,
  };
}

describe('PDF template layout (golden)', () => {
  it.each(Object.entries(templates))('%s', async (_name, Template) => {
    expect({
      sample: await layout(Template, sample),
      long: await layout(Template, long),
    }).toMatchSnapshot();
  });
});
