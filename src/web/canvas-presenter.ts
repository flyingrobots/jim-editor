import { type Cell, type Surface } from '@flyingrobots/bijou';

export const CELL_W = 8.4;
export const CELL_H = 17;

const DEFAULT_FG = '#e2e8f0';

function packedToCss(rgb: Cell['fgRGB']): string | undefined {
  if (rgb === undefined || rgb.length < 3) return undefined;
  const [r, g, b] = rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))));
  return `rgb(${r}, ${g}, ${b})`;
}

function refToCss(color: Cell['fg']): string | undefined {
  if (typeof color === 'string') return color;
  if (color && typeof color === 'object' && 'hex' in color) {
    return String(color.hex);
  }
  return undefined;
}

// Packed RGB channels win over the ColorRef, which stays the fallback.
export function resolveCellColor(
  packed: Cell['fgRGB'],
  ref: Cell['fg'],
  fallback?: string,
): string | undefined {
  return packedToCss(packed) ?? refToCss(ref) ?? fallback;
}

export function drawSurfaceCell(
  ctx: CanvasRenderingContext2D,
  cell: Cell,
  col: number,
  row: number,
): void {
  const x = col * CELL_W;
  const y = row * CELL_H;
  const bg = resolveCellColor(cell.bgRGB, cell.bg);
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, CELL_W + 0.5, CELL_H + 0.5);
  }
  if (cell.empty) return;
  const fg = resolveCellColor(cell.fgRGB, cell.fg, DEFAULT_FG) ?? DEFAULT_FG;
  const hasGlyph = Boolean(cell.char) && cell.char !== ' ';
  if (hasGlyph) {
    ctx.fillStyle = fg;
    ctx.fillText(cell.char, x, y + 2);
  }
  if (cell.modifiers?.includes('underline')) {
    ctx.fillStyle = fg;
    ctx.fillRect(x, y + CELL_H - 2, CELL_W, 1);
  }
}

function sizeCanvasToSurface(canvas: HTMLCanvasElement, surface: Surface, dpr: number): void {
  const targetW = Math.max(1, Math.floor(surface.width * CELL_W * dpr));
  const targetH = Math.max(1, Math.floor(surface.height * CELL_H * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
}

export function renderSurfaceToCanvas(surface: Surface, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  sizeCanvasToSurface(canvas, surface, dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070a12';
  ctx.fillRect(0, 0, surface.width * CELL_W, surface.height * CELL_H);
  ctx.textBaseline = 'top';
  ctx.font = '13px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
  for (let row = 0; row < surface.height; row += 1) {
    for (let col = 0; col < surface.width; col += 1) {
      drawSurfaceCell(ctx, surface.get(col, row), col, row);
    }
  }
}
