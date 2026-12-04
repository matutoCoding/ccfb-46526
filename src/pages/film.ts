/** 出片页：补偿后菲林预览 + PNG（300/600dpi SDF 形态学）/ SVG（矢量 feMorphology 补偿）/ 补偿报告 CSV */
import type { WorkOrder } from '../core/types';
import { planCompensation, ACCURACY_TOLERANCE_MM, fmtMm } from '../core/model';
import { rasterizeMask } from '../core/render2d';
import { computeSignedSdf, renderFilmCanvas } from '../core/sdf';
import { orderToFilmSvg } from '../core/svg';
import { canvasToBlob, downloadBlob, downloadText } from '../core/download';
import { store } from '../state';
import { el, toast } from '../ui/dom';
import { segmented, btn, riskBadge } from '../ui/controls';
import { wfHeader, orderNotFound } from '../ui/stepper';

export function mountFilm(container: HTMLElement, id: string): () => void {
  const foundOrder = store.get(id);
  if (!foundOrder) {
    container.append(orderNotFound());
    return () => {};
  }
  const order: WorkOrder = foundOrder;

  // 导出始终使用当前工艺参数实时计算的补偿方案（与工艺页表格同源）
  const plan = planCompensation(order);
  const stored = order.compensation;
  const stale = !stored || Math.abs(stored.offsetMm - plan.offsetMm) > 1e-6;

  const root = el('div', { class: 'page workflow-page film-page' });
  root.append(wfHeader(order, 'film'));

  const filmHost = el('div', { class: 'film-stage' });
  const filmInfo = el('div', { class: 'film-info mono' });

  // 屏幕菲林预览（中等分辨率 SDF）
  try {
    const ppm = Math.min(16, 2048 / Math.max(order.plate.widthMm, order.plate.heightMm));
    const { mask, width, height } = rasterizeMask(order.scene, order.plate.widthMm, order.plate.heightMm, ppm);
    const sdf = computeSignedSdf(mask, width, height, ppm);
    const filmCanvas = renderFilmCanvas(sdf, width, height, ppm, plan.offsetMm, 'white');
    filmCanvas.className = 'film-canvas';
    filmHost.append(filmCanvas);
  } catch (err) {
    console.error(err);
    filmHost.append(el('p', { class: 'muted', text: '菲林预览生成失败，仍可导出文件。' }));
  }

  filmInfo.innerHTML =
    `板面 ${order.plate.widthMm}×${order.plate.heightMm} mm · ${order.plate.material} ${order.plate.thicknessMm}mm · ${order.plate.finish === 'brushed' ? '拉丝' : '镜面'}<br>` +
    `${order.process.polarity === 'recess' ? '凹刻填漆' : '阳刻保留'} · d=${fmtMm(plan.depthUsedMm)}mm · R=${plan.sideRatio.toFixed(3)} · u=${fmtMm(plan.undercutMm)}mm<br>` +
    `补偿偏移 c=${plan.offsetMm.toFixed(4)} mm（${plan.offsetMm < 0 ? '菲林轮廓收缩' : '菲林轮廓扩张'}）· 最大预测误差 ${plan.maxErrorMm.toFixed(5)}mm / 公差 ${ACCURACY_TOLERANCE_MM}mm`;

  let dpi = 600;
  let bg: 'white' | 'transparent' = 'white';
  let svgWhite = true;
  let busy = false;

  const dpiSeg = segmented(null, [
    { value: '300', label: 'PNG 300dpi' },
    { value: '600', label: 'PNG 600dpi' },
  ], String(dpi), (v) => {
    dpi = Number(v);
  });
  const bgSeg = segmented(null, [
    { value: 'white', label: '白底' },
    { value: 'transparent', label: '透明底' },
  ], bg, (v) => {
    bg = v as 'white' | 'transparent';
  });
  const svgBgRow = el('label', { class: 'check-row' },
    (() => {
      const cb = el('input', { attrs: { type: 'checkbox' }, props: { checked: svgWhite } }) as HTMLInputElement;
      cb.addEventListener('change', () => (svgWhite = cb.checked));
      return cb;
    })(),
    el('span', { text: 'SVG 带白色底板（菲林 RIP 只取黑色几何，底板不影响）' }),
  );

  const setBusy = (b: boolean, msg?: string) => {
    busy = b;
    pngBtn.disabled = b;
    svgBtn.disabled = b;
    csvBtn.disabled = b;
    exportState.textContent = msg ?? (b ? '正在生成…' : '');
    exportState.classList.toggle('export-busy', b);
  };
  const exportState = el('div', { class: 'export-state' });

  async function exportPng(): Promise<void> {
    if (busy) return;
    setBusy(true, `正在按 ${dpi}dpi 栅格化并做 SDF 补偿…`);
    await new Promise((r) => setTimeout(r, 40));
    try {
      const ppmHi = dpi / 25.4;
      const { mask, width, height } = rasterizeMask(order.scene, order.plate.widthMm, order.plate.heightMm, ppmHi);
      const sdf = computeSignedSdf(mask, width, height, ppmHi);
      const canvas = renderFilmCanvas(sdf, width, height, ppmHi, plan.offsetMm, bg);
      const blob = await canvasToBlob(canvas, 'image/png');
      downloadBlob(blob, `${order.code}-film-${dpi}dpi.png`);
      toast(`PNG 已导出 ${width}×${height}px（${dpi}dpi，${bg === 'white' ? '白底' : '透明'}）`, 'success', 4200);
    } catch (e) {
      console.error(e);
      toast('PNG 导出失败，请重试或降低 DPI', 'error');
    } finally {
      setBusy(false);
    }
  }

  function exportSvg(): void {
    try {
      const svg = orderToFilmSvg(order, { offsetMm: plan.offsetMm, whiteBackground: svgWhite });
      downloadText(svg, `${order.code}-film.svg`, 'image/svg+xml');
      toast('SVG 矢量出片已导出（含补偿滤镜与工艺元数据）', 'success', 4200);
    } catch (e) {
      console.error(e);
      toast('SVG 导出失败', 'error');
    }
  }

  function exportCsv(): void {
    const header = ['特征', '目标线宽mm', '补偿菲林线宽mm', '预测成品线宽mm', '预测误差mm', '未补偿预测mm', '风险状态', '说明'];
    const lines = [header.join(',')];
    for (const r of plan.results) {
      const cells = [r.label, r.targetMm, r.filmMm, r.predictedMm, r.errorMm, r.uncompensatedMm, r.risk, r.message]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`);
      lines.push(cells.join(','));
    }
    const meta = `# 工单 ${order.code} ${order.title} | 材质 ${order.plate.material} ${order.plate.thicknessMm}mm | 极性 ${order.process.polarity} | d=${plan.depthUsedMm.toFixed(4)} R=${plan.sideRatio.toFixed(4)} u=${plan.undercutMm.toFixed(4)} c=${plan.offsetMm.toFixed(4)} | 最大误差 ${plan.maxErrorMm.toFixed(6)}mm 公差 ${ACCURACY_TOLERANCE_MM}mm\n`;
    downloadText('﻿' + meta + lines.join('\n'), `${order.code}-compensation-report.csv`, 'text/csv');
    toast('补偿报告 CSV 已导出', 'success');
  }

  const pngBtn = btn('导出 PNG 出片', () => void exportPng(), 'primary', '⤓');
  const svgBtn = btn('导出 SVG 矢量', exportSvg, 'dark', '◇');
  const csvBtn = btn('导出补偿报告 CSV', exportCsv, 'ghost', '≣');

  const applyStoredBtn = btn('保存当前补偿方案到工单', async () => {
    order.compensation = plan;
    await store.save(order);
    toast('补偿方案已保存到工单记录', 'success');
    window.location.hash = `#/process/${order.id}`;
  }, 'ghost', '⚙');

  // 核算表
  const table = el('table', { class: 'data-table comp-table' },
    el('thead', {}, el('tr', {},
      el('th', { text: '特征' }), el('th', { text: '目标' }), el('th', { text: '菲林 Wf*' }),
      el('th', { text: '预测 Wp' }), el('th', { text: '误差' }), el('th', { text: '状态' }))),
    el('tbody', {}),
  );
  const tbody = table.querySelector('tbody')!;
  for (const r of plan.results) {
    tbody.append(el('tr', { class: `row-risk-${r.risk}` },
      el('td', { class: 'td-feature', text: r.label, title: r.message }),
      el('td', { class: 'mono', text: fmtMm(r.targetMm, 3) }),
      el('td', { class: 'mono strong', text: fmtMm(r.filmMm, 3) }),
      el('td', { class: 'mono', text: fmtMm(r.predictedMm, 3) }),
      el('td', { class: 'mono err-ok', text: r.errorMm.toExponential(1) }),
      el('td', {}, riskBadge(r.risk)),
    ));
  }

  const exportPanel = el('aside', { class: 'export-panel card' },
    el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '出片导出' })),
    el('div', { class: 'card-body' },
      el('div', { class: `export-status-note ${plan.passed ? 'note-ok' : 'note-bad'}` },
        plan.passed
          ? `✓ 补偿方案合格：${plan.results.length} 项特征最大预测误差 ${plan.maxErrorMm.toFixed(5)}mm ≤ 0.02mm`
          : `⚠ 有 ${plan.results.filter((r) => r.risk === 'infeasible').length} 项特征当前工艺不可补偿，建议先回工艺页调整深度`),
      stale
        ? el('div', { class: 'export-status-note note-warn', text: '工艺参数与已保存方案不一致，导出将使用当前参数实时补偿。' }, applyStoredBtn)
        : el('div', { class: 'export-status-note note-ok', text: '补偿方案与当前工艺一致。' }),
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'PNG 分辨率' }), dpiSeg),
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'PNG 背景' }), bgSeg),
      svgBgRow,
      el('div', { class: 'btn-stack' }, pngBtn, svgBtn, csvBtn),
      exportState,
      el('p', { class: 'field-hint', text: 'PNG 由 SDF 形态学补偿后高分辨率栅格化（600dpi 约 4252px 宽）；SVG 为矢量，文字保留为文本，补偿以 feMorphology 轮廓偏移实现，文件注释含完整工艺元数据。' }),
      el('a', { class: 'btn btn-ghost btn-block', attrs: { href: `#/preview/${order.id}` }, text: '返回蚀刻预览' }),
    ),
  );

  const leftCol = el('div', { class: 'film-left' },
    el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '补偿后菲林（黑=透墨蚀刻区）' }),
        el('span', { class: 'muted small', text: '与导出文件同源' })),
      el('div', { class: 'card-body film-card-body' }, filmHost, filmInfo),
    ),
    el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '逐特征补偿核算' })),
      el('div', { class: 'table-wrap' }, table),
    ),
  );

  const layout = el('div', { class: 'film-layout' }, leftCol, exportPanel);
  root.append(layout);
  container.append(root);

  return () => {};
}
