import type { jsPDF } from 'jspdf';

/**
 * MOTOR ESTÁNDAR GS1 / ISO 15420 EAN-13 (0-dependencias)
 * Prefijo por defecto: '200001' (rango oficial GS1 200-299 para códigos internos de empresa).
 */

const L_CODES = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
] as const;

const G_CODES = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
] as const;

const R_CODES = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
] as const;

const FIRST_DIGIT_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
] as const;

export function sanitizeEanInput(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export function computeEan13CheckDigit(first12Digits: string): string {
  const clean = sanitizeEanInput(first12Digits);
  if (!/^\d{12}$/.test(clean)) {
    throw new Error('Se requieren exactamente 12 dígitos numéricos para calcular el dígito verificador EAN-13.');
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(clean[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return String(check);
}

export function isValidEan13(code: string): boolean {
  const clean = sanitizeEanInput(code);
  if (!/^\d{13}$/.test(clean)) return false;
  const expected = computeEan13CheckDigit(clean.slice(0, 12));
  return clean[12] === expected;
}

export function generateUniqueEan13(
  existingCodes: Iterable<string> = [],
  prefix: string = '200001'
): string {
  const cleanPrefix = sanitizeEanInput(prefix).slice(0, 11) || '200001';
  const seqDigits = 12 - cleanPrefix.length;
  const existingSet = new Set<string>();
  for (const c of existingCodes) {
    const clean = sanitizeEanInput(c);
    if (clean.length === 13) existingSet.add(clean);
  }

  let seq = 1;
  const maxSeq = Math.pow(10, seqDigits) - 1;
  while (seq <= maxSeq) {
    const body12 = `${cleanPrefix}${String(seq).padStart(seqDigits, '0')}`;
    const full13 = `${body12}${computeEan13CheckDigit(body12)}`;
    if (!existingSet.has(full13)) {
      return full13;
    }
    seq++;
  }
  throw new Error('Se agotó el rango secuencial de códigos EAN-13 para este prefijo.');
}

export function encodeEan13Bits(code: string): string {
  const clean = sanitizeEanInput(code);
  if (!isValidEan13(clean)) {
    throw new Error(`Código EAN-13 inválido: "${code}"`);
  }

  const firstDigit = Number(clean[0]);
  const parity = FIRST_DIGIT_PARITY[firstDigit];
  let bits = '101'; // Guarda izquierda

  for (let i = 1; i <= 6; i++) {
    const d = Number(clean[i]);
    bits += parity[i - 1] === 'L' ? L_CODES[d] : G_CODES[d];
  }

  bits += '01010'; // Guarda central

  for (let i = 7; i <= 12; i++) {
    const d = Number(clean[i]);
    bits += R_CODES[d];
  }

  bits += '101'; // Guarda derecha
  return bits;
}

function isGuardModule(moduleIndex: number): boolean {
  return (
    moduleIndex < 3 ||
    (moduleIndex >= 45 && moduleIndex < 50) ||
    moduleIndex >= 92
  );
}

/**
 * Genera SVG limpio del EAN-13 para previsualización en pantalla.
 */
export function renderEan13Svg(
  code: string,
  opts: { width?: number; height?: number; showText?: boolean } = {}
): string {
  const clean = sanitizeEanInput(code);
  const bits = encodeEan13Bits(clean);
  const showText = opts.showText !== false;
  const quietLeft = 11;
  const quietRight = 7;
  const totalModules = quietLeft + 95 + quietRight; // 113
  const svgW = opts.width ?? 226;
  const svgH = opts.height ?? 86;
  const modW = svgW / totalModules;
  const barH = showText ? svgH - 16 : svgH - 4;
  const guardExtra = showText ? 6 : 0;

  let rects = '';
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      const guard = isGuardModule(i);
      let j = i + 1;
      while (j < bits.length && bits[j] === '1' && isGuardModule(j) === guard) {
        j++;
      }
      const x = ((quietLeft + i) * modW).toFixed(3);
      const w = ((j - i) * modW).toFixed(3);
      const h = (barH + (guard ? guardExtra : 0)).toFixed(2);
      rects += `<rect x="${x}" y="2" width="${w}" height="${h}" fill="#000000" />`;
      i = j;
    } else {
      i++;
    }
  }

  let textSvg = '';
  if (showText) {
    const fontSize = Math.max(9, Math.round(svgW * 0.055));
    const textY = svgH - 3;
    const xFirst = (quietLeft * 0.45 * modW).toFixed(2);
    const xLeft = ((quietLeft + 24) * modW).toFixed(2);
    const xRight = ((quietLeft + 71) * modW).toFixed(2);
    textSvg =
      `<text x="${xFirst}" y="${textY}" font-family="monospace" font-size="${fontSize}" font-weight="bold" text-anchor="middle" fill="#000000">${clean[0]}</text>` +
      `<text x="${xLeft}" y="${textY}" font-family="monospace" font-size="${fontSize}" font-weight="bold" text-anchor="middle" fill="#000000">${clean.slice(1, 7)}</text>` +
      `<text x="${xRight}" y="${textY}" font-family="monospace" font-size="${fontSize}" font-weight="bold" text-anchor="middle" fill="#000000">${clean.slice(7, 13)}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" height="100%" shape-rendering="crispEdges"><rect width="${svgW}" height="${svgH}" fill="#ffffff" />${rects}${textSvg}</svg>`;
}

/**
 * Dibuja código EAN-13 vectorial de alta precisión dentro de un jsPDF.
 */
export function drawEan13InPdf(
  doc: jsPDF,
  code: string,
  xMm: number,
  yMm: number,
  widthMm: number,
  heightMm: number,
  fontSizePt: number = 6.5
): void {
  const clean = sanitizeEanInput(code);
  const bits = encodeEan13Bits(clean);
  const quietLeft = 11;
  const quietRight = 7;
  const totalModules = quietLeft + 95 + quietRight; // 113
  const modW = widthMm / totalModules;
  const guardExtraMm = 1.15;
  const barHeightMm = Math.max(4, heightMm - 2.6);

  doc.setFillColor(0, 0, 0);
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      const guard = isGuardModule(i);
      let j = i + 1;
      while (j < bits.length && bits[j] === '1' && isGuardModule(j) === guard) {
        j++;
      }
      const rx = xMm + (quietLeft + i) * modW;
      const rw = (j - i) * modW;
      const rh = barHeightMm + (guard ? guardExtraMm : 0);
      doc.rect(rx, yMm, rw, rh, 'F');
      i = j;
    } else {
      i++;
    }
  }

  doc.setFont('courier', 'bold');
  doc.setFontSize(fontSizePt);
  doc.setTextColor(0, 0, 0);
  const textY = yMm + barHeightMm + 2.3;
  doc.text(clean[0], xMm + quietLeft * 0.45 * modW, textY, { align: 'center' });
  doc.text(clean.slice(1, 7), xMm + (quietLeft + 24) * modW, textY, { align: 'center' });
  doc.text(clean.slice(7, 13), xMm + (quietLeft + 71) * modW, textY, { align: 'center' });
}

/**
 * Renderiza una etiqueta térmica completa a 300 DPI como PNG DataURL
 * lista para usar desde apps Bluetooth móviles (Print Label / Zlabel).
 */
export function renderEan13LabelToPngDataUrl(params: {
  name: string;
  sku: string;
  ean: string;
  widthMm: number;
  heightMm: number;
  showBrandHeader?: boolean;
  brandHeaderText?: string;
}): string {
  const clean = sanitizeEanInput(params.ean);
  const bits = encodeEan13Bits(clean);

  // 300 DPI => ~11.811 px/mm
  const pxPerMm = 300 / 25.4;
  const wPx = Math.max(180, Math.round(params.widthMm * pxPerMm));
  const hPx = Math.max(120, Math.round(params.heightMm * pxPerMm));

  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, wPx, hPx);

  const padX = Math.round(wPx * 0.045);
  let cursorY = Math.round(hPx * 0.08);

  if (params.showBrandHeader !== false) {
    ctx.fillStyle = '#000000';
    ctx.font = `bold ${Math.max(14, Math.round(hPx * 0.068))}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText((params.brandHeaderText || 'ATHLETICENTER PRO').toUpperCase(), wPx / 2, cursorY + Math.round(hPx * 0.05));
    cursorY += Math.round(hPx * 0.11);
  }

  ctx.fillStyle = '#000000';
  const nameFontPx = Math.max(16, Math.round(hPx * 0.085));
  ctx.font = `bold ${nameFontPx}px Arial, sans-serif`;
  ctx.textAlign = 'center';
  const nameText = String(params.name || 'PRODUCTO').toUpperCase().slice(0, 34);
  ctx.fillText(nameText, wPx / 2, cursorY + nameFontPx * 0.85, wPx - padX * 2);
  cursorY += Math.round(nameFontPx * 1.15);

  const skuFontPx = Math.max(13, Math.round(hPx * 0.065));
  ctx.font = `bold ${skuFontPx}px monospace`;
  ctx.fillStyle = '#1e293b';
  ctx.fillText(`SKU: ${String(params.sku || '').toUpperCase()}`, wPx / 2, cursorY + skuFontPx * 0.8, wPx - padX * 2);
  cursorY += Math.round(skuFontPx * 1.15);

  // Código de barras vectorial alineado por píxel entero para nitidez perfecta en térmica
  const quietLeft = 11;
  const quietRight = 7;
  const totalModules = quietLeft + 95 + quietRight;
  const availW = wPx - padX * 2;
  const modPx = Math.max(2, Math.floor(availW / totalModules));
  const barcodeTotalW = modPx * totalModules;
  const startX = Math.round((wPx - barcodeTotalW) / 2);

  const bottomPad = Math.round(hPx * 0.05);
  const digitsFontPx = Math.max(18, Math.round(hPx * 0.095));
  const barAreaH = Math.max(40, hPx - cursorY - digitsFontPx - bottomPad - 6);
  const guardExtraPx = Math.round(digitsFontPx * 0.35);

  ctx.fillStyle = '#000000';
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === '1') {
      const guard = isGuardModule(i);
      ctx.fillRect(
        startX + (quietLeft + i) * modPx,
        cursorY,
        modPx,
        barAreaH + (guard ? guardExtraPx : 0)
      );
    }
  }

  ctx.font = `bold ${digitsFontPx}px monospace`;
  ctx.textAlign = 'center';
  const textY = cursorY + barAreaH + digitsFontPx * 0.92;
  ctx.fillText(clean[0], startX + quietLeft * 0.45 * modPx, textY);
  ctx.fillText(clean.slice(1, 7), startX + (quietLeft + 24) * modPx, textY);
  ctx.fillText(clean.slice(7, 13), startX + (quietLeft + 71) * modPx, textY);

  return canvas.toDataURL('image/png');
}
