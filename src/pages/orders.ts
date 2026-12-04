/** 工单列表页：工单卡片、筛选搜索、新建/复制/删除、返工登记、返工统计概览 */
import type { ReworkReason, WorkOrder } from '../core/types';
import { ORDER_STATUS_LABEL, REWORK_REASONS } from '../core/types';
import { store } from '../state';
import { el, toast, confirmDialog, openModal } from '../ui/dom';
import { badge, btn } from '../ui/controls';
import { renderThumbnail } from '../core/render2d';
import { reasonBarSvg } from '../ui/diagrams';

const STATUS_FILTERS: Array<{ key: string; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'designing', label: '设计中' },
  { key: 'ready', label: '待生产' },
  { key: 'in_production', label: '生产中' },
  { key: 'completed', label: '已完成' },
  { key: 'rework', label: '返工中' },
];

function reasonCounts(orders: WorkOrder[]): Array<{ reason: ReworkReason; count: number }> {
  const m = new Map<ReworkReason, number>();
  for (const o of orders) for (const r of o.reworks) m.set(r.reason, (m.get(r.reason) ?? 0) + 1);
  return REWORK_REASONS.map((reason) => ({ reason, count: m.get(reason) ?? 0 })).filter((r) => r.count > 0);
}

function reworkModal(order: WorkOrder, onDone: () => void): void {
  let reason: ReworkReason = '细线断裂';
  const reasonSelect = el(
    'select',
    { class: 'input select' },
    ...REWORK_REASONS.map((r) => el('option', { props: { value: r }, text: r })),
  ) as HTMLSelectElement;
  reasonSelect.addEventListener('change', () => (reason = reasonSelect.value as ReworkReason));
  const note = el('textarea', { class: 'input textarea', attrs: { rows: '3', placeholder: '返工现象 / 测量数据 / 处理措施…' } }) as HTMLTextAreaElement;
  const operator = el('input', { class: 'input', attrs: { type: 'text', placeholder: '登记人（可选）' } }) as HTMLInputElement;

  const submit = async () => {
    order.reworks.push({
      id: `rw-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      reason,
      note: note.value.trim(),
      operator: operator.value.trim() || undefined,
    });
    order.status = 'rework';
    await store.save(order);
    handle.close();
    toast(`已为 ${order.code} 登记返工「${reason}」`, 'success');
    onDone();
  };
  const content = el(
    'div',
    { class: 'modal-body' },
    el('h3', { class: 'modal-title', text: `登记返工 · ${order.code}` }),
    el('label', { class: 'field-label', text: '返工原因' }),
    reasonSelect,
    el('label', { class: 'field-label', text: '说明' }),
    note,
    el('label', { class: 'field-label', text: '登记人' }),
    operator,
    el('div', { class: 'modal-actions' },
      btn('取消', () => handle.close(), 'ghost'),
      btn('保存返工记录', () => void submit(), 'danger')),
  );
  const handle = openModal(content, { width: 520 });
}

function orderCard(order: WorkOrder): HTMLElement {
  const thumb = el('img', { class: 'order-thumb', attrs: { alt: `${order.code} 版面缩略图` } });
  // 异步生成缩略图
  setTimeout(() => {
    try {
      thumb.src = renderThumbnail(order.scene, order.plate.widthMm, order.plate.heightMm, 360);
    } catch {
      /* 缩略图失败不阻塞 */
    }
  }, 0);

  const comp = order.compensation;
  const compBadge = comp
    ? comp.passed
      ? badge(`补偿误差 ${comp.maxErrorMm.toFixed(4)}mm`, 'green')
      : badge('补偿需修正', 'red')
    : badge('未补偿', 'gray');
  const reworkBadge =
    order.reworks.length > 0 ? badge(`返工 ×${order.reworks.length}`, 'red') : badge('无返工', 'gray');

  const go = (hash: string) => (e: Event) => {
    e.stopPropagation();
    store.setCurrent(order.id);
    location.hash = hash;
  };

  const card = el(
    'article',
    { class: 'order-card', attrs: { tabindex: '0' } },
    el(
      'div',
      { class: 'order-thumb-wrap' },
      thumb,
    ),
    el(
      'div',
      { class: 'order-card-body' },
      el('div', { class: 'order-code-line mono', text: order.code }),
      el('h3', { class: 'order-title', text: order.title }),
      el('p', { class: 'order-customer', text: `${order.customer} · ${order.productModel}` }),
      el(
        'div',
        { class: 'chip-row' },
        badge(`${order.plate.material} ${order.plate.thicknessMm}mm`, 'blue'),
        badge(order.plate.finish === 'brushed' ? '拉丝' : '镜面', 'blue'),
        badge(`${order.plate.widthMm}×${order.plate.heightMm}mm`, 'gray'),
        badge(order.process.polarity === 'recess' ? '凹刻填漆' : '阳刻保留', 'dark'),
      ),
      el(
        'div',
        { class: 'chip-row' },
        compBadge,
        reworkBadge,
        badge(ORDER_STATUS_LABEL[order.status], order.status === 'completed' ? 'green' : order.status === 'rework' ? 'red' : 'amber'),
      ),
      el(
        'div',
        { class: 'order-actions' },
        el('a', { class: 'mini-btn mini-primary', attrs: { href: `#/design/${order.id}` }, on: { click: (e) => e.stopPropagation() }, text: '版面' }),
        el('a', { class: 'mini-btn', attrs: { href: `#/process/${order.id}` }, on: { click: (e) => e.stopPropagation() }, text: '工艺' }),
        el('a', { class: 'mini-btn', attrs: { href: `#/preview/${order.id}` }, on: { click: (e) => e.stopPropagation() }, text: '预览' }),
        el('a', { class: 'mini-btn', attrs: { href: `#/film/${order.id}` }, on: { click: (e) => e.stopPropagation() }, text: '出片' }),
        el('button', {
          class: 'mini-btn mini-warn',
          text: '返工登记',
          on: {
            click: (e) => {
              e.stopPropagation();
              reworkModal(order, () => {
                /* store.save 触发订阅重渲染 */
              });
            },
          },
        }),
        el('button', {
          class: 'mini-btn mini-danger',
          text: '删除',
          on: {
            click: (e) => {
              e.stopPropagation();
              void confirmDialog(`确定删除工单 ${order.code}（${order.title}）？此操作不可恢复。`, '删除工单', true).then((ok) => {
                if (ok) {
                  void store.remove(order.id).then(() => toast('工单已删除', 'info'));
                }
              });
            },
          },
        }),
      ),
    ),
  );
  card.addEventListener('click', go(`#/design/${order.id}`));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go(`#/design/${order.id}`)(e);
  });
  return card;
}

