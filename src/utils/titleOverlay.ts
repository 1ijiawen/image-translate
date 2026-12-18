import type {
  ExportImageFormat,
  NormalizedBBox,
  SharedTitleStyle,
  TextAlign,
  TitleFontWeight,
} from '../types';
import { encodeCanvasByFormat } from './imageResize';

export const TITLE_FONT_WEIGHT_OPTIONS: readonly TitleFontWeight[] = [600, 700, 800, 900];
export const DEFAULT_TITLE_FONT_WEIGHT: TitleFontWeight = 600;
const TITLE_LINE_HEIGHT_RATIO = 1.12;
const MAX_TITLE_LINES = 4;
const RTL_LANG_CODES = new Set(['ar', 'he', 'ur']);

export function normalizeTitleFontWeight(weight?: number): TitleFontWeight {
  if (weight === 600 || weight === 700 || weight === 800 || weight === 900) {
    return weight;
  }
  return DEFAULT_TITLE_FONT_WEIGHT;
}

const LANGUAGE_FONT_FAMILY: Record<string, string> = {
  'zh-CN': 'Noto Sans SC',
  'zh-TW': 'Noto Sans TC',
  ja: 'Noto Sans JP',
  ko: 'Noto Sans KR',
  hi: 'Noto Sans Devanagari',
  ar: 'Noto Sans Arabic',
  ur: 'Noto Sans Arabic',
  he: 'Noto Sans Hebrew',
  th: 'Noto Sans Thai',
  bn: 'Noto Sans Bengali',
  my: 'Noto Sans Myanmar',
  km: 'Noto Sans Khmer',
};

export interface TitleLayoutEntry {
  key: string;
  languageCode: string;
  width: number;
  height: number;
  /** Normalized bbox [x0, y0, x1, y1], each 0..1. */
  bbox: NormalizedBBox;
  sourceText: string;
  targetText: string;
  textColor?: string;
  textAlign?: TextAlign;
  sourceDataUri?: string;
}

export interface TitleOverlayPlan {
  key: string;
  languageCode: string;
  width: number;
  height: number;
  bbox: NormalizedBBox;
  sourceText: string;
  targetText: string;
  lines: string[];
  sourceLineCount: number;
  style: SharedTitleStyle;
  textColor: string;
  textAlign: TextAlign;
  direction: 'ltr' | 'rtl';
}

let measureContext: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!measureContext) {
    const canvas = document.createElement('canvas');
    measureContext = canvas.getContext('2d');
  }
  return measureContext;
}

function getFontFamily(languageCode: string): string {
  return LANGUAGE_FONT_FAMILY[languageCode] || 'Noto Sans';
}

function fontSpec(
  family: string,
  px: number,
  weight: TitleFontWeight = DEFAULT_TITLE_FONT_WEIGHT
): string {
  return `normal ${weight} ${px}px "${family}", "Noto Sans", sans-serif`;
}

function measureWidthAt1000(
  text: string,
  family: string,
  weight: TitleFontWeight = DEFAULT_TITLE_FONT_WEIGHT
): number {
  const ctx = getMeasureContext();
  if (!ctx) return text.length * 600;
  ctx.font = fontSpec(family, 1000, weight);
  return ctx.measureText(text).width;
}

async function ensureFontLoaded(
  family: string,
  text: string,
  weight: TitleFontWeight = DEFAULT_TITLE_FONT_WEIGHT
): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts) return false;
  const spec = fontSpec(family, 100, weight);
  try {
    const loaded = await document.fonts.load(spec, text);
    if (loaded.length > 0) return true;
    await document.fonts.ready;
    return document.fonts.check(spec, text);
  } catch {
    return false;
  }
}

function splitTitleLines(text: string): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function normalizeHexColor(raw?: string): string | undefined {
  const text = String(raw || '').trim();
  const short = /^#?([0-9a-f]{3})$/i.exec(text);
  if (short) {
    return `#${short[1]
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()}`;
  }
  const full = /^#?([0-9a-f]{6})$/i.exec(text);
  if (full) return `#${full[1].toUpperCase()}`;
  return undefined;
}

function hasCjkScript(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(text);
}

interface TitleTokens {
  tokens: string[];
  separator: string;
}

