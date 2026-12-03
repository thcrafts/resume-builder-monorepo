import {
  createPdfDocument,
  resumePdfInfo,
  currentFontName,
  currentFontSize,
} from './pdf-doc-internals';
import * as PDFKit from 'pdfkit';
import sharp from 'sharp';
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

export class ResumePDFTemplate2 {
  private data: ResumeData;
  private pageWidth = 612; // Letter width in points (8.5 * 72)
  private pageHeight = 792; // Letter height in points (11 * 72)
  private marginX = 0.4 * 72; // 0.4 inch in points (horizontal)
  private marginT = 0.8 * 72; // 0.4 inch in points (vertical top)
  private marginB = 0.4 * 72; // 0.4 inch in points (vertical bottom)
  private contentWidth: number;
  private fontName = 'Times-Roman';
  private fontBold = 'Times-Bold';
  private fontItalic = 'Times-Italic';
  private fontBoldItalic = 'Times-BoldItalic';
  private fontPath: string | null = null;
  private fontBoldPath: string | null = null;
  private fontItalicPath: string | null = null;
  private fontBoldItalicPath: string | null = null;
  private headerImagePath: string | null = null;
  private headerImageAspectRatio: number | null = null;
  private pdfSettings: ResumePdfSettings;

  constructor(
    data: ResumeData,
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
    headerImagePath?: string,
  ) {
    this.data = normalizeResumeData(data);
    this.pdfSettings = pdfSettings;
    this.contentWidth = this.pageWidth - 2 * this.marginX;
    this._findFonts();

    // Set header image path
    if (headerImagePath && existsSync(headerImagePath)) {
      this.headerImagePath = headerImagePath;
    } else {
      // Try default logo path in backend root
      const defaultLogoPath = join(process.cwd(), 'assets', 'template_2.png');
      if (existsSync(defaultLogoPath)) {
        this.headerImagePath = defaultLogoPath;
      }
    }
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

  private _findFonts() {
    const fontsDir = join(process.cwd(), 'assets', 'fonts', 'cambria');
    const regularVariants = [
      // 'Cambria.eot',
      'Cambria.ttf',
      // 'Cambria.woff',
      // 'Cambria.woff2',
    ];
    const boldVariants = [
      // 'Cambria-Bold.eot',
      'Cambria-Bold.ttf',
      // 'Cambria-Bold.woff',
      // 'Cambria-Bold.woff2',
    ];
    const italicVariants = [
      // 'Cambria-Italic.eot',
      'Cambria-Italic.ttf',
      // 'Cambria-Italic.woff',
      // 'Cambria-Italic.woff2',
    ];
    const boldItalicVariants = [
      // 'Cambria-BoldItalic.eot',
      'Cambria-BoldItalic.ttf',
      // 'Cambria-BoldItalic.woff',
      // 'Cambria-BoldItalic.woff2',
    ];

    if (existsSync(fontsDir)) {
      for (const variant of regularVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontPath = fontPath;
          this.fontName = 'Cambria';
          break;
        }
      }

      for (const variant of boldVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontBoldPath = fontPath;
          this.fontBold = 'Cambria-Bold';
          break;
        }
      }

      for (const variant of italicVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontItalicPath = fontPath;
          this.fontItalic = 'Cambria-Italic';
          break;
        }
      }

