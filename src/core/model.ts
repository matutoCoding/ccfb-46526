/**
 * 蚀刻工艺核心模型（纯 TypeScript，无 DOM 依赖，可在 Node 校验脚本中直接运行）
 *
 * 模型约定（与界面、SVG/Canvas 渲染、WebGL 着色器完全一致）：
 *  1. 蚀刻速率 v = v_ref · f(C) · f(T) · f(材质)，深度 d_实际 = v · t。
 *  2. 侧蚀比 R = 单边侧蚀量 u / 蚀刻深度 d（经验标定公式，随浓度/温度/材质变化）。
 *  3. 成品线宽前向模型：
 *       W出 = W片 + sgn(polarity) · 2 · R · d + b
 *     - recess（凹刻填漆）：sgn = +1，侧蚀使槽口变宽，补偿需收窄菲林；
 *     - raised（凸刻保留线）：sgn = -1，侧蚀使保留线变细，补偿需加宽菲林；
 *     - b 为显微镜标定的系统线宽偏差 calibBiasMm。
 *  4. 自动补偿 = 对目标 Wt 反解 W片*（二分法），并校验菲林极限与工艺可行性。
 *
 * 验收指标：补偿后「预测成品线宽」与目标的误差 |Wp - Wt| ≤ 0.02 mm。
 */

import type {
  CompensationPlan,
  DesignObject,
  FeatureComp,
  FeatureRisk,
  LogoMark,
  ProcessContext,
  WorkOrder,
} from './types';
import { qrMatrixSize } from './qr-matrix';
import { logoMinStrokeMm } from './logos';

/** 菲林/照排可稳定输出的最小线宽 mm */
export const MIN_FILM_WIDTH_MM = 0.05;
/** 核心验收公差 mm */
export const ACCURACY_TOLERANCE_MM = 0.02;

