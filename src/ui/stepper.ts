/** 四个工作流页面共用的工单头 + 步骤条 */
import type { WorkOrder } from '../core/types';
import { ORDER_STATUS_LABEL } from '../core/types';
import { el } from './dom';
import { badge } from './controls';

export type WfStep = 'design' | 'process' | 'preview' | 'film';

const STEPS: Array<{ key: WfStep; n: number; label: string; hash: (id: string) => string }> = [
  { key: 'design', n: 1, label: '版面设计', hash: (id) => `#/design/${id}` },
  { key: 'process', n: 2, label: '工艺参数', hash: (id) => `#/process/${id}` },
  { key: 'preview', n: 3, label: '蚀刻预览', hash: (id) => `#/preview/${id}` },
  { key: 'film', n: 4, label: '出片导出', hash: (id) => `#/film/${id}` },
];

export function statusBadge(status: WorkOrder['status']) {
  const kind =
    status === 'completed' ? 'green' : status === 'rework' ? 'red' : status === 'in_production' ? 'blue' : status === 'ready' ? 'amber' : 'gray';
  return badge(ORDER_STATUS_LABEL[status], kind as never);
}

export function wfHeader(order: WorkOrder, active: WfStep): HTMLElement {
  const comp = order.compensation;
  const compBadge = comp
    ? comp.passed
      ? badge(`补偿精度 ${comp.maxErrorMm.toFixed(4)}mm ≤0.02`, 'green')
      : badge(`补偿方案有 ${comp.results.filter((r) => r.risk === 'infeasible').length} 项工艺拦截`, 'red')
    : badge('尚未生成补偿方案', 'gray');

  const stepNav = el(
    'nav',
    { class: 'stepper', ariaLabel: '工作流步骤' },
    ...STEPS.map((s, i) => {
      const isActive = s.key === active;
      const isDone = STEPS.findIndex((x) => x.key === active) > i;
      const a = el(
        'a',
        {
          class: `step${isActive ? ' step-active' : ''}${isDone ? ' step-done' : ''}`,
          attrs: { href: s.hash(order.id) },
        },
        el('span', { class: 'step-n', text: isDone ? '✓' : String(s.n) }),
        el('span', { class: 'step-label', text: s.label }),
      );
      return a;
    }),
  );

  return el(
    'header',
    { class: 'wf-header' },
    el(
      'div',
      { class: 'wf-head-left' },
      el('div', { class: 'wf-code mono', text: order.code }),
      el('h1', { class: 'wf-title', text: order.title }),
      el('div', { class: 'wf-meta' }, statusBadge(order.status), el('span', { text: `${order.customer} · ${order.productModel}` }), compBadge),
    ),
    stepNav,
  );
}

/** 找不到工单时的占位 */
export function orderNotFound(): HTMLElement {
  return el(
    'div',
    { class: 'page' },
    el(
      'div',
      { class: 'empty-state' },
      el('h2', { text: '工单不存在或已删除' }),
      el('p', { text: '请回到工单列表重新选择。' }),
      el('a', { class: 'btn btn-primary', attrs: { href: '#/orders' }, text: '返回工单列表' }),
    ),
  );
}
