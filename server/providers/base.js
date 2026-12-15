/**
 * Base provider interface and shared helpers for extensible image translation backends.
 * Supports Volcengine Ark (Doubao), OpenAI (GPT Image), and Google Gemini.
 */

import crypto from 'node:crypto';

export const RESOLUTION_ORDER = ['1K', '1.5K', '2K', '3K', '4K'];
export const MODEL_LIST_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const AVAILABILITY_PROBE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_PROBE_CONCURRENCY = 5;

const modelListCache = new Map();
const availabilityProbeCache = new Map();

function hashCredKey(provider, apiKey, baseUrl) {
  const raw = `${provider}|${String(apiKey || '').trim()}|${String(baseUrl || '').trim()}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function getCachedModelList(provider, apiKey, baseUrl) {
  const key = hashCredKey(provider, apiKey, baseUrl);
  const entry = modelListCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    modelListCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedModelList(provider, apiKey, baseUrl, value) {
  const key = hashCredKey(provider, apiKey, baseUrl);
  modelListCache.set(key, {
    expiresAt: Date.now() + MODEL_LIST_TTL_MS,
    value,
  });
}

export function getCachedProbeResult(provider, apiKey, baseUrl, modelId) {
  const key = `${hashCredKey(provider, apiKey, baseUrl)}|${String(modelId || '').trim()}`;
  const entry = availabilityProbeCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    availabilityProbeCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedProbeResult(provider, apiKey, baseUrl, modelId, value) {
  const key = `${hashCredKey(provider, apiKey, baseUrl)}|${String(modelId || '').trim()}`;
  const expiresAt = Date.now() + AVAILABILITY_PROBE_TTL_MS;
  const probe_ttl = new Date(expiresAt).toISOString();
  availabilityProbeCache.set(key, {
    expiresAt,
    value: { ...value, probe_ttl },
  });
  return probe_ttl;
}

export async function runWithBoundedConcurrency(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency || MAX_PROBE_CONCURRENCY, list.length));
  const results = new Array(list.length);
  let cursor = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= list.length) break;
      results[idx] = await worker(list[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

/**
 * Infer supported resolution tiers for a Doubao Seedream model ID based on official specs.
 * If Ark /models returns explicit resolution metadata, that takes precedence in doubao.js.
 */
export function inferSeedreamResolutions(modelId) {
  const id = String(modelId || '').toLowerCase();

  // Seedream 5.5 / 5.0 Pro / 5.0 Flash -> 1K, 1.5K, 2K
  if (
    id.includes('seedream-5-5') ||
    id.includes('seedream-5.5') ||
    id.includes('seedream-5-0-pro') ||
    id.includes('seedream-5.0-pro') ||
    id.includes('seedream-5-0-flash') ||
    id.includes('seedream-5.0-flash')
  ) {
    return ['1K', '1.5K', '2K'];
  }

  // Seedream 5.0 Lite (doubao-seedream-5-0-260128 / doubao-seedream-5-0-lite-*) -> 2K, 3K, 4K (no 1K)
  if (
    id.includes('seedream-5-0-lite') ||
    id.includes('seedream-5.0-lite') ||
    id.includes('seedream-5-0-260128') ||
    id.includes('seedream-5-0')
  ) {
    return ['2K', '3K', '4K'];
  }

  // Seedream 4.5 -> 2K, 4K (no 1K)
  if (id.includes('seedream-4-5') || id.includes('seedream-4.5')) {
    return ['2K', '4K'];
  }

  // Seedream 4.0 -> 1K, 2K, 4K
  if (id.includes('seedream-4-0') || id.includes('seedream-4.0')) {
    return ['1K', '2K', '4K'];
  }

  // Seedream 3.0 -> 1K, 2K
  if (id.includes('seedream-3-0') || id.includes('seedream-3.0')) {
    return ['1K', '2K'];
  }

  // Fallback for custom endpoints (ep-xxx) or unknown models
  return ['1K', '2K', '4K'];
}

export function inferGeminiResolutions(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (
    id.includes('nano-banana-3') ||
    id.includes('nano-banana-2') ||
    id.includes('gemini-3') ||
    id.includes('pro-image')
  ) {
    return ['1K', '2K', '4K'];
  }
  return ['1K', '2K'];
}

/**
 * Built-in fallback release dates (YYYYMMDD) for Google Gemini models,
 * since Gemini's /v1beta/models API does not expose a created/release_date field.
 * Dynamically enriched at runtime from https://models.dev/api.json (24h cache, 2s timeout).
 */
const GEMINI_BUILTIN_RELEASE_DATES = {
  'gemini-nano-banana-3': 20261201,
  'gemini-4-neon': 20261118,
  'gemini-4-hydrogen': 20261112,
  'gemini-4-carbon': 20261110,
  'gemini-4-argon': 20261013,
  'gemini-3.8-flash': 20260915,
  'gemini-nano-banana-2.1': 20260820,
  'gemini-nano-banana-2': 20260801,
  'gemini-3.6-flash': 20260715,
  'gemini-3.5-flash': 20260615,
  'gemini-3.5-flash-lite': 20260615,
  'gemini-3.1-flash-image': 20260220,
  'gemini-3.1-flash-lite-image': 20260220,
  'gemini-3.1-flash-lite': 20260215,
  'gemini-3.1-pro-preview': 20260201,
  'gemini-3-pro-image': 20251120,
  'gemini-2.5-flash-image': 20250826,
  'gemini-2.5-flash-lite': 20250722,
  'gemini-2.5-pro': 20250617,
  'gemini-2.5-flash': 20250617,
};

const MODELS_DEV_TTL_MS = 24 * 60 * 60 * 1000;
const MODELS_DEV_FAIL_COOLDOWN_MS = 5 * 60 * 1000;
let modelsDevCache = {
  fetchedAt: 0,
  ok: false,
  geminiDates: {},
};
let modelsDevInflight = null;

function parseDateStringToYmd(str) {
  const m = String(str || '').match(/(20\d{2})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return 0;
  return Number(`${m[1]}${m[2]}${m[3] || '01'}`) || 0;
}

function unixSecondsToYmd(ts) {
  if (!ts || typeof ts !== 'number' || ts <= 0) return 0;
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return 0;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`) || 0;
}

