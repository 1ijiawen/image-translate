import type { FineTuningPreset } from '../types';

const FINE_TUNING_PRESETS_STORAGE_KEY = 'image_translate_fine_tuning_presets_v1';
export const MAX_CUSTOM_PROMPT_LENGTH = 500;

export function sanitizeCustomPrompt(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, MAX_CUSTOM_PROMPT_LENGTH) : '';
}

export function areCustomPromptsEqual(a: string, b: string): boolean {
  return sanitizeCustomPrompt(a) === sanitizeCustomPrompt(b);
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
      const customPrompt = sanitizeCustomPrompt(item?.customPrompt);
      if (!id || !name || !customPrompt) continue;
      result.push({
        id,
        name,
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
