/** 极简 DOM 构建助手 + Toast + 确认弹窗（无框架） */

export type ElChild = Node | string | number | null | undefined | false | ElChild[];

export interface ElProps {
  id?: string;
  class?: string | string[];
  className?: string;
  text?: string;
  html?: string;
  style?: string | Partial<CSSStyleDeclaration>;
  dataset?: Record<string, string | number>;
  attrs?: Record<string, string | number | boolean | undefined | null>;
  on?: Record<string, EventListenerOrEventListenerObject>;
  props?: Record<string, unknown>;
  title?: string;
  role?: string;
  ariaLabel?: string;
  tabIndex?: number;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.id) node.id = props.id;
  if (props.ariaLabel) node.setAttribute('aria-label', props.ariaLabel);
  if (props.class) {
    const c = Array.isArray(props.class) ? props.class.join(' ') : props.class;
    node.className = c;
  }
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  if (props.title) node.title = props.title;
  if (props.role) node.setAttribute('role', props.role);
  if (props.tabIndex !== undefined) node.tabIndex = props.tabIndex;
  if (props.style) {
    if (typeof props.style === 'string') node.setAttribute('style', props.style);
    else Object.assign(node.style, props.style);
  }
  if (props.dataset) {
    for (const [k, v] of Object.entries(props.dataset)) node.dataset[k] = String(v);
  }
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) {
      if (v === undefined || v === null || v === false) continue;
      node.setAttribute(k, String(v));
    }
  }
  if (props.on) {
    for (const [evt, handler] of Object.entries(props.on)) node.addEventListener(evt, handler);
  }
  if (props.props) {
    for (const [k, v] of Object.entries(props.props)) {
      try {
        (node as unknown as Record<string, unknown>)[k] = v;
      } catch {
        /* 只读属性忽略 */
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendOne(node: Node, child: ElChild): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child) appendOne(node, c);
    return;
  }
  node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
}

function appendChildren(node: Node, children: ElChild[]): void {
  for (const child of children) appendOne(node, child);
}

/* ───────────────────────── Toast ───────────────────────── */

let toastHost: HTMLDivElement | null = null;
function getToastHost(): HTMLDivElement {
  if (!toastHost) {
    toastHost = el('div', { class: 'toast-host' });
    document.body.appendChild(toastHost);
  }
  return toastHost;
}

export function toast(message: string, kind: 'info' | 'success' | 'error' | 'warn' = 'info', timeout = 3200): void {
  const t = el('div', { class: `toast toast-${kind}`, text: message });
  getToastHost().append(t);
  requestAnimationFrame(() => t.classList.add('toast-show'));
  setTimeout(() => {
    t.classList.remove('toast-show');
    setTimeout(() => t.remove(), 250);
  }, timeout);
}

/* ───────────────────────── 模态框 / 确认 ───────────────────────── */

export interface ModalHandle {
  root: HTMLDivElement;
  close: () => void;
}

export function openModal(content: HTMLElement, opts: { width?: number; onClose?: () => void } = {}): ModalHandle {
  const overlay = el('div', { class: 'modal-overlay' });
  const dialog = el('div', { class: 'modal-dialog', style: { width: `${opts.width ?? 520}px`, maxWidth: '94vw' } }, content);
  overlay.append(dialog);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('modal-show'));

  const close = () => {
    overlay.classList.remove('modal-show');
    setTimeout(() => overlay.remove(), 180);
    opts.onClose?.();
  };
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      document.removeEventListener('keydown', onKey);
      close();
    }
  };
  document.addEventListener('keydown', onKey);
  return { root: overlay, close };
}

export function confirmDialog(message: string, title = '请确认', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const btnOk = el('button', {
      class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
      text: '确定',
      on: {
        click: () => {
          handle.close();
          resolve(true);
        },
      },
    });
    const btnCancel = el('button', {
      class: 'btn btn-ghost',
      text: '取消',
      on: {
        click: () => {
          handle.close();
          resolve(false);
        },
      },
    });
    const content = el(
      'div',
      { class: 'modal-body' },
      el('h3', { class: 'modal-title', text: title }),
      el('p', { class: 'modal-message', text: message }),
      el('div', { class: 'modal-actions' }, btnCancel, btnOk),
    );
    const handle = openModal(content, { width: 440 });
  });
}

/** 简单表单模态：返回输入值或 null（取消） */
export function promptDialog(title: string, label: string, defaultValue = '', placeholder = ''): Promise<string | null> {
  return new Promise((resolve) => {
    const input = el('input', {
      class: 'input',
      props: { value: defaultValue, placeholder },
      attrs: { type: 'text' },
    }) as HTMLInputElement;
    const submit = () => {
      handle.close();
      resolve(input.value.trim());
    };
    const btnOk = el('button', { class: 'btn btn-primary', text: '确定', on: { click: submit } });
    const btnCancel = el('button', {
      class: 'btn btn-ghost',
      text: '取消',
      on: {
        click: () => {
          handle.close();
          resolve(null);
        },
      },
    });
    const content = el(
      'div',
      { class: 'modal-body' },
      el('h3', { class: 'modal-title', text: title }),
      el('label', { class: 'field-label', text: label }),
      input,
      el('div', { class: 'modal-actions' }, btnCancel, btnOk),
    );
    const handle = openModal(content, { width: 460 });
    setTimeout(() => input.focus(), 60);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });
  });
}