/**
 * Fetch Gemini release_date metadata from https://models.dev/api.json with 2s timeout & 24h cache.
 * Silently falls back to GEMINI_BUILTIN_RELEASE_DATES when offline or timed out.
 */
export async function getGeminiReleaseDateMap() {
  const now = Date.now();
  const ttl = modelsDevCache.ok ? MODELS_DEV_TTL_MS : MODELS_DEV_FAIL_COOLDOWN_MS;
  if (modelsDevCache.fetchedAt > 0 && now - modelsDevCache.fetchedAt < ttl) {
    return { ...GEMINI_BUILTIN_RELEASE_DATES, ...modelsDevCache.geminiDates };
  }

  if (!modelsDevInflight) {
    modelsDevInflight = (async () => {
      try {
        const res = await fetch('https://models.dev/api.json', {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const extracted = {};
        const providerBuckets = [json?.google?.models, json?.['google-vertex']?.models];
        for (const bucket of providerBuckets) {
          if (!bucket || typeof bucket !== 'object') continue;
          for (const [rawKey, info] of Object.entries(bucket)) {
            const ymd = parseDateStringToYmd(info?.release_date);
            if (!ymd) continue;
            const cleanId = String(info?.id || rawKey)
              .replace(/^models\//, '')
              .replace(/^google\//, '')
              .toLowerCase()
              .trim();
            if (!cleanId) continue;
            if (!extracted[cleanId] || ymd > extracted[cleanId]) {
              extracted[cleanId] = ymd;
            }
          }
        }
        modelsDevCache = {
          fetchedAt: Date.now(),
          ok: true,
          geminiDates: extracted,
        };
      } catch {
        modelsDevCache = {
          fetchedAt: Date.now(),
          ok: false,
          geminiDates: modelsDevCache.geminiDates,
        };
      } finally {
        modelsDevInflight = null;
      }
    })();
  }

  await modelsDevInflight;
  return { ...GEMINI_BUILTIN_RELEASE_DATES, ...modelsDevCache.geminiDates };
}

function isUnstableModelId(id) {
  return /(?:^|[-_.])(preview|exp|experimental|alpha|beta|customtools|live)(?:$|[-_.])/.test(id);
}

function isDatedSnapshotId(id) {
  return /-(20\d{2}-\d{2}-\d{2}|\d{6,8}|00\d)$/.test(id);
}

export function extractDateScore(id) {
  const dashDate = String(id || '').match(/(20\d{2})-(\d{2})-(\d{2})$/);
  if (dashDate) return Number(`${dashDate[1]}${dashDate[2]}${dashDate[3]}`) || 0;
  const compact = String(id || '').match(/(\d{6,8})$/);
  if (!compact) return 0;
  const digits = compact[1];
  return Number(digits.length === 6 ? `20${digits}` : digits) || 0;
}

function extractVersionScore(id) {
  const lower = String(id || '').toLowerCase();
  const banana = lower.match(/nano-banana-(\d+)(?:[.-](\d+))?/);
  if (banana) return 500 + Number(banana[1]) * 100 + Number(banana[2] || 0) * 10;
  const ver = lower.match(/(?:seedream|seed|gpt-image|gpt|gemini|dall-e)-(\d+)(?:[.-](\d+))?/);
  if (!ver) return 0;
  return Number(ver[1]) * 100 + Number(ver[2] || 0) * 10;
}

function inferImageTierRank(id) {
  const lower = String(id || '').toLowerCase();
  if (
    lower.includes('flash-lite') ||
    /(?:^|-)lite(?:$|-)/.test(lower) ||
    /(?:^|-)mini(?:$|-)/.test(lower)
  ) {
    return 2;
  }
  if (/(?:^|-)flash(?:$|-)/.test(lower) || /(?:^|-)turbo(?:$|-)/.test(lower)) {
    return 1;
  }
  return 0;
}

/**
 * Release-time-first sorting for OpenAI & Volcengine Ark (which provide real created timestamps / ID dates).
 * - Optional availability grouping (Doubao: available > unknown > not_open > unavailable)
 * - Release date (YYYYMMDD) descending (ID date suffix or API `created` day bucket)
 * - Stable before preview/exp, clean alias before dated snapshot (same release day)
 * - Tier rank on same release day: Standard/Pro > Flash/Turbo > Lite/Mini/Flash-Lite
 * - Exact `created` timestamp descending -> semantic version descending -> ID ascending
 */
export function sortModelsByReleaseTime(
  list,
  { respectAvailability = false, preferPrefix = '', preferIdDate = false } = {}
) {
  const availabilityRank = {
    available: 0,
    unknown: 1,
    not_open: 2,
    unavailable: 3,
  };

  const getReleaseDay = (m) => {
    const idDate = extractDateScore(m.id);
    const createdDate = unixSecondsToYmd(m.created);
    if (preferIdDate) {
      return idDate || createdDate;
    }
    return createdDate || idDate;
  };

  return list.sort((a, b) => {
    if (respectAvailability) {
      const ra = availabilityRank[a.availability || 'unknown'] ?? 1;
      const rb = availabilityRank[b.availability || 'unknown'] ?? 1;
      if (ra !== rb) return ra - rb;
    }

    const dayDiff = getReleaseDay(b) - getReleaseDay(a);
    if (dayDiff !== 0) return dayDiff;

    const aUnstable = isUnstableModelId(a.id.toLowerCase()) ? 1 : 0;
    const bUnstable = isUnstableModelId(b.id.toLowerCase()) ? 1 : 0;
    if (aUnstable !== bUnstable) return aUnstable - bUnstable;

    const aSnap = isDatedSnapshotId(a.id.toLowerCase()) ? 1 : 0;
    const bSnap = isDatedSnapshotId(b.id.toLowerCase()) ? 1 : 0;
    if (aSnap !== bSnap) return aSnap - bSnap;

    if (preferPrefix) {
      const aPref = a.id.toLowerCase().startsWith(preferPrefix) ? 0 : 1;
      const bPref = b.id.toLowerCase().startsWith(preferPrefix) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
    }

    const tierDiff = inferImageTierRank(a.id) - inferImageTierRank(b.id);
    if (tierDiff !== 0) return tierDiff;

    const createdDiff = (b.created || 0) - (a.created || 0);
    if (createdDiff !== 0) return createdDiff;

    const vDiff = extractVersionScore(b.id) - extractVersionScore(a.id);
    if (vDiff !== 0) return vDiff;

    return String(a.id || a.name).localeCompare(String(b.id || b.name));
  });
}

/**
 * Release-time-first sorting for Google Gemini using merged models.dev + built-in release dates.
 * Unlisted stable models from newer generations automatically float to the top by semantic version.
 */
export function sortGeminiModelsByReleaseTime(list, releaseDateMap) {
  const maxKnownVersion = Object.keys(releaseDateMap || {}).reduce(
    (max, key) => Math.max(max, extractVersionScore(key)),
    0
  );

  const lookupDate = (id) => {
    const lower = String(id || '').toLowerCase().trim();
    if (releaseDateMap && releaseDateMap[lower]) return releaseDateMap[lower];
    // Strip trailing -001 / -latest for alias lookup
    const base = lower.replace(/-(00\d|latest)$/, '');
    if (releaseDateMap && releaseDateMap[base]) return releaseDateMap[base] - 1;
    const idDate = extractDateScore(lower);
    if (idDate) return idDate;
    // Brand-new unlisted stable generation floats above known older entries
    const vScore = extractVersionScore(lower);
    if (!isUnstableModelId(lower) && vScore > maxKnownVersion) {
      return 99990000 + vScore;
    }
    return 0;
  };

  return list.sort((a, b) => {
    const aUnstable = isUnstableModelId(a.id.toLowerCase()) ? 1 : 0;
    const bUnstable = isUnstableModelId(b.id.toLowerCase()) ? 1 : 0;
    if (aUnstable !== bUnstable) return aUnstable - bUnstable;

    const dateDiff = lookupDate(b.id) - lookupDate(a.id);
    if (dateDiff !== 0) return dateDiff;

    const aSnap = isDatedSnapshotId(a.id.toLowerCase()) ? 1 : 0;
    const bSnap = isDatedSnapshotId(b.id.toLowerCase()) ? 1 : 0;
    if (aSnap !== bSnap) return aSnap - bSnap;

    const tierDiff = inferImageTierRank(a.id) - inferImageTierRank(b.id);
    if (tierDiff !== 0) return tierDiff;

    const vDiff = extractVersionScore(b.id) - extractVersionScore(a.id);
    if (vDiff !== 0) return vDiff;

    return String(a.id || a.name).localeCompare(String(b.id || b.name));
  });
}

export function inferOpenAIResolutions(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (id.includes('gpt-image')) {
    return ['1K', '1.5K'];
  }
  return ['1K'];
}

/**
 * Parse a data URI ("data:image/png;base64,...") into { mimeType, base64, buffer }.
 */
export function parseDataUri(dataUri) {
  const match = String(dataUri || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('无效的图片 Data URI 格式');
  }
  const mimeType = match[1].trim() || 'image/png';
  const base64 = match[2].trim();
  return {
    mimeType,
    base64,
    buffer: Buffer.from(base64, 'base64'),
  };
}

/**
 * Shared prompt builder for direct image-to-image text translation across providers.
 */
export function buildTranslationPrompt({
  targetLanguage,
  keepWords,
  customPrompt,
}) {
  const name = String(targetLanguage?.name || '').trim();
  const nativeName = String(targetLanguage?.nativeName || '').trim();
  const enName = String(targetLanguage?.enName || '').trim();
  const extraLangParts = [nativeName, enName].filter(
    (v, i, arr) => v && v !== name && arr.indexOf(v) === i
  );
  const langLabel =
    extraLangParts.length > 0 ? `${name}（${extraLangParts.join(' / ')}）` : name;

  const keepTerms = String(keepWords || '')
    .split(/[,，、;；\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const hasKeepTerms = keepTerms.length > 0;
  const hasCustomPrompt = Boolean(customPrompt?.trim());
  const quotedKeepList = keepTerms.map((t) => `"${t}"`).join('、');

  const lines = [
    `请对这张图片进行专业的多语言图片翻译：将图片中的可见文字精准翻译并替换为【${langLabel}】。`,
    `核心要求：`,
  ];

  let idx = 1;
  if (hasCustomPrompt) {
    lines.push(
      `${idx++}. 【优先执行】${customPrompt.trim().replace(/[。.]$/, '')}（若与下方常规规则冲突，以本条为准）。`
    );
  }

  if (hasKeepTerms) {
    lines.push(
      `${idx++}. 【保持原样】仅以下指定词汇不翻译，保持原拼写与大小写：${quotedKeepList}；画面中其余标题、表头、说明与文案均需正常翻译为【${name}】。`
    );
  }

  lines.push(
    `${idx++}. 严格保持原图的画面比例、画幅边界、商品主体、人物、背景、构图、色彩、光影、图标、按钮形状、装饰元素和整体视觉风格不变，不要裁剪画面或添加额外边框/留白。`,
    `${idx++}. 文字在原位置自然替换，保持与原图一致的字体风格、字号层级、对齐方式、文字颜色、描边/阴影特效与高清晰可读性，避免乱码、错别字或文字重叠溢出。`,
    `${idx++}. 译文需地道自然、简洁有质感，符合【${name}】母语地区的电商与海报表达习惯；准确保留原图中的数字、百分比与金额数值不变${hasCustomPrompt ? '，未在上方指定修改的型号编号与品牌标识保持原样' : '，未指定翻译的品牌标识及型号编号保持原样'}。`
  );

  return lines.join('\n');
}

export const PROVIDER_CATALOG = [
  {
    id: 'doubao',
    name: '豆包 · 火山方舟',
    shortName: '火山方舟',
    engineHint: 'Seedream 图像重绘',
    status: 'ready',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: '输入火山方舟 ARK API Key',
    keyManagementUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    activationUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement',
    supportsProbe: true,
    imageModels: [],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    engineHint: 'GPT Image 编辑',
    status: 'ready',
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: '输入 OpenAI API Key',
    keyManagementUrl: 'https://platform.openai.com/api-keys',
    supportsProbe: false,
    imageModels: [],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    engineHint: 'Nano Banana 原生重绘',
    status: 'ready',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPlaceholder: '输入 Google AI Studio API Key',
    keyManagementUrl: 'https://aistudio.google.com/apikey',
    supportsProbe: false,
    imageModels: [],
  },
];
