/**
 * 内置 Logo 矢量定义：所有图形在 100×100 的逻辑坐标系中描述，
 * 渲染时按 sizeMm/100 缩放。Canvas2D 用 Path2D 消费 d，SVG 直接输出 d。
 * shapes 中 kind='fill' 为填充路径（evenodd 支持挖空），kind='stroke' 为描边路径，
 * width 为 100 坐标系下的描边宽度。
 */
import type { LogoMark } from './types';

export interface LogoShape {
  d: string;
  kind: 'fill' | 'stroke';
  width?: number;
}

function gearPath(teeth: number, rOut: number, rRoot: number, rHole: number): string {
  const cx = 50;
  const cy = 50;
  const step = (Math.PI * 2) / teeth;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const pts: Array<[number, number]> = [
      [rRoot, a0 + step * 0.0],
      [rOut, a0 + step * 0.18],
      [rOut, a0 + step * 0.42],
      [rRoot, a0 + step * 0.6],
      [rRoot, a0 + step * 1.0],
    ];
    pts.forEach(([r, a], j) => {
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      d += `${i === 0 && j === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)} `;
    });
  }
  d += 'Z ';
  // 中心孔（evenodd 挖空）
  d += `M${cx + rHole} ${cy} A${rHole} ${rHole} 0 1 0 ${cx - rHole} ${cy} A${rHole} ${rHole} 0 1 0 ${cx + rHole} ${cy} Z`;
  return d;
}

const waveLine = (yBase: number): string =>
  `M8 ${yBase} C 20 ${yBase - 12}, 30 ${yBase - 12}, 42 ${yBase} S 64 ${yBase + 12}, 76 ${yBase} S 92 ${yBase - 10}, 94 ${yBase}`;

export const LOGOS: Record<LogoMark, LogoShape[]> = {
  gear: [{ d: gearPath(9, 47, 37, 13), kind: 'fill' }],
  drop: [
    {
      d: 'M50 5 C50 5 83 43 83 66 A33 33 0 1 1 17 66 C17 43 50 5 50 5 Z',
      kind: 'fill',
    },
  ],
  cross: [
    {
      d: 'M38 8 H62 V38 H92 V62 H62 V92 H38 V62 H8 V38 H38 Z',
      kind: 'fill',
    },
  ],
  triangle: [
    // 线框警示三角 + 感叹号（同色描边，露出板面底色）
    { d: 'M50 9 L92 86 H8 Z', kind: 'stroke', width: 8 },
    { d: 'M50 30 V57 M50 70 V73', kind: 'stroke', width: 9 },
  ],
  star: [
    {
      d: 'M50 5 L61.8 37.2 L96 37.8 L68.7 58.6 L78.9 91.2 L50 71.8 L21.1 91.2 L31.3 58.6 L4 37.8 L38.2 37.2 Z',
      kind: 'fill',
    },
  ],
  wave: [
    { d: waveLine(30), kind: 'stroke', width: 8 },
    { d: waveLine(52), kind: 'stroke', width: 8 },
    { d: waveLine(74), kind: 'stroke', width: 8 },
  ],
  bolt: [
    {
      d: 'M57 4 L20 56 H44 L38 96 L82 40 H56 L64 4 Z',
      kind: 'fill',
    },
  ],
  shield: [
    {
      d: 'M50 5 L90 19 V52 C90 74 73 89 50 96 C27 89 10 74 10 52 V19 Z',
      kind: 'stroke',
      width: 7,
    },
    { d: 'M31 51 L45 65 L71 37', kind: 'stroke', width: 9 },
  ],
  flame: [
    {
      d: 'M50 4 C58 20 74 28 78 46 C82 66 68 92 50 94 C32 92 18 66 22 46 C25 32 36 26 40 14 C44 26 47 30 50 34 C52 24 50 14 50 4 Z',
      kind: 'fill',
    },
  ],
  cube: [
    { d: 'M50 8 L90 29 V71 L50 92 L10 71 V29 Z', kind: 'stroke', width: 7 },
    { d: 'M10 29 L50 51 L90 29 M50 51 V92', kind: 'stroke', width: 7 },
  ],
};

/**
 * 推算 Logo 在实际尺寸下的最细等效线条宽度（mm），用于线宽补偿核算。
 * 描边图形直接取 stroke-width 缩放；填充图形取尺寸的 8.5% 作为最细实体特征经验下限。
 */
export function logoMinStrokeMm(mark: LogoMark, sizeMm: number): number {
  let min = Infinity;
  for (const shape of LOGOS[mark]) {
    if (shape.kind === 'stroke') {
      min = Math.min(min, ((shape.width ?? 6) / 100) * sizeMm);
    } else {
      min = Math.min(min, sizeMm * 0.085);
    }
  }
  return Math.max(0.05, min);
}
