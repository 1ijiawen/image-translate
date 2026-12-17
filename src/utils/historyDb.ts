import type { HistoryTask } from '../types';

const DB_NAME = 'image-translate-local-db';
const DB_VERSION = 2;
const TASK_STORE = 'history_tasks';
const BLOB_STORE = 'history_blobs';

interface HistoryBlobRecord {
  id: string;
  taskId: string;
  dataUri?: string;
  outputUrl?: string;
  prompt?: string;
}

function sourceBlobKey(taskId: string, sourceImageId: string): string {
  return `src:${taskId}:${sourceImageId}`;
}

function resultBlobKey(resultId: string): string {
  return `res:${resultId}`;
}

export function stripTaskBlobs(task: HistoryTask): HistoryTask {
  return {
    ...task,
    sourceDataUri: undefined,
    sourceImages: task.sourceImages?.map((s) => ({
      id: s.id,
      name: s.name,
      thumb: s.thumb,
      width: s.width,
      height: s.height,
    })),
    results: (task.results || []).map((r) => ({
      id: r.id,
      sourceImageId: r.sourceImageId,
      sourceImageName: r.sourceImageName,
      language: r.language,
      variantIndex: r.variantIndex,
      resolution: r.resolution,
      status: r.status ?? (r.outputUrl ? 'success' : 'error'),
      error: r.error,
      outputWidth: r.outputWidth,
      outputHeight: r.outputHeight,
      rawOutputWidth: r.rawOutputWidth,
      rawOutputHeight: r.rawOutputHeight,
      model: r.model,
      durationMs: r.durationMs,
      customPrompt: r.customPrompt,
      matchSourceSize: r.matchSourceSize,
      sizeFitMode: r.sizeFitMode,
      excluded: r.excluded,
      qcRestoredForExport: r.qcRestoredForExport,
      qcStatus: r.qcStatus,
      qcSummary: r.qcSummary,
      qcIssues: r.qcIssues,
      qcModel: r.qcModel,
      qcDurationMs: r.qcDurationMs,
      titleStyle: r.titleStyle,
      titleOverlayApplied: r.titleOverlayApplied,
    })),
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TASK_STORE)) {
        const store = db.createObjectStore(TASK_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        const blobStore = db.createObjectStore(BLOB_STORE, { keyPath: 'id' });
        blobStore.createIndex('taskId', 'taskId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开本地数据库失败'));
  });
}

function readAllSummariesFromDb(db: IDBDatabase): Promise<HistoryTask[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TASK_STORE, 'readonly');
    const store = tx.objectStore(TASK_STORE);
    const items: HistoryTask[] = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        const raw = cursor.value as HistoryTask;
        if (raw && raw.id) {
          items.push(stripTaskBlobs(raw));
        }
        cursor.continue();
      } else {
        items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        resolve(items);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

function getTaskRecord(db: IDBDatabase, id: string): Promise<HistoryTask | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TASK_STORE, 'readonly');
    const req = tx.objectStore(TASK_STORE).get(id);
    req.onsuccess = () => resolve((req.result as HistoryTask) || null);
    req.onerror = () => reject(req.error);
  });
}

function getBlobsForTask(db: IDBDatabase, taskId: string): Promise<HistoryBlobRecord[]> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(BLOB_STORE)) {
      resolve([]);
      return;
    }
    const tx = db.transaction(BLOB_STORE, 'readonly');
    const index = tx.objectStore(BLOB_STORE).index('taskId');
    const req = index.getAll(IDBKeyRange.only(taskId));
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  });
}

function writeTaskAndBlobs(
  db: IDBDatabase,
  taskMeta: HistoryTask,
  blobs: HistoryBlobRecord[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stores = blobs.length > 0 ? [TASK_STORE, BLOB_STORE] : [TASK_STORE];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(TASK_STORE).put(stripTaskBlobs(taskMeta));
    if (blobs.length > 0) {
      const blobStore = tx.objectStore(BLOB_STORE);
      for (const b of blobs) {
        blobStore.put(b);
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('写入本地数据库被中止'));
  });
}

