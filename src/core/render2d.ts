/**
 * 版面矢量的 Canvas2D 渲染器。
 * 所有绘制以 mm 为单位：调用方设置好 DPR/视口变换后，本模块按 pxPerMm 缩放。
 * 编辑器、工单缩略图、SDF 遮罩栅格化、平面校验图共用同一套绘制逻辑，
 * 保证「屏幕所见 = 遮罩所算 = SVG/PNG 所出」。
 */
import type { DesignObject, DesignScene, TextFontKind } from './types';
import { LOGOS } from './logos';
import { qrMatrix } from './qr-matrix';

export const DEFAULT_INK = '#171a20';

export const FONT_STACK: Record<TextFontKind, string> = {
  sans: '"Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  bold: '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
  serif: '"SimSun", "Songti SC", "Noto Serif CJK SC", serif',
  mono: '"Cascadia Mono", Consolas, "Courier New", monospace',
};

export interface DrawSceneOptions {
  /** 强制所有图形使用该颜色（遮罩栅格化用白色） */
  monochrome?: string | null;
  /** 出片模式：全部黑色 */
  film?: boolean;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    const c = document.createElement('canvas');
    c.width = 8;
    c.height = 8;
    measureCtx = c.getContext('2d')!;
  }
  return measureCtx;
}

export function textFontCss(obj: { fontMm: number; font: TextFontKind; bold?: boolean }): string {
  const weight = obj.bold || obj.font === 'bold' ? '700' : '400';
  return `${weight} ${obj.fontMm}px ${FONT_STACK[obj.font]}`;
}

/** 估算文本块包围盒（mm），用于命中测试与布局 */
export function measureTextBlockMm(obj: Extract<DesignObject, { type: 'text' }>): { w: number; h: number } {
  const ctx = getMeasureCtx();
  ctx.font = textFontCss(obj);
  let w = ctx.measureText(obj.text || ' ').width;
  const ls = obj.letterSpacingMm ?? 0;
  if (ls > 0) w += ls * Math.max(0, obj.text.length - 1);
  return { w, h: obj.fontMm * 1.28 };
}

function resolveColor(obj: DesignObject, opts: DrawSceneOptions): string {
  if (opts.film) return '#000000';
  if (opts.monochrome) return opts.monochrome;
  if ('color' in obj && obj.color) return obj.color;
  return DEFAULT_INK;
}

function applyLetterSpacing(ctx: CanvasRenderingContext2D, mm: number): void {
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  try {
    c.letterSpacing = `${mm}px`;
  } catch {
    /* 旧浏览器忽略，影响仅为字间距 */
  }
}

function drawText(ctx: CanvasRenderingContext2D, obj: Extract<DesignObject, { type: 'text' }>, color: string): void {
  ctx.save();
  ctx.font = textFontCss(obj);
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.textAlign = obj.align === 'center' ? 'center' : obj.align === 'right' ? 'right' : 'left';
  applyLetterSpacing(ctx, obj.letterSpacingMm ?? 0);
  ctx.fillText(obj.text, obj.x, obj.y);
  ctx.restore();
}

function drawLogo(ctx: CanvasRenderingContext2D, obj: Extract<DesignObject, { type: 'logo' }>, color: string): void {
  const shapes = LOGOS[obj.mark];
  const s = obj.sizeMm / 100;
  ctx.save();
  ctx.translate(obj.x, obj.y);
  ctx.scale(s, s);
  for (const shape of shapes) {
    const path = new Path2D(shape.d);
    if (shape.kind === 'fill') {
      ctx.fillStyle = color;
      ctx.fill(path, 'evenodd');
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = shape.width ?? 6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

function drawQr(ctx: CanvasRenderingContext2D, obj: Extract<DesignObject, { type: 'qr' }>, color: string): void {
  const matrix = qrMatrix(obj.data, obj.ecLevel ?? 'M');
  const quiet = 4;
  const modules = matrix.size + quiet * 2;
  const m = obj.sizeMm / modules;
  ctx.save();
  ctx.fillStyle = color;
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.dark[r * matrix.size + c]) {
        // 微重叠避免缩放/抗锯齿产生缝隙
        ctx.fillRect(obj.x + (c + quiet) * m, obj.y + (r + quiet) * m, m * 1.04, m * 1.04);
      }
    }
  }
  ctx.restore();
}

