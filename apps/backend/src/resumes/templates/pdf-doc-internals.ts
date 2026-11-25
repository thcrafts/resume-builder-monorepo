import * as PDFKitModule from 'pdfkit';

/**
 * PDFKit keeps the active font on private fields that its typings omit.
 * Templates read them to restore state after measuring text.
 */
type PdfDocInternals = PDFKit.PDFDocument & {
  _font?: { name?: string };
  _fontSize?: number;
};

export function currentFontName(doc: PDFKit.PDFDocument): string | null {
  return (doc as PdfDocInternals)._font?.name ?? null;
}

export function currentFontSize(
  doc: PDFKit.PDFDocument,
  fallback = 12,
): number {
  return (doc as PdfDocInternals)._fontSize || fallback;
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
