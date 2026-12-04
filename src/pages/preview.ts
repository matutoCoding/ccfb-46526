/** 蚀刻预览页：WebGL2 实时侧蚀/金属反光/填漆效果 + 补偿菲林平面校验 + 剖面 */
import type { ProcessContext, WorkOrder } from '../core/types';
import { deriveProcess } from '../core/model';
import { rasterizeMask, drawScene } from '../core/render2d';
import { computeSignedSdf, encodeSdfRGBA, renderFilmCanvas } from '../core/sdf';
import { EtchRenderer } from '../gl/etchRenderer';
import { store } from '../state';
import { el, toast } from '../ui/dom';
import { segmented } from '../ui/controls';
import { wfHeader, orderNotFound } from '../ui/stepper';
import { crossSectionSvg } from '../ui/diagrams';
import { downloadBlob } from '../core/download';

const PAINT_PRESETS: Array<{ name: string; color: string }> = [
  { name: '蚀刻黑漆', color: '#14161a' },
  { name: '米白漆', color: '#f2efe6' },
  { name: '大红漆', color: '#c81e1e' },
  { name: '深蓝漆', color: '#1d4ed8' },
  { name: '金黄漆', color: '#c9a227' },
  { name: '墨绿漆', color: '#15803d' },
  { name: '银灰漆', color: '#8f98a6' },
];