function deleteTasksAndBlobs(db: IDBDatabase, ids: string[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const hasBlobStore = db.objectStoreNames.contains(BLOB_STORE);
    const stores = hasBlobStore ? [TASK_STORE, BLOB_STORE] : [TASK_STORE];
    const tx = db.transaction(stores, 'readwrite');
    const taskStore = tx.objectStore(TASK_STORE);
    for (const id of ids) {
      taskStore.delete(id);
    }
    if (hasBlobStore) {
      const blobStore = tx.objectStore(BLOB_STORE);
      const index = blobStore.index('taskId');
      for (const taskId of ids) {
        const req = index.openKeyCursor(IDBKeyRange.only(taskId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            blobStore.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllHistoryTasks(): Promise<HistoryTask[]> {
  try {
    const db = await openDb();
    try {
      return await readAllSummariesFromDb(db);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function getHistoryTaskById(id: string): Promise<HistoryTask | null> {
  const db = await openDb();
  try {
    const rawTask = await getTaskRecord(db, id);
    if (!rawTask) return null;

    const blobs = await getBlobsForTask(db, id);
    const blobMap = new Map<string, HistoryBlobRecord>();
    for (const b of blobs) {
      blobMap.set(b.id, b);
    }

    const hydratedSources = rawTask.sourceImages?.map((s) => {
      const srcBlob = blobMap.get(sourceBlobKey(id, s.id));
      return {
        ...s,
        dataUri: srcBlob?.dataUri || s.dataUri || s.thumb,
      };
    });

    const hydratedResults = (rawTask.results || []).map((r) => {
      const resBlob = blobMap.get(resultBlobKey(r.id));
      return {
        ...r,
        outputUrl: resBlob?.outputUrl || r.outputUrl,
        prompt: resBlob?.prompt ?? r.prompt,
      };
    });

    return {
      ...rawTask,
      sourceImages: hydratedSources,
      results: hydratedResults,
    };
  } finally {
    db.close();
  }
}

export interface SaveHistoryResult {
  items: HistoryTask[];
  prunedForQuotaCount: number;
}

async function writeWithQuotaPrune(
  db: IDBDatabase,
  taskMeta: HistoryTask,
  blobs: HistoryBlobRecord[]
): Promise<SaveHistoryResult> {
  let prunedForQuotaCount = 0;
  try {
    await writeTaskAndBlobs(db, taskMeta, blobs);
  } catch (err) {
    let saved = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await readAllSummariesFromDb(db);
      const others = existing.filter((t) => t.id !== taskMeta.id);
      if (others.length === 0) break;
      const oldestIds = others.slice(Math.max(0, others.length - 5)).map((t) => t.id);
      await deleteTasksAndBlobs(db, oldestIds);
      prunedForQuotaCount += oldestIds.length;
      try {
        await writeTaskAndBlobs(db, taskMeta, blobs);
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

  const all = await readAllSummariesFromDb(db);
  return {
    items: all,
    prunedForQuotaCount,
  };
}

/**
 * Save task metadata and optional source image blobs (typically once when starting a batch).
 */
export async function saveHistoryTaskMeta(
  taskMeta: HistoryTask,
  sourceImages?: Array<{ id: string; dataUri: string }>
): Promise<SaveHistoryResult> {
  const db = await openDb();
  try {
    const blobs: HistoryBlobRecord[] = (sourceImages || [])
      .filter((s) => Boolean(s.dataUri))
      .map((s) => ({
        id: sourceBlobKey(taskMeta.id, s.id),
        taskId: taskMeta.id,
        dataUri: s.dataUri,
      }));
    return await writeWithQuotaPrune(db, taskMeta, blobs);
  } finally {
    db.close();
  }
}

/**
 * Persist a single finished (succeeded or failed) result incrementally in O(1) without rewriting
 * unrelated images or loading full blobs into memory.
 */
export async function saveHistoryResultAndMeta(
  taskMeta: HistoryTask,
  resultBlob?: { resultId: string; outputUrl?: string; prompt?: string }
): Promise<SaveHistoryResult> {
  const db = await openDb();
  try {
    const blobs: HistoryBlobRecord[] =
      resultBlob && resultBlob.outputUrl
        ? [
            {
              id: resultBlobKey(resultBlob.resultId),
              taskId: taskMeta.id,
              outputUrl: resultBlob.outputUrl,
              prompt: resultBlob.prompt,
            },
          ]
        : [];
    return await writeWithQuotaPrune(db, taskMeta, blobs);
  } finally {
    db.close();
  }
}

export async function deleteHistoryTasks(ids: string[]): Promise<HistoryTask[]> {
  const db = await openDb();
  try {
    await deleteTasksAndBlobs(db, Array.from(new Set(ids.filter(Boolean))));
    return await readAllSummariesFromDb(db);
  } finally {
    db.close();
  }
}

export async function deleteHistoryTask(id: string): Promise<HistoryTask[]> {
  return deleteHistoryTasks([id]);
}

export async function clearAllHistoryTasks(): Promise<HistoryTask[]> {
  const db = await openDb();
  try {
    const hasBlobStore = db.objectStoreNames.contains(BLOB_STORE);
    const stores = hasBlobStore ? [TASK_STORE, BLOB_STORE] : [TASK_STORE];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(TASK_STORE).clear();
      if (hasBlobStore) {
        tx.objectStore(BLOB_STORE).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return [];
  } finally {
    db.close();
  }
}

export interface BrowserStorageEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  usageRatio: number;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  const decimals = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

/**
 * Query real browser storage usage and quota via the standard StorageManager API.
 * Available in secure contexts (localhost / HTTPS) on Chrome, Edge, Firefox, Safari 17+.
 */
export async function getBrowserStorageEstimate(): Promise<BrowserStorageEstimate> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return {
        supported: false,
        usageBytes: 0,
        quotaBytes: 0,
        availableBytes: 0,
        usageRatio: 0,
      };
    }
    const est = await navigator.storage.estimate();
    const usageBytes = Math.max(0, Number(est.usage) || 0);
    const quotaBytes = Math.max(0, Number(est.quota) || 0);
    if (quotaBytes <= 0) {
      return {
        supported: false,
        usageBytes,
        quotaBytes: 0,
        availableBytes: 0,
        usageRatio: 0,
      };
    }
    const availableBytes = Math.max(0, quotaBytes - usageBytes);
    const usageRatio = Math.min(1, usageBytes / quotaBytes);
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      availableBytes,
      usageRatio,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      availableBytes: 0,
      usageRatio: 0,
    };
  }
}
