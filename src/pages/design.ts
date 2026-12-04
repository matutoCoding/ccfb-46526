/** 版面设计页：Canvas2D 矢量编辑器（文字 / Logo / 二维码 / 刻度 / 直线） */
import type { DesignObject, ScaleObject, TextObject, WorkOrder } from '../core/types';
import { LOGO_LABEL } from '../core/model';
import { designFeatureRed, enumerateFeatures, objectBounds } from '../core/model';
import { drawScene, measureTextBlockMm } from '../core/render2d';
import { store } from '../state';
import { el, toast } from '../ui/dom';
import { wfHeader, orderNotFound } from '../ui/stepper';

const SNAP_MM = 0.5;

function uid(): string {
  return `obj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

interface View {
  ox: number;
  oy: number;
  ppm: number;
  cw: number;
  ch: number;
}

export function mountDesign(container: HTMLElement, id: string): () => void {
  const foundOrder = store.get(id);
  if (!foundOrder) {
    container.append(orderNotFound());
    return () => {};
  }
  const order: WorkOrder = foundOrder;

  let selectedId: string | null = null;
  let zoom = 1;
  let snapOn = true;
  let showGrid = true;
  const undoStack: string[] = [];
  const redoStack: string[] = [];

  const root = el('div', { class: 'page workflow-page design-page' });
  root.append(wfHeader(order, 'design'));

  const stage = el('div', { class: 'editor-stage' });
  const canvas = el('canvas', { class: 'editor-canvas' }) as HTMLCanvasElement;
  stage.append(canvas);
  const hintBar = el('div', { class: 'editor-hint', text: '单击选择 · 拖动移动 · 右下手柄缩放 · 端点拖动直线 · Delete 删除 · Ctrl+Z 撤销' });
  stage.append(hintBar);

  const toolCol = el('div', { class: 'tool-col' });
  const inspector = el('aside', { class: 'inspector' });

  const layout = el('div', { class: 'design-layout' }, toolCol, stage, inspector);
  root.append(layout);
  container.append(root);

  const ctx = canvas.getContext('2d')!;
  let view: View = { ox: 40, oy: 40, ppm: 6, cw: 800, ch: 600 };
  const RO = 28; // 标尺宽度 px

  /* ───────────────────── 历史 ───────────────────── */
  function pushUndo(): void {
    undoStack.push(JSON.stringify(order.scene));
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreScene(json: string): void {
    order.scene = JSON.parse(json) as WorkOrder['scene'];
    if (selectedId && !order.scene.objects.some((o) => o.id === selectedId)) selectedId = null;
    void store.save(order);
    buildInspector();
    refreshRisk();
    draw();
  }
  function undo(): void {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push(JSON.stringify(order.scene));
    restoreScene(prev);
  }
  function redo(): void {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(JSON.stringify(order.scene));
    restoreScene(next);
  }

  /* ───────────────────── 视图变换 ───────────────────── */
  function computeView(): View {
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const availW = cw - RO - 20;
    const availH = ch - RO - 20;
    const base = Math.min(availW / order.plate.widthMm, availH / order.plate.heightMm);
    const ppm = Math.max(2, base * zoom);
    const ox = RO + (cw - RO - order.plate.widthMm * ppm) / 2;
    const oy = RO + (ch - RO - order.plate.heightMm * ppm) / 2;
    return { ox, oy, ppm, cw, ch };
  }

  function toMm(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - view.ox) / view.ppm,
      y: (e.clientY - rect.top - view.oy) / view.ppm,
    };
  }

  /* ───────────────────── 红线集合 ───────────────────── */
  function redObjectIds(): Set<string> {
    const reds = new Set<string>();
    const ctx = { ...order.process, material: order.plate.material };
    for (const fd of enumerateFeatures(order.scene)) {
      const st = designFeatureRed(fd, ctx);
      if (st.red) reds.add(fd.id.split(':')[0]);
    }
    return reds;
  }

  /* ───────────────────── 绘制 ───────────────────── */
  function drawRulers(v: View): void {
    const { cw, ch, ox, oy, ppm } = v;
    ctx.fillStyle = '#eef2f7';
    ctx.fillRect(0, 0, cw, RO);
    ctx.fillRect(0, 0, RO, ch);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RO + 0.5); ctx.lineTo(cw, RO + 0.5);
    ctx.moveTo(RO + 0.5, 0); ctx.lineTo(RO + 0.5, ch);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '9px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const W = order.plate.widthMm;
    const H = order.plate.heightMm;
    for (let mm = 0; mm <= W; mm++) {
      const x = ox + mm * ppm;
      if (x > cw - 4) break;
      const major = mm % 10 === 0;
      const len = major ? 11 : mm % 5 === 0 ? 7 : 4;
      ctx.strokeStyle = major ? '#94a3b8' : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(x, RO);
      ctx.lineTo(x, RO - len);
      ctx.stroke();
      if (major && ppm > 5) ctx.fillText(String(mm), x, RO - 12);
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let mm = 0; mm <= H; mm++) {
      const y = oy + mm * ppm;
      if (y > ch - 4) break;
      const major = mm % 10 === 0;
      const len = major ? 11 : mm % 5 === 0 ? 7 : 4;
      ctx.strokeStyle = major ? '#94a3b8' : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(RO, y);
      ctx.lineTo(RO - len, y);
      ctx.stroke();
      if (major && ppm > 5) {
        ctx.save();
        ctx.translate(11, y);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(mm), 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawPlate(v: View): void {
    const { ox, oy, ppm } = v;
    const w = order.plate.widthMm * ppm;
    const h = order.plate.heightMm * ppm;
    // 阴影
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,0.28)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    const g = ctx.createLinearGradient(ox, oy, ox + w, oy + h);
    if (order.plate.finish === 'mirror') {
      g.addColorStop(0, '#eef1f6');
      g.addColorStop(0.5, '#d8dde6');
      g.addColorStop(1, '#e9edf3');
    } else {
      g.addColorStop(0, '#e2e6ec');
      g.addColorStop(0.5, '#d3d9e2');
      g.addColorStop(1, '#dde2ea');
    }
    ctx.fillStyle = g;
    ctx.fillRect(ox, oy, w, h);
    ctx.restore();

    // 网格（裁剪到板面）
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, w, h);
    ctx.clip();
    if (showGrid) {
      ctx.lineWidth = 1;
      for (let mm = 0; mm <= order.plate.widthMm; mm++) {
        const x = ox + mm * ppm;
        ctx.strokeStyle = mm % 10 === 0 ? 'rgba(15,23,42,0.10)' : 'rgba(15,23,42,0.045)';
        ctx.beginPath();
        ctx.moveTo(x, oy);
        ctx.lineTo(x, oy + h);
        ctx.stroke();
      }
      for (let mm = 0; mm <= order.plate.heightMm; mm++) {
        const y = oy + mm * ppm;
        ctx.strokeStyle = mm % 10 === 0 ? 'rgba(15,23,42,0.10)' : 'rgba(15,23,42,0.045)';
        ctx.beginPath();
        ctx.moveTo(ox, y);
        ctx.lineTo(ox + w, y);
        ctx.stroke();
      }
    }
    // 拉丝纹理（编辑器里的示意）：沿拉丝方向的细密线
    if (order.plate.finish === 'brushed') {
      ctx.save();
      ctx.translate(ox + w / 2, oy + h / 2);
      ctx.rotate((order.plate.brushAngleDeg * Math.PI) / 180);
      for (let y = -h; y < h; y += 3) {
        ctx.strokeStyle = y % 6 === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.05)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-w, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + 0.75, oy + 0.75, w - 1.5, h - 1.5);
  }

  function drawOverlays(v: View): void {
    const reds = redObjectIds();
    ctx.save();
    ctx.translate(v.ox, v.oy);
    ctx.scale(v.ppm, v.ppm);

    // 红线预警框
    for (const obj of order.scene.objects) {
      if (!reds.has(obj.id)) continue;
      const b = objectBounds(obj);
      ctx.strokeStyle = 'rgba(220,38,38,0.9)';
      ctx.lineWidth = 0.22;
      ctx.setLineDash([1.2, 0.8]);
      ctx.strokeRect(b.x - 0.8, b.y - 0.8, b.w + 1.6, b.h + 1.6);
      ctx.setLineDash([]);
      ctx.fillStyle = '#dc2626';
      ctx.font = 'bold 2.6px "Segoe UI", sans-serif';
      ctx.textBaseline = 'bottom';
      ctx.fillText('! 细线预警', b.x, b.y - 1.2);
    }

    // 选中框 + 手柄
    const sel = order.scene.objects.find((o) => o.id === selectedId);
    if (sel) {
      const b = objectBounds(sel);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 0.16;
      ctx.setLineDash([1.0, 0.6]);
      ctx.strokeRect(b.x - 0.6, b.y - 0.6, b.w + 1.2, b.h + 1.2);
      ctx.setLineDash([]);
      const handle = (hx: number, hy: number, size = 1.6) => {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 0.18;
        ctx.fillRect(hx - size / 2, hy - size / 2, size, size);
        ctx.strokeRect(hx - size / 2, hy - size / 2, size, size);
      };
      if (sel.type === 'line') {
        handle(sel.x1, sel.y1, 2.2);
        handle(sel.x2, sel.y2, 2.2);
      } else {
        handle(b.x + b.w + 0.6, b.y + b.h + 0.6, 2.0);
      }
    }
    ctx.restore();
  }

  function draw(): void {
    view = computeView();
    ctx.clearRect(0, 0, view.cw, view.ch);
    drawRulers(view);
    drawPlate(view);
    ctx.save();
    ctx.translate(view.ox, view.oy);
    drawScene(ctx, order.scene, view.ppm, {});
    ctx.restore();
    drawOverlays(view);
  }

  /* ───────────────────── 命中测试 ───────────────────── */
  function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = clamp(t, 0, 1);
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  function hitTest(mx: number, my: number): DesignObject | null {
    for (let i = order.scene.objects.length - 1; i >= 0; i--) {
      const o = order.scene.objects[i];
      if (o.type === 'line') {
        if (distToSegment(mx, my, o.x1, o.y1, o.x2, o.y2) < Math.max(1.4, o.widthMm + 1)) return o;
      } else if (o.type === 'text') {
        const mb = measureTextBlockMm(o);
        if (mx >= o.x - 1 && mx <= o.x + mb.w + 1 && my >= o.y - 1 && my <= o.y + mb.h + 1) return o;
      } else {
        const b = objectBounds(o);
        if (mx >= b.x - 1 && mx <= b.x + b.w + 1 && my >= b.y - 1 && my <= b.y + b.h + 1) return o;
      }
    }
    return null;
  }

  function hitHandle(o: DesignObject, mx: number, my: number): string | null {
    const tol = 3 / view.ppm + 0.6;
    if (o.type === 'line') {
      if (Math.hypot(mx - o.x1, my - o.y1) < tol) return 'p1';
      if (Math.hypot(mx - o.x2, my - o.y2) < tol) return 'p2';
      return null;
    }
    const b = objectBounds(o);
    if (Math.hypot(mx - (b.x + b.w + 0.6), my - (b.y + b.h + 0.6)) < tol) return 'se';
    return null;
  }

  /* ───────────────────── 指针交互 ───────────────────── */
  type MoveSnapshot = { x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number };
  type DragMode =
    | { kind: 'move'; startMx: number; startMy: number; snapshot: MoveSnapshot }
    | { kind: 'resize-se'; startMx: number; startMy: number; startSize: number }
    | { kind: 'endpoint'; which: 'p1' | 'p2' };
  let drag: DragMode | null = null;

  function snap(v: number): number {
    return snapOn ? Math.round(v / SNAP_MM) * SNAP_MM : Math.round(v * 100) / 100;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const m = toMm(e);
    const sel = order.scene.objects.find((o) => o.id === selectedId) ?? null;
    if (sel) {
      const h = hitHandle(sel, m.x, m.y);
      if (h === 'se') {
        pushUndo();
        const size =
          sel.type === 'text' ? sel.fontMm
          : sel.type === 'scale' ? sel.lengthMm
          : sel.type === 'line' ? 0
          : sel.sizeMm;
        drag = { kind: 'resize-se', startMx: m.x, startMy: m.y, startSize: size };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (h === 'p1' || h === 'p2') {
        pushUndo();
        drag = { kind: 'endpoint', which: h };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    const hit = hitTest(m.x, m.y);
    if (hit) {
      selectedId = hit.id;
      pushUndo();
      const snap0 =
        hit.type === 'line'
          ? { x1: hit.x1, y1: hit.y1, x2: hit.x2, y2: hit.y2 }
          : { x: hit.x, y: hit.y };
      drag = { kind: 'move', startMx: m.x, startMy: m.y, snapshot: snap0 };
      canvas.setPointerCapture(e.pointerId);
      buildInspector();
      draw();
    } else {
      selectedId = null;
      buildInspector();
      draw();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const m = toMm(e);
    if (!drag) {
      // 悬停光标
      const sel = order.scene.objects.find((o) => o.id === selectedId) ?? null;
      let cursor = 'default';
      if (sel && hitHandle(sel, m.x, m.y)) cursor = sel.type === 'line' ? 'crosshair' : 'nwse-resize';
      else if (hitTest(m.x, m.y)) cursor = 'move';
      canvas.style.cursor = cursor;
      return;
    }
    const sel = order.scene.objects.find((o) => o.id === selectedId);
    if (!sel) return;
    if (drag.kind === 'move') {
      const dx = m.x - drag.startMx;
      const dy = m.y - drag.startMy;
      if (sel.type === 'line') {
        sel.x1 = snap((drag.snapshot.x1 ?? sel.x1) + dx);
        sel.y1 = snap((drag.snapshot.y1 ?? sel.y1) + dy);
        sel.x2 = snap((drag.snapshot.x2 ?? sel.x2) + dx);
        sel.y2 = snap((drag.snapshot.y2 ?? sel.y2) + dy);
      } else {
        sel.x = snap((drag.snapshot.x ?? sel.x) + dx);
        sel.y = snap((drag.snapshot.y ?? sel.y) + dy);
      }
    } else if (drag.kind === 'resize-se') {
      const delta = (m.x - drag.startMx + (m.y - drag.startMy)) / 2;
      if (sel.type === 'text') sel.fontMm = clamp(Math.round((drag.startSize + delta) * 10) / 10, 1.5, 16);
      else if (sel.type === 'logo' || sel.type === 'qr') sel.sizeMm = clamp(Math.round((drag.startSize + delta) * 10) / 10, 8, 45);
      else if (sel.type === 'scale') sel.lengthMm = clamp(Math.round((drag.startSize + (sel.orientation === 'h' ? m.x - drag.startMx : m.y - drag.startMy)) * 10) / 10, 20, 220);
    } else if (drag.kind === 'endpoint' && sel.type === 'line') {
      if (drag.which === 'p1') {
        sel.x1 = snap(m.x);
        sel.y1 = snap(m.y);
      } else {
        sel.x2 = snap(m.x);
        sel.y2 = snap(m.y);
      }
    }
    draw();
    refreshRisk();
  });

  const endDrag = (e: PointerEvent) => {
    if (drag) {
      drag = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      void store.save(order);
      buildInspector();
      draw();
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  /* ───────────────────── 键盘 ───────────────────── */
  function isTypingTarget(): boolean {
    const t = document.activeElement;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
  }
  const onKey = (e: KeyboardEvent) => {
    if (isTypingTarget()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      pushUndo();
      order.scene.objects = order.scene.objects.filter((o) => o.id !== selectedId);
      selectedId = null;
      void store.save(order);
      buildInspector();
      refreshRisk();
      draw();
      toast('已删除对象（Ctrl+Z 撤销）', 'info', 1600);
      return;
    }
    const sel = order.scene.objects.find((o) => o.id === selectedId);
    if (sel && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const step = e.shiftKey ? 2 : 0.5;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      pushUndo();
      if (sel.type === 'line') {
        sel.x1 += dx; sel.x2 += dx; sel.y1 += dy; sel.y2 += dy;
      } else {
        sel.x += dx; sel.y += dy;
      }
      void store.save(order);
      draw();
    }
  };
  window.addEventListener('keydown', onKey);

  /* ───────────────────── 工具栏 ───────────────────── */
  function addObject(obj: DesignObject): void {
    pushUndo();
    order.scene.objects.push(obj);
    selectedId = obj.id;
    void store.save(order);
    buildInspector();
    refreshRisk();
    draw();
  }
  const toolButtons: Array<{ label: string; title: string; make: () => DesignObject }> = [
    {
      label: 'T', title: '添加文字',
      make: () => ({ id: uid(), type: 'text', x: 10, y: 12, text: '新文字', fontMm: 6, font: 'bold', bold: true } satisfies TextObject),
    },
    {
      label: '◆', title: '添加 Logo',
      make: () => ({ id: uid(), type: 'logo', x: 10, y: 12, sizeMm: 16, mark: 'gear' }),
    },
    {
      label: '▣', title: '添加二维码',
      make: () => ({ id: uid(), type: 'qr', x: order.plate.widthMm - 28, y: 12, sizeMm: 18, data: `https://plate.etched.local/mp/${order.code}?new=${Math.floor(Math.random() * 9999)}`, ecLevel: 'M' }),
    },
    {
      label: '┬', title: '添加刻度',
      make: () => ({
        id: uid(), type: 'scale', x: 10, y: order.plate.heightMm - 14, lengthMm: Math.min(80, order.plate.widthMm - 20),
        orientation: 'h', majorCount: 8, ticksPerMajor: 5, tickWidthMm: 0.18, majorTickWidthMm: 0.26,
        baselineWidthMm: 0.2, labelFontMm: 2.6,
        labels: Array.from({ length: 9 }, (_, i) => String(i * 10)),
      } satisfies ScaleObject),
    },
    {
      label: '／', title: '添加直线',
      make: () => ({ id: uid(), type: 'line', x1: 10, y1: order.plate.heightMm / 2, x2: order.plate.widthMm - 10, y2: order.plate.heightMm / 2, widthMm: 0.2 }),
    },
  ];
  for (const t of toolButtons) {
    toolCol.append(
      el('button', {
        class: 'tool-btn',
        title: t.title,
        html: `<span class="tool-glyph">${t.label}</span><span class="tool-name">${t.title.replace('添加', '')}</span>`,
        on: { click: () => addObject(t.make()) },
      }),
    );
  }
  toolCol.append(el('div', { class: 'tool-sep' }));
  toolCol.append(
    el('button', { class: 'tool-btn', title: '撤销 Ctrl+Z', html: '<span class="tool-glyph">↶</span><span class="tool-name">撤销</span>', on: { click: () => undo() } }),
    el('button', { class: 'tool-btn', title: '重做 Ctrl+Y', html: '<span class="tool-glyph">↷</span><span class="tool-name">重做</span>', on: { click: () => redo() } }),
  );
  toolCol.append(el('div', { class: 'tool-sep' }));
  const snapBtn = el('button', { class: 'tool-btn tool-toggle tool-on', html: '<span class="tool-glyph">🧲</span><span class="tool-name">吸附</span>' }) as HTMLButtonElement;
  snapBtn.addEventListener('click', () => {
    snapOn = !snapOn;
    snapBtn.classList.toggle('tool-on', snapOn);
  });
  const gridBtn = el('button', { class: 'tool-btn tool-toggle tool-on', html: '<span class="tool-glyph">#</span><span class="tool-name">网格</span>' }) as HTMLButtonElement;
  gridBtn.addEventListener('click', () => {
    showGrid = !showGrid;
    gridBtn.classList.toggle('tool-on', showGrid);
    draw();
  });
  const zoomIn = el('button', { class: 'tool-btn', html: '<span class="tool-glyph">＋</span><span class="tool-name">放大</span>', on: { click: () => { zoom = clamp(zoom * 1.2, 0.5, 4); draw(); } } });
  const zoomOut = el('button', { class: 'tool-btn', html: '<span class="tool-glyph">－</span><span class="tool-name">缩小</span>', on: { click: () => { zoom = clamp(zoom / 1.2, 0.5, 4); draw(); } } });
  const zoomFit = el('button', { class: 'tool-btn', html: '<span class="tool-glyph">⛶</span><span class="tool-name">适应</span>', on: { click: () => { zoom = 1; draw(); } } });
  toolCol.append(snapBtn, gridBtn, zoomIn, zoomOut, zoomFit);
  toolCol.append(el('div', { class: 'tool-spacer' }));
  toolCol.append(
    el('a', { class: 'tool-next', attrs: { href: `#/process/${order.id}` }, text: '工艺 →' }),
  );

  /* ───────────────────── 右侧属性面板 ───────────────────── */
  function fieldRow(label: string, input: HTMLElement): HTMLElement {
    return el('div', { class: 'field' }, el('label', { class: 'field-label', text: label }), input);
  }
  function numInput(value: number, on: (v: number) => void, step = 0.1, min = -999, max = 9999): HTMLInputElement {
    const i = el('input', { class: 'input mono', attrs: { type: 'number', step: String(step), min: String(min), max: String(max) }, props: { value: String(Math.round(value * 1000) / 1000) } }) as HTMLInputElement;
    i.addEventListener('input', () => {
      const v = Number(i.value);
      if (Number.isFinite(v)) on(v);
    });
    return i;
  }
  function rangeRow(label: string, value: number, min: number, max: number, step: number, unit: string, on: (v: number) => void): HTMLElement {
    const val = el('span', { class: 'slider-value mono', text: `${value}${unit}` });
    const r = el('input', { class: 'slider', attrs: { type: 'range', min: String(min), max: String(max), step: String(step) }, props: { value } }) as HTMLInputElement;
    r.addEventListener('input', () => {
      const v = Number(r.value);
      val.textContent = `${v}${unit}`;
      on(v);
    });
    return el('div', { class: 'field' }, el('div', { class: 'field-head' }, el('label', { class: 'field-label', text: label }), val), r);
  }
  function commit(): void {
    void store.save(order);
    draw();
    refreshRisk();
  }

  function buildInspector(): void {
    inspector.innerHTML = '';
    const sel = order.scene.objects.find((o) => o.id === selectedId);
    if (!sel) {
      inspector.append(
        el('div', { class: 'inspector-head' }, el('h3', { text: '版面检查' })),
        el('p', { class: 'inspector-tip', text: '在画布中选择对象以编辑属性；红色框为当前工艺下的细线预警。' }),
      );
      const riskWrap = el('div', { class: 'risk-list' });
      inspector.append(riskWrap);
      refreshRisk(riskWrap);
      return;
    }
    inspector.append(el('div', { class: 'inspector-head' }, el('h3', { text: `编辑 · ${typeName(sel.type)}` })));
    const body = el('div', { class: 'inspector-body' });

    if (sel.type === 'text') {
      const ta = el('textarea', { class: 'input textarea', attrs: { rows: '2' }, props: { value: sel.text } }) as HTMLTextAreaElement;
      ta.addEventListener('input', () => { sel.text = ta.value; commit(); });
      body.append(fieldRow('文字内容', ta));
      body.append(rangeRow('字号 (mm)', sel.fontMm, 1.5, 16, 0.1, '', (v) => { sel.fontMm = v; commit(); }));
      const fontSel = el('select', { class: 'input select' },
        (['sans', 'bold', 'serif', 'mono'] as const).map((f) => el('option', { props: { value: f }, text: { sans: '无衬线（雅黑）', bold: '粗黑', serif: '宋体', mono: '等宽' }[f], attrs: sel.font === f ? { selected: true } : {} })),
      ) as HTMLSelectElement;
      fontSel.addEventListener('change', () => { sel.font = fontSel.value as TextObject['font']; sel.bold = fontSel.value === 'bold'; commit(); });
      body.append(fieldRow('字体', fontSel));
      const alignSeg = el('div', { class: 'seg' },
        (['left', 'center', 'right'] as const).map((a) => el('button', {
          class: `seg-btn${sel.align === a ? ' seg-active' : ''}`,
          text: a === 'left' ? '左' : a === 'center' ? '中' : '右',
          on: { click: (e) => { sel.align = a; (e.currentTarget as HTMLElement).parentElement?.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('seg-active')); (e.currentTarget as HTMLElement).classList.add('seg-active'); commit(); } },
        })),
      );
      body.append(fieldRow('对齐（相对锚点 X）', alignSeg));
      body.append(rangeRow('字间距 (mm)', sel.letterSpacingMm ?? 0, 0, 2, 0.05, '', (v) => { sel.letterSpacingMm = v; commit(); }));
      body.append(rangeRow('等效笔画线宽 (mm，可选)', sel.targetStrokeMm ?? 0.3, 0.05, 1.2, 0.01, '', (v) => { sel.targetStrokeMm = v >= 0.05 ? v : undefined; commit(); }));
      body.append(colorRow(sel.color ?? '#171a20', (c) => { sel.color = c; commit(); }));
      const mb = measureTextBlockMm(sel);
      body.append(el('p', { class: 'field-hint mono', text: `估算包围盒 ${mb.w.toFixed(1)} × ${mb.h.toFixed(1)} mm` }));
    } else if (sel.type === 'logo') {
      const markSel = el('select', { class: 'input select' },
        (Object.keys(LOGO_LABEL) as Array<keyof typeof LOGO_LABEL>).map((m) => el('option', { props: { value: m }, text: LOGO_LABEL[m], attrs: sel.mark === m ? { selected: true } : {} })),
      ) as HTMLSelectElement;
      markSel.addEventListener('change', () => { sel.mark = markSel.value as typeof sel.mark; commit(); });
      body.append(fieldRow('Logo 图形', markSel));
      body.append(rangeRow('尺寸 (mm)', sel.sizeMm, 6, 45, 0.5, '', (v) => { sel.sizeMm = v; commit(); }));
      body.append(colorRow(sel.color ?? '#171a20', (c) => { sel.color = c; commit(); }));
    } else if (sel.type === 'qr') {
      const ta = el('textarea', { class: 'input textarea mono', attrs: { rows: '2' }, props: { value: sel.data } }) as HTMLTextAreaElement;
      ta.addEventListener('input', () => { sel.data = ta.value; commit(); });
      body.append(fieldRow('二维码内容（URL/文本）', ta));
      body.append(rangeRow('尺寸 (mm，含静区)', sel.sizeMm, 10, 45, 0.5, '', (v) => { sel.sizeMm = v; commit(); }));
      const ecSel = el('select', { class: 'input select' },
        (['L', 'M', 'Q', 'H'] as const).map((e) => el('option', { props: { value: e }, text: `纠错级 ${e}`, attrs: (sel.ecLevel ?? 'M') === e ? { selected: true } : {} })),
      ) as HTMLSelectElement;
      ecSel.addEventListener('change', () => { sel.ecLevel = ecSel.value as typeof sel.ecLevel; commit(); });
      body.append(fieldRow('纠错等级', ecSel));
    } else if (sel.type === 'scale') {
      const s = sel as ScaleObject;
      body.append(rangeRow('长度 (mm)', s.lengthMm, 20, 220, 1, '', (v) => { s.lengthMm = v; commit(); }));
      body.append(fieldRow('主格数', numInput(s.majorCount, (v) => { s.majorCount = clamp(Math.round(v), 1, 24); commit(); }, 1, 1, 24)));
      const tpSel = el('select', { class: 'input select' },
        [2, 4, 5, 10].map((n) => el('option', { props: { value: String(n) }, text: `每主格 ${n} 细分`, attrs: s.ticksPerMajor === n ? { selected: true } : {} })),
      ) as HTMLSelectElement;
      tpSel.addEventListener('change', () => { s.ticksPerMajor = Number(tpSel.value); commit(); });
      body.append(fieldRow('细分', tpSel));
      body.append(rangeRow('细分刻度线宽 (mm)', s.tickWidthMm, 0.06, 0.6, 0.01, '', (v) => { s.tickWidthMm = v; commit(); }));
      body.append(rangeRow('主刻度线宽 (mm)', s.majorTickWidthMm ?? s.tickWidthMm * 1.5, 0.08, 0.8, 0.01, '', (v) => { s.majorTickWidthMm = v; commit(); }));
      body.append(rangeRow('基线线宽 (mm)', s.baselineWidthMm ?? s.tickWidthMm, 0.05, 0.6, 0.01, '', (v) => { s.baselineWidthMm = v; commit(); }));
      body.append(rangeRow('标签字号 (mm)', s.labelFontMm ?? 2.6, 1.6, 5, 0.1, '', (v) => { s.labelFontMm = v; commit(); }));
      const lab = el('input', { class: 'input', attrs: { type: 'text', placeholder: '逗号分隔，数量=主格数+1' }, props: { value: (s.labels ?? []).join(',') } }) as HTMLInputElement;
      lab.addEventListener('input', () => { s.labels = lab.value.split(',').map((x) => x.trim()).filter((x) => x.length > 0); commit(); });
      body.append(fieldRow('刻度标签', lab));
      const oriSeg = el('div', { class: 'seg' },
        (['h', 'v'] as const).map((o) => el('button', {
          class: `seg-btn${s.orientation === o ? ' seg-active' : ''}`,
          text: o === 'h' ? '水平' : '垂直',
          on: { click: (e) => { s.orientation = o; (e.currentTarget as HTMLElement).parentElement?.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('seg-active')); (e.currentTarget as HTMLElement).classList.add('seg-active'); commit(); } },
        })),
      );
      body.append(fieldRow('方向', oriSeg));
    } else if (sel.type === 'line') {
      body.append(el('div', { class: 'coord-grid' },
        fieldRow('X1', numInput(sel.x1, (v) => { sel.x1 = v; commit(); }, 0.5)),
        fieldRow('Y1', numInput(sel.y1, (v) => { sel.y1 = v; commit(); }, 0.5)),
        fieldRow('X2', numInput(sel.x2, (v) => { sel.x2 = v; commit(); }, 0.5)),
        fieldRow('Y2', numInput(sel.y2, (v) => { sel.y2 = v; commit(); }, 0.5)),
      ));
      body.append(rangeRow('线宽 (mm)', sel.widthMm, 0.05, 1, 0.01, '', (v) => { sel.widthMm = v; commit(); }));
      body.append(colorRow(sel.color ?? '#171a20', (c) => { sel.color = c; commit(); }));
    }

    body.append(el('div', { class: 'inspector-actions' },
      el('button', {
        class: 'btn btn-danger btn-block', text: '删除该对象',
        on: { click: () => {
          pushUndo();
          order.scene.objects = order.scene.objects.filter((o) => o.id !== selectedId);
          selectedId = null;
          void store.save(order);
          buildInspector(); refreshRisk(); draw();
        } },
      }),
    ));
    inspector.append(body);
    const riskWrap = el('div', { class: 'risk-list' });
    inspector.append(el('div', { class: 'inspector-head', style: { borderTop: '1px solid var(--border)' } }, el('h3', { text: '细线预警（当前工艺）' })));
    inspector.append(riskWrap);
    refreshRisk(riskWrap);
  }

  function colorRow(value: string, on: (c: string) => void): HTMLElement {
    const input = el('input', { class: 'color-input', attrs: { type: 'color' }, props: { value } }) as HTMLInputElement;
    input.addEventListener('input', () => on(input.value));
    return fieldRow('颜色（设计稿墨色）', el('div', { class: 'color-row' }, input, el('span', { class: 'color-hex mono', text: value.toUpperCase() })));
  }

  function typeName(t: DesignObject['type']): string {
    return { text: '文字', logo: 'Logo', qr: '二维码', scale: '刻度', line: '直线' }[t];
  }

  function refreshRisk(target?: HTMLElement): void {
    const wrap = target ?? inspector.querySelector('.risk-list') as HTMLElement | null;
    if (!wrap) return;
    wrap.innerHTML = '';
    const descs = enumerateFeatures(order.scene);
    const ctx = { ...order.process, material: order.plate.material };
    let redCount = 0;
    for (const fd of descs) {
      const st = designFeatureRed(fd, ctx);
      if (st.red) redCount++;
      const row = el('button', {
        class: `risk-row${st.red ? ' risk-red' : ' risk-ok'}`,
        title: st.reason,
        on: {
          click: () => {
            const objId = fd.id.split(':')[0];
            selectedId = objId;
            buildInspector();
            draw();
          },
        },
      },
        el('span', { class: `risk-dot ${st.red ? 'dot-red' : 'dot-green'}` }),
        el('span', { class: 'risk-label', text: fd.label }),
      );
      wrap.append(row);
    }
    const summary = el('p', {
      class: `risk-summary ${redCount > 0 ? 'risk-summary-red' : 'risk-summary-ok'}`,
      text: redCount > 0 ? `⚠ ${redCount} 类特征在当前工艺下触发红线，请前往工艺页调整深度/补偿` : '✓ 当前工艺下所有特征均可补偿',
    });
    wrap.prepend(summary);
  }

  /* ───────────────────── 尺寸观察 ───────────────────── */
  const ro = new ResizeObserver(() => draw());
  ro.observe(stage);

  buildInspector();
  draw();

  return () => {
    ro.disconnect();
    window.removeEventListener('keydown', onKey);
  };
}