export function mountPreview(container: HTMLElement, id: string): () => void {
  const foundOrder = store.get(id);
  if (!foundOrder) {
    container.append(orderNotFound());
    return () => {};
  }
  const order: WorkOrder = foundOrder;
  const p = order.process;
  const pl = order.plate;
  const ctx = (): ProcessContext => ({ ...p, material: pl.material });

  const root = el('div', { class: 'page workflow-page preview-page' });
  root.append(wfHeader(order, 'preview'));

  // ── 3D 舞台 ──
  const glCanvas = el('canvas', { class: 'gl-canvas' }) as HTMLCanvasElement;
  const stage = el('div', { class: 'preview-stage' }, glCanvas);

  let viewMode: 'comp' | 'raw' = 'comp';
  const modeSeg = segmented<'comp' | 'raw'>(null, [
    { value: 'comp', label: '补偿后成品' },
    { value: 'raw', label: '未补偿对比' },
  ], 'comp', (v) => {
    viewMode = v;
    if (renderer) renderer.viewMode = v;
    renderFilm();
  });
  modeSeg.classList.add('mode-seg');

  const autoBtn = el('button', { class: 'overlay-btn', text: '⟳ 自动旋转' });
  autoBtn.addEventListener('click', () => {
    renderer.autoRotate = !renderer.autoRotate;
    autoBtn.classList.toggle('overlay-btn-active', renderer.autoRotate);
  });
  const resetBtn = el('button', { class: 'overlay-btn', text: '⛶ 重置视角' });
  resetBtn.addEventListener('click', () => renderer.resetCamera());
  const shotBtn = el('button', { class: 'overlay-btn overlay-btn-primary', text: '⤓ 保存预览图' });
  shotBtn.addEventListener('click', () => {
    renderer.captureBlob()
      .then((b) => {
        downloadBlob(b, `${order.code}-etch-preview.png`);
        toast('预览图 PNG 已导出', 'success');
      })
      .catch(() => toast('预览图导出失败', 'error'));
  });

  const overlayBar = el('div', { class: 'preview-overlay-bar' }, modeSeg, el('div', { class: 'overlay-btns' }, autoBtn, resetBtn, shotBtn));
  stage.append(overlayBar);

  const readout = el('div', { class: 'preview-readout mono' });
  stage.append(readout);

  // ── 右侧控制 ──
  const paintColorInput = el('input', { class: 'color-input', attrs: { type: 'color' }, props: { value: p.paintColor } }) as HTMLInputElement;
  const paintHex = el('span', { class: 'color-hex mono', text: p.paintColor.toUpperCase() });
  paintColorInput.addEventListener('input', () => {
    p.paintColor = paintColorInput.value;
    paintHex.textContent = p.paintColor.toUpperCase();
    crossWrap.innerHTML = crossSectionSvg(ctx());
    void store.update(order);
  });
  const paintColorRow = el('div', { class: 'field' },
    el('label', { class: 'field-label', text: '自定义填漆颜色' }),
    el('div', { class: 'color-row' }, paintColorInput, paintHex),
  );

  const paintSwatches = el('div', { class: 'swatch-row' },
    ...PAINT_PRESETS.map((s) =>
      el('button', {
        class: `swatch${p.paintColor.toLowerCase() === s.color ? ' swatch-active' : ''}`,
        title: s.name,
        style: { background: s.color },
        attrs: { 'aria-label': s.name },
        on: {
          click: (ev) => {
            p.paintColor = s.color;
            paintColorInput.value = s.color;
            paintHex.textContent = s.color.toUpperCase();
            paintSwatches.querySelectorAll('.swatch').forEach((b) => b.classList.remove('swatch-active'));
            (ev.currentTarget as HTMLElement).classList.add('swatch-active');
            crossWrap.innerHTML = crossSectionSvg(ctx());
            void store.update(order);
          },
        },
      }),
    ),
  );

  const glossSeg = segmented('漆面光泽', [
    { value: 'matte', label: '哑光' },
    { value: 'satin', label: '半光' },
    { value: 'gloss', label: '亮光' },
  ], p.paintGloss, (v) => {
    p.paintGloss = v;
    void store.update(order);
  });
  const materialSeg = segmented('材质（反光底色）', [
    { value: '304', label: '304' },
    { value: '316', label: '316' },
  ], pl.material, (v) => {
    pl.material = v;
    renderer.updatePlate(pl);
    void store.update(order);
  });
  const finishSeg = segmented('表面', [
    { value: 'brushed', label: '拉丝' },
    { value: 'mirror', label: '镜面' },
  ], pl.finish, (v) => {
    pl.finish = v;
    void store.update(order);
  });

  function miniSlider(label: string, value: number, min: number, max: number, step: number, unit: string, digits: number, on: (v: number) => void): HTMLElement {
    const val = el('span', { class: 'slider-value mono', text: `${value.toFixed(digits)}${unit}` });
    const input = el('input', { class: 'slider', attrs: { type: 'range', min: String(min), max: String(max), step: String(step) }, props: { value } }) as HTMLInputElement;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = `${v.toFixed(digits)}${unit}`;
      on(v);
    });
    return el('div', { class: 'field' }, el('div', { class: 'field-head' }, el('label', { class: 'field-label', text: label }), val), input);
  }

  const azSlider = miniSlider('主光方位角', p.lightAzimuthDeg, 0, 360, 1, '°', 0, (v) => { p.lightAzimuthDeg = v; void store.update(order); });
  const elSlider = miniSlider('主光仰角', p.lightElevationDeg, 5, 85, 1, '°', 0, (v) => { p.lightElevationDeg = v; void store.update(order); });
  const envSlider = miniSlider('环境反射强度', p.envIntensity, 0, 2, 0.05, '', 2, (v) => { p.envIntensity = v; void store.update(order); });
  const brushSlider = miniSlider('拉丝方向角', pl.brushAngleDeg, 0, 180, 5, '°', 0, (v) => { pl.brushAngleDeg = v; void store.update(order); });
  const exagSlider = miniSlider('侧蚀视觉夸张（仅预览）', 1, 0.5, 3, 0.1, '×', 1, (v) => { renderer.exaggerate = v; });

  const controls = el('aside', { class: 'preview-controls card' },
    el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '填漆与表面 · 实时调节' })),
    el('div', { class: 'card-body' },
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: '蚀刻后填漆颜色' }), paintSwatches),
      paintColorRow,
      glossSeg,
      el('div', { class: 'ctrl-sep' }),
      materialSeg,
      finishSeg,
      brushSlider,
      el('div', { class: 'ctrl-sep' }),
      azSlider, elSlider, envSlider, exagSlider,
      el('p', { class: 'field-hint', text: '鼠标拖拽旋转视角，滚轮缩放，双击复位。金属反射由程序化影棚环境实时计算。' }),
      el('a', { class: 'btn btn-ghost btn-block', attrs: { href: `#/process/${order.id}` }, text: '调整工艺参数 →' }),
      el('a', { class: 'btn btn-primary btn-block', attrs: { href: `#/film/${order.id}` }, text: '前往出片导出 →' }),
    ),
  );

  const layout = el('div', { class: 'preview-layout' }, stage, controls);
  root.append(layout);

  // ── 底部：补偿菲林平面校验 + 剖面 ──
  const filmHost = el('div', { class: 'film-preview-host' });
  const crossWrap = el('div', { class: 'cross-wrap' });
  const bottom = el('div', { class: 'preview-bottom' },
    el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '补偿后菲林 · 平面校验（SDF 形态学，与出片 PNG/SVG 同源）' })),
      el('div', { class: 'card-body film-card-body' }, filmHost),
    ),
    el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '蚀刻横截面' })),
      el('div', { class: 'card-body' }, crossWrap),
    ),
  );
  root.append(bottom);
  container.append(root);

  crossWrap.innerHTML = crossSectionSvg(ctx());

  // ── WebGL 初始化 + SDF ──
  let renderer: EtchRenderer;
  let sdfData: { sdf: Float32Array; w: number; h: number; ppm: number } | null = null;
  try {
    renderer = new EtchRenderer(glCanvas, pl, p);
    const ppm = Math.min(20, 3072 / Math.max(pl.widthMm, pl.heightMm));
    const { mask, width, height } = rasterizeMask(order.scene, pl.widthMm, pl.heightMm, ppm);
    const sdf = computeSignedSdf(mask, width, height, ppm);
    renderer.setSdf(encodeSdfRGBA(sdf), width, height);
    sdfData = { sdf, w: width, h: height, ppm };
    renderer.start();
  } catch (err) {
    console.error('WebGL2 初始化失败，使用 2D 降级预览', err);
    glCanvas.remove();
    const fb = el('canvas', { class: 'gl-canvas gl-fallback' }) as HTMLCanvasElement;
    stage.prepend(fb);
    const fctx = fb.getContext('2d')!;
    const drawFallback = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      fb.width = fb.clientWidth * dpr;
      fb.height = fb.clientHeight * dpr;
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cw = fb.clientWidth;
      const ch = fb.clientHeight;
      fctx.fillStyle = '#e6eaf0';
      fctx.fillRect(0, 0, cw, ch);
      const ppm2 = Math.min((cw - 80) / pl.widthMm, (ch - 80) / pl.heightMm);
      const ox = (cw - pl.widthMm * ppm2) / 2;
      const oy = (ch - pl.heightMm * ppm2) / 2;
      fctx.save();
      fctx.translate(ox, oy);
      const g = fctx.createLinearGradient(0, 0, pl.widthMm * ppm2, pl.heightMm * ppm2);
      g.addColorStop(0, '#e6eaf1'); g.addColorStop(1, '#cdd4de');
      fctx.fillStyle = g;
      fctx.fillRect(0, 0, pl.widthMm * ppm2, pl.heightMm * ppm2);
      fctx.scale(ppm2, ppm2);
      drawScene(fctx, order.scene, 1, {});
      fctx.restore();
    };
    drawFallback();
    const ro = new ResizeObserver(drawFallback);
    ro.observe(fb);
    toast('当前环境 WebGL2 不可用，已切换 2D 预览', 'warn', 5000);
    return () => ro.disconnect();
  }

  function renderFilm(): void {
    if (!sdfData) return;
    const c = viewMode === 'raw' ? 0 : deriveProcess(ctx()).offsetMm;
    const film = renderFilmCanvas(sdfData.sdf, sdfData.w, sdfData.h, sdfData.ppm, c, 'white');
    film.className = 'film-canvas';
    filmHost.innerHTML = '';
    filmHost.append(film);
  }
  renderFilm();

  const readoutTimer = setInterval(() => {
    const d = deriveProcess(ctx());
    readout.textContent = `d=${d.depthActualMm.toFixed(3)}mm  R=${d.sideRatio.toFixed(2)}  u=${d.undercutMm.toFixed(3)}mm  c=${d.offsetMm.toFixed(3)}mm  ${p.polarity === 'recess' ? '凹刻' : '阳刻'}${renderer.viewMode === 'raw' ? ' · 未补偿对比' : ' · 补偿后'}`;
  }, 250);

  return () => {
    clearInterval(readoutTimer);
    renderer.dispose();
  };
}
