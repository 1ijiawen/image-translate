import type { HistoryTask } from '../types';

const DB_NAME = 'image-translate-local-db';
const DB_VERSION = 1;
const STORE_NAME = 'history_tasks';
const MAX_LOCAL_TASKS = 30;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开本地数据库失败'));
  });
}

function readAllFromDb(db: IDBDatabase): Promise<HistoryTask[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (Array.isArray(req.result) ? req.result : []) as HistoryTask[];
      items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

function putTask(db: IDBDatabase, task: HistoryTask): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(task);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function deleteByIds(db: IDBDatabase, ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const id of ids) store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllHistoryTasks(): Promise<HistoryTask[]> {
  try {
    const db = await openDb();
    try {
      return await readAllFromDb(db);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export interface SaveHistoryResult {
  items: HistoryTask[];
  prunedForQuotaCount: number;
  prunedForLimitCount: number;
}

export async function saveHistoryTask(task: HistoryTask): Promise<SaveHistoryResult> {
  const db = await openDb();
  try {
    let prunedForQuotaCount = 0;
    try {
      await putTask(db, task);
    } catch (err) {
      // If browser storage quota is exceeded, prune oldest tasks and retry
      let saved = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await readAllFromDb(db);
        const others = existing.filter((t) => t.id !== task.id);
        if (others.length === 0) break;
        const oldestIds = others.slice(Math.max(0, others.length - 5)).map((t) => t.id);
        await deleteByIds(db, oldestIds);
        prunedForQuotaCount += oldestIds.length;
        try {
          await putTask(db, task);
          saved = true;
          break;
        } catch {
          // continue pruning older tasks if still over quota
        }
      }
      if (!saved) {
        throw err;
      }
    }

    const all = await readAllFromDb(db);
    if (all.length > MAX_LOCAL_TASKS) {
      const toRemove = all.slice(MAX_LOCAL_TASKS).map((t) => t.id);
      await deleteByIds(db, toRemove);
      return {
        items: all.slice(0, MAX_LOCAL_TASKS),
        prunedForQuotaCount,
        prunedForLimitCount: toRemove.length,
      };
    }
    return {
      items: all,
      prunedForQuotaCount,
      prunedForLimitCount: 0,
    };
  } finally {
    db.close();
  }
}

export async function deleteHistoryTask(id: string): Promise<HistoryTask[]> {
  const db = await openDb();
  try {
    await deleteByIds(db, [id]);
    return await readAllFromDb(db);
  } finally {
    db.close();
  }
}

export async function clearAllHistoryTasks(): Promise<HistoryTask[]> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return [];
  } finally {
    db.close();
  }
}
