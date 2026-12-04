/**
 * 版面 → 独立 SVG 字符串（出片矢量文件）。
 * 补偿通过 feMorphology 对整版轮廓做统一偏移（radius=|c|，erode/dilate），
 * 与 SDF 形态学管线、model.ts 的 2c 线宽变化完全等价；文字仍为可编辑 <text>。
 */
import type { WorkOrder } from './types';
import { LOGOS } from './logos';
import { qrMatrix } from './qr-matrix';
import { FONT_STACK, textFontCss } from './render2d';
import { fmtMm } from './model';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colorOf(obj: { color?: string }): string {
  return obj.color ?? '#000000'; // 出片一律黑色
}

function textToSvg(obj: Extract<WorkOrder['scene']['objects'][number], { type: 'text' }>): string {
  const weight = obj.bold || obj.font === 'bold' ? 700 : 400;
  const anchor = obj.align === 'center' ? 'middle' : obj.align === 'right' ? 'end' : 'start';
  const ls = obj.letterSpacingMm ?? 0;
  return (
    `  <text x="${fmtMm(obj.x, 3)}" y="${fmtMm(obj.y, 3)}" ` +
    `font-family='${FONT_STACK[obj.font]}' font-size="${fmtMm(obj.fontMm, 3)}" font-weight="${weight}" ` +
    `text-anchor="${anchor}" dominant-baseline="hanging"${ls ? ` letter-spacing="${fmtMm(ls, 3)}"` : ''} ` +
    `fill="#000">${escXml(obj.text)}</text>\n`
  );
}

function logoToSvg(obj: Extract<WorkOrder['scene']['objects'][number], { type: 'logo' }>): string {
  const s = obj.sizeMm / 100;
  let inner = '';
  for (const shape of LOGOS[obj.mark]) {
    if (shape.kind === 'fill') {
      inner += `    <path d="${shape.d}" fill="#000" fill-rule="evenodd"/>\n`;
    } else {
      inner += `    <path d="${shape.d}" fill="none" stroke="#000" stroke-width="${shape.width ?? 6}" stroke-linecap="round" stroke-linejoin="round"/>\n`;
    }
  }
  return `  <g transform="translate(${fmtMm(obj.x, 3)} ${fmtMm(obj.y, 3)}) scale(${fmtMm(s, 5)})">\n${inner}  </g>\n`;
}

function qrToSvg(obj: Extract<WorkOrder['scene']['objects'][number], { type: 'qr' }>): string {
  const matrix = qrMatrix(obj.data, obj.ecLevel ?? 'M');
  const quiet = 4;
  const modules = matrix.size + quiet * 2;
  const m = obj.sizeMm / modules;
  let rects = '';
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.dark[r * matrix.size + c]) {
        rects += `    <rect x="${fmtMm(obj.x + (c + quiet) * m, 4)}" y="${fmtMm(obj.y + (r + quiet) * m, 4)}" width="${fmtMm(m, 4)}" height="${fmtMm(m, 4)}"/>\n`;
      }
    }
  }
  return `  <g fill="#000">\n${rects}  </g>\n`;
}

function scaleToSvg(obj: Extract<WorkOrder['scene']['objects'][number], { type: 'scale' }>): string {
  const majorLen = obj.tickLenMajorMm ?? 4.6;
  const minorLen = obj.tickLenMinorMm ?? 2.4;
  const majorW = obj.majorTickWidthMm ?? obj.tickWidthMm * 1.5;
  const baseW = obj.baselineWidthMm ?? obj.tickWidthMm;
  const labelFont = obj.labelFontMm ?? 2.6;
  const majorEvery = obj.ticksPerMajor;
  const totalTicks = obj.majorCount * majorEvery + 1;
  let out = '';
  const line = (x1: number, y1: number, x2: number, y2: number, w: number) =>
    `  <line x1="${fmtMm(x1, 3)}" y1="${fmtMm(y1, 3)}" x2="${fmtMm(x2, 3)}" y2="${fmtMm(y2, 3)}" stroke="#000" stroke-width="${fmtMm(w, 3)}"/>\n`;

  if (obj.orientation === 'h') {
    out += line(obj.x, obj.y, obj.x + obj.lengthMm, obj.y, baseW);
    for (let i = 0; i < totalTicks; i++) {
      const px = obj.x + (i / (totalTicks - 1)) * obj.lengthMm;
      const isMajor = i % majorEvery === 0;
      out += line(px, obj.y, px, obj.y + (isMajor ? majorLen : minorLen), isMajor ? majorW : obj.tickWidthMm);
      if (isMajor && obj.showLabels !== false) {
        const k = i / majorEvery;
        const label = obj.labels?.[k] ?? String(k);
        out += `  <text x="${fmtMm(px, 3)}" y="${fmtMm(obj.y + majorLen + 0.7, 3)}" font-family='${FONT_STACK.sans}' font-size="${labelFont}" text-anchor="middle" dominant-baseline="hanging" fill="#000">${escXml(label)}</text>\n`;
      }
    }
  } else {
    out += line(obj.x, obj.y, obj.x, obj.y + obj.lengthMm, baseW);
    for (let i = 0; i < totalTicks; i++) {
      const py = obj.y + (i / (totalTicks - 1)) * obj.lengthMm;
      const isMajor = i % majorEvery === 0;
      out += line(obj.x, py, obj.x + (isMajor ? majorLen : minorLen), py, isMajor ? majorW : obj.tickWidthMm);
      if (isMajor && obj.showLabels !== false) {
        const k = i / majorEvery;
        const label = obj.labels?.[k] ?? String(k);
        out += `  <text x="${fmtMm(obj.x - majorLen - 0.8, 3)}" y="${fmtMm(py, 3)}" font-family='${FONT_STACK.sans}' font-size="${labelFont}" text-anchor="end" dominant-baseline="middle" fill="#000">${escXml(label)}</text>\n`;
      }
    }
  }
  return out;
}

