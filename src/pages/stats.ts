/** 返工统计页：原因分布、月度趋势、返工明细、工单维度汇总 */
import type { ReworkReason } from '../core/types';
import { REWORK_REASONS } from '../core/types';
import { store } from '../state';
import { el } from '../ui/dom';
import { statCard } from '../ui/controls';
import { monthlyTrendSvg, reasonBarSvg } from '../ui/diagrams';

const MONTH_LABEL = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

export function mountStats(container: HTMLElement): () => void {
  const root = el('div', { class: 'page stats-page' });
  container.append(root);

  function render(): void {
    const orders = store.orders;
    const records = orders.flatMap((o) => o.reworks.map((r) => ({ order: o, r })));
    const reasonMap = new Map<ReworkReason, number>();
    const monthMap = new Array<number>(12).fill(0);
    for (const { r } of records) {
      reasonMap.set(r.reason, (reasonMap.get(r.reason) ?? 0) + 1);
      const m = Number(r.date.slice(5, 7));
      if (m >= 1 && m <= 12) monthMap[m - 1]++;
    }
    const reworkOrderCount = new Set(records.map((x) => x.order.id)).size;
    const topReason = [...reasonMap.entries()].sort((a, b) => b[1] - a[1])[0];

    root.innerHTML = '';
    root.append(
      el('div', { class: 'page-head' },
        el('div', {},
          el('h1', { class: 'page-title', text: '返工原因统计' }),
          el('p', { class: 'page-desc', text: '基于工单中的返工登记汇总，用于把师傅经验沉淀为可复用的工艺窗口' }),
        ),
        el('a', { class: 'btn btn-primary', attrs: { href: '#/orders' }, text: '返回工单' }),
      ),
    );

    const kpis = el('div', { class: 'kpi-row' },
      statCard('返工记录总数', String(records.length), `覆盖 ${reworkOrderCount}/${orders.length} 张工单`, 'red'),
      statCard('最高发原因', topReason ? topReason[0] : '—', topReason ? `${topReason[1]} 次` : '暂无数据', 'amber'),
      statCard('细线/字虚类', String((reasonMap.get('细线断裂') ?? 0) + (reasonMap.get('字迹发虚') ?? 0) + (reasonMap.get('补偿不足') ?? 0) + (reasonMap.get('补偿过量') ?? 0)), '与线宽补偿直接相关', 'blue'),
      statCard('二维码/表面/填漆', String((reasonMap.get('二维码不清') ?? 0) + (reasonMap.get('表面划伤') ?? 0) + (reasonMap.get('填漆溢出') ?? 0)), '版面与后工序问题', 'dark'),
    );
    root.append(kpis);

    const charts = el('div', { class: 'stats-grid' },
      el('section', { class: 'card' },
        el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '返工原因分布' })),
        el('div', { class: 'card-body' }, el('div', { class: 'chart-wrap', html: reasonBarSvg(REWORK_REASONS.map((reason) => ({ reason, count: reasonMap.get(reason) ?? 0 }))) })),
      ),
      el('section', { class: 'card' },
        el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '2026 年月度返工趋势' })),
        el('div', { class: 'card-body' }, el('div', { class: 'chart-wrap', html: monthlyTrendSvg(MONTH_LABEL.map((label, i) => ({ label, count: monthMap[i] }))) })),
      ),
    );
    root.append(charts);

    // 原因 → 典型工单
    const reasonTable = el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '原因明细与关联工单' })),
      el('div', { class: 'card-body', style: { padding: '0' } }),
    );
    const tableBody = reasonTable.querySelector('.card-body')!;
    const table = el('table', { class: 'data-table' },
      el('thead', {}, el('tr', {},
        el('th', { text: '原因' }), el('th', { text: '次数' }), el('th', { text: '占比' }), el('th', { text: '关联工单 / 说明' }))),
      el('tbody', {}),
    );
    const tbody = table.querySelector('tbody')!;
    for (const reason of REWORK_REASONS) {
      const rows = records.filter((x) => x.r.reason === reason);
      if (rows.length === 0) continue;
      const examples = rows
        .slice(0, 3)
        .map((x) => `${x.order.code}${x.r.note ? `（${x.r.note.slice(0, 22)}${x.r.note.length > 22 ? '…' : ''}）` : ''}`)
        .join('；');
      tbody.append(el('tr', {},
        el('td', { class: 'td-reason', text: reason }),
        el('td', { class: 'mono', text: String(rows.length) }),
        el('td', { class: 'mono', text: `${((rows.length / Math.max(1, records.length)) * 100).toFixed(0)}%` }),
        el('td', { class: 'td-note', text: examples }),
      ));
    }
    tableBody.append(table);
    root.append(reasonTable);

    // 返工流水
    const logCard = el('section', { class: 'card' },
      el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: '返工流水' })),
      el('div', { class: 'card-body', style: { padding: '0', maxHeight: '380px', overflow: 'auto' } }),
    );
    const logBody = logCard.querySelector('.card-body')!;
    const logTable = el('table', { class: 'data-table' },
      el('thead', {}, el('tr', {},
        el('th', { text: '日期' }), el('th', { text: '工单' }), el('th', { text: '原因' }), el('th', { text: '说明' }), el('th', { text: '登记人' }))),
      el('tbody', {}),
    );
    const logTbody = logTable.querySelector('tbody')!;
    const sorted = [...records].sort((a, b) => (a.r.date < b.r.date ? 1 : -1));
    for (const { order: o, r } of sorted) {
      logTbody.append(el('tr', {},
        el('td', { class: 'mono', text: r.date }),
        el('td', {}, el('a', { class: 'link-btn', attrs: { href: `#/design/${o.id}` }, text: o.code })),
        el('td', { text: r.reason }),
        el('td', { class: 'td-note', text: r.note ?? '—' }),
        el('td', { text: r.operator ?? '—' }),
      ));
    }
    logBody.append(logTable);
    root.append(logCard);
  }

  const unsub = store.subscribe(render);
  render();
  return () => unsub();
}
