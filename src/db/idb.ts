/**
 * IndexedDB 持久化：工单仓库 + KV（播种标记等）。
 * 纯 Promise 封装，无第三方依赖。
 */
import type { WorkOrder } from '../core/types';
import { buildSeedOrders } from '../core/seed';

const DB_NAME = 'nameplate-etch-studio';
const DB_VERSION = 1;
const STORE_ORDERS = 'orders';
const STORE_KV = 'kv';
const SEED_KEY = 'seeded-v1';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ORDERS)) {
        const store = db.createObjectStore(STORE_ORDERS, { keyPath: 'id' });
        store.createIndex('code', 'code', { unique: true });
        store.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function idbGetAllOrders(): Promise<WorkOrder[]> {
  const all = await tx<WorkOrder[]>(STORE_ORDERS, 'readonly', (s) => s.getAll() as IDBRequest<WorkOrder[]>);
  return all.sort((a, b) => a.code.localeCompare(b.code));
}

export async function idbPutOrder(order: WorkOrder): Promise<void> {
  await tx(STORE_ORDERS, 'readwrite', (s) => s.put(order));
}

export async function idbDeleteOrder(id: string): Promise<void> {
  await tx(STORE_ORDERS, 'readwrite', (s) => s.delete(id));
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  const row = await tx<{ key: string; value: T } | undefined>(STORE_KV, 'readonly', (s) => s.get(key));
  return row?.value;
}

async function kvSet(key: string, value: unknown): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.put({ key, value }));
}

/** 首次启动：写入十个测试铭牌；之后直接读库 */
export async function ensureSeedOrders(): Promise<WorkOrder[]> {
  const seeded = await kvGet<boolean>(SEED_KEY);
  if (seeded) return idbGetAllOrders();
  const seeds = buildSeedOrders();
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction([STORE_ORDERS, STORE_KV], 'readwrite');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    const os = t.objectStore(STORE_ORDERS);
    for (const o of seeds) os.put(o);
    t.objectStore(STORE_KV).put({ key: SEED_KEY, value: true });
  });
  return idbGetAllOrders();
}

/** 清空并重新播种演示数据 */
export async function reseedOrders(): Promise<WorkOrder[]> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction([STORE_ORDERS, STORE_KV], 'readwrite');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.objectStore(STORE_ORDERS).clear();
    t.objectStore(STORE_KV).delete(SEED_KEY);
  });
  const seeds = buildSeedOrders();
  const db2 = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db2.transaction([STORE_ORDERS, STORE_KV], 'readwrite');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    const os = t.objectStore(STORE_ORDERS);
    for (const o of seeds) os.put(o);
    t.objectStore(STORE_KV).put({ key: SEED_KEY, value: true });
  });
  return idbGetAllOrders();
}
