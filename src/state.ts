/**
 * 轻量全局状态：工单列表 + 当前工单 + 订阅。
 * 写操作即时更新内存并防抖落 IndexedDB，页面通过 subscribe 重渲染。
 */
import type { WorkOrder } from './core/types';
import { ensureSeedOrders, idbDeleteOrder, idbPutOrder, reseedOrders } from './db/idb';

type Listener = () => void;

class Store {
  orders: WorkOrder[] = [];
  currentId: string | null = null;
  ready = false;
  private listeners = new Set<Listener>();
  private persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  async init(): Promise<void> {
    this.orders = await ensureSeedOrders();
    const saved = localStorage.getItem('eps-current-id');
    this.currentId = saved && this.orders.some((o) => o.id === saved) ? saved : this.orders[0]?.id ?? null;
    this.ready = true;
    this.emit();
  }

  async reseed(): Promise<void> {
    this.orders = await reseedOrders();
    this.currentId = this.orders[0]?.id ?? null;
    localStorage.setItem('eps-current-id', this.currentId ?? '');
    this.emit();
  }

  current(): WorkOrder | undefined {
    return this.orders.find((o) => o.id === this.currentId);
  }

  get(id: string): WorkOrder | undefined {
    return this.orders.find((o) => o.id === id);
  }

  setCurrent(id: string): void {
    this.currentId = id;
    localStorage.setItem('eps-current-id', id);
    this.emit();
  }

  /** 立即替换内存中的工单并安排持久化（滑块高频更新用） */
  update(order: WorkOrder, persist = true): void {
    const idx = this.orders.findIndex((o) => o.id === order.id);
    if (idx >= 0) this.orders[idx] = order;
    else this.orders.push(order);
    this.emit();
    if (persist) this.schedulePersist(order.id);
  }

  /** 同步保存（关键动作：应用补偿、登记返工、删除前） */
  async save(order: WorkOrder): Promise<void> {
    const idx = this.orders.findIndex((o) => o.id === order.id);
    if (idx >= 0) this.orders[idx] = order;
    else this.orders.push(order);
    this.emit();
    const t = this.persistTimers.get(order.id);
    if (t) clearTimeout(t);
    await idbPutOrder(order);
  }

  private schedulePersist(id: string): void {
    const old = this.persistTimers.get(id);
    if (old) clearTimeout(old);
    this.persistTimers.set(
      id,
      setTimeout(() => {
        const o = this.orders.find((x) => x.id === id);
        if (o) void idbPutOrder(o);
        this.persistTimers.delete(id);
      }, 350),
    );
  }

  async remove(id: string): Promise<void> {
    await idbDeleteOrder(id);
    this.orders = this.orders.filter((o) => o.id !== id);
    if (this.currentId === id) {
      this.currentId = this.orders[0]?.id ?? null;
      localStorage.setItem('eps-current-id', this.currentId ?? '');
    }
    this.emit();
  }
}

export const store = new Store();
