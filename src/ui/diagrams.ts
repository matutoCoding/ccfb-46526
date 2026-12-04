/** 工艺剖面示意图 + 统计图表（SVG 字符串，页面 innerHTML 挂载） */
import type { ProcessContext, ReworkReason } from '../core/types';
import { REWORK_REASONS } from '../core/types';
import { deriveProcess, fmtMm } from '../core/model';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * 蚀刻-填漆横截面示意图（横向夸张，数值为真实模型值）。
 * 凹刻：宽口窄底梯形槽，口宽 Wp = Wf + 2u；凸刻：窄顶宽底金属脊，顶宽 Wt。
 */
export function crossSectionSvg(p: ProcessContext): string {
  const d = deriveProcess(p);
  const isRecess = p.polarity === 'recess';
  const Wt = 0.15; // 示意用典型目标线宽（实际表格逐特征核算）
  const Wf = isRecess ? Wt - 2 * d.undercutMm : Wt + 2 * d.undercutMm;
  const Wp = d.etchSign === 1 ? Wf + 2 * d.undercutMm : Wf - 2 * d.undercutMm;

  const cx = 200;
  const surfaceY = 78;
  const bandH = 96;
  const bottomY = surfaceY + Math.min(88, Math.max(34, d.depthActualMm * 420));
  const kx = 1500; // px / mm（仅示意放大）
  const clampW = (w: number) => Math.min(300, Math.max(40, w * kx));
  const topW = clampW(isRecess ? Wp : Wt);
  const botW = clampW(isRecess ? Wf : Wf);
  const xTopL = cx - topW / 2;
  const xTopR = cx + topW / 2;
  const xBotL = cx - botW / 2;
  const xBotR = cx + botW / 2;
  const [pr, pg, pb] = hexToRgb(p.paintColor);
  const paint = `rgb(${pr},${pg},${pb})`;
  const ink = '#1f2733';

  let scene = '';
  if (isRecess) {
    // 金属板截面带 + 梯形凹槽（填漆）
    scene += `<rect x="14" y="${surfaceY}" width="372" height="${bandH}" rx="5" fill="url(#steelGrad)"/>`;
    scene += `<polygon points="${xTopL.toFixed(1)},${surfaceY} ${xTopR.toFixed(1)},${surfaceY} ${xBotR.toFixed(1)},${bottomY.toFixed(1)} ${xBotL.toFixed(1)},${bottomY.toFixed(1)}" fill="${paint}" stroke="#0c0f14" stroke-width="1.2"/>`;
    scene += `<polygon points="${(xTopL + 3).toFixed(1)},${surfaceY + 2} ${(xTopR - 3).toFixed(1)},${surfaceY + 2} ${(xBotR - 3).toFixed(1)},${(bottomY - 2).toFixed(1)} ${(xBotL + 3).toFixed(1)},${(bottomY - 2).toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>`;
    // 单边侧蚀 u 水平投影标注
    const uy = surfaceY - 20;
    scene += `<line x1="${xBotL.toFixed(1)}" y1="${uy}" x2="${xTopL.toFixed(1)}" y2="${uy}" stroke="${ink}" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`;
    scene += `<text x="${((xTopL + xBotL) / 2).toFixed(1)}" y="${uy - 6}" font-size="12" font-weight="700" fill="${ink}" text-anchor="middle">单边侧蚀 u = ${fmtMm(d.undercutMm)}mm</text>`;
    scene += `<text x="${cx}" y="196" font-size="13.5" font-weight="700" fill="${ink}" text-anchor="middle">成品槽口 Wp = Wf* + 2u ≈ ${fmtMm(Wp)}mm（目标 Wt = ${fmtMm(Wt)}mm）</text>`;
    scene += `<text x="${cx}" y="216" font-size="11.5" fill="#475569" text-anchor="middle">菲林线宽 Wf* = ${fmtMm(Wf)}mm　·　蚀刻深度 d = ${fmtMm(d.depthActualMm)}mm　·　侧蚀比 R = ${d.sideRatio.toFixed(2)}</text>`;
  } else {
    // 凸刻：蚀场填漆（底色层）+ 保留金属脊（窄顶宽底）
    scene += `<rect x="14" y="${surfaceY}" width="372" height="${bandH}" rx="5" fill="${paint}"/>`;
    scene += `<rect x="14" y="${bottomY}" width="372" height="${surfaceY + bandH - bottomY}" rx="0" fill="url(#steelGrad)" opacity="0.9"/>`;
    scene += `<polygon points="${xTopL.toFixed(1)},${surfaceY} ${xTopR.toFixed(1)},${surfaceY} ${xBotR.toFixed(1)},${bottomY.toFixed(1)} ${xBotL.toFixed(1)},${bottomY.toFixed(1)}" fill="url(#ridgeGrad)" stroke="#5b6472" stroke-width="1.2"/>`;
    const wy = surfaceY - 20;
    scene += `<line x1="${xTopL.toFixed(1)}" y1="${wy}" x2="${xTopR.toFixed(1)}" y2="${wy}" stroke="${ink}" stroke-width="1" marker-start="url(#arr)" marker-end="url(#arr)"/>`;
    scene += `<text x="${cx}" y="${wy - 6}" font-size="12" font-weight="700" fill="${ink}" text-anchor="middle">保留金属线顶宽 Wt ≈ ${fmtMm(Wt)}mm（补偿后）</text>`;
    scene += `<text x="${cx}" y="196" font-size="13.5" font-weight="700" fill="${ink}" text-anchor="middle">菲林线宽 Wf* = Wt + 2u = ${fmtMm(Wf)}mm</text>`;
    scene += `<text x="${cx}" y="216" font-size="11.5" fill="#475569" text-anchor="middle">单边侧蚀 u = R·d = ${fmtMm(d.undercutMm)}mm　·　R = ${d.sideRatio.toFixed(2)}　·　d = ${fmtMm(d.depthActualMm)}mm</text>`;
  }

  return `<svg viewBox="0 0 400 240" class="cross-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="蚀刻横截面示意图">
  <defs>
    <linearGradient id="steelGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#b6bfcc"/><stop offset="1" stop-color="#8b94a3"/>
    </linearGradient>
    <linearGradient id="ridgeGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#dce1e9"/><stop offset="1" stop-color="#98a1b1"/>
    </linearGradient>
    <marker id="arr" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse">
      <path d="M0,0 L7,3.5 L0,7 Z" fill="${ink}"/>
    </marker>
  </defs>
  ${scene}
  <text x="200" y="234" font-size="9.5" fill="#94a3b8" text-anchor="middle">剖面横向已放大示意 · 数值来自当前工艺参数模型（与补偿核算表同源）</text>
</svg>`;
}