function tokenizeTitle(text: string): TitleTokens {
  const normalized = text.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return { tokens: [], separator: ' ' };
  // CJK / Thai / Myanmar / Khmer can break between characters; space-based scripts
  // should only break between words.
  if (hasCjkScript(normalized) || /[\u0E00-\u0E7F\u1000-\u109F\u1780-\u17FF]/.test(normalized)) {
    return { tokens: Array.from(normalized.replace(/\s+/g, '')), separator: '' };
  }
  return { tokens: normalized.split(' ').filter(Boolean), separator: ' ' };
}

/**
 * Reflow the target title into an exact number of lines using balanced line widths.
 * Only inserts line breaks; never changes/removes/reorders words.
 */
function reflowTitleLines(
  targetText: string,
  desiredLineCount: number,
  family: string,
  weight: TitleFontWeight = DEFAULT_TITLE_FONT_WEIGHT,
  options: { forceBalance?: boolean } = {}
): string[] {
  const existing = splitTitleLines(targetText);
  if (!options.forceBalance && existing.length === desiredLineCount) return existing;
  if (normalizedEmpty(targetText)) return existing;

  const { tokens, separator } = tokenizeTitle(targetText);
  if (tokens.length === 0) return existing;

  if (desiredLineCount <= 1) {
    return [tokens.join(separator)];
  }

  if (tokens.length < desiredLineCount) {
    // Not enough tokens to form the requested number of non-empty lines without
    // breaking words apart. Fall back to the translator's lines.
    return existing.length > 0 ? existing : [tokens.join(separator)];
  }

  const n = tokens.length;
  const k = desiredLineCount;
  const lineCache = new Map<string, number>();
  const widthOf = (start: number, end: number) => {
    const key = `${start}:${end}`;
    const cached = lineCache.get(key);
    if (cached !== undefined) return cached;
    const width = measureWidthAt1000(
      tokens.slice(start, end).join(separator),
      family,
      weight
    );
    lineCache.set(key, width);
    return width;
  };

  const dp: number[][] = Array.from({ length: k + 1 }, () =>
    new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY)
  );
  const previous: number[][] = Array.from({ length: k + 1 }, () =>
    new Array<number>(n + 1).fill(-1)
  );
  dp[0][0] = 0;

  for (let line = 1; line <= k; line++) {
    for (let end = line; end <= n; end++) {
      for (let start = line - 1; start < end; start++) {
        if (!Number.isFinite(dp[line - 1][start])) continue;
        const width = widthOf(start, end);
        const cost = dp[line - 1][start] + width * width;
        if (cost < dp[line][end]) {
          dp[line][end] = cost;
          previous[line][end] = start;
        }
      }
    }
  }

  if (!Number.isFinite(dp[k][n])) {
    return existing.length > 0 ? existing : [tokens.join(separator)];
  }

  const lines: string[] = [];
  let end = n;
  for (let line = k; line >= 1; line--) {
    const start = previous[line][end];
    if (start < 0) return existing.length > 0 ? existing : [tokens.join(separator)];
    lines.unshift(tokens.slice(start, end).join(separator));
    end = start;
  }
  return lines;
}

function normalizedEmpty(text: string): boolean {
  return !text || !text.trim();
}

function clampBBox(raw: NormalizedBBox): NormalizedBBox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  let [x0, y0, x1, y1] = raw.map((v) => Number(v));
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  x0 = Math.max(0, Math.min(1, x0));
  y0 = Math.max(0, Math.min(1, y0));
  x1 = Math.max(0, Math.min(1, x1));
  y1 = Math.max(0, Math.min(1, y1));
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 - x0 < 0.02 || y1 - y0 < 0.01) return null;
  return [x0, y0, x1, y1];
}

function estimateScriptInkRatio(text: string): number {
  const flat = String(text || '').replace(/\s+/g, '');
  if (!flat) return 0.9;
  if (hasCjkScript(flat) || /[\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F]/.test(flat)) {
    return 0.9;
  }
  return /[gjpqyçğş,;()[\]{}]/.test(flat) ? 0.88 : 0.8;
}

