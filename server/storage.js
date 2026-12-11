import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
export const OUTPUTS_DIR = path.join(ROOT_DIR, 'outputs');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

export async function ensureStorageDirs() {
  await fs.mkdir(OUTPUTS_DIR, { recursive: true });
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function saveGeneratedImage({ remoteUrl, b64Json, prefix = 'tr' }) {
  await ensureStorageDirs();
  const id = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  if (b64Json) {
    const filename = `${id}.png`;
    const filePath = path.join(OUTPUTS_DIR, filename);
    await fs.writeFile(filePath, Buffer.from(b64Json, 'base64'));
    return { id, filename, outputUrl: `/outputs/${filename}` };
  }

  if (remoteUrl) {
    const res = await fetch(remoteUrl, { signal: AbortSignal.timeout(45000) });
    if (!res.ok) {
      throw new Error(`下载豆包生成图片失败 (${res.status})`);
    }
    const contentType = res.headers.get('content-type') || 'image/png';
    const ext = contentType.includes('jpeg') || contentType.includes('jpg')
      ? 'jpg'
      : contentType.includes('webp')
      ? 'webp'
      : 'png';
    const filename = `${id}.${ext}`;
    const filePath = path.join(OUTPUTS_DIR, filename);
    const arrayBuffer = await res.arrayBuffer();
    await fs.writeFile(filePath, Buffer.from(arrayBuffer));
    return { id, filename, outputUrl: `/outputs/${filename}` };
  }

  throw new Error('没有可保存的图片数据');
}

export async function saveDataUriImage(dataUri, prefix = 'src') {
  await ensureStorageDirs();
  const match = String(dataUri || '').match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  const rawExt = match[1].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt === 'webp' ? 'webp' : 'png';
  const id = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const filename = `${id}.${ext}`;
  const filePath = path.join(OUTPUTS_DIR, filename);
  await fs.writeFile(filePath, Buffer.from(match[2], 'base64'));
  return { id, filename, outputUrl: `/outputs/${filename}` };
}

export async function readHistory() {
  await ensureStorageDirs();
  try {
    const raw = await fs.readFile(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function appendHistoryEntry(entry) {
  const list = await readHistory();
  const updated = [entry, ...list.filter((item) => item.id !== entry.id)].slice(0, 50);
  await fs.writeFile(HISTORY_FILE, JSON.stringify(updated, null, 2), 'utf8');
  return updated;
}

export async function deleteHistoryEntry(id) {
  const list = await readHistory();
  const updated = list.filter((item) => item.id !== id);
  await fs.writeFile(HISTORY_FILE, JSON.stringify(updated, null, 2), 'utf8');
  return updated;
}

export async function clearHistory() {
  await ensureStorageDirs();
  await fs.writeFile(HISTORY_FILE, '[]', 'utf8');
  return [];
}
