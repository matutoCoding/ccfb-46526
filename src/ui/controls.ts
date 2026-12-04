/** 表单控件与展示组件 */
import { el } from './dom';

export interface SliderField {
  root: HTMLDivElement;
  input: HTMLInputElement;
  setValue: (v: number) => void;
}

export function sliderField(opts: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  digits?: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}): SliderField {
  const valueLabel = el('span', { class: 'slider-value' });
  const renderValue = (v: number) => {
    const d = opts.digits ?? (opts.step < 0.01 ? 3 : opts.step < 1 ? 2 : 0);
    valueLabel.textContent = `${v.toFixed(d)}${opts.unit ? ` ${opts.unit}` : ''}`;
  };
  renderValue(opts.value);

  const input = el('input', {
    class: 'slider',
    attrs: { type: 'range', min: String(opts.min), max: String(opts.max), step: String(opts.step) },
    props: { value: opts.value },
  }) as HTMLInputElement;
  if (opts.disabled) input.disabled = true;

  input.addEventListener('input', () => {
    const v = Number(input.value);
    renderValue(v);
    opts.onChange(v);
  });

  const root = el(
    'div',
    { class: `field${opts.disabled ? ' field-disabled' : ''}` },
    el('div', { class: 'field-head' }, el('label', { class: 'field-label', text: opts.label }), valueLabel),
    input,
  );
  return {
    root,
    input,
    setValue: (v: number) => {
      input.value = String(v);
      renderValue(v);
    },
  };
}

export interface SelectField {
  root: HTMLDivElement;
  setValue: (v: string) => void;
}

export function selectField(
  label: string,
  options: Array<{ value: string; label: string }>,
  value: string,
  onChange: (v: string) => void,
): SelectField {
  const select = el(
    'select',
    { class: 'input select' },
    ...options.map((o) => el('option', { props: { value: o.value }, text: o.label, attrs: o.value === value ? { selected: true } : {} })),
  ) as HTMLSelectElement;
  select.value = value;
  select.addEventListener('change', () => onChange(select.value));
  return {
    root: el('div', { class: 'field' }, el('label', { class: 'field-label', text: label }), select),
    setValue: (v: string) => {
      select.value = v;
    },
  };
}

export function textField(
  label: string,
  value: string,
  onChange: (v: string) => void,
  opts: { multiline?: boolean; placeholder?: string; mono?: boolean } = {},
): { root: HTMLElement; setValue: (v: string) => void } {
  if (opts.multiline) {
    const ta = el('textarea', {
      class: `input textarea${opts.mono ? ' mono' : ''}`,
      attrs: { rows: '3', placeholder: opts.placeholder ?? '' },
      props: { value },
    }) as HTMLTextAreaElement;
    ta.addEventListener('input', () => onChange(ta.value));
    return {
      root: el('div', { class: 'field' }, el('label', { class: 'field-label', text: label }), ta),
      setValue: (v: string) => {
        ta.value = v;
      },
    };
  }
  const input = el('input', {
    class: `input${opts.mono ? ' mono' : ''}`,
    attrs: { type: 'text', placeholder: opts.placeholder ?? '' },
    props: { value },
  }) as HTMLInputElement;
  input.addEventListener('input', () => onChange(input.value));
  return {
    root: el('div', { class: 'field' }, el('label', { class: 'field-label', text: label }), input),
    setValue: (v: string) => {
      input.value = v;
    },
  };
}

export function segmented<T extends string>(
  label: string | null,
  options: Array<{ value: T; label: string; title?: string }>,
  value: T,
  onChange: (v: T) => void,
): HTMLDivElement {
  const host = el('div', { class: 'seg' });
  const btns = options.map((o) =>
    el('button', {
      class: `seg-btn${o.value === value ? ' seg-active' : ''}`,
      text: o.label,
      title: o.title ?? '',
      on: {
        click: (e) => {
          onChange(o.value);
          host.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('seg-active'));
          (e.currentTarget as HTMLElement).classList.add('seg-active');
        },
      },
    }),
  );
  host.append(...btns);
  return label ? el('div', { class: 'field' }, el('label', { class: 'field-label', text: label }), host) : host;
}

export function colorField(label: string, value: string, onChange: (v: string) => void): HTMLDivElement {
  const input = el('input', { class: 'color-input', attrs: { type: 'color' }, props: { value } }) as HTMLInputElement;
  const hex = el('span', { class: 'color-hex mono', text: value.toUpperCase() });
  input.addEventListener('input', () => {
    hex.textContent = input.value.toUpperCase();
    onChange(input.value);
  });
  return el(
    'div',
    { class: 'field' },
    el('label', { class: 'field-label', text: label }),
    el('div', { class: 'color-row' }, input, hex),
  );
}

export type BadgeKind = 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'dark';

export function badge(text: string, kind: BadgeKind = 'gray'): HTMLSpanElement {
  return el('span', { class: `badge badge-${kind}`, text });
}

export function card(title: string | null, ...children: ElChild2[]): HTMLElement {
  return el(
    'section',
    { class: 'card' },
    title ? el('header', { class: 'card-head' }, el('h3', { class: 'card-title', text: title })) : null,
    el('div', { class: 'card-body' }, ...children),
  );
}

type ElChild2 = Node | string | null | undefined | false;

export function statCard(label: string, value: string, sub = '', kind: BadgeKind = 'dark'): HTMLDivElement {
  return el(
    'div',
    { class: `stat-card stat-${kind}` },
    el('div', { class: 'stat-label', text: label }),
    el('div', { class: 'stat-value mono', text: value }),
    sub ? el('div', { class: 'stat-sub', text: sub }) : null,
  );
}

export function btn(text: string, onClick: () => void, kind: 'primary' | 'ghost' | 'danger' | 'dark' = 'primary', icon = ''): HTMLButtonElement {
  return el('button', {
    class: `btn btn-${kind}`,
    html: icon ? `<span class="btn-icon">${icon}</span><span>${text}</span>` : text,
    on: { click: () => onClick() },
  });
}

/** 风险状态 → badge */
export function riskBadge(risk: string): HTMLSpanElement {
  switch (risk) {
    case 'ok':
      return badge('合格', 'green');
    case 'thin':
      return badge('偏细/断线风险', 'red');
    case 'coarse':
      return badge('偏粗/发虚', 'amber');
    case 'infeasible':
      return badge('工艺不可补偿', 'red');
    default:
      return badge(risk, 'gray');
  }
}
