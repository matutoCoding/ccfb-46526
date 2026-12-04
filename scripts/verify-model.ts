/**
 * 补偿精度验收闸门（Node 运行，由 package.json 的 `npm run verify` 经 esbuild 打包执行）。
 *
 * 验收项：
 *  A. 内置十个测试铭牌：每张工单逐特征执行 目标 Wt → 反解 Wf* → 前向预测 Wp，
 *     所有（物理可行的）补偿结果 |Wp - Wt| ≤ 0.02mm；
 *  B. 参数网格（材质×深度×浓度×温度×极性×目标线宽，约 1500 例）可行工况同样达标；
 *  C. 二分反解与独立暴力扫描最优解一致（验证反解路径正确）；
 *  D. 十个铭牌中的二维码矩阵可被 jsQR 回读且内容一致；
 *  E. SDF 距离场与形态学偏移的基本性质自检。
 * 任一硬指标失败则进程退出码 1。
 */
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { buildSeedOrders } from '../src/core/seed';
import { runAccuracyAudit, buildGridCases } from '../src/core/audit';
import {
  deriveProcess,
  predictFinishedWidth,
  solveFilmWidth,
  planCompensation,
  ACCURACY_TOLERANCE_MM,
  fmtMm,
} from '../src/core/model';
import { qrMatrix } from '../src/core/qr-matrix';
import { computeSignedSdf } from '../src/core/sdf';

const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures.push(`${name} ${detail}`);
    console.error(`  FAIL  ${name} — ${detail}`);
  }
}

console.log('══════════════════════════════════════════════════════════');
console.log(' 铭牌蚀刻补偿精度验收 · EtchPlate Verify');
console.log(' 公差要求：补偿后预测线宽误差 ≤ 0.02 mm');
console.log('══════════════════════════════════════════════════════════');

const orders = buildSeedOrders();
check('测试铭牌数量 = 10', orders.length === 10, `实际 ${orders.length}`);

/* ───────────────────── A. 十个工单 ───────────────────── */
console.log('\n[A] 十个测试铭牌逐特征补偿核算');
let seedMaxError = 0;
let seedFeatureCount = 0;
let seedInfeasible = 0;
for (const o of orders) {
  const plan = planCompensation(o);
  seedFeatureCount += plan.results.length;
  seedMaxError = Math.max(seedMaxError, plan.maxErrorMm);
  seedInfeasible += plan.results.filter((r) => r.risk === 'infeasible').length;
  const worst = plan.results.reduce((m, r) => (Math.abs(r.errorMm) > Math.abs(m) ? r.errorMm : m), 0);
  const within = plan.results.every((r) => Math.abs(r.errorMm) <= ACCURACY_TOLERANCE_MM);
  console.log(
    `  ${o.code} ${o.title.padEnd(22)} 特征 ${String(plan.results.length).padStart(2)} 项 ` +
    `maxErr=${plan.maxErrorMm.toExponential(2)}mm 不可补偿=${plan.results.filter((r) => r.risk === 'infeasible').length} ` +
    `R=${plan.sideRatio.toFixed(3)} u=${plan.undercutMm.toFixed(3)} c=${plan.offsetMm.toFixed(3)} ` +
    `passed=${plan.passed ? 'yes' : 'NO'}`,
  );
  check(`${o.code} 全部特征误差 ≤ 0.02mm`, within, `worst=${worst.toExponential(3)}`);
  check(`${o.code} 补偿方案通过（无工艺拦截）`, plan.passed, `infeasible=${plan.results.filter((r) => r.risk === 'infeasible').length}`);
}
console.log(`  → 十工单共 ${seedFeatureCount} 个线宽特征，全局最大预测误差 ${seedMaxError.toExponential(3)} mm；工艺拦截 ${seedInfeasible} 项`);
check('十工单全局最大误差 ≤ 0.02mm', seedMaxError <= ACCURACY_TOLERANCE_MM, `max=${seedMaxError}`);

/* ───────────────────── B. 全量审计网格 ───────────────────── */
console.log('\n[B] 参数网格全量审计');
const report = runAccuracyAudit(orders);
console.log(`  网格案例 ${report.gridTotal}，可行 ${report.gridFeasible}，网格最大误差 ${report.gridMaxErrorMm.toExponential(3)} mm`);
console.log(`  二分反解 vs 解析解最大偏差 ${report.solverDeltaMaxMm.toExponential(2)} mm`);
check('网格可行工况最大误差 ≤ 0.02mm', report.gridMaxErrorMm <= ACCURACY_TOLERANCE_MM, `max=${report.gridMaxErrorMm}`);
check('网格无超差失败条目', report.gridFailures.length === 0, report.gridFailures.slice(0, 3).join('；'));
check('二分反解与解析解一致 (<1e-9mm)', report.solverDeltaMaxMm < 1e-9, `delta=${report.solverDeltaMaxMm}`);
check('审计 overallPassed（十工单+网格）', report.overallPassed, JSON.stringify(report.orderRows.map((r) => ({ code: r.code, passed: r.passed, inf: r.infeasibleCount }))));

