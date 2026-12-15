import { ALL_LANGUAGES, MAX_SELECTED_LANGUAGES } from '../data/languages';
import type { LanguagePreset } from '../types';

const LANG_PRESETS_STORAGE_KEY = 'image_translate_lang_presets_v1';
const VALID_LANG_CODE_SET = new Set(ALL_LANGUAGES.map((l) => l.code));

export function sanitizeLangCodes(codes: unknown): string[] {
  if (!Array.isArray(codes)) return [];
  const unique: string[] = [];
  for (const raw of codes) {
    const code = String(raw || '').trim();
    if (!code || !VALID_LANG_CODE_SET.has(code) || unique.includes(code)) continue;
    unique.push(code);
    if (unique.length >= MAX_SELECTED_LANGUAGES) break;
  }
  return unique;
}

export function areLangCodeSetsEqual(a: string[], b: string[]): boolean {
  const sa = new Set(sanitizeLangCodes(a));
  const sb = new Set(sanitizeLangCodes(b));
  if (sa.size !== sb.size) return false;
  for (const code of sa) {
    if (!sb.has(code)) return false;
  }
  return true;
}

export function loadLanguagePresets(): LanguagePreset[] {
  try {
    const raw = localStorage.getItem(LANG_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: LanguagePreset[] = [];
    for (const item of parsed) {
      const id = String(item?.id || '').trim();
      const name = String(item?.name || '').trim();
      const langCodes = sanitizeLangCodes(item?.langCodes);
      if (!id || !name || langCodes.length === 0) continue;
      result.push({
        id,
        name,
        langCodes,
        createdAt: Number(item?.createdAt) || Date.now(),
        updatedAt: Number(item?.updatedAt) || Date.now(),
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function saveLanguagePresets(presets: LanguagePreset[]): void {
  try {
    localStorage.setItem(LANG_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}