function drawScale(ctx: CanvasRenderingContext2D, obj: Extract<DesignObject, { type: 'scale' }>, color: string): void {
  const majorLen = obj.tickLenMajorMm ?? 4.6;
  const minorLen = obj.tickLenMinorMm ?? 2.4;
  const majorW = obj.majorTickWidthMm ?? obj.tickWidthMm * 1.5;
  const baseW = obj.baselineWidthMm ?? obj.tickWidthMm;
  const labelFont = obj.labelFontMm ?? 2.6;
  const majorEvery = obj.ticksPerMajor;
  const totalTicks = obj.majorCount * majorEvery + 1;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'butt';

  if (obj.orientation === 'h') {
    // 基线
    ctx.lineWidth = baseW;
    ctx.beginPath();
    ctx.moveTo(obj.x, obj.y);
    ctx.lineTo(obj.x + obj.lengthMm, obj.y);
    ctx.stroke();
    for (let i = 0; i < totalTicks; i++) {
      const px = obj.x * 0 + obj.x + (i / (totalTicks - 1)) * obj.lengthMm;
      const isMajor = i % majorEvery === 0;
      const len = isMajor ? majorLen : minorLen;
      ctx.lineWidth = isMajor ? majorW : obj.tickWidthMm;
      ctx.beginPath();
      ctx.moveTo(px, obj.y);
      ctx.lineTo(px, obj.y + len);
      ctx.stroke();
      if (isMajor && obj.showLabels !== false) {
        const k = i / majorEvery;
        const label = obj.labels?.[k] ?? String(k);
        ctx.font = `400 ${labelFont}px ${FONT_STACK.sans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(label, px, obj.y + majorLen + 0.7);
      }
    }
  } else {
    ctx.lineWidth = baseW;
    ctx.beginPath();
    ctx.moveTo(obj.x, obj.y);
    ctx.lineTo(obj.x, obj.y + obj.lengthMm);
    ctx.stroke();
    for (let i = 0; i < totalTicks; i++) {
      const py = obj.y + (i / (totalTicks - 1)) * obj.lengthMm;
      const isMajor = i % majorEvery === 0;
      const len = isMajor ? majorLen : minorLen;
      ctx.lineWidth = isMajor ? majorW : obj.tickWidthMm;
      ctx.beginPath();
      ctx.moveTo(obj.x, py);
      ctx.lineTo(obj.x + len, py);
      ctx.stroke();
      if (isMajor && obj.showLabels !== false) {
        const k = i / majorEvery;
        const label = obj.labels?.[k] ?? String(k);
        ctx.font = `400 ${labelFont}px ${FONT_STACK.sans}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, obj.x - majorLen - 0.8, py);
      }
    }
  }
  ctx.restore();
}

function drawLine(ctx: CanvasRenderingContext2D, obj: Extract<DesignObject, { type: 'line' }>, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = obj.widthMm;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(obj.x1, obj.y1);
  ctx.lineTo(obj.x2, obj.y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * 绘制整个版面。调用前可已设置 DPR 变换；本函数内部再按 pxPerMm 缩放。
 * 原点为板面左上角，Y 轴向下（与 DOM/Canvas 一致）。
 */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: DesignScene,
  pxPerMm: number,
  opts: DrawSceneOptions = {},
): void {
  ctx.save();
  ctx.scale(pxPerMm, pxPerMm);
  for (const obj of scene.objects) {
    const color = resolveColor(obj, opts);
    switch (obj.type) {
      case 'text':
        drawText(ctx, obj, color);
        break;
      case 'logo':
        drawLogo(ctx, obj, color);
        break;
      case 'qr':
        drawQr(ctx, obj, color);
        break;
      case 'scale':
        drawScale(ctx, obj, color);
        break;
      case 'line':
        drawLine(ctx, obj, color);
        break;
    }
  }
  ctx.restore();
}

/** 把版面栅格化为二值遮罩（1=图形），用于 SDF 与 WebGL 纹理 */
export function rasterizeMask(
  scene: DesignScene,
  widthMm: number,
  heightMm: number,
  pxPerMm: number,
): { canvas: HTMLCanvasElement; width: number; height: number; mask: Uint8Array } {
  const w = Math.max(64, Math.round(widthMm * pxPerMm));
  const h = Math.max(64, Math.round(heightMm * pxPerMm));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);
  drawScene(ctx, scene, pxPerMm, { monochrome: '#ffffff' });
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4] > 127 ? 1 : 0;
  return { canvas, width: w, height: h, mask };
}

/** 生成工单缩略图 dataURL（用于工单卡片） */
export function renderThumbnail(scene: DesignScene, widthMm: number, heightMm: number, maxPx = 320): string {
  const ppm = Math.min(maxPx / widthMm, maxPx / heightMm);
  const { canvas } = rasterizeMask(scene, widthMm, heightMm, ppm);
  // 遮罩是白图黑底，缩略图改为浅底墨图：直接再画一次彩色到新画布
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, out.width, out.height);
  grad.addColorStop(0, '#e9edf2');
  grad.addColorStop(1, '#cfd6de');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, out.width, out.height);
  drawScene(ctx, scene, ppm, {});
  return out.toDataURL('image/png');
}