      for (const variant of boldItalicVariants) {
        const fontPath = join(fontsDir, variant);
        if (existsSync(fontPath) && !fontPath.toLowerCase().endsWith('.ttc')) {
          this.fontBoldItalicPath = fontPath;
          this.fontBoldItalic = 'Cambria-BoldItalic';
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
        return;
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        console.log(`Warning: Could not register fonts: ${errorMessage}`);
      }
    }
    // Font files missing or unreadable: use PDF built-in fonts so the
    // resume still renders with real, extractable text.
    this.fontName = 'Times-Roman';
    this.fontBold = 'Times-Bold';
    this.fontItalic = 'Times-Italic';
    this.fontBoldItalic = 'Times-BoldItalic';
  }

  private _addName(doc: PDFKit.PDFDocument) {
    const name = this.data.name || '';

    doc
      .font(this.fontBold)
      .fontSize(24)
      .fillColor('#2C3E50')
      .text(name, this.marginX, this.marginT, {
        width: this.contentWidth,
        align: 'left',
      });

    doc.moveDown(0.5);
  }

  private _addTitle(doc: PDFKit.PDFDocument) {
    const title = this.data.title || '';

    if (title) {
      doc.font(this.fontName).fontSize(16).fillColor('#4A4A4A').text(title, {
        width: this.contentWidth,
        align: 'left',
      });
    }

    doc.moveDown(1);
  }

  private _addContact(doc: PDFKit.PDFDocument) {
    const contact = this.data.contact || {};
    const address = contact.address || '';
    const email = contact.email || '';
    const phone = contact.phone || '';
    const linkedin = contact.linkedin || '';

    doc.fontSize(12).fillColor('#4A4A4A');

    if (address) {
      doc.font(this.fontBold).text('Address: ', {
        width: this.contentWidth,
        align: 'left',
        continued: true,
      });
      doc.font(this.fontName).text(address);
      doc.moveDown(0.3);
    }

    if (phone && phone != '000-000-0000') {
      doc.font(this.fontBold).text('Phone: ', {
        width: this.contentWidth,
        align: 'left',
        continued: true,
      });
      doc.font(this.fontName).text(phone);
      doc.moveDown(0.3);
    }

    if (email) {
      doc.font(this.fontBold).text('Email: ', {
        width: this.contentWidth,
        align: 'left',
        continued: true,
      });
      doc
        .font(this.fontName)
        .fillColor('#0066CC')
        .text(email, {
          link: `mailto:${email}`,
          underline: true,
        });
      doc.fillColor('#4A4A4A');
      doc.moveDown(0.3);
    }

    if (linkedin && linkedin != 'https://www.linkedin.com/in/0000') {
      doc.font(this.fontBold).text('LinkedIn: ', {
        width: this.contentWidth,
        align: 'left',
        continued: true,
      });
      doc.font(this.fontName).fillColor('#0066CC').text(linkedin, {
        link: linkedin,
        underline: true,
      });
    }

    doc.moveDown(1);
  }

  private _addSectionHeader(doc: PDFKit.PDFDocument, title: string) {
    // Check if there's enough space for the section header
    // Section header needs: title line + underline + spacing
    const headerFontSize = 12;
    const headerHeight = headerFontSize * 1.2; // Title line
    const underlineHeight = 3; // Space for underline
    const spacingAfter = headerFontSize * 0.5; // moveDown(0.5)
    const minContentSpace = headerFontSize * 2.5; // At least 2 lines of content
    const totalSpaceNeeded =
      headerHeight + underlineHeight + spacingAfter + minContentSpace;

    const currentY = doc.y;
    const spaceAvailable = this.pageHeight - this.marginB - currentY;

    if (spaceAvailable < totalSpaceNeeded) {
      // Not enough space, add a new page
      doc.addPage();
    }

    const startY = doc.y;
    doc
      .font(this.fontBold)
      .fontSize(headerFontSize)
      .fillColor('#2C3E50')
      .text(title.toUpperCase(), this.marginX, startY, {
        width: this.contentWidth,
        align: 'left',
      });

    const lineY = doc.y + 3;
    doc
      .moveTo(this.marginX, lineY)
      .lineTo(this.marginX + this.contentWidth, lineY)
      .strokeColor('#2C3E50')
      .lineWidth(2)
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
    this._addSectionHeader(doc, 'SUMMARY');
    const summary = (this.data.summary || '').replace(/\n/g, ' ');

    doc.font(this.fontName).fontSize(11).fillColor('#333333').text(summary, {
      width: this.contentWidth,
      align: 'left',
      paragraphGap: 3,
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

    this._addSectionHeader(doc, 'SKILLS');

    doc.font(this.fontName).fontSize(11).fillColor('#333333');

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
      });
      doc.font(this.fontName).text(itemsText);
      doc.moveDown(0.3);
    }

    doc.moveDown(1);
  }

  private _addSubTitle(
    doc: PDFKit.PDFDocument,
    subtitle: string,
    items: string[],
    options: {
      bulletX?: number;
      textWidth?: number;
      heightEstimateWidth?: number;
      extraHeightEstimateItems?: string[];
      leadingItems?: string[];
      contentColor?: string;
      lineGap?: number;
      renderItems?: (
        doc: PDFKit.PDFDocument,
        renderBullet: (item: string) => void,
      ) => void;
    } = {},
  ) {
    const leadingItems = options.leadingItems || [];
    if (items.length === 0 && leadingItems.length === 0) {
      return;
    }

    const titleFontSize = 11;
    const contentFontSize = 11;
    const titleHeight = titleFontSize * 1.2;
    const titleSpacing = titleFontSize * 0.3;
    const contentSpacing = contentFontSize * 0.3;
    const paragraphGap = 2;
    const bulletX = options.bulletX ?? this.marginX + 18;
    const textWidth = options.textWidth ?? this.contentWidth - 18;
    const heightEstimateWidth = options.heightEstimateWidth ?? textWidth;
    const contentColor = options.contentColor ?? '#333333';

    let totalContentHeight = 0;
    doc.font(this.fontName).fontSize(contentFontSize);

    const estimateItem = (item: string) => {
      const itemText = String(item).replace(/\n/g, ' ');
      const bulletText = `• ${itemText}`;
      return (
        this._estimateTextHeight(
          doc,
          bulletText,
          heightEstimateWidth,
          contentFontSize,
        ) + paragraphGap
      );
    };

    for (const item of options.extraHeightEstimateItems || []) {
      totalContentHeight += estimateItem(item);
    }
    for (const item of [...leadingItems, ...items]) {
      totalContentHeight += estimateItem(item);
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

    if (this.pdfSettings.showSubTitle) {
      doc
        .font(this.fontBold)
        .fontSize(titleFontSize)
        .fillColor('#2C3E50')
        .text(subtitle, this.marginX + 18, doc.y, {
          width: this.contentWidth,
          align: 'left',
        });
      doc.moveDown(0.3);
    }

    doc.font(this.fontName).fontSize(contentFontSize).fillColor(contentColor);

    const renderBullet = (item: string) => {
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
    };

    if (options.renderItems) {
      options.renderItems(doc, renderBullet);
    } else {
      for (const item of leadingItems) {
        renderBullet(item);
      }
      for (const item of items) {
        renderBullet(item);
      }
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
    doc.font(this.fontBoldItalic).fontSize(11).fillColor('#2C3E50');
    doc.text('Skills: ', bulletX, doc.y, {
      width: this.contentWidth - 18,
      align: 'left',
      continued: true,
    });
    doc.font(this.fontItalic).fillColor('#333333').text(skillsText);
    doc.moveDown(0.3);
  }

  private _addExperience(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'EXPERIENCE');
    const experiences = this.data.experience || [];

    for (const exp of experiences) {
      // Calculate space needed for this experience entry
      const titleFontSize = 12;
      const companyFontSize = 11;
      const titleHeight = titleFontSize * 1.2;
      const companyHeight = companyFontSize * 1.2;
      const spacingAfterCompany = companyFontSize * 0.5; // moveDown(0.5)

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

      // Minimum space needed: title + company + spacing + at least some content
      // We need to ensure company line doesn't end at the page edge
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
        .font(this.fontBold)
        .fontSize(titleFontSize)
        .fillColor('#2C3E50')
        .text(exp.title || '', this.marginX, doc.y, {
          width: this.contentWidth,
          align: 'left',
        });

      const company = exp.company || '';
      const dateRange = exp.date_range || '';
      const location = exp.location || '';
      const companyText = company.trim();
      const dateLocation = location
        ? `${dateRange} | ${location}`.trim()
        : dateRange.trim();

      const col1Width = this.contentWidth * 0.5;
      const col2Width = this.contentWidth * 0.5;
      // Get current Y position after title
      let lineY = doc.y;
      const lineHeight = doc.currentLineHeight(true) || 13;

      // Check if we need a page break - ensure company and date stay together with content
      // Calculate if there's enough space on current page for company line + following content
      // We need to ensure the company line doesn't end at the page edge
      const spaceNeededForCompany =
        companyHeight + spacingAfterCompany + minContentSpace;
      const spaceAvailableForCompany = this.pageHeight - this.marginB - lineY;

      if (spaceAvailableForCompany < spaceNeededForCompany) {
        // Not enough space - add a new page
        doc.addPage();
        lineY = this.marginT; // Start at top margin of new page
      }

      // Render company text on the left

      doc
        .font(this.fontName)
        .fontSize(11)
        .fillColor('#555555')
        .text(companyText, this.marginX, lineY, {
          width: col1Width,
          align: 'left',
        });

      // Either column may wrap: continue below the taller one.
      const leftBottom = doc.y;
      doc.text(dateLocation, this.marginX + col1Width, lineY, {
        width: col2Width,
        align: 'right',
      });

      doc.y = Math.max(lineY + lineHeight, leftBottom, doc.y);
      doc.moveDown(0.5);

      const responsibilities = exp.responsibilities || [];
      if (responsibilities.length > 0) {
        this._addSubTitle(
          doc,
          'Key Qualifications & Responsibilities',
          responsibilities,
        );
      }

      const achievements = exp.achievements || [];
      if (achievements.length > 0) {
        this._addSubTitle(doc, 'Key Achievements', achievements);
      }

      if (this.pdfSettings.showCompanySkills) {
        this._addCompanySkills(doc, exp.skills);
      }

      doc.moveDown(0.3);
    }
    doc.moveDown(0.7);
  }

  private _addEducation(doc: PDFKit.PDFDocument) {
    this._addSectionHeader(doc, 'EDUCATION');
    const educationList = this.data.education || [];

    for (const edu of educationList) {
      // Calculate space needed for this education entry
      const degreeFontSize = 12;
      const institutionFontSize = 11;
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
        .font(this.fontBold)
        .fontSize(degreeFontSize)
        .fillColor('#2C3E50')
        .text(edu.degree || '', this.marginX, doc.y, {
          width: this.contentWidth,
          align: 'left',
        });

      const institution = edu.institution || '';
      const dateRange = edu.date_range || '';
      const location = edu.location || '';
      const institutionText = institution.trim();
      const dateLocation = location
        ? `${dateRange} | ${location}`.trim()
        : dateRange.trim();

      const col1Width = this.contentWidth * 0.5;
      const col2Width = this.contentWidth * 0.5;
      // Get current Y position
      let lineY = doc.y;
      const lineHeight = doc.currentLineHeight(true) || 13;

      // Check if we need a page break - ensure institution and date stay together
      // Calculate if there's enough space on current page
      const spaceNeededForInstitution =
        institutionHeight + spacingAfterInstitution + minContentSpace;
      const spaceAvailableForInstitution =
        this.pageHeight - this.marginB - lineY;

      if (spaceAvailableForInstitution < spaceNeededForInstitution) {
        // Not enough space - add a new page
        doc.addPage();
        lineY = this.marginT; // Start at top margin of new page
      }

      doc
        .font(this.fontName)
        .fontSize(11)
        .fillColor('#555555')
        .text(institutionText, this.marginX, lineY, {
          width: col1Width,
          align: 'left',
        });

      // Either column may wrap: continue below the taller one.
      const leftBottom = doc.y;
      doc.text(dateLocation, this.marginX + col1Width, lineY, {
        width: col2Width,
        align: 'right',
      });

      doc.y = Math.max(lineY + lineHeight, leftBottom, doc.y);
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

    this._addSectionHeader(doc, 'CERTIFICATIONS');

    const contentFontSize = 11;
    const bulletX = this.marginX;
    const textWidth = this.contentWidth;

    doc.font(this.fontName).fontSize(contentFontSize).fillColor('#333333');

    for (const item of items) {
      const bulletText = `• ${String(item).replace(/\n/g, ' ')}`;
      const estimatedHeight =
        this._estimateTextHeight(doc, bulletText, textWidth, contentFontSize) +
        2;

      if (this.pageHeight - this.marginB - doc.y < estimatedHeight) {
        doc.addPage();
      }

      doc.text(bulletText, bulletX, doc.y, {
        width: textWidth,
        align: 'left',
        paragraphGap: 2,
        lineGap: 3,
      });
    }

    doc.moveDown(1);
  }

  private _drawHeaderImage(doc: PDFKit.PDFDocument) {
    if (
      this.headerImagePath &&
      existsSync(this.headerImagePath) &&
      this.headerImageAspectRatio
    ) {
      try {
        const imageWidth = 5 * 72;
        const imageHeight = imageWidth * this.headerImageAspectRatio;
        const x = this.pageWidth - imageWidth;
        const y = 0;

        doc.save();
        doc.opacity(0.3);
        doc.image(this.headerImagePath, x, y, {
          width: imageWidth,
          height: imageHeight,
          fit: [imageWidth, imageHeight],
        });
        doc.restore();
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        console.log(`Warning: Could not draw header image: ${errorMessage}`);
      }
    }
  }

  /** Read the header image ratio before drawing (sharp is async; PDFKit drawing is not). */
  private async _loadHeaderImageRatio(): Promise<void> {
    if (this.headerImagePath && existsSync(this.headerImagePath)) {
      try {
        const metadata = await sharp(this.headerImagePath).metadata();
        if (metadata.height && metadata.width) {
          this.headerImageAspectRatio = metadata.height / metadata.width;
        }
      } catch (e) {
        const errorMessage = e instanceof Error ? e.message : String(e);
        console.log(
          `Warning: Could not read header image dimensions: ${errorMessage}`,
        );
        this.headerImageAspectRatio = null;
      }
    }
  }

  async generate(): Promise<Buffer> {
    await this._loadHeaderImageRatio();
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

        this._registerFonts(doc);

        const buffers: Buffer[] = [];

        doc.on('data', (chunk: Buffer) => buffers.push(chunk));
        doc.on('end', () => {
          const pdfBuffer = Buffer.concat(buffers);
          resolve(pdfBuffer);
        });
        doc.on('error', reject);

        doc.on('pageAdded', () => {
          this._drawHeaderImage(doc);
        });

        this._drawHeaderImage(doc);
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
