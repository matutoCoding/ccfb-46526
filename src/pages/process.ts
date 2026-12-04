/** 工艺参数页：板材 / 蚀刻动力学参数 / 侧蚀补偿核算 / 0.02mm 精度审计 */
import type { ProcessContext, WorkOrder } from '../core/types';
import {
  ACCURACY_TOLERANCE_MM,
  deriveProcess,
  fmtMm,
  maxFeasibleDepthForTarget,
  planCompensation,
} from '../core/model';
import { enumerateFeatures } from '../core/model';
import { runAccuracyAudit } from '../core/audit';
import { store } from '../state';
import { el, toast, openModal } from '../ui/dom';
import { card, sliderField, segmented, btn, riskBadge } from '../ui/controls';
import { wfHeader, orderNotFound } from '../ui/stepper';
import { crossSectionSvg } from '../ui/diagrams';

export function mountProcess(container: HTMLElement, id: string): () => void {
  const foundOrder = store.get(id);
  if (!foundOrder) {
    container.append(orderNotFound());
    return () => {};
  }
  const order: WorkOrder = foundOrder;
  const p = order.process;
  const pl = order.plate;

  const root = el('div', { class: 'page workflow-page process-page' });
  root.append(wfHeader(order, 'process'));

  // 实时指标引用
  const metricRefs: Record<string, HTMLElement> = {};
  const metricGrid = el('div', { class: 'metric-grid' });
  const metricDefs: Array<[string, string]> = [
    ['rate', '蚀刻速率 mm/s'],
    ['depth', '预测实际深度 mm'],
    ['dev', '深度偏差 mm'],
    ['timeRec', '推荐时间 s'],
    ['R', '侧蚀比 R'],
    ['u', '单边侧蚀 u mm'],
    ['c', '补偿偏移 c mm'],
    ['dMax', '最细特征建议深度 mm'],
  ];
  for (const [key, label] of metricDefs) {
    const val = el('div', { class: 'metric-value mono', text: '—' });
    metricRefs[key] = val;
    metricGrid.append(el('div', { class: 'metric-card' }, el('div', { class: 'metric-label', text: label }), val));
  }

  const compBanner = el('div', { class: 'comp-banner' });
  const tableWrap = el('div', { class: 'table-wrap' });
  const crossWrap = el('div', { class: 'cross-wrap' });

  function persist(): void {
    void store.update(order);
  }

  function refreshAnalysis(): void {
    const ctx: ProcessContext = { ...p, material: pl.material };
    const d = deriveProcess(ctx);
    const descs = enumerateFeatures(order.scene);
    const thinnest = descs.reduce((m, f) => Math.min(m, f.widthMm), Infinity);
    const dMax = Number.isFinite(thinnest) ? maxFeasibleDepthForTarget(thinnest, ctx) : 0;

    metricRefs.rate.textContent = d.rateMmS.toFixed(5);
    metricRefs.depth.textContent = fmtMm(d.depthActualMm, 3);
    const dev = d.depthDeviationMm;
    metricRefs.dev.textContent = `${dev >= 0 ? '+' : ''}${fmtMm(dev, 3)}`;
    metricRefs.dev.style.color = Math.abs(dev) > p.depthMm * 0.08 ? '#dc2626' : '#16a34a';
    metricRefs.timeRec.textContent = String(Math.round(d.timeRecommendedSec));
    metricRefs.R.textContent = d.sideRatio.toFixed(3);
    metricRefs.u.textContent = fmtMm(d.undercutMm, 3);
    metricRefs.c.textContent = `${d.offsetMm >= 0 ? '+' : ''}${fmtMm(d.offsetMm, 3)}`;
    metricRefs.c.title = p.polarity === 'recess' ? '凹刻：菲林轮廓单边收窄 |c|=u' : '阳刻：菲林轮廓单边加宽 c=u';
    metricRefs.dMax.textContent = fmtMm(dMax, 3);

    const plan = planCompensation(order);
    const infeasible = plan.results.filter((r) => r.risk === 'infeasible');
    const thin = plan.results.filter((r) => r.risk === 'thin');
    const ok = plan.maxErrorMm <= ACCURACY_TOLERANCE_MM && infeasible.length === 0;

    compBanner.innerHTML = '';
    compBanner.classList.toggle('comp-banner-ok', ok);
    compBanner.classList.toggle('comp-banner-bad', !ok);
    compBanner.append(
      el('div', { class: 'comp-banner-main' },
        el('div', { class: 'comp-banner-num mono', text: plan.maxErrorMm.toFixed(5) }),
        el('div', { class: 'comp-banner-label', html: `补偿后预测线宽最大误差 (mm)<br>验收公差 ≤ ${ACCURACY_TOLERANCE_MM}mm` }),
      ),
      el('div', { class: 'comp-banner-status' },
        el('span', { class: `badge ${ok ? 'badge-green' : 'badge-red'}`, text: ok ? '✓ 补偿精度合格' : '✗ 存在工艺拦截' }),
        el('span', { class: 'muted small', text: `特征 ${plan.results.length} 项 · 红线 ${thin.length} · 不可补偿 ${infeasible.length}` }),
      ),
    );

    // 核算表
    const rows = plan.results;
    const table = el('table', { class: 'data-table comp-table' },
      el('thead', {}, el('tr', {},
        el('th', { text: '特征' }), el('th', { text: '目标 Wt' }), el('th', { text: '未补偿 W出' }),
        el('th', { text: '补偿菲林 Wf*' }), el('th', { text: '预测 Wp' }), el('th', { text: '误差' }), el('th', { text: '状态' }))),
      el('tbody', {}),
    );
    const tbody = table.querySelector('tbody')!;
    for (const r of rows) {
      tbody.append(el('tr', { class: `row-risk-${r.risk}` },
        el('td', { class: 'td-feature', text: r.label, title: r.message }),
        el('td', { class: 'mono', text: fmtMm(r.targetMm, 3) }),
        el('td', { class: 'mono', text: fmtMm(r.uncompensatedMm, 3) }),
        el('td', { class: 'mono strong', text: fmtMm(r.filmMm, 3) }),
        el('td', { class: 'mono', text: fmtMm(r.predictedMm, 3) }),
        el('td', { class: `mono ${Math.abs(r.errorMm) <= ACCURACY_TOLERANCE_MM ? 'err-ok' : 'err-bad'}`, text: r.errorMm.toExponential(1) }),
        el('td', {}, riskBadge(r.risk)),
      ));
    }
    tableWrap.innerHTML = '';
    tableWrap.append(table);

    crossWrap.innerHTML = crossSectionSvg({ ...p, material: pl.material });
  }

  /* ───────────── 板材卡片 ───────────── */
  const materialSeg = segmented<WorkOrder['plate']['material']>(
    '板材材质（决定蚀刻速率与侧蚀比）',
    [
      { value: '304', label: '304 不锈钢', title: '通用铭牌，速率基准' },
      { value: '316', label: '316 不锈钢', title: '耐蚀，速率略低、侧蚀略大' },
    ],
    pl.material,
    (v) => {
      pl.material = v;
      refreshAnalysis(); persist();
    },
  );
  const finishSeg = segmented<WorkOrder['plate']['finish']>(
    '表面处理',
    [
      { value: 'brushed', label: '拉丝', title: '各向异性拉丝反光' },
      { value: 'mirror', label: '镜面', title: '高反射镜面' },
    ],
    pl.finish,
    (v) => {
      pl.finish = v;
      refreshAnalysis(); persist();
    },
  );
  const thickness = sliderField({
    label: '板厚 (mm)', value: pl.thicknessMm, min: 0.3, max: 2.0, step: 0.1, digits: 1,
    onChange: (v) => { pl.thicknessMm = v; refreshAnalysis(); persist(); },
  });
  const brushAngle = sliderField({
    label: '拉丝方向角 (°)', value: pl.brushAngleDeg, min: 0, max: 180, step: 5, unit: '°', digits: 0,
    onChange: (v) => { pl.brushAngleDeg = v; refreshAnalysis(); persist(); },
  });
  const wInput = el('input', { class: 'input mono', attrs: { type: 'number', min: '20', max: '500', step: '1' }, props: { value: String(pl.widthMm) } }) as HTMLInputElement;
  const hInput = el('input', { class: 'input mono', attrs: { type: 'number', min: '20', max: '500', step: '1' }, props: { value: String(pl.heightMm) } }) as HTMLInputElement;
  wInput.addEventListener('change', () => { const v = Number(wInput.value); if (v > 0) { pl.widthMm = v; persist(); } });
  hInput.addEventListener('change', () => { const v = Number(hInput.value); if (v > 0) { pl.heightMm = v; persist(); } });

  const plateCard = card('板材登记',
    materialSeg,
    finishSeg,
    thickness.root,
    brushAngle.root,
    el('div', { class: 'coord-grid' },
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: '板宽 W (mm)' }), wInput),
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: '板高 H (mm)' }), hInput),
    ),
  );

  /* ───────────── 工艺卡片 ───────────── */
  const depth = sliderField({
    label: '蚀刻深度目标 d', value: p.depthMm, min: 0.03, max: 0.4, step: 0.005, unit: 'mm', digits: 3,
    onChange: (v) => { p.depthMm = v; syncTime(); refreshAnalysis(); persist(); },
  });
  const conc = sliderField({
    label: '药液浓度（FeCl₃ 波美度）', value: p.concentrationBe, min: 25, max: 45, step: 0.5, unit: '°Bé', digits: 1,
    onChange: (v) => { p.concentrationBe = v; syncTime(); refreshAnalysis(); persist(); },
  });
  const temp = sliderField({
    label: '药液温度', value: p.temperatureC, min: 20, max: 60, step: 1, unit: '°C', digits: 0,
    onChange: (v) => { p.temperatureC = v; syncTime(); refreshAnalysis(); persist(); },
  });
  const time = sliderField({
    label: '蚀刻时间（拖动后以实际时间预测深度）', value: p.timeSec, min: 15, max: 900, step: 1, unit: 's', digits: 0,
    onChange: (v) => { p.timeSec = v; refreshAnalysis(); persist(); },
  });
  function syncTime(): void {
    const rec = deriveProcess({ ...p, material: pl.material }).timeRecommendedSec;
    p.timeSec = Math.max(15, Math.min(900, Math.round(rec)));
    time.setValue(p.timeSec);
  }

  const polaritySeg = segmented<WorkOrder['process']['polarity']>(
    '蚀刻极性',
    [
      { value: 'recess', label: '凹刻 · 凹槽填漆', title: '版面图形=被蚀刻凹槽，侧蚀使槽口变宽，补偿收窄菲林' },
      { value: 'raised', label: '阳刻 · 保留线条', title: '版面图形=菲林保护的金属线，侧蚀使线变细，补偿加宽菲林' },
    ],
    p.polarity,
    (v) => { p.polarity = v; refreshAnalysis(); persist(); },
  );
  const bias = sliderField({
    label: '标定系统线宽偏差 b（显微镜校准）', value: p.calibBiasMm, min: -0.02, max: 0.02, step: 0.001, unit: 'mm', digits: 3,
    onChange: (v) => { p.calibBiasMm = v; refreshAnalysis(); persist(); },
  });
  const minLine = sliderField({
    label: '车间最小可靠成品线宽（红线阈值）', value: p.minFinishedMm, min: 0.08, max: 0.25, step: 0.01, unit: 'mm', digits: 2,
    onChange: (v) => { p.minFinishedMm = v; refreshAnalysis(); persist(); },
  });

  const applyBtn = btn('一键自动补偿并保存方案', () => {
    order.compensation = planCompensation(order);
    void store.save(order).then(() => {
      const c = order.compensation!;
      if (c.passed) toast(`补偿已保存：最大预测误差 ${c.maxErrorMm.toFixed(5)}mm（≤0.02）`, 'success', 4200);
      else toast('补偿方案已保存，但存在工艺拦截项，请按表中建议调整深度', 'warn', 4600);
      refreshAnalysis();
    });
  }, 'primary', '⚙');

  const auditBtn = btn('运行全量精度校验（十工单 + 参数网格）', () => {
    const report = runAccuracyAudit(store.orders);
    const rows = report.orderRows
      .map((r) => `<tr><td>${r.code}</td><td>${r.title}</td><td class="mono">${r.featureCount}</td><td class="mono">${r.maxErrorMm.toExponential(2)}</td><td class="mono">${r.infeasibleCount}</td><td>${r.passed ? '<span class="badge badge-green">通过</span>' : '<span class="badge badge-red">拦截</span>'}</td></tr>`)
      .join('');
    const content = el('div', { class: 'modal-body' },
      el('h3', { class: 'modal-title', text: '补偿精度审计报告' }),
      el('div', { class: `audit-verdict ${report.overallPassed ? 'audit-ok' : 'audit-bad'}` },
        report.overallPassed ? '✓ 全部可行工况满足 0.02mm 公差' : '存在未通过项，见下表/网格失败清单'),
      el('div', { class: 'audit-meta mono' },
        `参数网格 ${report.gridTotal} 例 · 可行 ${report.gridFeasible} 例 · 网格最大误差 ${report.gridMaxErrorMm.toExponential(3)} mm · 解析解/二分解最大偏差 ${report.solverDeltaMaxMm.toExponential(2)} mm`),
      el('div', { class: 'table-wrap', style: { maxHeight: '300px' } },
        el('table', { class: 'data-table' },
          el('thead', {}, el('tr', {}, ['工单', '名称', '特征数', '最大误差', '拦截数', '结论'].map((h) => el('th', { text: h })))),
          el('tbody', { html: rows }))),
      report.gridFailures.length
        ? el('pre', { class: 'audit-fail', text: report.gridFailures.slice(0, 12).join('\n') })
        : el('p', { class: 'muted small', text: '网格内所有可行补偿工况的预测误差均 ≤ 0.02mm；不可行工况由红线/建议深度拦截。命令行可运行 npm run verify 复现。' }),
      el('div', { class: 'modal-actions' }, btn('关闭', () => handle.close(), 'ghost')),
    );
    const handle = openModal(content, { width: 860 });
  }, 'dark', '📊');

  const processCard = card('蚀刻工艺参数（动力学模型实时驱动）',
    polaritySeg,
    depth.root,
    conc.root,
    temp.root,
    time.root,
    el('div', { class: 'btn-row' },
      btn('按目标深度重算时间', () => { syncTime(); refreshAnalysis(); persist(); toast('已按当前浓度/温度重算推荐时间', 'info', 1800); }, 'ghost', '⏱'),
    ),
    bias.root,
    minLine.root,
  );

  const rightCol = el('div', { class: 'process-right' },
    metricGrid,
    card('线宽补偿核算（前向模型反解，误差即验收指标）', compBanner, tableWrap,
      el('div', { class: 'btn-row' }, applyBtn, auditBtn)),
    card('蚀刻横截面与侧蚀示意', crossWrap),
    el('div', { class: 'wf-next-row' },
      el('a', { class: 'btn btn-primary', attrs: { href: `#/preview/${order.id}` }, text: '去蚀刻预览 →' }),
      el('a', { class: 'btn btn-ghost', attrs: { href: `#/film/${order.id}` }, text: '直接出片 →' }),
    ),
  );

  const layout = el('div', { class: 'process-layout' },
    el('div', { class: 'process-left' }, plateCard, processCard),
    rightCol,
  );
  root.append(layout);
  container.append(root);

  refreshAnalysis();

  return () => {
    /* 无订阅/定时器需要清理（持久化为防抖写库，页面卸载后仍会完成） */
  };
}