export interface ReasonCount {
  reason: ReworkReason;
  count: number;
}

const REASON_COLORS: Record<ReworkReason, string> = {
  细线断裂: '#dc2626',
  字迹发虚: '#d97706',
  补偿不足: '#ea580c',
  补偿过量: '#ca8a04',
  二维码不清: '#7c3aed',
  蚀刻过深: '#0891b2',
  表面划伤: '#64748b',
  填漆溢出: '#059669',
};

/** 返工原因横向条形图 */
export function reasonBarSvg(rows: ReasonCount[]): string {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const rowH = 34;
  const h = rows.length * rowH + 10;
  const labelW = 92;
  const barX = labelW + 8;
  const barW = 300;
  let bars = '';
  rows.forEach((r, i) => {
    const y = 8 + i * rowH;
    const w = Math.max(2, (r.count / max) * barW);
    const color = REASON_COLORS[r.reason];
    bars += `<text x="${labelW}" y="${y + 17}" font-size="13" fill="#334155" text-anchor="end">${esc(r.reason)}</text>`;
    bars += `<rect x="${barX}" y="${y + 5}" width="${barW}" height="18" rx="4" fill="#eef2f7"/>`;
    bars += `<rect x="${barX}" y="${y + 5}" width="${w}" height="18" rx="4" fill="${color}"/>`;
    bars += `<text x="${barX + w + 8}" y="${y + 19}" font-size="13" font-weight="700" fill="#1e293b">${r.count}</text>`;
  });
  return `<svg viewBox="0 0 ${barX + barW + 46} ${h}" class="chart-svg" xmlns="http://www.w3.org/2000/svg">${bars}</svg>`;
}

/** 月度返工趋势柱状图 */
export function monthlyTrendSvg(months: Array<{ label: string; count: number }>): string {
  const W = 720;
  const H = 220;
  const padL = 36;
  const padB = 34;
  const padT = 18;
  const max = Math.max(2, ...months.map((m) => m.count));
  const slot = (W - padL - 10) / months.length;
  const bw = Math.min(34, slot * 0.56);
  let bars = '';
  months.forEach((m, i) => {
    const x = padL + i * slot + (slot - bw) / 2;
    const bh = ((H - padB - padT) * m.count) / max;
    const y = H - padB - bh;
    bars += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="4" fill="url(#trendGrad)"/>`;
    bars += `<text x="${x + bw / 2}" y="${y - 5}" font-size="12" font-weight="700" fill="#1e293b" text-anchor="middle">${m.count || ''}</text>`;
    bars += `<text x="${x + bw / 2}" y="${H - padB + 16}" font-size="11" fill="#64748b" text-anchor="middle">${esc(m.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg chart-wide" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#f97316"/><stop offset="1" stop-color="#c2410c"/>
  </linearGradient></defs>
  <line x1="${padL}" y1="${H - padB}" x2="${W - 10}" y2="${H - padB}" stroke="#cbd5e1"/>
  ${bars}
</svg>`;
}

export function allReasons(): ReworkReason[] {
  return REWORK_REASONS.slice();
}
