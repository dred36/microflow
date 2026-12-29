/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const SUBSCRIPT_MAP: Record<string, string> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
  '₊': '+',
  '₋': '-',
  '₌': '=',
  '₍': '(',
  '₎': ')',
  'ₐ': 'a',
  'ₑ': 'e',
  'ₕ': 'h',
  'ᵢ': 'i',
  'ⱼ': 'j',
  'ₖ': 'k',
  'ₗ': 'l',
  'ₘ': 'm',
  'ₙ': 'n',
  'ₒ': 'o',
  'ₚ': 'p',
  'ᵣ': 'r',
  'ₛ': 's',
  'ₜ': 't',
  'ᵤ': 'u',
  'ᵥ': 'v',
  'ₓ': 'x',
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁺': '+',
  '⁻': '-',
  '⁼': '=',
  '⁽': '(',
  '⁾': ')',
  'ⁿ': 'n',
  'ⁱ': 'i',
};

const SYMBOL_FALLBACK_MAP: Record<string, string> = {
  '–': '-',
  '—': '-',
  '−': '-',
  '…': '...',
  '•': '·',
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '↑': '^',
  '↓': 'v',
  'Δ': 'D',
  'δ': 'd',
  'μ': 'µ',
  'Ω': 'Ohm',
  'π': 'pi',
  '≈': '~',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '∞': 'inf',
  '√': 'sqrt',
  '≡': '=',
  '✕': 'x',
  '▲': '^',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
};

export interface PdfTextSegment {
  kind: 'normal' | 'sub' | 'sup';
  text: string;
}

const SCRIPT_FONT_RATIO = 0.68;

function sanitizeChar(ch: string): string {
  const mapped = SYMBOL_FALLBACK_MAP[ch];
  if (mapped !== undefined) return mapped;
  const cp = ch.codePointAt(0) ?? 0;
  // jsPDF built-in fonts use WinAnsiEncoding / Latin-1 (<= 0xFF).
  if (cp <= 0xff) return ch;
  return '';
}

export function parsePdfTextSegments(raw: string): PdfTextSegment[] {
  const input = String(raw ?? '');
  const segments: PdfTextSegment[] = [];
  let curKind: 'normal' | 'sub' | 'sup' = 'normal';
  let curText = '';

  const flush = () => {
    if (curText) {
      segments.push({ kind: curKind, text: curText });
      curText = '';
    }
  };

  for (const ch of input) {
    let nextKind: 'normal' | 'sub' | 'sup' = 'normal';
    let out = '';
    if (SUBSCRIPT_MAP[ch] !== undefined) {
      nextKind = 'sub';
      out = SUBSCRIPT_MAP[ch];
    } else if (SUPERSCRIPT_MAP[ch] !== undefined) {
      nextKind = 'sup';
      out = SUPERSCRIPT_MAP[ch];
    } else {
      nextKind = 'normal';
      out = sanitizeChar(ch);
    }
    if (!out) continue;
    if (nextKind !== curKind) {
      flush();
      curKind = nextKind;
    }
    curText += out;
  }
  flush();
  return segments;
}

/**
 * Converts Unicode subscripts, superscripts, and non-Latin-1 symbols into
 * safe WinAnsi/Latin-1 text for jsPDF built-in fonts (used for plain fallbacks).
 */
export function sanitizePdfText(raw: string): string {
  return parsePdfTextSegments(raw)
    .map((s) => s.text)
    .join('');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function measurePdfTextWidth(doc: any, raw: string): number {
  const segments = parsePdfTextSegments(raw);
  if (segments.length === 0) return 0;
  if (segments.length === 1 && segments[0].kind === 'normal') {
    return doc.getTextWidth(segments[0].text);
  }
  const baseFontSize: number = doc.getFontSize();
  const scriptFontSize = baseFontSize * SCRIPT_FONT_RATIO;
  let total = 0;
  for (const seg of segments) {
    doc.setFontSize(seg.kind === 'normal' ? baseFontSize : scriptFontSize);
    total += doc.getTextWidth(seg.text);
  }
  doc.setFontSize(baseFontSize);
  return total;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function splitPdfTextToSize(doc: any, raw: string, maxWidth: number): string[] {
  const text = String(raw ?? '');
  if (!text) return [];
  if (maxWidth <= 0) return [text];

  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measurePdfTextWidth(doc, candidate) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (measurePdfTextWidth(doc, word) <= maxWidth) {
          current = word;
        } else {
          // Break oversized token by code point so subscripts stay intact
          let chunk = '';
          for (const ch of word) {
            const next = chunk + ch;
            if (chunk && measurePdfTextWidth(doc, next) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

/**
 * Renders text onto a jsPDF document with genuine subscript and superscript
 * glyph sizing and baseline offsets, plus safe Latin-1 fallbacks for symbols.
 */
export function drawPdfText(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  doc: any,
  text: string | string[],
  x: number,
  y: number,
  options?: { align?: 'left' | 'center' | 'right' }
): void {
  if (Array.isArray(text)) {
    const basePt: number = doc.getFontSize();
    const scaleFactor: number = doc.internal?.scaleFactor || 72;
    const lineHeightFactor: number =
      typeof doc.getLineHeightFactor === 'function' ? doc.getLineHeightFactor() : 1.15;
    const step = (basePt * lineHeightFactor) / scaleFactor;
    text.forEach((ln, idx) => drawPdfText(doc, ln, x, y + idx * step, options));
    return;
  }

  const segments = parsePdfTextSegments(text);
  if (segments.length === 0) return;

  const align = options?.align ?? 'left';
  if (segments.length === 1 && segments[0].kind === 'normal') {
    doc.text(segments[0].text, x, y, options ? { align } : undefined);
    return;
  }

  const basePt: number = doc.getFontSize();
  const scriptPt = basePt * SCRIPT_FONT_RATIO;
  const scaleFactor: number = doc.internal?.scaleFactor || 72;
  const subOffsetY = (basePt * 0.22) / scaleFactor;
  const supOffsetY = -(basePt * 0.30) / scaleFactor;

  let totalW = 0;
  const widths = segments.map((seg) => {
    doc.setFontSize(seg.kind === 'normal' ? basePt : scriptPt);
    const w: number = doc.getTextWidth(seg.text);
    totalW += w;
    return w;
  });

  let curX = x;
  if (align === 'center') curX -= totalW / 2;
  else if (align === 'right') curX -= totalW;

  segments.forEach((seg, idx) => {
    const dy = seg.kind === 'sub' ? subOffsetY : seg.kind === 'sup' ? supOffsetY : 0;
    doc.setFontSize(seg.kind === 'normal' ? basePt : scriptPt);
    doc.text(seg.text, curX, y + dy);
    curX += widths[idx];
  });

  doc.setFontSize(basePt);
}
