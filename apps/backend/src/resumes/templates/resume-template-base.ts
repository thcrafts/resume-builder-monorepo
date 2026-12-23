import { Logger } from '@nestjs/common';
import {
  DEFAULT_RESUME_PDF_SETTINGS,
  filterSkillsForPdf,
  getCertificationText,
  ResumeData,
  type ResumePdfSettings,
} from '.';
import { normalizeResumeData } from './base-pdf-template';
import {
  createPdfDocument,
  estimateTextHeight,
  resumePdfInfo,
} from './pdf-doc-internals';
import { findPdfFonts, registerPdfFonts } from './pdf-fonts';

const defaultColor = '#000000';

/**
 * What the resume templates share: page geometry, fonts, the document
 * lifecycle (generate) and the sections most templates draw the same way.
 * A template overrides only what it draws differently; the golden layout
 * test (templates-layout.spec.ts) pins every template's output.
 */
export abstract class ResumeTemplateBase {
  protected data: ResumeData;
  protected pdfSettings: ResumePdfSettings;
  protected readonly fonts: ReturnType<typeof findPdfFonts>;
  protected readonly logger = new Logger(this.constructor.name);
  protected pageWidth = 612; // Letter width in points (8.5 * 72)
  protected pageHeight = 792; // Letter height in points (11 * 72)
  protected marginX = 0.75 * 72;
  protected marginT = 0.75 * 72;
  protected marginB = 0.75 * 72;

  constructor(
    data: ResumeData,
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
    fontFamily: Parameters<typeof findPdfFonts>[0],
  ) {
    this.data = normalizeResumeData(data);
    this.pdfSettings = pdfSettings;
    this.fonts = findPdfFonts(fontFamily);
  }

  /** Read when drawing, so a template's own margins apply. */
  protected get contentWidth(): number {
    return this.pageWidth - 2 * this.marginX;
  }

  protected abstract _addName(doc: PDFKit.PDFDocument): void;
  protected abstract _addTitle(doc: PDFKit.PDFDocument): void;
  protected abstract _addContact(doc: PDFKit.PDFDocument): void;
  protected abstract _addExperience(doc: PDFKit.PDFDocument): void;
  protected abstract _addEducation(doc: PDFKit.PDFDocument): void;

