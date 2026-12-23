import {
  DEFAULT_RESUME_PDF_SETTINGS,
  getCertificationText,
  ResumeData,
  type ResumePdfSettings,
} from '.';
import {
  drawContactLine,
  formatResumeDateRange,
  formatResumeGraduationDate,
} from './pdf-doc-internals';
import { ResumeTemplateBase } from './resume-template-base';

const defaultColor = '#000000';

export class ResumePDFTemplate6 extends ResumeTemplateBase {
  constructor(
    data: ResumeData,
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
  ) {
    super(data, pdfSettings, 'Arial');
  }

  protected _addName(doc: PDFKit.PDFDocument) {
    const name = this.data.name || '';

    doc
      .font(this.fonts.bold)
      .fontSize(22)
      .fillColor(defaultColor)
      .text(name, this.marginX, this.marginT, {
        width: this.contentWidth,
        align: 'left',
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
          align: 'left',
        });
    }

    doc.moveDown(0.5);
  }

  protected _addContact(doc: PDFKit.PDFDocument) {
    // Only the fields that exist (no stray "|"), LinkedIn included.
    doc.font(this.fonts.regular).fontSize(11);
    drawContactLine(doc, this.data.contact, {
      x: this.marginX,
      y: doc.y,
      width: this.contentWidth,
      align: 'left',
      color: defaultColor,
    });
    doc.moveDown(1);
  }

  protected _addBulletItems(
    doc: PDFKit.PDFDocument,
    items: string[],
    options: {
      bulletX?: number;
      textWidth?: number;
      contentColor?: string;
      lineGap?: number;
    } = {},
  ) {
    if (items.length === 0) {
      return;
    }

    const contentFontSize = 11;
    const bulletX = options.bulletX ?? this.marginX;
    const textWidth = options.textWidth ?? this.contentWidth;
    const contentColor = options.contentColor ?? '#333333';

    doc
      .font(this.fonts.regular)
      .fontSize(contentFontSize)
      .fillColor(contentColor);

    for (const item of items) {
      const itemText = String(item).replace(/\n/g, ' ');
      const bulletText = `• ${itemText}`;
      const textOptions: {
        width: number;
        align: 'left';
        paragraphGap: number;
        lineGap?: number;
      } = {
        width: textWidth,
        align: 'left',
        paragraphGap: 2,
      };
      if (options.lineGap !== undefined) {
        textOptions.lineGap = options.lineGap;
      }
      doc.text(bulletText, bulletX, doc.y, textOptions);
    }
  }

  protected _addCompanySkills(
    doc: PDFKit.PDFDocument,
    skillsInCompany: string | string[] | undefined,
  ) {
    if (!skillsInCompany) {
      return;
    }

    const skillsText = Array.isArray(skillsInCompany)
      ? skillsInCompany.join(', ')
      : String(skillsInCompany);
    const bulletX = this.marginX + 18;
    doc.font(this.fonts.boldItalic).fontSize(11).fillColor(defaultColor);
    doc.text('Skills: ', bulletX, doc.y, {
      width: this.contentWidth,
      align: 'left',
      continued: true,
    });
    doc.font(this.fonts.italic).fillColor(defaultColor).text(skillsText);
    doc.moveDown(0.3);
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

      const company = exp.company || '';
      const dateRange = formatResumeDateRange(exp.date_range || '');
      const companyText = company.trim();

      // Get current Y position
      let lineY = doc.y;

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

      // Render company text on the left
      const expTitle = (exp.title || '').trim();
      const headerPart = `${companyText} — ${expTitle}`;
      const fullLine = dateRange ? `${headerPart} | ${dateRange}` : headerPart;

      doc
        .font(this.fonts.boldItalic)
        .fontSize(companyFontSize)
        .fillColor(defaultColor);

      const fitsOnOneLine = doc.widthOfString(fullLine) <= this.contentWidth;

      if (!fitsOnOneLine && dateRange) {
        const headerWithPipe = `${headerPart} |`;
        const headerWithPipeFits =
          doc.widthOfString(headerWithPipe) <= this.contentWidth;

        if (headerWithPipeFits) {
          doc.text(headerWithPipe, this.marginX, lineY, {
            width: this.contentWidth,
            align: 'left',
            lineGap: 3,
          });
          doc.text(dateRange, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
            lineGap: 3,
          });
        } else {
          doc.text(headerPart, this.marginX, lineY, {
            width: this.contentWidth,
            align: 'left',
            lineGap: 3,
          });
          doc.text(`| ${dateRange}`, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
            lineGap: 3,
          });
        }
      } else {
        doc.text(fullLine, this.marginX, lineY, {
          width: this.contentWidth,
          align: 'left',
          lineGap: 3,
        });
      }

      doc.moveDown(0.1);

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

      doc.moveDown(0.7);
    }
    doc.moveDown(0.7);
  }

  protected _addEducation(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'EDUCATION');
    const educationList = this.data.education || [];
    const institutionFontSize = 11.5;
    const detailFontSize = 11.5;
    const lineGap = 3;

    for (const edu of educationList) {
      const institution = (edu.institution || '').trim();
      const degree = (edu.degree || '').trim();
      const graduationDate = formatResumeGraduationDate(edu.date_range || '');
      const degreeLine = graduationDate
        ? `${degree} – ${graduationDate}`
        : degree;

      const minSpaceNeeded = (institutionFontSize + detailFontSize) * 2.4;
      const spaceAvailable = this.pageHeight - this.marginB - doc.y;

      if (spaceAvailable < minSpaceNeeded) {
        doc.addPage();
      }

      if (institution) {
        doc
          .font(this.fonts.boldItalic)
          .fontSize(institutionFontSize)
          .fillColor(defaultColor)
          .text(institution, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
            lineGap,
          });
      }

      if (degreeLine) {
        doc
          .font(this.fonts.regular)
          .fontSize(detailFontSize)
          .fillColor(defaultColor)
          .text(degreeLine, this.marginX, doc.y, {
            width: this.contentWidth,
            align: 'left',
            lineGap,
          });
      }

      doc.moveDown(1);
    }
  }

  protected _addCertifications(doc: PDFKit.PDFDocument) {
    const certifications = this.data.certifications || [];
    if (certifications.length === 0) {
      return;
    }

    const items = certifications
      .map((cert) => getCertificationText(cert))
      .filter(Boolean);

    if (items.length === 0) {
      return;
    }

    this._ensureSpaceForSubtitleSection(doc, items);
    this._addSectionHeader(doc, 'CERTIFICATIONS');
    this._addBulletItems(doc, items, {
      contentColor: defaultColor,
      lineGap: 3,
    });
    doc.moveDown(1);
  }
}
