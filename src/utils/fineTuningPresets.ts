import type { FineTuningPreset } from '../types';

const FINE_TUNING_PRESETS_STORAGE_KEY = 'image_translate_fine_tuning_presets_v1';
export const MAX_KEEP_WORDS = 5;

export function sanitizeKeepWords(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,，、;；\r\n]+/)
      : [];
  const unique: string[] = [];
  for (const entry of items) {
    const clean = String(entry || '')
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      .trim();
    if (!clean || unique.includes(clean)) continue;
    unique.push(clean);
    if (unique.length >= MAX_KEEP_WORDS) break;
  }
  return unique;
}

export function sanitizeCustomPrompt(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function areFineTuningValuesEqual(
  a: { keepWords: string[]; customPrompt: string },
  b: { keepWords: string[]; customPrompt: string }
): boolean {
  const promptA = sanitizeCustomPrompt(a.customPrompt);
  const promptB = sanitizeCustomPrompt(b.customPrompt);
  if (promptA !== promptB) return false;

  const setA = new Set(sanitizeKeepWords(a.keepWords));
  const setB = new Set(sanitizeKeepWords(b.keepWords));
  if (setA.size !== setB.size) return false;
  for (const word of setA) {
    if (!setB.has(word)) return false;
  }
  return true;
}

export function loadFineTuningPresets(): FineTuningPreset[] {
  try {
    const raw = localStorage.getItem(FINE_TUNING_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: FineTuningPreset[] = [];
    for (const item of parsed) {
      const id = String(item?.id || '').trim();
      const name = String(item?.name || '').trim();
      const keepWords = sanitizeKeepWords(item?.keepWords);
      const customPrompt = sanitizeCustomPrompt(item?.customPrompt);
      if (!id || !name || (keepWords.length === 0 && !customPrompt)) continue;
      result.push({
        id,
        name,
        keepWords,
        customPrompt,
        createdAt: Number(item?.createdAt) || Date.now(),
        updatedAt: Number(item?.updatedAt) || Date.now(),
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function saveFineTuningPresets(presets: FineTuningPreset[]): void {
  try {
    localStorage.setItem(FINE_TUNING_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}