  generate(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = createPdfDocument({
          ...resumePdfInfo(this.data),
          size: 'LETTER',
          margins: {
            top: this.marginT,
            bottom: this.marginB,
            left: this.marginX,
            right: this.marginX,
          },
        });

        registerPdfFonts(doc, this.fonts, this.logger);

        const buffers: Buffer[] = [];

        doc.on('data', (chunk: Buffer) => buffers.push(chunk));
        doc.on('end', () => {
          const pdfBuffer = Buffer.concat(buffers);
          resolve(pdfBuffer);
        });
        doc.on('error', reject);
        this._addName(doc);
        if (this.pdfSettings.showTitle) {
          this._addTitle(doc);
        }
        this._addContact(doc);
        this._addSummary(doc);
        this._addSkills(doc);
        this._addExperience(doc);
        this._addEducation(doc);
        this._addCertifications(doc);

        doc.end();
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  protected _addSectionHeader(doc: PDFKit.PDFDocument, title: string) {
    // Check if there's enough space for the section header
    // Section header needs: title line with background + spacing
    const headerFontSize = 14;
    const headerHeight = headerFontSize * 1.5; // Title line with padding
    const paddingVertical = headerFontSize * 0.15; // Vertical padding for background
    const spacingAfter = headerFontSize * 0.5; // moveDown(0.5)

    // Estimate minimum space needed for content that follows company line
    // This should be enough for at least a section title (like "Key Qualifications & Responsibilities")
    const contentFontSize = 11;
    const sectionTitleHeight = contentFontSize * 1.2; // Section title line
    const sectionTitleSpacing = contentFontSize * 0.3; // moveDown(0.3)
    const minContentLineHeight = contentFontSize * 1.2; // At least one bullet point line
    const minContentSpace =
      sectionTitleHeight +
      sectionTitleSpacing +
      minContentLineHeight +
      contentFontSize * 0.3; // Section title + spacing + one line + spacing

    const totalSpaceNeeded = headerHeight + spacingAfter + minContentSpace;

    const currentY = doc.y;
    const spaceAvailable = this.pageHeight - this.marginB - currentY;

    if (spaceAvailable < totalSpaceNeeded) {
      // Not enough space, add a new page
      doc.addPage();
    }

    const startY = doc.y;
    const fontSize = headerFontSize;
    const titleText = title.toUpperCase();

    // Reset opacity for text
    doc.opacity(1);

    // Draw text aligned to the left on top of background
    doc
      .font(this.fonts.bold)
      .fontSize(fontSize)
      .fillColor(defaultColor)
      .text(titleText, this.marginX, startY + paddingVertical, {
        width: this.contentWidth,
        align: 'left',
      });
    const lineY = doc.y + 3;
    doc
      .moveTo(this.marginX, lineY)
      .lineTo(this.marginX + this.contentWidth, lineY)
      .strokeColor('defaultColor')
      .lineWidth(0.5)
      .stroke();

    doc.moveDown(0.5);
  }

  protected _ensureSpaceForSubtitleSection(
    doc: PDFKit.PDFDocument,
    items: string[],
    options: {
      heightEstimateWidth?: number;
    } = {},
  ) {
    if (items.length === 0) {
      return;
    }

    const titleFontSize = 11;
    const contentFontSize = 11;
    const titleHeight = titleFontSize * 1.2;
    const titleSpacing = titleFontSize * 0.3;
    const contentSpacing = contentFontSize * 0.3;
    const paragraphGap = 2;
    const heightEstimateWidth =
      options.heightEstimateWidth ?? this.contentWidth;

    let totalContentHeight = 0;
    doc.font(this.fonts.regular).fontSize(contentFontSize);
    for (const item of items) {
      const itemText = String(item).replace(/\n/g, ' ');
      const bulletText = `• ${itemText}`;
      totalContentHeight +=
        estimateTextHeight(
          doc,
          bulletText,
          heightEstimateWidth,
          contentFontSize,
        ) + paragraphGap;
    }

    const titleBlockHeight = this.pdfSettings.showSubTitle
      ? titleHeight + titleSpacing
      : 0;
    const totalSpaceNeeded =
      titleBlockHeight + totalContentHeight + contentSpacing;

    const currentY = doc.y;
    const spaceAvailable = this.pageHeight - this.marginB - currentY;
    const minSpaceRequired = this.pdfSettings.showSubTitle
      ? titleHeight + titleSpacing + contentFontSize * 1.2
      : contentFontSize * 1.2;

    if (spaceAvailable < minSpaceRequired) {
      doc.addPage();
    } else if (spaceAvailable < totalSpaceNeeded) {
      if (spaceAvailable < minSpaceRequired * 2) {
        doc.addPage();
      }
    }
  }

  protected _addSubTitle(doc: PDFKit.PDFDocument, subtitle: string) {
    doc
      .font(this.fonts.bold)
      .fontSize(11)
      .fillColor(defaultColor)
      .text(subtitle, this.marginX, doc.y, {
        width: this.contentWidth,
        align: 'left',
      });
    doc.moveDown(0.3);
  }

  protected _addSummary(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'PROFESSIONAL SUMMARY');
    const summary = (this.data.summary || '').replace(/\n/g, ' ');

    doc
      .font(this.fonts.regular)
      .fontSize(11)
      .fillColor(defaultColor)
      .text(summary, {
        width: this.contentWidth,
        align: 'left',
        paragraphGap: 3,
        lineGap: 3,
      });

    doc.moveDown(1);
  }

  protected _addSkills(doc: PDFKit.PDFDocument) {
    const skills = filterSkillsForPdf(
      this.data.skills || [],
      this.pdfSettings.skillCategories,
      this.pdfSettings.skillsPerCategoryCount,
    );
    if (skills.length === 0) {
      return;
    }

    this._addSectionHeader(doc, 'TECHNICAL SKILLS');

    doc.font(this.fonts.regular).fontSize(11).fillColor(defaultColor);

    for (const skill of skills) {
      const itemsText = skill.items.join(', ');
      const categoryText = `${skill.category}: `;
      const fullText = categoryText + itemsText;

      // Estimate height needed for this skill line
      const fontSize = 11;
      const estimatedHeight = estimateTextHeight(
        doc,
        fullText,
        this.contentWidth,
        fontSize,
      );
      const spacingAfter = fontSize * 0.3; // moveDown(0.3)
      const minSpaceNeeded = estimatedHeight + spacingAfter;

      const currentY = doc.y;
      const spaceAvailable = this.pageHeight - this.marginB - currentY;

      // Check if we need a page break before rendering the category
      if (spaceAvailable < minSpaceNeeded) {
        doc.addPage();
      }

      doc.font(this.fonts.bold).text(categoryText, this.marginX, doc.y, {
        width: this.contentWidth,
        align: 'left',
        continued: true,
        lineGap: 3,
      });
      doc.font(this.fonts.regular).text(itemsText);
      doc.moveDown(0.3);
    }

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
    const bulletX = options.bulletX ?? this.marginX + 18;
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
    const bulletX = this.marginX;
    doc.font(this.fonts.boldItalic).fontSize(11).fillColor(defaultColor);
    doc.text('Skills: ', bulletX, doc.y, {
      width: this.contentWidth,
      align: 'left',
      continued: true,
    });
    doc.font(this.fonts.italic).fillColor(defaultColor).text(skillsText);
    doc.moveDown(0.3);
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
      bulletX: this.marginX,
      contentColor: defaultColor,
      lineGap: 3,
    });
    doc.moveDown(1);
  }
}
