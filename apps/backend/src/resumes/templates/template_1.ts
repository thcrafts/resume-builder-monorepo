import {
  DEFAULT_RESUME_PDF_SETTINGS,
  ResumeData,
  type ResumePdfSettings,
} from '.';
import { drawContactLine, graduationLabel } from './pdf-doc-internals';
import { ResumeTemplateBase } from './resume-template-base';

const defaultColor = '#000000';

export class ResumePDFTemplate1 extends ResumeTemplateBase {
  constructor(
    data: ResumeData,
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
  ) {
    super(data, pdfSettings, 'Calibri');
  }

  protected _addName(doc: PDFKit.PDFDocument) {
    const name = this.data.name || '';

    doc
      .font(this.fonts.bold)
      .fontSize(22)
      .fillColor(defaultColor)
      .text(name, this.marginX, this.marginT, {
        width: this.contentWidth,
        align: 'center',
      });

    doc.moveDown(0.3);
  }

  protected _addTitle(doc: PDFKit.PDFDocument) {
    const title = this.data.title || '';

    if (title) {
      doc
        .font(this.fonts.regular)
        .fontSize(16)
        .fillColor(defaultColor)
        .text(title, {
          width: this.contentWidth,
          align: 'center',
        });
    }

    doc.moveDown(0.5);
  }

  protected _addContact(doc: PDFKit.PDFDocument) {
    // Only the fields that exist (no stray "|"), LinkedIn included.
    doc.font(this.fonts.regular).fontSize(12);
    drawContactLine(doc, this.data.contact, {
      x: this.marginX,
      y: doc.y,
      width: this.contentWidth,
      align: 'center',
      color: defaultColor,
    });
    doc.moveDown(1);
  }

  protected _addExperience(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'PROFESSIONAL EXPERIENCE');
    const experiences = this.data.experience || [];

