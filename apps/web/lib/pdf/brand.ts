import "server-only";

import { LineCapStyle, type PDFFont, type PDFPage, rgb } from "pdf-lib";

/**
 * Kolekto brand for server-drawn PDFs (receipt, report). Same palette as
 * packages/ui/src/tokens.css; the mark is the Brand Book chevron K drawn as
 * vector paths, so it prints sharp and needs no image file. PDFs stay
 * readable in black and white: status is always a word, never colour alone.
 */
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

export const PDF_BRAND = {
  ink: hex("#1A2420"),
  muted: hex("#5C6761"),
  rule: hex("#E7E1D6"),
  band: hex("#FAF7F2"), // shea cream
  emerald: hex("#047857"),
  evergreen: hex("#0F4C3A"),
  gold: hex("#E5A230"),
  white: hex("#FFFFFF"),
} as const;

/** Rounded square path on a 120 grid (radius 30, as the app icon). */
const TILE = "M30 0H90A30 30 0 0 1 120 30V90A30 30 0 0 1 90 120H30A30 30 0 0 1 0 90V30A30 30 0 0 1 30 0Z";

/**
 * Draw the mark with its top-left corner at (x, top) in PDF points.
 * pdf-lib draws SVG paths downward from the given point, like SVG itself.
 */
export function drawKolektoMark(page: PDFPage, x: number, top: number, size: number): void {
  const s = size / 120;
  page.drawSvgPath(TILE, { x, y: top, scale: s, color: PDF_BRAND.emerald, borderWidth: 0 });
  // Same transform as the component: translate(60 60) scale(0.8) translate(-54.5 -64.5)
  const k = 0.8;
  const map = (px: number, py: number) => [60 + (px - 54.5) * k, 60 + (py - 64.5) * k] as const;
  const path = (points: Array<[number, number]>) =>
    points.map(([px, py], i) => {
      const [mx, my] = map(px, py);
      return `${i === 0 ? "M" : "L"}${mx.toFixed(2)} ${my.toFixed(2)}`; // invariant-allow: SVG path coordinates for the logo mark, not money
    }).join("");
  const stroke = { x, y: top, scale: s, borderWidth: 16 * k, borderLineCap: LineCapStyle.Round };
  page.drawSvgPath(path([[64, 28], [34, 58], [70, 94]]), { ...stroke, borderColor: PDF_BRAND.white });
  page.drawSvgPath(path([[25.03, 82.97], [43.03, 100.97]]), { ...stroke, borderColor: PDF_BRAND.white });
  page.drawSvgPath(path([[67.97, 57.97], [82.97, 42.97]]), { ...stroke, borderColor: PDF_BRAND.gold });
}

/** Mark + "Kolekto" in evergreen, baseline-aligned to the mark's centre. */
export function drawKolektoLockup(page: PDFPage, x: number, top: number, size: number, bold: PDFFont): number {
  drawKolektoMark(page, x, top, size);
  const fontSize = size * 0.62;
  const textX = x + size * 1.25;
  page.drawText("Kolekto", { x: textX, y: top - size / 2 - fontSize * 0.36, size: fontSize, font: bold, color: PDF_BRAND.evergreen });
  return textX + bold.widthOfTextAtSize("Kolekto", fontSize);
}