const T_REF_K = 40 + 273.15; // 参考温度 40°C
const C_REF_BE = 38; // 参考浓度 38 °Bé
/** Arrhenius 系数 Ea/R（K），蚀刻速率温度项（Ea≈46 kJ/mol） */
const EA_RATE_K = 46000 / 8.314462618;
/** 侧蚀比温度项系数（Ea≈14 kJ/mol，侧蚀对温度更温和） */
const EA_RATIO_K = 14000 / 8.314462618;
/** 参考工况下 304/316 的垂直蚀刻速率 mm/s（FeCl3，经验标定默认值） */
const RATE_REF_MM_S: Record<'304' | '316', number> = {
  '304': 0.00135,
  '316': 0.0011,
};
/** 参考工况下的基础侧蚀比 R0 = u/d（对应蚀刻因子 EF≈1.7~1.8） */
const R_RATIO_BASE: Record<'304' | '316', number> = {
  '304': 0.55,
  '316': 0.6,
};

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function roundTo(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function fmtMm(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

/** 垂直蚀刻速率 mm/s */
export function etchRateMmS(p: ProcessContext): number {
  const tempK = p.temperatureC + 273.15;
  const fT = Math.exp(EA_RATE_K * (1 / T_REF_K - 1 / tempK));
  const fC = Math.pow(p.concentrationBe / C_REF_BE, 1.7);
  return RATE_REF_MM_S[p.material] * fC * fT;
}

/** 侧蚀比 R（单边侧蚀量 / 深度），限制在合理工艺区间 */
export function sideRatio(p: ProcessContext): number {
  const tempK = p.temperatureC + 273.15;
  const fT = Math.exp(EA_RATIO_K * (1 / T_REF_K - 1 / tempK));
  const fC = Math.pow(p.concentrationBe / C_REF_BE, -0.22);
  return clamp(R_RATIO_BASE[p.material] * fT * fC, 0.35, 1.35);
}

export interface DerivedProcess {
  rateMmS: number;
  /** 由速率×时间预测的实际蚀刻深度 */
  depthActualMm: number;
  /** 达到目标深度所需推荐时间 s */
  timeRecommendedSec: number;
  /** 实际深度 - 目标深度 */
  depthDeviationMm: number;
  sideRatio: number;
  /** 单边侧蚀量 u = R·d_actual */
  undercutMm: number;
  /** 前向模型符号：recess +1 / raised -1 */
  etchSign: 1 | -1;
  /** 补偿轮廓偏移 c = -sgn·u - b/2（作用于设计轮廓生成菲林） */
  offsetMm: number;
}

export function deriveProcess(p: ProcessContext): DerivedProcess {
  const rate = etchRateMmS(p);
  const depthActual = rate * p.timeSec;
  const R = sideRatio(p);
  const u = R * depthActual;
  const etchSign: 1 | -1 = p.polarity === 'recess' ? 1 : -1;
  // 线性模型下 Wf* = Wt - sgn·2u - b，轮廓单边偏移 c = (Wf* - Wt)/2
  const offset = -etchSign * u - p.calibBiasMm / 2;
  return {
    rateMmS: rate,
    depthActualMm: depthActual,
    timeRecommendedSec: p.depthMm / rate,
    depthDeviationMm: depthActual - p.depthMm,
    sideRatio: R,
    undercutMm: u,
    etchSign,
    offsetMm: offset,
  };
}

/**
 * 前向预测：给定菲林线宽 Wf 与工艺，预测成品线宽 Wp。
 */
export function predictFinishedWidth(filmWidthMm: number, p: ProcessContext, d?: DerivedProcess): number {
  const dd = d ?? deriveProcess(p);
  return filmWidthMm + dd.etchSign * 2 * dd.undercutMm + p.calibBiasMm;
}

/**
 * 补偿反解：求菲林线宽 Wf* 使 predictFinishedWidth(Wf*) = targetMm。
 * 线性模型有解析解，这里用二分法求解（与界面/审计共用同一数值路径，便于扩展非线性模型）。
 */
export function solveFilmWidth(targetMm: number, p: ProcessContext, d?: DerivedProcess): number {
  const dd = d ?? deriveProcess(p);
  const lo = 1e-4;
  const hi = 10;
  // 前向函数对 Wf 单调递增（斜率 1）
  let a = lo;
  let b = hi;
  for (let i = 0; i < 80; i++) {
    const mid = (a + b) / 2;
    const w = predictFinishedWidth(mid, p, dd);
    if (w < targetMm) a = mid;
    else b = mid;
  }
  return (a + b) / 2;
}

/** recess 极性下，给定目标线宽与工艺，可补偿的最大蚀刻深度（超过则菲林线宽低于极限） */
export function maxFeasibleDepthForTarget(targetMm: number, p: ProcessContext): number {
  const R = sideRatio(p);
  if (p.polarity !== 'recess') return 0.4; // raised 加宽菲林，不受此约束
  const bound = (targetMm - MIN_FILM_WIDTH_MM - p.calibBiasMm) / (2 * R);
  return clamp(bound, 0, 0.6);
}

export interface FeatureDescriptor {
  id: string;
  label: string;
  kind: FeatureComp['kind'];
  /** 目标成品线宽 mm */
  widthMm: number;
}

/** 按字号/字重估算中文/拉丁文字的等效笔画线宽（mm） */
export function estimateTextStrokeMm(obj: { fontMm: number; bold?: boolean; targetStrokeMm?: number }): number {
  if (typeof obj.targetStrokeMm === 'number' && obj.targetStrokeMm > 0) return obj.targetStrokeMm;
  const ratio = obj.bold ? 0.17 : 0.115;
  return clamp(obj.fontMm * ratio, 0.05, obj.fontMm * 0.32);
}

/** 枚举版面中所有参与线宽补偿核算的关键线条特征 */
export function enumerateFeatures(scene: WorkOrder['scene']): FeatureDescriptor[] {
  const out: FeatureDescriptor[] = [];
  for (const obj of scene.objects) {
    switch (obj.type) {
      case 'line':
        out.push({
          id: obj.id,
          label: `${obj.name ?? '直线'}（${fmtMm(obj.widthMm, 2)}mm）`,
          kind: 'line',
          widthMm: obj.widthMm,
        });
        break;
      case 'text': {
        const w = estimateTextStrokeMm(obj);
        const snippet = obj.text.replace(/\s+/g, ' ').slice(0, 10);
        out.push({
          id: obj.id,
          label: `文字「${snippet}」笔画 ≈${fmtMm(w)}mm`,
          kind: 'text',
          widthMm: w,
        });
        break;
      }
      case 'logo': {
        const w = logoMinStrokeMm(obj.mark, obj.sizeMm);
        out.push({
          id: obj.id,
          label: `Logo·${LOGO_LABEL[obj.mark]} 最细线条 ≈${fmtMm(w, 2)}mm`,
          kind: 'logo',
          widthMm: w,
        });
        break;
      }
      case 'qr': {
        const n = qrMatrixSize(obj.data, obj.ecLevel ?? 'M');
        const moduleMm = obj.sizeMm / (n + 8); // 两侧各 4 模块静区
        out.push({
          id: obj.id,
          label: `二维码 ${n}×${n} 模块，单模块 ≈${fmtMm(moduleMm)}mm`,
          kind: 'qr-module',
          widthMm: moduleMm,
        });
        break;
      }
      case 'scale': {
        const majorN = obj.majorCount + 1;
        const minorN = obj.majorCount * (obj.ticksPerMajor - 1);
        const majorW = obj.majorTickWidthMm ?? obj.tickWidthMm * 1.5;
        const baseW = obj.baselineWidthMm ?? obj.tickWidthMm;
        out.push({
          id: `${obj.id}:tick-minor`,
          label: `${obj.name ?? '刻度'} 细分刻度线 ×${minorN}，线宽 ${fmtMm(obj.tickWidthMm, 2)}mm`,
          kind: 'scale-tick-minor',
          widthMm: obj.tickWidthMm,
        });
        out.push({
          id: `${obj.id}:tick-major`,
          label: `${obj.name ?? '刻度'} 主刻度线 ×${majorN}，线宽 ${fmtMm(majorW, 2)}mm`,
          kind: 'scale-tick-major',
          widthMm: majorW,
        });
        out.push({
          id: `${obj.id}:baseline`,
          label: `${obj.name ?? '刻度'} 基线，线宽 ${fmtMm(baseW, 2)}mm`,
          kind: 'scale-baseline',
          widthMm: baseW,
        });
        break;
      }
    }
  }
  return out;
}

export const LOGO_LABEL: Record<LogoMark, string> = {
  gear: '齿轮',
  drop: '液滴',
  cross: '十字',
  triangle: '警示三角',
  star: '星形',
  wave: '波浪',
  bolt: '闪电',
  shield: '盾牌',
  flame: '火焰',
  cube: '立方体',
};

/** 评估单个特征的补偿结果与风险 */
export function analyzeFeature(fd: FeatureDescriptor, p: ProcessContext, d?: DerivedProcess): FeatureComp {
  const dd = d ?? deriveProcess(p);
  const target = fd.widthMm;
  const uncompensated = predictFinishedWidth(target, p, dd);
  const film = solveFilmWidth(target, p, dd);
  const predicted = predictFinishedWidth(film, p, dd);
  const error = predicted - target;
  const filmFeasible = film >= MIN_FILM_WIDTH_MM;

  let risk: FeatureRisk = 'ok';
  let message: string;

  if (!filmFeasible) {
    risk = 'infeasible';
    const dMax = maxFeasibleDepthForTarget(target, p);
    message =
      `补偿后菲林线宽仅 ${fmtMm(film)}mm，低于照排极限 ${MIN_FILM_WIDTH_MM}mm：` +
      `当前深度 ${fmtMm(dd.depthActualMm)}mm 下侧蚀量 ${fmtMm(dd.undercutMm)}mm 过大。` +
      `请把蚀刻深度降到 ≤ ${fmtMm(dMax, 3)}mm（或加粗该线条）。`;
  } else if (target < p.minFinishedMm) {
    risk = 'thin';
    message = `目标线宽 ${fmtMm(target)}mm 低于车间最小可靠线宽 ${fmtMm(p.minFinishedMm, 2)}mm，批量蚀刻易断，建议加粗或改浅蚀。`;
  } else if (p.polarity === 'raised' && uncompensated < p.minFinishedMm) {
    risk = 'thin';
    message =
      `不补偿时侧蚀后成品仅 ${fmtMm(uncompensated)}mm（< ${fmtMm(p.minFinishedMm, 2)}mm），细线会断；` +
      `已按侧蚀量把菲林加宽到 ${fmtMm(film)}mm。`;
  } else if (p.polarity === 'recess' && uncompensated - target > 0.05) {
    risk = 'coarse';
    message =
      `不补偿槽口将偏粗 ${fmtMm(uncompensated - target)}mm，客户会觉得字发虚；` +
      `已把菲林收窄到 ${fmtMm(film)}mm，补偿后预测 ${fmtMm(predicted)}mm。`;
  } else {
    message = `补偿后菲林 ${fmtMm(film)}mm → 预测成品 ${fmtMm(predicted)}mm，误差 ${fmtMm(Math.abs(error), 5)}mm。`;
  }

  return {
    featureId: fd.id,
    label: fd.label,
    kind: fd.kind,
    targetMm: target,
    filmMm: film,
    predictedMm: predicted,
    errorMm: error,
    uncompensatedMm: uncompensated,
    risk,
    message,
  };
}

/** 为整张工单生成补偿方案（所有特征统一偏移 + 逐特征核算） */
export function planCompensation(order: WorkOrder): CompensationPlan {
  const p: ProcessContext = { ...order.process, material: order.plate.material };
  const d = deriveProcess(p);
  const descriptors = enumerateFeatures(order.scene);
  const results = descriptors.map((fd) => analyzeFeature(fd, p, d));
  const maxErrorMm = results.reduce((m, r) => Math.max(m, Math.abs(r.errorMm)), 0);
  const passed =
    results.length > 0 &&
    results.every((r) => r.risk !== 'infeasible') &&
    maxErrorMm <= ACCURACY_TOLERANCE_MM;
  return {
    applied: true,
    appliedAt: new Date().toISOString(),
    offsetMm: d.offsetMm,
    undercutMm: d.undercutMm,
    sideRatio: d.sideRatio,
    depthUsedMm: d.depthActualMm,
    rateMmS: d.rateMmS,
    depthDeviationMm: d.depthDeviationMm,
    results,
    maxErrorMm,
    passed,
  };
}

/**
 * 设计稿在「当前工艺、尚未补偿」状态下的红线预警（供版面编辑器/2D 校验图使用）。
 * 返回 red=true 表示该特征按当前参数直接出片会断线或无法补偿。
 */
export function designFeatureRed(fd: FeatureDescriptor, p: ProcessContext): { red: boolean; reason: string } {
  const comp = analyzeFeature(fd, p);
  if (comp.risk === 'infeasible') return { red: true, reason: comp.message };
  if (comp.risk === 'thin') return { red: true, reason: comp.message };
  return { red: false, reason: comp.message };
}

/** 统计场景中对象数量等辅助 */
export function countObjects(scene: WorkOrder['scene']): number {
  return scene.objects.length;
}

export function objectBounds(obj: DesignObject): { x: number; y: number; w: number; h: number } {
  switch (obj.type) {
    case 'text': {
      const fs = obj.fontMm;
      const approxW = obj.text.length * fs * (obj.font === 'mono' ? 0.62 : 0.92) + (obj.letterSpacingMm ?? 0) * Math.max(0, obj.text.length - 1);
      return { x: obj.x, y: obj.y, w: approxW, h: fs * 1.25 };
    }
    case 'logo':
    case 'qr':
      return { x: obj.x, y: obj.y, w: obj.sizeMm, h: obj.sizeMm };
    case 'scale': {
      const len = obj.orientation === 'h' ? obj.lengthMm : 0;
      const thick = obj.tickLenMajorMm ?? 5;
      return obj.orientation === 'h'
        ? { x: obj.x, y: obj.y - 1, w: obj.lengthMm, h: (obj.labelFontMm ?? 2.6) + thick + 2 }
        : { x: obj.x - thick - (obj.labelFontMm ?? 2.6) - 1, y: obj.y, w: thick + (obj.labelFontMm ?? 2.6) + 2, h: obj.lengthMm };
    }
    case 'line': {
      const x = Math.min(obj.x1, obj.x2);
      const y = Math.min(obj.y1, obj.y2);
      return { x, y, w: Math.abs(obj.x2 - obj.x1) + obj.widthMm, h: Math.abs(obj.y2 - obj.y1) + obj.widthMm };
    }
  }
}