    for (const exp of experiences) {
      // Calculate space needed for this experience entry
      const titleFontSize = 12.5;
      const companyFontSize = 11.5;
      const titleHeight = titleFontSize * 1.2;
      const companyHeight = companyFontSize * 1.2;
      const companyLineHeight = companyFontSize * 1.2; // Line height for company font
      const spacingAfterCompany = companyLineHeight * 0.5; // moveDown(0.5) uses line height
      const minContentSpace = companyFontSize * 2.5; // At least 2 lines of content

      // Minimum space needed: title + company + spacing + at least some content
      const minSpaceNeeded =
        titleHeight + companyHeight + spacingAfterCompany + minContentSpace;

      const currentY = doc.y;
      const spaceAvailable = this.pageHeight - this.marginB - currentY;

      // Check if we need a page break before rendering the job title
      if (spaceAvailable < minSpaceNeeded) {
        doc.addPage();
      }

      // Render job title
      doc
        .font(this.fonts.bold)
        .fontSize(titleFontSize)
        .fillColor(defaultColor)
        .text(exp.title || '', this.marginX, doc.y, {
          width: this.contentWidth,
          align: 'left',
          continued: true,
          lineGap: 3,
        });

      const company = exp.company || '';
      const dateRange = exp.date_range || '';
      // Real location; the job type (Remote/On-site) only when none is set.
      const location = exp.location || exp.job_type || '';
      const dateLocation = location
        ? `${location} | ${dateRange}`.trim()
        : dateRange.trim();

      // Get current Y position
      let lineY = doc.y;
      const lineHeight = doc.currentLineHeight(true) || 13;

      // Check if we need a page break - ensure company and date stay together with content
      // Calculate if there's enough space on current page
      const spaceNeededForCompany =
        companyHeight + spacingAfterCompany + minContentSpace;
      const spaceAvailableForCompany = this.pageHeight - this.marginB - lineY;

      if (spaceAvailableForCompany < spaceNeededForCompany) {
        // Not enough space - add a new page
        doc.addPage();
        lineY = this.marginT; // Start at top margin of new page
      }

      doc
        .font(this.fonts.regular)
        .fontSize(companyFontSize)
        .fillColor(defaultColor)
        .text(` | ${company}`);

      doc.fontSize(companyFontSize).text(dateLocation, this.marginX, doc.y, {
        align: 'left',
        paragraphGap: 3,
        lineGap: 3,
      });

      doc.y = Math.max(lineY + lineHeight * 1.5, doc.y);
      doc.moveDown(1);

      const responsibilities = exp.responsibilities || [];
      if (responsibilities.length > 0) {
        this._ensureSpaceForSubtitleSection(doc, responsibilities);
        if (this.pdfSettings.showSubTitle) {
          this._addSubTitle(doc, 'Key Qualifications & Responsibilities');
        }
        this._addBulletItems(doc, responsibilities, {
          bulletX: this.marginX,
          contentColor: defaultColor,
          lineGap: 3,
        });
      }

      const achievements = exp.achievements || [];
      if (achievements.length > 0) {
        const achievementBullets =
          responsibilities.length > 0
            ? [responsibilities[0], ...achievements]
            : achievements;

        this._ensureSpaceForSubtitleSection(doc, achievementBullets, {
          heightEstimateWidth: this.contentWidth,
        });
        if (this.pdfSettings.showSubTitle) {
          this._addSubTitle(doc, 'Key Achievements');
        }
        this._addBulletItems(doc, achievements, {
          bulletX: this.marginX,
          contentColor: defaultColor,
          lineGap: 3,
        });
      }

      if (this.pdfSettings.showCompanySkills) {
        this._addCompanySkills(doc, exp.skills);
      }

      doc.moveDown(0.3);
    }
    doc.moveDown(1);
  }

  protected _addEducation(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'EDUCATION');
    const educationList = this.data.education || [];

    for (const edu of educationList) {
      // Calculate space needed for this education entry
      const degreeFontSize = 12.5;
      const institutionFontSize = 11.5;
      const degreeHeight = degreeFontSize * 1.2;
      const institutionHeight = institutionFontSize * 1.2;
      const spacingAfterInstitution = institutionFontSize * 1; // moveDown(1)
      const minContentSpace = institutionFontSize * 1; // At least 1 line of spacing

      // Minimum space needed: degree + institution + spacing
      const minSpaceNeeded =
        degreeHeight +
        institutionHeight +
        spacingAfterInstitution +
        minContentSpace;

      const currentY = doc.y;
      const spaceAvailable = this.pageHeight - this.marginB - currentY;

      // Check if we need a page break before rendering the degree
      if (spaceAvailable < minSpaceNeeded) {
        doc.addPage();
      }

      // Render degree title
      doc
        .font(this.fonts.bold)
        .fontSize(degreeFontSize)
        .fillColor(defaultColor)
        .text(edu.degree || '', this.marginX, doc.y, {
          width: this.contentWidth,
          align: 'left',
          continued: true,
        });

      const institution = edu.institution || '';
      const dateRange = edu.date_range || '';

      const graduated = graduationLabel(dateRange);

      // Render degree title
      if (graduated) {
        doc
          .font(this.fonts.regular)
          .fontSize(11.5)
          .fillColor(defaultColor)
          .text(
            ` | ${institution} | Graduated ${graduated}`,
            this.marginX,
            doc.y,
            {
              width: this.contentWidth,
              align: 'left',
            },
          );
      } else if (dateRange.trim()) {
        doc
          .font(this.fonts.regular)
          .fontSize(11.5)
          .fillColor(defaultColor)
          .text(` | ${institution} | ${dateRange}`, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
          });
      } else {
        doc
          .font(this.fonts.regular)
          .fontSize(11.5)
          .fillColor(defaultColor)
          .text(` | ${institution}`, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
          });
      }
      doc.moveDown(1);
    }
  }
}