function estimateOriginalFontRatio(entry: TitleLayoutEntry, lineCount: number): number {
  const width = entry.width;
  const height = entry.height;
  if (width <= 0 || height <= 0) return 0.01;
  const bboxHeightPx = Math.max(1, (entry.bbox[3] - entry.bbox[1]) * height);
  const inkRatio = estimateScriptInkRatio(entry.sourceText);
  const verticalSpanFactor = Math.max(
    0.75,
    (Math.max(1, lineCount) - 1) * TITLE_LINE_HEIGHT_RATIO + inkRatio
  );
  const origPx = Math.min(bboxHeightPx / verticalSpanFactor, width * 0.2);
  return Math.max(0.008, origPx / width);
}

function computeAvailableWidthPx(entry: TitleLayoutEntry, textAlign: TextAlign): number {
  const width = entry.width;
  const [x0, , x1] = entry.bbox;
  const bboxWidthPx = Math.max(1, (x1 - x0) * width);
  const edgeMarginPx = width * 0.05;

  if (textAlign === 'left') {
    const maxToRight = Math.max(bboxWidthPx, width - edgeMarginPx - x0 * width);
    return x1 >= 0.55 ? maxToRight : Math.min(maxToRight, bboxWidthPx * 1.45);
  }
  if (textAlign === 'right') {
    const maxToLeft = Math.max(bboxWidthPx, x1 * width - edgeMarginPx);
    return x0 <= 0.45 ? maxToLeft : Math.min(maxToLeft, bboxWidthPx * 1.45);
  }

  const centerX = ((x0 + x1) / 2) * width;
  const maxSymmetric = Math.max(
    0,
    2 * Math.min(centerX - edgeMarginPx, width - edgeMarginPx - centerX)
  );
  return Math.max(bboxWidthPx, maxSymmetric);
}

function maxSafeWidthRatioForEntry(
  entry: TitleLayoutEntry,
  lines: string[],
  family: string,
  weight: TitleFontWeight,
  textAlign: TextAlign
): number {
  const width = entry.width;
  if (width <= 0 || lines.length === 0) return 0.01;
  const maxLineWidthAt1000 = Math.max(
    1,
    ...lines.map((line) => measureWidthAt1000(line, family, weight))
  );
  const availableWidthPx = computeAvailableWidthPx(entry, textAlign);
  const fitPx = (availableWidthPx * 0.98) / (maxLineWidthAt1000 / 1000);
  return Math.max(0.008, Math.min(fitPx, width * 0.2) / width);
}

function maxSafeVerticalCanvasRatioForEntry(
  entry: TitleLayoutEntry,
  lines: string[]
): number {
  const width = entry.width;
  const height = entry.height;
  if (width <= 0 || height <= 0 || lines.length === 0) return 0.01;
  const centerY = ((entry.bbox[1] + entry.bbox[3]) / 2) * height;
  const edgeMarginY = height * 0.02;
  const maxSpanPx = Math.max(
    1,
    2 * Math.min(centerY - edgeMarginY, height - edgeMarginY - centerY)
  );
  const targetSpanFactor = Math.max(
    0.75,
    (Math.max(1, lines.length) - 1) * TITLE_LINE_HEIGHT_RATIO +
      estimateScriptInkRatio(lines.join(''))
  );
  const fitPx = Math.min(maxSpanPx / targetSpanFactor, width * 0.2);
  return Math.max(0.008, fitPx / width);
}

