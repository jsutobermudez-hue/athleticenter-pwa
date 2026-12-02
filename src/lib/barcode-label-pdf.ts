import { jsPDF } from 'jspdf';
import { format } from 'date-fns';
import { drawEan13InPdf, isValidEan13, sanitizeEanInput } from './ean13';

export interface LabelSizePreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const LABEL_SIZE_PRESETS: LabelSizePreset[] = [
  { id: '1.5x1', label: '1.5" × 1" (38.1 × 25.4 mm)', widthMm: 38.1, heightMm: 25.4 },
  { id: '40x30', label: '40 × 30 mm (1.57" × 1.18")', widthMm: 40, heightMm: 30 },
  { id: '50x30', label: '50 × 30 mm (2" × 1.18")', widthMm: 50, heightMm: 30 },
  { id: '60x40', label: '60 × 40 mm (2.36" × 1.57")', widthMm: 60, heightMm: 40 },
  { id: '100x50', label: '100 × 50 mm (4" × 2")', widthMm: 100, heightMm: 50 },
];

export interface BarcodeLabelPrintItem {
  name: string;
  sku: string;
  ean: string;
  copies: number;
}

export interface BarcodeLabelPdfOptions {
  widthMm: number;
  heightMm: number;
  showBrandHeader?: boolean;
  brandHeaderText?: string;
  mode?: 'print' | 'download';
  fileName?: string;
}

function fitSingleOrTwoLines(
  doc: jsPDF,
  text: string,
  maxWidthMm: number,
  maxLines: number
): string[] {
  const clean = String(text || 'PRODUCTO').trim().toUpperCase();
  const lines = doc.splitTextToSize(clean, maxWidthMm) as string[];
  if (lines.length <= maxLines) return lines;
  const clipped = lines.slice(0, maxLines);
  const last = clipped[maxLines - 1];
  clipped[maxLines - 1] = last.length > 3 ? `${last.slice(0, last.length - 1).trimEnd()}…` : last;
  return clipped;
}

/**
 * Genera un PDF con tamaño de página exacto por etiqueta (por defecto 1.5" × 1" = 38.1 × 25.4 mm),
 * dibujando el código de barras EAN-13 de forma 100% vectorial para lectura nítida en impresoras térmicas.
 */
export function generateBarcodeLabelsPDF(
  items: BarcodeLabelPrintItem[],
  options: BarcodeLabelPdfOptions
): void {
  const widthMm = Math.max(20, Number(options.widthMm) || 38.1);
  const heightMm = Math.max(15, Number(options.heightMm) || 25.4);
  const showBrandHeader = options.showBrandHeader !== false;
  const brandHeaderText = (options.brandHeaderText || 'ATHLETICENTER PRO').toUpperCase();
  const mode = options.mode || 'print';

  const validItems = items
    .map((it) => ({
      ...it,
      ean: sanitizeEanInput(it.ean),
      copies: Math.max(0, Math.min(500, Math.floor(Number(it.copies) || 0))),
    }))
    .filter((it) => it.copies > 0 && isValidEan13(it.ean));

  if (validItems.length === 0) {
    throw new Error('No hay etiquetas válidas para imprimir.');
  }

  const orientation = widthMm >= heightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [widthMm, heightMm],
  });

  const padX = Math.max(1.6, widthMm * 0.045);
  const usableW = widthMm - padX * 2;
  const isCompact = heightMm <= 27 || widthMm <= 42;

  let isFirstPage = true;

  for (const item of validItems) {
    for (let c = 0; c < item.copies; c++) {
      if (!isFirstPage) {
        doc.addPage([widthMm, heightMm], orientation);
      }
      isFirstPage = false;

      let cursorY = Math.max(2.1, heightMm * 0.09);

      if (showBrandHeader) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(isCompact ? 4.8 : 6.2);
        doc.setTextColor(60, 60, 60);
        doc.text(brandHeaderText, widthMm / 2, cursorY, { align: 'center' });
        cursorY += isCompact ? 2.1 : 2.8;
      }

      // Nombre del producto (1 o 2 líneas compactas)
      const nameFontSize = isCompact ? 6.2 : 8.2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(nameFontSize);
      doc.setTextColor(0, 0, 0);
      const maxNameLines = isCompact && showBrandHeader ? 1 : 2;
      const nameLines = fitSingleOrTwoLines(doc, item.name, usableW, maxNameLines);
      const lineStepMm = isCompact ? 2.4 : 3.2;

      for (const ln of nameLines) {
        doc.text(ln, widthMm / 2, cursorY, { align: 'center' });
        cursorY += lineStepMm;
      }

      // SKU debajo del nombre
      doc.setFont('courier', 'bold');
      doc.setFontSize(isCompact ? 5.2 : 6.8);
      doc.setTextColor(30, 41, 59);
      doc.text(`SKU: ${String(item.sku || '').toUpperCase()}`, widthMm / 2, cursorY, {
        align: 'center',
      });
      cursorY += isCompact ? 1.0 : 1.6;

      // Código de barras EAN-13 vectorial ocupando el área restante inferior
      const bottomMargin = Math.max(1.2, heightMm * 0.045);
      const barcodeHeight = Math.max(8, heightMm - cursorY - bottomMargin);
      const barcodeWidth = Math.min(usableW, Math.max(28, widthMm * 0.91));
      const barcodeX = (widthMm - barcodeWidth) / 2;
      const digitsPt = isCompact ? 6.4 : 8.2;

      drawEan13InPdf(doc, item.ean, barcodeX, cursorY, barcodeWidth, barcodeHeight, digitsPt);
    }
  }

  const outFileName =
    options.fileName || `Etiquetas_EAN13_Athleticenter_${format(new Date(), 'yyyy-MM-dd')}.pdf`;

  if (mode === 'print') {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl');
    const win = window.open(blobUrl, '_blank');
    if (!win) {
      doc.save(outFileName);
    }
  } else {
    doc.save(outFileName);
  }
}