function newOrder(): WorkOrder {
  const n = store.orders.length + 1;
  const id = `wo-new-${Date.now().toString(36)}`;
  const code = `MP-2026-${String(10 + n).padStart(4, '0')}`;
  const today = new Date().toISOString().slice(0, 10);
  const order: WorkOrder = {
    id,
    code,
    title: '新建铭牌',
    customer: '未填写客户',
    productModel: 'MODEL-00',
    createdAt: today,
    dueDate: today,
    status: 'designing',
    plate: { widthMm: 120, heightMm: 80, material: '304', thicknessMm: 0.8, finish: 'brushed', brushAngleDeg: 0 },
    process: {
      depthMm: 0.1, concentrationBe: 38, temperatureC: 40, timeSec: 74, polarity: 'recess',
      calibBiasMm: 0, minFinishedMm: 0.12, paintColor: '#15171c', paintGloss: 'satin',
      lightAzimuthDeg: 35, lightElevationDeg: 52, envIntensity: 1.05,
    },
    scene: {
      objects: [
        { id: `${id}-t1`, type: 'text', x: 8, y: 10, text: '新设备铭牌', fontMm: 6, font: 'bold', bold: true },
        { id: `${id}-l1`, type: 'line', x1: 8, y1: 22, x2: 112, y2: 22, widthMm: 0.2 },
        { id: `${id}-t2`, type: 'text', x: 8, y: 28, text: '在此编辑产品型号与参数', fontMm: 3, font: 'sans' },
        {
          id: `${id}-s1`, type: 'scale', x: 8, y: 52, lengthMm: 80, orientation: 'h', majorCount: 8, ticksPerMajor: 5,
          tickWidthMm: 0.18, majorTickWidthMm: 0.26, baselineWidthMm: 0.2, labelFontMm: 2.6,
          labels: ['0', '10', '20', '30', '40', '50', '60', '70', '80'],
        },
        { id: `${id}-q1`, type: 'qr', x: 96, y: 44, sizeMm: 18, data: `https://plate.etched.local/mp/${code}`, ecLevel: 'M' },
      ],
    },
    reworks: [],
  };
  return order;
}

