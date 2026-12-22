import type { Logger } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

type FontFamily = 'Calibri' | 'Arial' | 'Cambria';
const styles = ['regular', 'bold', 'italic', 'boldItalic'] as const;
type FontStyle = (typeof styles)[number];
type FontNames = Record<FontStyle, string>;

interface PdfFonts extends FontNames {
  paths: Record<FontStyle, string | null>;
  fallback: FontNames;
}

const files: Record<FontFamily, FontNames> = {
  Calibri: {
    regular: 'calibri-regular.ttf',
    bold: 'calibri-bold.ttf',
    italic: 'calibri-italic.ttf',
    boldItalic: 'calibri-bold-italic.ttf',
  },
  Arial: {
    regular: 'ARIAL.TTF',
    bold: 'ARIALBD.TTF',
    italic: 'ARIALI.TTF',
    boldItalic: 'ARIALBI.TTF',
  },
  Cambria: {
    regular: 'Cambria.ttf',
    bold: 'Cambria-Bold.ttf',
    italic: 'Cambria-Italic.ttf',
    boldItalic: 'Cambria-BoldItalic.ttf',
  },
};

const helvetica: FontNames = {
  regular: 'Helvetica',
  bold: 'Helvetica-Bold',
  italic: 'Helvetica-Oblique',
  boldItalic: 'Helvetica-BoldOblique',
};

const times: FontNames = {
  regular: 'Times-Roman',
  bold: 'Times-Bold',
  italic: 'Times-Italic',
  boldItalic: 'Times-BoldItalic',
};

/** Resolve each template's bundled font faces and its existing built-in fallback. */
export function findPdfFonts(family: FontFamily): PdfFonts {
  const fontNames: FontNames = {
    regular: family,
    bold: `${family}-Bold`,
    italic: `${family}-Italic`,
    boldItalic: `${family}-BoldItalic`,
  };
  const fallback = family === 'Cambria' ? times : helvetica;
  // The Cambria template begins with the Times faces until local files are found.
  const fonts: PdfFonts = {
    ...(family === 'Cambria' ? fallback : fontNames),
    paths: { regular: null, bold: null, italic: null, boldItalic: null },
    fallback,
  };
  const directory = join(
    process.cwd(),
    'assets',
    'fonts',
    family.toLowerCase(),
  );
  if (existsSync(directory)) {
    for (const style of styles) {
      const file = join(directory, files[family][style]);
      if (existsSync(file)) {
        fonts.paths[style] = file;
        fonts[style] = fontNames[style];
      }
    }
    fonts.paths.bold ??= fonts.paths.regular;
    fonts.paths.italic ??= fonts.paths.regular;
    fonts.paths.boldItalic ??= fonts.paths.bold;
  }
  return fonts;
}

export function registerPdfFonts(
  doc: PDFKit.PDFDocument,
  fonts: PdfFonts,
  logger: Pick<Logger, 'warn'>,
): void {
  if (fonts.paths.regular && existsSync(fonts.paths.regular)) {
    try {
      for (const style of styles) {
        const path = fonts.paths[style];
        if (path) doc.registerFont(fonts[style], path);
      }
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`Could not register fonts: ${message}`);
    }
  }
  // PDFKit's built-in faces keep the text renderable if a file is missing.
  for (const style of styles) fonts[style] = fonts.fallback[style];
}