/* ───────────────────── C. 暴力扫描独立对照 ───────────────────── */
console.log('\n[C] 反解正确性独立对照（暴力扫描 Wf）');
const cases = buildGridCases().filter((c) => {
  const d = deriveProcess(c.params);
  const wfAnalytic = c.targetMm - d.etchSign * 2 * d.undercutMm - c.params.calibBiasMm;
  return wfAnalytic >= 0.05; // 仅可行工况
});
let bruteMaxResidual = 0;
let bruteSolverDelta = 0;
for (const c of cases.slice(0, 60)) {
  const p = c.params;
  const d = deriveProcess(p);
  const wfSolver = solveFilmWidth(c.targetMm, p, d);
  const predSolver = predictFinishedWidth(wfSolver, p, d);
  bruteMaxResidual = Math.max(bruteMaxResidual, Math.abs(predSolver - c.targetMm));
  // 暴力扫描
  let bestW = 0;
  let bestErr = Infinity;
  for (let w = 0.001; w <= 2; w += 1e-4) {
    const err = Math.abs(predictFinishedWidth(w, p, d) - c.targetMm);
    if (err < bestErr) {
      bestErr = err;
      bestW = w;
    }
  }
  bruteSolverDelta = Math.max(bruteSolverDelta, Math.abs(wfSolver - bestW));
}
check('暴力扫描对照：反解残差 ≤ 0.02mm', bruteMaxResidual <= ACCURACY_TOLERANCE_MM, `residual=${bruteMaxResidual.toExponential(2)}`);
check('暴力扫描对照：二分解与扫描最优解偏差 ≤ 1e-3mm（扫描步长）', bruteSolverDelta <= 1e-3, `delta=${bruteSolverDelta.toExponential(2)}`);
console.log(`  抽查 ${Math.min(60, cases.length)} 个可行网格工况`);

/* ───────────────────── D. QR 回读 ───────────────────── */
console.log('\n[D] 十个铭牌二维码矩阵 jsQR 回读');
let qrTotal = 0;
let qrOk = 0;
for (const o of orders) {
  for (const obj of o.scene.objects) {
    if (obj.type !== 'qr') continue;
    qrTotal++;
    const ec = obj.ecLevel ?? 'M';
    const m = qrMatrix(obj.data, ec);
    const quiet = 4;
    const modules = m.size + quiet * 2;
    const scalePx = 8;
    const W = modules * scalePx;
    const H = W;
    const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let r = 0; r < m.size; r++) {
      for (let c = 0; c < m.size; c++) {
        if (!m.dark[r * m.size + c]) continue;
        for (let sy = 0; sy < scalePx; sy++) {
          for (let sx = 0; sx < scalePx; sx++) {
            const px = (c + quiet) * scalePx + sx;
            const py = (r + quiet) * scalePx + sy;
            const idx = (py * W + px) * 4;
            rgba[idx] = 0; rgba[idx + 1] = 0; rgba[idx + 2] = 0; rgba[idx + 3] = 255;
          }
        }
      }
    }
    const decoded = jsQR(rgba, W, H, { inversionAttempts: 'dontInvert' });
    const ok = !!decoded && decoded.data === obj.data;
    if (ok) qrOk++;
    check(`QR ${o.code}「${obj.data.slice(0, 42)}…」${m.size}×${m.size} ${ec}`, ok, decoded?.data === obj.data ? '回读一致' : `回读=${decoded?.data ?? 'null'}`);
  }
}
check('全部二维码可回读且内容一致', qrOk === qrTotal, `${qrOk}/${qrTotal}`);

/* ───────────────────── E. SDF 自检 ───────────────────── */
console.log('\n[E] SDF 距离场 / 形态学偏移自检');
{
  const W = 200;
  const H = 200;
  const ppm = 10; // 10 px/mm
  const mask = new Uint8Array(W * H);
  // 中央 100×100 px = 10×10mm 方块（像素中心 50..149）
  for (let y = 50; y < 150; y++) for (let x = 50; x < 150; x++) mask[y * W + x] = 1;
  const sdf = computeSignedSdf(mask, W, H, ppm);
  const center = sdf[100 * W + 100];
  const corner = sdf[2 * W + 2];
  check('方块中心 SDF ≈ +5mm', Math.abs(center - 5) < 0.15, `center=${fmtMm(center, 3)}`);
  check('角点 SDF 为负（外部，距方块角约 6.8mm）', corner < -6, `corner=${fmtMm(corner, 3)}`);
  // c=+0.5mm 扩张后，原方块边缘外 0.4mm 处应进入菲林
  const probeOutside = sdf[100 * W + 145]; // x=145 → 距右边缘(149/150边界)约 4.5px≈0.45mm 外? 像素145在块内(50..149)
  const probeEdge = sdf[100 * W + 152]; // x=152 块外约 2.5px ≈ 0.25mm
  check('补偿偏移 c=+0.5 可覆盖边缘外 0.25mm', probeEdge + 0.5 > 0, `sdf=${fmtMm(probeEdge, 3)}`);
  check('未偏移时边缘外探针为负', probeEdge < 0, `sdf=${fmtMm(probeEdge, 3)}`);
  void probeOutside;
}

/* ───────────────────── 结论 ───────────────────── */
console.log('\n══════════════════════════════════════════════════════════');
if (failures.length === 0) {
  console.log(`  ✅ VERIFY PASS：十个铭牌 + ${report.gridTotal} 网格工况，补偿预测误差均 ≤ ${ACCURACY_TOLERANCE_MM}mm`);
  console.log(`     十工单特征数 ${seedFeatureCount}，全局最大误差 ${seedMaxError.toExponential(3)} mm`);
  console.log('══════════════════════════════════════════════════════════');
  process.exit(0);
} else {
  console.error(`  ❌ VERIFY FAIL：${failures.length} 项未通过`);
  failures.forEach((f) => console.error('   - ' + f));
  console.log('══════════════════════════════════════════════════════════');
  process.exit(1);
}