export function mountOrders(container: HTMLElement): () => void {
  let statusFilter = 'all';
  let query = '';

  const grid = el('div', { class: 'order-grid' });
  const filterBar = el('div', { class: 'filter-chips' });
  const search = el('input', {
    class: 'input search-input',
    attrs: { type: 'search', placeholder: '搜索工单号 / 标题 / 客户 / 型号…' },
  }) as HTMLInputElement;
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    renderGrid();
  });

  const kpiRow = el('div', { class: 'kpi-row' });
  const reasonPanel = el('div', { class: 'card reason-card' });

  function renderFilters(): void {
    filterBar.innerHTML = '';
    for (const f of STATUS_FILTERS) {
      const count = f.key === 'all' ? store.orders.length : store.orders.filter((o) => o.status === f.key).length;
      filterBar.append(
        el('button', {
          class: `filter-chip${statusFilter === f.key ? ' filter-chip-active' : ''}`,
          text: `${f.label} ${count}`,
          on: {
            click: () => {
              statusFilter = f.key;
              renderFilters();
              renderGrid();
            },
          },
        }),
      );
    }
  }

  function renderKpis(): void {
    const orders = store.orders;
    const reworkTotal = orders.reduce((s, o) => s + o.reworks.length, 0);
    const done = orders.filter((o) => o.status === 'completed').length;
    const inFlow = orders.filter((o) => ['ready', 'in_production', 'designing'].includes(o.status)).length;
    const cards = [
      ['工单总数', String(orders.length), 'IndexedDB 持久化', 'dark'],
      ['已完成', String(done), '可出片归档', 'green'],
      ['在制/待产', String(inFlow), '设计 → 工艺 → 预览 → 出片', 'blue'],
      ['返工记录', String(reworkTotal), '原因统计见下方 / 统计页', 'red'],
    ] as const;
    kpiRow.innerHTML = '';
    for (const [label, value, sub, kind] of cards) {
      kpiRow.append(
        el('div', { class: `stat-card stat-${kind}` },
          el('div', { class: 'stat-label', text: label }),
          el('div', { class: 'stat-value mono', text: value }),
          el('div', { class: 'stat-sub', text: sub }),
        ),
      );
    }
  }

  function renderReasons(): void {
    const rows = reasonCounts(store.orders);
    reasonPanel.innerHTML = '';
    reasonPanel.append(
      el('header', { class: 'card-head' },
        el('h3', { class: 'card-title', text: '返工原因统计（全部工单历史）' }),
        el('a', { class: 'link-btn', attrs: { href: '#/stats' }, text: '完整统计 →' }),
      ),
      el('div', { class: 'card-body' },
        rows.length
          ? (() => {
              const wrap = el('div', { class: 'chart-wrap', html: reasonBarSvg(rows) });
              return wrap;
            })()
          : el('p', { class: 'muted', text: '暂无返工记录。' }),
      ),
    );
  }

  function renderGrid(): void {
    renderFilters();
    let list = store.orders;
    if (statusFilter !== 'all') list = list.filter((o) => o.status === statusFilter);
    if (query) {
      list = list.filter((o) =>
        [o.code, o.title, o.customer, o.productModel].some((s) => s.toLowerCase().includes(query)),
      );
    }
    grid.innerHTML = '';
    if (list.length === 0) {
      grid.append(el('div', { class: 'empty-state', style: { gridColumn: '1/-1' } },
        el('h2', { text: '没有匹配的工单' }),
        el('p', { text: '换个筛选条件，或新建一张铭牌工单。' })));
      return;
    }
    for (const o of list) grid.append(orderCard(o));
  }

  const newBtn = btn('新建工单', () => {
    const order = newOrder();
    void store.save(order).then(() => {
      store.setCurrent(order.id);
      location.hash = `#/design/${order.id}`;
      toast('已创建新工单，开始设计版面', 'success');
    });
  }, 'primary', '＋');

  const seedBtn = btn('重置十个测试铭牌', () => {
    void confirmDialog('将清空当前全部工单并重新写入内置的十个测试铭牌（含返工历史），确定？', '重置演示数据', true).then((ok) => {
      if (ok) void store.reseed().then(() => toast('已重置为十个测试铭牌', 'success'));
    });
  }, 'ghost', '↺');

  const root = el(
    'div',
    { class: 'page orders-page' },
    el('div', { class: 'page-head' },
      el('div', {},
        el('h1', { class: 'page-title', text: '工单' }),
        el('p', { class: 'page-desc', text: '小批量铭牌订单 · 版面 / 工艺 / 补偿 / 出片全程留痕，数据保存在本机 IndexedDB' }),
      ),
      el('div', { class: 'page-head-actions' }, seedBtn, newBtn),
    ),
    kpiRow,
    el('div', { class: 'orders-toolbar' }, search, filterBar),
    grid,
    reasonPanel,
  );
  container.append(root);

  const unsub = store.subscribe(() => {
    renderKpis();
    renderReasons();
    renderGrid();
  });
  renderKpis();
  renderReasons();
  renderGrid();

  return () => unsub();
}
