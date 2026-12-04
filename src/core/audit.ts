/**
 * 补偿精度审计：对全部工单与参数网格执行
 *   目标 Wt → 反解菲林 Wf* → 前向预测 Wp → |Wp - Wt|
 * 核心验收：可行工况下最大误差 ≤ 0.02mm。
 * 浏览器「工艺参数」页的校验面板与 `npm run verify` 命令行闸门共用本模块。
 */
import type { ProcessContext, WorkOrder } from './types';
import { ACCURACY_TOLERANCE_MM, analyzeFeature, deriveProcess, planCompensation, solveFilmWidth, predictFinishedWidth, MIN_FILM_WIDTH_MM } from './model';

export interface GridCase {
  label: string;
  targetMm: number;
  polarity: ProcessContext['polarity'];
  params: ProcessContext;
}

export interface OrderAuditRow {
  code: string;
  title: string;
  featureCount: number;
  maxErrorMm: number;
  infeasibleCount: number;
  passed: boolean;
}

export interface AuditReport {
  toleranceMm: number;
  orderRows: OrderAuditRow[];
  ordersPassed: boolean;
  gridTotal: number;
  gridFeasible: number;
  gridMaxErrorMm: number;
  gridFailures: string[];
  /** 解析解与二分法解的最大偏差（mm） */
  solverDeltaMaxMm: number;
  overallPassed: boolean;
}

function baseParams(over: Partial<ProcessContext>): ProcessContext {
  return {
    material: '304',
    depthMm: 0.12,
    concentrationBe: 38,
    temperatureC: 40,
    timeSec: 90,
    polarity: 'recess',
    calibBiasMm: 0,
    minFinishedMm: 0.12,
    paintColor: '#14161a',
    paintGloss: 'satin',
    lightAzimuthDeg: 35,
    lightElevationDeg: 52,
    envIntensity: 1,
    ...over,
  };
}

/** 参数网格：深度/浓度/温度/材质/极性/目标线宽全覆盖 */
export function buildGridCases(): GridCase[] {
  const depths = [0.05, 0.08, 0.12, 0.18, 0.25, 0.35];
  const concs = [28, 38, 45];
  const temps = [25, 40, 55];
  const materials: Array<ProcessContext['material']> = ['304', '316'];
  const polarities: Array<ProcessContext['polarity']> = ['recess', 'raised'];
  const targets = [0.08, 0.1, 0.12, 0.15, 0.2, 0.3, 0.5];
  const cases: GridCase[] = [];
  for (const material of materials) {
    for (const depth of depths) {
      for (const c of concs) {
        for (const t of temps) {
          // 时间与目标深度联动，保证 depthActual ≈ depth
          const p0 = baseParams({ material, concentrationBe: c, temperatureC: t, depthMm: depth });
          const rate = deriveProcess(p0).rateMmS;
          const timeSec = Math.max(10, Math.round(depth / rate));
          for (const polarity of polarities) {
            const params = baseParams({ material, concentrationBe: c, temperatureC: t, depthMm: depth, timeSec, polarity });
            for (const target of targets) {
              cases.push({
                label: `${material} d=${depth} C=${c} T=${t} ${polarity} Wt=${target}`,
                targetMm: target,
                polarity,
                params,
              });
            }
          }
        }
      }
    }
  }
  return cases;
}

export function runAccuracyAudit(orders: WorkOrder[]): AuditReport {
  // 1) 工单级：用与「一键补偿」完全相同的 planCompensation
  const orderRows: OrderAuditRow[] = orders.map((o) => {
    const plan = planCompensation(o);
    return {
      code: o.code,
      title: o.title,
      featureCount: plan.results.length,
      maxErrorMm: plan.maxErrorMm,
      infeasibleCount: plan.results.filter((r) => r.risk === 'infeasible').length,
      passed: plan.passed,
    };
  });
  const ordersPassed = orderRows.every((r) => r.passed);

  // 2) 网格级
  const cases = buildGridCases();
  let gridFeasible = 0;
  let gridMaxError = 0;
  let solverDeltaMax = 0;
  const gridFailures: string[] = [];

  for (const c of cases) {
    const p = c.params;
    const d = deriveProcess(p);
    // 解析解对照（仅在补偿菲林线宽物理可行时比较；不可行工况由红线拦截）
    const analytic = c.targetMm - d.etchSign * 2 * d.undercutMm - p.calibBiasMm;
    const numeric = solveFilmWidth(c.targetMm, p, d);
    if (analytic >= MIN_FILM_WIDTH_MM) {
      solverDeltaMax = Math.max(solverDeltaMax, Math.abs(analytic - numeric));
    }

    const comp = analyzeFeature({ id: 'grid', label: c.label, kind: 'line', widthMm: c.targetMm }, p, d);
    if (comp.risk === 'infeasible') continue; // 物理不可补偿工况，由 UI 标红拦截
    gridFeasible++;
    const err = Math.abs(comp.errorMm);
    gridMaxError = Math.max(gridMaxError, err);
    if (err > ACCURACY_TOLERANCE_MM) {
      gridFailures.push(`${c.label}: 误差 ${err.toFixed(5)}mm`);
    }
  }

  return {
    toleranceMm: ACCURACY_TOLERANCE_MM,
    orderRows,
    ordersPassed,
    gridTotal: cases.length,
    gridFeasible,
    gridMaxErrorMm: gridMaxError,
    gridFailures,
    solverDeltaMaxMm: solverDeltaMax,
    overallPassed: ordersPassed && gridFailures.length === 0 && gridMaxError <= ACCURACY_TOLERANCE_MM,
  };
}

/** 单工单实时校验摘要（工艺页用） */
export function auditOrderLive(order: WorkOrder) {
  const plan = planCompensation(order);
  return { plan, report: runAccuracyAudit([order]) };
}

export { predictFinishedWidth };