async function resolveTextColor(entry: TitleLayoutEntry): Promise<string> {
  const given = normalizeHexColor(entry.textColor);
  if (given) return given;
  if (!entry.sourceDataUri || typeof document === 'undefined') return '#FFFFFF';
  try {
    const img = await loadImage(entry.sourceDataUri);
    const sampleWidth = 72;
    const sampleHeight = Math.max(1, Math.round((sampleWidth * entry.height) / Math.max(1, entry.width)));
    const canvas = document.createElement('canvas');
    canvas.width = sampleWidth;
    canvas.height = sampleHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#FFFFFF';
    ctx.drawImage(img, 0, 0, sampleWidth, sampleHeight);
    const [x0, y0, x1, y1] = entry.bbox;
    const left = Math.max(0, Math.floor(x0 * sampleWidth));
    const top = Math.max(0, Math.floor(y0 * sampleHeight));
    const right = Math.min(sampleWidth, Math.ceil(x1 * sampleWidth));
    const bottom = Math.min(sampleHeight, Math.ceil(y1 * sampleHeight));
    const regionWidth = Math.max(1, right - left);
    const regionHeight = Math.max(1, bottom - top);
    const data = ctx.getImageData(left, top, regionWidth, regionHeight).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255;
      if (alpha < 0.1) continue;
      // Relative luminance approximation in sRGB space (good enough for contrast choice).
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      count++;
    }
    if (count === 0) return '#FFFFFF';
    return sum / count < 0.56 ? '#FFFFFF' : '#142B2B';
  } catch {
    return '#FFFFFF';
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

/**
 * Build deterministic title layouts for one or more entries. Entries sharing a target
 * language share one computed font size / font family / line height; when a preferred
 * style is provided (from an existing card), it is reused so retries never drift.
 */
export async function planTitleOverlays(
  entries: TitleLayoutEntry[],
  options: {
    preferredStyles?: Record<string, SharedTitleStyle>;
    fontWeight?: TitleFontWeight;
  } = {}
): Promise<Map<string, TitleOverlayPlan>> {
  const plans = new Map<string, TitleOverlayPlan>();
  const groups = new Map<string, TitleLayoutEntry[]>();
  for (const entry of entries) {
    if (!entry.key || !entry.languageCode || entry.width <= 0 || entry.height <= 0) continue;
    if (normalizedEmpty(entry.sourceText) || normalizedEmpty(entry.targetText)) continue;
    const arr = groups.get(entry.languageCode) || [];
    arr.push(entry);
    groups.set(entry.languageCode, arr);
  }

  for (const [languageCode, group] of groups) {
    const preferred = options.preferredStyles?.[languageCode];
    const family = preferred?.fontId || getFontFamily(languageCode);
    const resolvedWeight = normalizeTitleFontWeight(options.fontWeight ?? preferred?.fontWeight);
    const validEntries: TitleLayoutEntry[] = [];
    for (const entry of group) {
      const bbox = clampBBox(entry.bbox);
      if (!bbox) continue;
      const loaded = await ensureFontLoaded(family, entry.targetText, resolvedWeight);
      if (!loaded) continue;
      validEntries.push({ ...entry, bbox });
    }
    if (validEntries.length === 0) continue;

    const lineMap = new Map<
      string,
      {
        lines: string[];
        sourceLineCount: number;
        textAlign: TextAlign;
        origRatio: number;
        widthRatio: number;
        verticalCanvasRatio: number;
      }
    >();
    for (const entry of validEntries) {
      const sourceLines = splitTitleLines(entry.sourceText);
      const sourceLineCount = Math.max(1, Math.min(MAX_TITLE_LINES, sourceLines.length || 1));
      let lines = reflowTitleLines(entry.targetText, sourceLineCount, family, resolvedWeight);
      if (lines.length === 0) continue;
      const textAlign: TextAlign =
        entry.textAlign === 'left' || entry.textAlign === 'right' ? entry.textAlign : 'center';
      const origRatio = estimateOriginalFontRatio(entry, sourceLineCount);
      let widthRatio = maxSafeWidthRatioForEntry(
        entry,
        lines,
        family,
        resolvedWeight,
        textAlign
      );
      if (sourceLineCount > 1 && widthRatio < origRatio) {
        const balanced = reflowTitleLines(
          entry.targetText,
          sourceLineCount,
          family,
          resolvedWeight,
          { forceBalance: true }
        );
        if (balanced.length > 0) {
          const balancedWidthRatio = maxSafeWidthRatioForEntry(
            entry,
            balanced,
            family,
            resolvedWeight,
            textAlign
          );
          if (balancedWidthRatio > widthRatio * 1.03) {
            lines = balanced;
            widthRatio = balancedWidthRatio;
          }
        }
      }
      const verticalCanvasRatio = maxSafeVerticalCanvasRatioForEntry(entry, lines);
      lineMap.set(entry.key, {
        lines,
        sourceLineCount,
        textAlign,
        origRatio,
        widthRatio,
        verticalCanvasRatio,
      });
    }
    if (lineMap.size === 0) continue;

    const usableEntries = validEntries.filter((entry) => lineMap.has(entry.key));
    const direction: 'ltr' | 'rtl' = RTL_LANG_CODES.has(languageCode) ? 'rtl' : 'ltr';

    let style: SharedTitleStyle;
    if (
      preferred &&
      preferred.fontId === family &&
      normalizeTitleFontWeight(preferred.fontWeight) === resolvedWeight &&
      Number.isFinite(preferred.fontSizeRatio) &&
      preferred.fontSizeRatio > 0
    ) {
      style = {
        ...preferred,
        fontWeight: resolvedWeight,
        lineHeightRatio: preferred.lineHeightRatio || TITLE_LINE_HEIGHT_RATIO,
        direction,
      };
    } else {
      const origRatios = usableEntries.map((entry) => lineMap.get(entry.key)!.origRatio);
      const sortedOrig = [...origRatios].sort((a, b) => a - b);
      const mid = Math.floor(sortedOrig.length / 2);
      const medianOrigRatio =
        sortedOrig.length % 2 === 1
          ? sortedOrig[mid]
          : (sortedOrig[mid - 1] + sortedOrig[mid]) / 2;
      const verticalGuard = Math.min(...origRatios.map((r) => r * 1.25));
      const targetRatio = Math.min(medianOrigRatio, verticalGuard);
      const safetyCap = Math.min(
        ...usableEntries.map((entry) => {
          const metrics = lineMap.get(entry.key)!;
          return Math.min(metrics.widthRatio, metrics.verticalCanvasRatio, 0.2);
        })
      );
      const fontSizeRatio = Math.max(0.008, Math.min(targetRatio, safetyCap));
      style = {
        fontId: family,
        fontWeight: resolvedWeight,
        fontSizeRatio: Number.isFinite(fontSizeRatio) ? fontSizeRatio : 0.02,
        lineHeightRatio: TITLE_LINE_HEIGHT_RATIO,
        direction,
      };
    }

    for (const entry of usableEntries) {
      const info = lineMap.get(entry.key)!;
      const textColor = await resolveTextColor(entry);
      plans.set(entry.key, {
        key: entry.key,
        languageCode,
        width: entry.width,
        height: entry.height,
        bbox: entry.bbox,
        sourceText: entry.sourceText,
        targetText: entry.targetText,
        lines: info.lines,
        sourceLineCount: info.sourceLineCount,
        style,
        textColor,
        textAlign: info.textAlign,
        direction,
      });
    }
  }

  return plans;
}

/**
 * Draw the planned headline onto the final aligned image. Only title pixels are changed;
 * the rest of the Seedream output remains intact.
 */
export async function renderTitleOverlayOnImage(
  outputDataUri: string,
  plan: TitleOverlayPlan,
  format: ExportImageFormat = 'png'
): Promise<string> {
  const weight = normalizeTitleFontWeight(plan.style.fontWeight);
  const loadedOk = await ensureFontLoaded(plan.style.fontId, plan.lines.join(' '), weight);
  if (!loadedOk) {
    throw new Error(`标题字体加载失败：${plan.style.fontId}`);
  }
  const img = await loadImage(outputDataUri);
  const width = img.naturalWidth || plan.width;
  const height = img.naturalHeight || plan.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建标题叠加画布');

  ctx.drawImage(img, 0, 0, width, height);
  const fontPx = Math.max(8, plan.style.fontSizeRatio * width);
  ctx.font = fontSpec(plan.style.fontId, fontPx, weight);
  ctx.textBaseline = 'middle';
  ctx.direction = plan.direction;
  ctx.textAlign = plan.textAlign;
  ctx.fillStyle = plan.textColor;

  const [x0, y0, x1, y1] = plan.bbox;
  const centerX = ((x0 + x1) / 2) * width;
  const centerY = ((y0 + y1) / 2) * height;
  const anchorX =
    plan.textAlign === 'left' ? x0 * width : plan.textAlign === 'right' ? x1 * width : centerX;
  const lineHeight = fontPx * plan.style.lineHeightRatio;
  const lineCount = plan.lines.length;
  for (let i = 0; i < lineCount; i++) {
    const y = centerY + (i - (lineCount - 1) / 2) * lineHeight;
    ctx.fillText(plan.lines[i], anchorX, y);
  }

  return encodeCanvasByFormat(canvas, format);
}
