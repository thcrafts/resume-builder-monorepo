import {
  createPdfDocument,
  currentFontName,
  currentFontSize,
} from './pdf-doc-internals';
import * as PDFKit from 'pdfkit';
import { existsSync } from 'fs';
import { join } from 'path';
import {
  ResumeData,
  DEFAULT_RESUME_PDF_SETTINGS,
  filterSkillsForPdf,
  getCertificationText,
  type ResumePdfSettings,
} from '.';
import { normalizeResumeData } from './base-pdf-template';

const defaultColor = '#000000';

const MONTH_ABBREVIATIONS = [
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
] as const;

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

export class ResumePDFTemplate6 {
  private data: ResumeData;
  private pageWidth = 612; // Letter width in points (8.5 * 72)
  private pageHeight = 792; // Letter height in points (11 * 72)
  private marginX = 0.75 * 72; // 0.4 inch in points (horizontal)
  private marginT = 0.75 * 72; // 0.8 inch in points (vertical top)
  private marginB = 0.75 * 72; // 0.4 inch in points (vertical bottom)
  private contentWidth: number;
  private fontName = 'Arial';
  private fontBold = 'Arial-Bold';
  private fontItalic = 'Arial-Italic';
  private fontBoldItalic = 'Arial-BoldItalic';
  private fontPath: string | null = null;
  private fontBoldPath: string | null = null;
  private fontItalicPath: string | null = null;
  private fontBoldItalicPath: string | null = null;
  private pdfSettings: ResumePdfSettings;

  constructor(
    data: ResumeData,
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
  ) {
    this.data = normalizeResumeData(data);
    this.pdfSettings = pdfSettings;
    this.contentWidth = this.pageWidth - 2 * this.marginX;
    this._findFonts();
  }

  private _normalizeData(data: ResumeData): ResumeData {
    return {
      name: data.name || '',
      title: data.title || '',
      contact: data.contact || {},
      summary: data.summary || '',
      skills: data.skills,
      experience: data.experience || [],
      education: data.education || [],
      certifications: Array.isArray(data.certifications)
        ? data.certifications
        : [],
    };
  }

  private _formatDatePart(part: string): string {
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
      const monthName = MONTH_ABBREVIATIONS[month - 1];
      if (monthName) {
        return `${monthName} ${year}`;
      }
    }

