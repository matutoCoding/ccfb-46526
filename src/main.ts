/**
 * EtchPlate Studio —— 应用入口：外壳（顶栏/当前工单切换）+ hash 路由。
 * 页面：#/orders 工单 · #/stats 返工统计 · #/design/:id 版面 · #/process/:id 工艺 ·
 *       #/preview/:id 预览 · #/film/:id 出片
 */
import './styles.css';
import { store } from './state';
import { el } from './ui/dom';
import { mountOrders } from './pages/orders';
import { mountStats } from './pages/stats';
import { mountDesign } from './pages/design';
import { mountProcess } from './pages/process';
import { mountPreview } from './pages/preview';
import { mountFilm } from './pages/film';

const app = document.getElementById('app')!;

const WORKFLOW_PAGES = new Set(['design', 'process', 'preview', 'film']);

function buildShell(): { view: HTMLElement; orderSelect: HTMLSelectElement; navLinks: HTMLAnchorElement[] } {
  const brand = el(
    'a',
    { class: 'brand', attrs: { href: '#/orders' } },
    el('span', { class: 'brand-mark', text: '蚀' }),
    el('span', { class: 'brand-text' },
      el('strong', { text: '铭牌蚀刻工艺预览系统' }),
      el('small', { text: 'EtchPlate Studio · TypeScript + WebGL2 · 侧蚀补偿 0.02mm' }),
    ),
  );

  const navLinks: HTMLAnchorElement[] = [
    el('a', { class: 'top-nav-link', attrs: { href: '#/orders', 'data-route': 'orders' }, text: '工单列表' }),
    el('a', { class: 'top-nav-link', attrs: { href: '#/stats', 'data-route': 'stats' }, text: '返工统计' }),
  ];
  const nav = el('nav', { class: 'top-nav' }, ...navLinks);

  const orderSelect = el('select', { class: 'input current-order-select', attrs: { 'aria-label': '切换当前工单' } }) as HTMLSelectElement;
  const currentWrap = el('div', { class: 'current-order-wrap' },
    el('span', { class: 'current-order-label', text: '当前工单' }),
    orderSelect,
  );
  orderSelect.addEventListener('change', () => {
    const id = orderSelect.value;
    store.setCurrent(id);
    const m = location.hash.match(/^#\/(design|process|preview|film)\/([^/?]+)/);
    if (m) location.hash = `#/${m[1]}/${id}`;
    else location.hash = `#/design/${id}`;
  });

  const header = el('header', { class: 'topbar' }, brand, nav, currentWrap);
  const view = el('main', { id: 'view', class: 'view' });
  app.append(header, view);

  const refreshSelect = () => {
    const prev = orderSelect.value;
    orderSelect.innerHTML = '';
    for (const o of store.orders) {
      orderSelect.append(el('option', { props: { value: o.id }, text: `${o.code} · ${o.title}` }));
    }
    orderSelect.value = store.currentId && store.orders.some((o) => o.id === store.currentId) ? store.currentId : prev;
  };
  store.subscribe(refreshSelect);
  refreshSelect();

  return { view, orderSelect, navLinks };
}

function start(): void {
  const { view, navLinks } = buildShell();
  let cleanup: (() => void) | null = null;

  function highlightNav(page: string): void {
    for (const a of navLinks) {
      a.classList.toggle('top-nav-active', a.dataset.route === page);
    }
  }

  function route(): void {
    if (cleanup) {
      try {
        cleanup();
      } catch (err) {
        console.error('页面清理失败', err);
      }
      cleanup = null;
    }
    view.innerHTML = '';
    const raw = location.hash.replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    const page = parts[0] ?? 'orders';
    const id = parts[1];

    highlightNav(page === 'stats' ? 'stats' : 'orders');

    if (page === 'orders') cleanup = mountOrders(view);
    else if (page === 'stats') cleanup = mountStats(view);
    else if (WORKFLOW_PAGES.has(page) && id) {
      if (!store.get(id)) {
        view.append(
          el('div', { class: 'page' },
            el('div', { class: 'empty-state' },
              el('h2', { text: '工单不存在' }),
              el('a', { class: 'btn btn-primary', attrs: { href: '#/orders' }, text: '返回工单列表' }),
            ),
          ),
        );
        return;
      }
      if (page === 'design') cleanup = mountDesign(view, id);
      else if (page === 'process') cleanup = mountProcess(view, id);
      else if (page === 'preview') cleanup = mountPreview(view, id);
      else if (page === 'film') cleanup = mountFilm(view, id);
    } else {
      location.hash = '#/orders';
      return;
    }
    window.scrollTo({ top: 0 });
  }

  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = '#/orders';
  route();
}

// 启动：先确保 IndexedDB 播种完成
app.innerHTML = '<div class="boot-loading"><div class="boot-mark">蚀</div><p>正在加载工单数据库（IndexedDB）…</p></div>';
store
  .init()
  .then(() => {
    app.innerHTML = '';
    start();
  })
  .catch((err) => {
    console.error(err);
    app.innerHTML = `<div class="boot-loading"><p>数据库初始化失败：${String(err)}</p><button class="btn btn-primary" onclick="location.reload()">重试</button></div>`;
  });