export interface SvgExportOptions {
  /** 补偿轮廓偏移 c（mm，带符号）；0/undefined = 原始设计 */
  offsetMm?: number;
  /** 是否带白色底（默认 true，便于预览；菲林 RIP 只取黑色几何） */
  whiteBackground?: boolean;
}

/** 生成工单的出片 SVG 字符串 */
export function orderToFilmSvg(order: WorkOrder, opts: SvgExportOptions = {}): string {
  const { widthMm: W, heightMm: H } = order.plate;
  const c = opts.offsetMm ?? order.compensation?.offsetMm ?? 0;
  const whiteBg = opts.whiteBackground ?? true;

  let body = '';
  for (const obj of order.scene.objects) {
    switch (obj.type) {
      case 'text':
        body += textToSvg(obj);
        break;
      case 'logo':
        body += logoToSvg(obj);
        break;
      case 'qr':
        body += qrToSvg(obj);
        break;
      case 'scale':
        body += scaleToSvg(obj);
        break;
      case 'line':
        body += `  <line x1="${fmtMm(obj.x1, 3)}" y1="${fmtMm(obj.y1, 3)}" x2="${fmtMm(obj.x2, 3)}" y2="${fmtMm(obj.y2, 3)}" stroke="#000" stroke-width="${fmtMm(obj.widthMm, 3)}"/>\n`;
        break;
    }
  }

  const filterDef =
    Math.abs(c) > 1e-6
      ? `<defs>\n  <filter id="etch-comp" x="-3%" y="-3%" width="106%" height="106%" color-interpolation-filters="sRGB">\n` +
        `    <feMorphology in="SourceGraphic" operator="${c < 0 ? 'erode' : 'dilate'}" radius="${fmtMm(Math.abs(c), 4)}"/>\n` +
        `  </filter>\n</defs>\n`
      : '';
  const wrapped = Math.abs(c) > 1e-6 ? `\n<g filter="url(#etch-comp)">\n${body}</g>\n` : body;

  const meta =
    `<!-- 工单 ${order.code} ${order.title} | 材质 ${order.plate.material} ${order.plate.thicknessMm}mm ${order.plate.finish === 'brushed' ? '拉丝' : '镜面'} | ` +
    `蚀刻深度 ${order.process.depthMm}mm 浓度 ${order.process.concentrationBe}°Bé ${order.process.temperatureC}°C ${order.process.timeSec}s | ` +
    `极性 ${order.process.polarity === 'recess' ? '凹刻' : '凸刻'} | 侧蚀比 R=${order.compensation?.sideRatio?.toFixed(3) ?? '—'} ` +
    `单边侧蚀 u=${order.compensation?.undercutMm?.toFixed(3) ?? '—'}mm | 补偿偏移 c=${c.toFixed(4)}mm | ` +
    `补偿后最大预测线宽误差 ${order.compensation?.maxErrorMm?.toFixed(5) ?? '—'}mm (公差 0.02mm) -->\n`;

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmtMm(W, 2)}mm" height="${fmtMm(H, 2)}mm" viewBox="0 0 ${fmtMm(W, 3)} ${fmtMm(H, 3)}" shape-rendering="geometricPrecision">\n` +
    meta +
    filterDef +
    (whiteBg ? `  <rect x="0" y="0" width="${fmtMm(W, 3)}" height="${fmtMm(H, 3)}" fill="#ffffff"/>\n` : '') +
    wrapped +
    `</svg>\n`
  );
}

/** 供页面读取文本字体栈（避免未使用告警） */
export { textFontCss };