    const slashFullDateMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashFullDateMatch) {
      const month = Number.parseInt(slashFullDateMatch[1], 10);
      const year = slashFullDateMatch[3];
      const monthName = MONTH_ABBREVIATIONS[month - 1];
      if (monthName) {
        return `${monthName} ${year}`;
      }
    }

    const monthYearMatch = text.match(/^([A-Za-z.]+)\s+(\d{4})$/);
    if (monthYearMatch) {
      const monthName =
        MONTH_NAME_TO_ABBREV[
          monthYearMatch[1].replace(/\./g, '').toLowerCase()
        ];
      if (monthName) {
        return `${monthName} ${monthYearMatch[2]}`;
      }
    }

    return text;
  }

  private _formatDateRange(dateRange: string): string {
    const trimmed = dateRange.trim();
    if (!trimmed) {
      return '';
    }

    const rangeMatch = trimmed.match(/^(.+?)\s*(?:-|–|—|\sto\s)\s*(.+)$/i);
    if (!rangeMatch) {
      return this._formatDatePart(trimmed);
    }

    const start = this._formatDatePart(rangeMatch[1]);
    const end = this._formatDatePart(rangeMatch[2]);

    if (start && end) {
      return `${start} – ${end}`;
    }

    return start || end || trimmed;
  }

  private _formatGraduationDate(dateRange: string): string {
    const trimmed = dateRange.trim();
    if (!trimmed) {
      return '';
    }

    const rangeMatch = trimmed.match(/^(.+?)\s*(?:-|–|—|\sto\s)\s*(.+)$/i);
    if (rangeMatch) {
      return this._formatDatePart(rangeMatch[2]);
    }

    return this._formatDatePart(trimmed);
  }

  private _findFonts() {
    // const fontsDir = join(process.cwd(), 'assets', 'fonts', 'cambria');
    const fontsDir = join(process.cwd(), 'assets', 'fonts', 'arial');

    const regularVariants = ['ARIAL.ttf'];
    const boldVariants = ['ARIALBD.ttf'];
    const italicVariants = ['ARIALI.ttf'];
    const boldItalicVariants = ['ARIALBI.ttf'];

    if (existsSync(fontsDir)) {
      for (const variant of regularVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontPath = fontPath;
          this.fontName = 'Arial';
          break;
        }
      }

      for (const variant of boldVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontBoldPath = fontPath;
          this.fontBold = 'Arial-Bold';
          break;
        }
      }

      for (const variant of italicVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontItalicPath = fontPath;
          this.fontItalic = 'Arial-Italic';
          break;
        }
      }

      for (const variant of boldItalicVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontBoldItalicPath = fontPath;
          this.fontBoldItalic = 'Arial-BoldItalic';
          break;
        }
      }

      if (this.fontBoldPath === null && this.fontPath) {
        this.fontBoldPath = this.fontPath;
      }
      if (this.fontItalicPath === null && this.fontPath) {
        this.fontItalicPath = this.fontPath;
      }
      if (this.fontBoldItalicPath === null && this.fontBoldPath) {
        this.fontBoldItalicPath = this.fontBoldPath;
      }
    }
  }

  private _registerFonts(doc: PDFKit.PDFDocument) {
    if (this.fontPath && existsSync(this.fontPath)) {
      try {
        doc.registerFont(this.fontName, this.fontPath);
        if (this.fontBoldPath) {
          doc.registerFont(this.fontBold, this.fontBoldPath);
        }
        if (this.fontItalicPath) {
          doc.registerFont(this.fontItalic, this.fontItalicPath);
        }
        if (this.fontBoldItalicPath) {
          doc.registerFont(this.fontBoldItalic, this.fontBoldItalicPath);
        }
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        console.log(`Warning: Could not register fonts: ${errorMessage}`);
        this.fontName = 'Arial';
        this.fontBold = 'Arial-Bold';
        this.fontItalic = 'Arial-Italic';
        this.fontBoldItalic = 'Arial-BoldItalic';
      }
    }
  }

  private _addName(doc: PDFKit.PDFDocument) {
    const name = this.data.name || '';

    doc
      .font(this.fontBold)
      .fontSize(22)
      // .fillColor('#2C3E50')
      .fillColor(defaultColor)
      .text(name, this.marginX, this.marginT, {
        width: this.contentWidth,
        align: 'left',
      });

    doc.moveDown(0.3);
  }

  private _addTitle(doc: PDFKit.PDFDocument) {
    const title = this.data.title || '';

    if (title) {
      // doc.font(this.fontName).fontSize(16).fillColor('#4A4A4A').text(title, {
      doc.font(this.fontName).fontSize(16).fillColor(defaultColor).text(title, {
        width: this.contentWidth,
        align: 'left',
      });
    }

    doc.moveDown(0.5);
  }

  private _addContact(doc: PDFKit.PDFDocument) {
    const contact = this.data.contact || {};
    const address = contact.address || '';
    const email = contact.email || '';
    const phone = contact.phone || '';
    const linkedin = contact.linkedin || '';

    // doc.fontSize(12).fillColor('#4A4A4A');
    doc.fontSize(11).fillColor(defaultColor);

    const startY = doc.y;
    // doc.font(this.fontName).fillColor('#4A4A4A');
    doc.font(this.fontName).fillColor(defaultColor);
    const addressAndPhone = `${address} | ${phone} | `;
    doc.text(addressAndPhone, this.marginX, startY);

    // Draw email with link
    doc
      // .fillColor('#0066CC')
      .fillColor(defaultColor)
      .text(email, this.marginX + doc.widthOfString(addressAndPhone), startY, {
        link: `mailto:${email}`,
        underline: false,
      });

    // doc.fillColor('#4A4A4A');
    doc.fillColor(defaultColor);
    // doc.text(` | ${linkedin}`, this.marginX + doc.widthOfString(addressAndPhone) + doc.widthOfString(email), startY);

    doc.moveDown(1);
  }

  private _addSectionHeader(doc: PDFKit.PDFDocument, title: string) {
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
      .font(this.fontBold)
      .fontSize(fontSize)
      // .fillColor('#2C3E50')
      .fillColor(defaultColor)
      .text(
        titleText,
        // this.marginX + paddingVertical,
        this.marginX,
        startY + paddingVertical,
        {
          width: this.contentWidth,
          align: 'left',
        },
      );
    const lineY = doc.y + 3;
    doc
      .moveTo(this.marginX, lineY)
      .lineTo(this.marginX + this.contentWidth, lineY)
      // .strokeColor('#2C3E50')
      .strokeColor('defaultColor')
      .lineWidth(0.5)
      .stroke();

    doc.moveDown(0.5);
  }

  private _estimateTextHeight(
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

  private _addSummary(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'PROFESSIONAL SUMMARY');
    const summary = (this.data.summary || '').replace(/\n/g, ' ');

    // doc.font(this.fontName).fontSize(11).fillColor('#333333').text(summary, {
    doc.font(this.fontName).fontSize(11).fillColor(defaultColor).text(summary, {
      width: this.contentWidth,
      align: 'left',
      paragraphGap: 3,
      lineGap: 3,
    });

    doc.moveDown(1);
  }

  private _addSkills(doc: PDFKit.PDFDocument) {
    const skills = filterSkillsForPdf(
      this.data.skills || [],
      this.pdfSettings.skillCategories,
      this.pdfSettings.skillsPerCategoryCount,
    );
    if (skills.length === 0) {
      return;
    }

    this._addSectionHeader(doc, 'CORE TECHNOLOGIES');

    // doc.font(this.fontName).fontSize(11).fillColor('#333333');
    doc.font(this.fontName).fontSize(11).fillColor(defaultColor);

    for (const skill of skills) {
      const itemsText = skill.items.join(', ');
      const categoryText = `${skill.category}: `;
      const fullText = categoryText + itemsText;

      // Estimate height needed for this skill line
      const fontSize = 11;
      const estimatedHeight = this._estimateTextHeight(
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

      doc.font(this.fontBold).text(categoryText, this.marginX, doc.y, {
        width: this.contentWidth,
        align: 'left',
        continued: true,
        lineGap: 3,
      });
      doc.font(this.fontName).text(itemsText);
      doc.moveDown(0.3);
    }

    doc.moveDown(1);
  }

  private _ensureSpaceForSubtitleSection(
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
    doc.font(this.fontName).fontSize(contentFontSize);
    for (const item of items) {
      const itemText = String(item).replace(/\n/g, ' ');
      const bulletText = `• ${itemText}`;
      totalContentHeight +=
        this._estimateTextHeight(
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

  private _addSubTitle(doc: PDFKit.PDFDocument, subtitle: string) {
    doc
      .font(this.fontBold)
      .fontSize(11)
      .fillColor(defaultColor)
      .text(subtitle, this.marginX, doc.y, {
        width: this.contentWidth,
        align: 'left',
      });
    doc.moveDown(0.3);
  }

  private _addBulletItems(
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

    doc.font(this.fontName).fontSize(contentFontSize).fillColor(contentColor);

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

  private _addCompanySkills(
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
    // doc.font(this.fontBoldItalic).fontSize(11).fillColor('#2C3E50');
    doc.font(this.fontBoldItalic).fontSize(11).fillColor(defaultColor);
    doc.text('Skills: ', bulletX, doc.y, {
      width: this.contentWidth,
      align: 'left',
      continued: true,
    });
    // doc.font(this.fontItalic).fillColor('#333333').text(skillsText);
    doc.font(this.fontItalic).fillColor(defaultColor).text(skillsText);
    doc.moveDown(0.3);
  }

  private _addExperience(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'PROFESSIONAL EXPERIENCE');
    const experiences = this.data.experience || [];

    for (const exp of experiences) {
      // Calculate space needed for this experience entry
      // const titleFontSize = 12;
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
      const dateRange = this._formatDateRange(exp.date_range || '');
      // const location = exp.location || '';
      const location = exp.job_type || '';
      const companyText = company.trim();
      const dateLocation = location
        ? `${dateRange} | ${location}`.trim()
        : dateRange.trim();

      const col1Width = this.contentWidth * 0.5;
      const col2Width = this.contentWidth * 0.5;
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

      // Render company text on the left
      const expTitle = (exp.title || '').trim();
      const headerPart = `${companyText} — ${expTitle}`;
      const fullLine = dateRange ? `${headerPart} | ${dateRange}` : headerPart;

      doc
        .font(this.fontBoldItalic)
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

  private _addEducation(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'EDUCATION');
    const educationList = this.data.education || [];
    const institutionFontSize = 11.5;
    const detailFontSize = 11.5;
    const lineGap = 3;

    for (const edu of educationList) {
      const institution = (edu.institution || '').trim();
      const degree = (edu.degree || '').trim();
      const graduationDate = this._formatGraduationDate(edu.date_range || '');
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
          .font(this.fontBoldItalic)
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
          .font(this.fontName)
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

  private _addCertifications(doc: PDFKit.PDFDocument) {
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

  generate(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = createPdfDocument({
          size: 'LETTER',
          margins: {
            top: this.marginT,
            bottom: this.marginB,
            left: this.marginX,
            right: this.marginX,
          },
        });

        this._registerFonts(doc);

        const buffers: Buffer[] = [];

        doc.on('data', buffers.push.bind(buffers));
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
}
