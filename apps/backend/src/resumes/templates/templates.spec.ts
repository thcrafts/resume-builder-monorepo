import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

const sample = JSON.parse(
  readFileSync(
    join(__dirname, '..', '..', '..', 'assets', 'json', 'sample.json'),
    'utf-8',
  ),
) as ResumeData;

const templates = {
  template1: ResumePDFTemplate1,
  template2: ResumePDFTemplate2,
  template3: ResumePDFTemplate3,
  template4: ResumePDFTemplate4,
  template5: ResumePDFTemplate5,
  template6: ResumePDFTemplate6,
  template7: ResumePDFTemplate7,
};

describe('PDF templates', () => {
  it.each(Object.entries(templates))(
    '%s renders the sample resume to a PDF',
    async (_name, Template) => {
      const pdf = await new Template(
        sample,
        DEFAULT_RESUME_PDF_SETTINGS,
      ).generate();
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(5_000);
    },
    30_000,
  );
});
