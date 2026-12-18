/**
 * Shared helpers for the Volcengine Ark (Doubao Seedream) image translation backend.
 */

import crypto from 'node:crypto';

export const RESOLUTION_ORDER = ['1K', '1.5K', '2K', '3K', '4K'];
export const MODEL_LIST_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const AVAILABILITY_PROBE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_PROBE_CONCURRENCY = 5;

const modelListCache = new Map();
const availabilityProbeCache = new Map();

function hashCredKey(apiKey, baseUrl) {
  const raw = `${String(apiKey || '').trim()}|${String(baseUrl || '').trim()}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function getCachedModelList(apiKey, baseUrl) {
  const key = hashCredKey(apiKey, baseUrl);
  const entry = modelListCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    modelListCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedModelList(apiKey, baseUrl, value) {
  const key = hashCredKey(apiKey, baseUrl);
  modelListCache.set(key, {
    expiresAt: Date.now() + MODEL_LIST_TTL_MS,
    value,
  });
}

export function getCachedProbeResult(apiKey, baseUrl, modelId) {
  const key = `${hashCredKey(apiKey, baseUrl)}|${String(modelId || '').trim()}`;
  const entry = availabilityProbeCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    availabilityProbeCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedProbeResult(apiKey, baseUrl, modelId, value) {
  const key = `${hashCredKey(apiKey, baseUrl)}|${String(modelId || '').trim()}`;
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

const CONNECT_RETRY_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'EAI_AGAIN',
]);

export function extractNetworkErrorCode(err) {
  const cause = err?.cause;
  return (
    cause?.code ||
    cause?.errors?.[0]?.code ||
    err?.code ||
    (err?.name === 'TimeoutError' ? 'TIMEOUT' : '')
  );
}

export function formatNetworkError(err, fallbackPrefix = '网络请求失败') {
  if (!err) return new Error(fallbackPrefix);
  const code = extractNetworkErrorCode(err);
  const msg = String(err.message || fallbackPrefix);
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    const out = new Error(`服务器连接上游超时 [${code}]，请重试（或适当降低并发）`);
    out.cause = err.cause || err;
    return out;
  }
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    const out = new Error(`网络连接被中断 [${code}]，请重试`);
    out.cause = err.cause || err;
    return out;
  }
  if (code === 'TIMEOUT' || err?.name === 'TimeoutError') {
    const out = new Error(`上游接口响应超时，请稍后重试`);
    out.cause = err.cause || err;
    return out;
  }
  if (code && !msg.includes(code)) {
    const out = new Error(`${msg} [${code}]`);
    out.cause = err.cause || err;
    return out;
  }
  return err;
}

/**
 * Wrapper around Node fetch that safely retries once on pre-connection failures
 * (e.g. Happy Eyeballs ETIMEDOUT before any HTTP request bytes are transmitted)
 * and surfaces underlying cause codes instead of bare "fetch failed".
 */
export async function fetchWithConnectRetry(
  url,
  init,
  { retryOnSocketReset = false } = {}
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch(url, init);
    } catch (err) {
      const code = extractNetworkErrorCode(err);
      const canRetry =
        attempt === 0 &&
        (CONNECT_RETRY_CODES.has(code) ||
          (retryOnSocketReset && (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET')));
      if (canRetry) {
        console.warn(`[net] Transient ${code} connecting to upstream, retrying once...`);
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      throw formatNetworkError(err);
    }
  }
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

const TIER_SIDE_PX = { '1K': 1024, '1.5K': 1536, '2K': 2048, '3K': 3072, '4K': 4096 };

/**
 * Pixel-count / aspect-ratio limits for Seedream custom "WIDTHxHEIGHT" sizes.
 * Derived from the model's supported tiers (the lowest tier sets the floor, the highest sets the cap).
 * Values follow Ark docs as best known; any rejection triggers a tier-string fallback in doubao.js.
 */
export function getSeedreamPixelLimits(modelId, supportedResolutions) {
  const id = String(modelId || '').toLowerCase();
  const tiers = (
    Array.isArray(supportedResolutions) && supportedResolutions.length > 0
      ? supportedResolutions
      : inferSeedreamResolutions(id)
  )
    .filter((t) => TIER_SIDE_PX[t])
    .sort((a, b) => RESOLUTION_ORDER.indexOf(a) - RESOLUTION_ORDER.indexOf(b));
  const lowest = tiers[0] || '1K';
  const highest = tiers[tiers.length - 1] || '4K';

  let minPixels;
  if (id.includes('seedream-3-0') || id.includes('seedream-3.0')) {
    minPixels = 512 * 512;
  } else if (lowest === '1K' || lowest === '1.5K') {
    minPixels = 1280 * 720;
  } else {
    minPixels = 2560 * 1440;
  }

  return {
    minPixels,
    maxPixels: TIER_SIDE_PX[highest] ** 2,
    minRatio: 1 / 16,
    maxRatio: 16,
  };
}

/**
 * Compute an explicit Seedream output size ("WIDTHxHEIGHT") that preserves the source aspect ratio.
 * - matchSource=true: use the exact source pixels when they fit the model range (no post-resize needed);
 *   otherwise scale proportionally into [modelMin, min(tierCap, modelMax)].
 * - matchSource=false: scale the source aspect ratio to the selected tier's pixel budget.
 * Returns null when no usable source dimensions are available (caller falls back to tier string).
 */
export function resolveSeedreamPixelSize({
  modelId,
  resolution,
  sourceWidth,
  sourceHeight,
  matchSource = true,
  supportedResolutions,
}) {
  const w = Math.round(Number(sourceWidth) || 0);
  const h = Math.round(Number(sourceHeight) || 0);
  if (w <= 0 || h <= 0) return null;

  const limits = getSeedreamPixelLimits(modelId, supportedResolutions);
  const ratio = w / h;
  if (ratio < limits.minRatio || ratio > limits.maxRatio) return null;

  const tierCap = TIER_SIDE_PX[resolution] ? TIER_SIDE_PX[resolution] ** 2 : limits.maxPixels;
  const minPixels = limits.minPixels;
  const maxPixels = Math.max(minPixels, Math.min(limits.maxPixels, tierCap));
  const area = w * h;

  if (matchSource && area >= minPixels && area <= maxPixels) {
    return { width: w, height: h, size: `${w}x${h}`, mode: 'exact' };
  }

  const targetArea = matchSource
    ? Math.min(Math.max(area, minPixels), maxPixels)
    : Math.min(Math.max(tierCap, minPixels), limits.maxPixels);
  const scale = Math.sqrt(targetArea / area);
  let tw = Math.max(1, Math.round(w * scale));
  let th = Math.max(1, Math.round(h * scale));
  if (tw * th < minPixels) {
    tw = Math.ceil(w * scale);
    th = Math.ceil(h * scale);
  }
  if (tw * th > limits.maxPixels) {
    tw = Math.floor(w * scale);
    th = Math.floor(h * scale);
  }

  return {
    width: tw,
    height: th,
    size: `${tw}x${th}`,
    mode: tw * th > area ? 'upscaled' : tw * th < area ? 'downscaled' : 'exact',
  };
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
  const ver = lower.match(/(?:seedream|seed)-(\d+)(?:[.-](\d+))?/);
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
 * Release-time-first sorting for Volcengine Ark models (real created timestamps / ID dates).
 * - Optional availability grouping (available > unknown > not_open > unavailable)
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

const RTL_LANG_CODES = new Set(['ar', 'he', 'ur']);

const MULTILINE_HEADLINE_LAYOUT_RULE =
  '多行标题版式（最高视觉优先级）：若原标题（含主/副标题）为多行，最终必须保持与原图相同的行数，不得合并为更少行或拆成更多行；原图为居中的多行标题时，每行须在标题区域内水平居中，沿中轴左右对称、视觉长度均衡；原图为左/右对齐时保持对应的左/右对齐。即使给定译文只有一行，也必须在自然语义断点处按原行数排布，且不得改动、遗漏或重复任何词句。';

const MULTI_IMAGE_TITLE_FONT_RULE =
  '多图模式字体一致性（高优先级）：本任务为多图批量生成，同批所有图片的同级标题（尤其主标题）必须使用同一套字体规范——字体家族、字重、字号层级、字距与字形风格完全一致，整套图应呈现统一的标题设计系统；严禁逐张更换字体，禁止不同图片之间出现明显字重或字号层级不一致。';

/**
 * Fallback prompt builder for direct image-to-image visual localization
 * (used when no VLM-extracted locked text pairs are present).
 */
export function buildTranslationPrompt({
  targetLanguage,
  customPrompt,
  multiImageMode = false,
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const trimmedCustom = String(customPrompt || '').trim().replace(/[。.]$/, '');
  const hasCustomPrompt = Boolean(trimmedCustom);
  const isRtl = RTL_LANG_CODES.has(code);

  const lines = [`请把这张图片里的文案本地化为${langLabel}，并直接输出重绘后的图片。`];

  if (hasCustomPrompt) {
    lines.push(
      `最高优先级指令：${trimmedCustom}（若与下方常规规则冲突，以本条为准）。`
    );
  }
  lines.push(
    ``,
    `请按以下通用规则处理任意类型的图片（海报、Banner、商品图、社交媒体卡片、界面截图或其他版式）：`,
    `一、覆盖范围与准确性：`,
    `1. 将画面中所有正常可读、有实义的文案都翻译为地道、自然的${cleanName}：包括主标题、副标题、正文、按钮、标签、角标、日期、列表与说明等；不要预设标题的位置或行数，也不要只翻译某一块区域。`,
    `2. 译文要完整传达原意，不漏译修饰词、不自行增删信息、不残留源语言文字；用词简洁、贴合原有视觉长度，避免译文明显变长导致溢出。`,
    `3. 严格保留原文不翻译：品牌名、平台/产品名、人名、URL、纯数字、价格、百分比、版本号及其它专有名词。带日期的文案按${cleanName}习惯本地化；混合普通动词与品牌的短语（如 "Pre-save on Spotify"）只翻译普通词并保留品牌原名。`,
    `二、标题与版式：`,
    `1. 若画面有醒目的主标题/副标题：使用有个性、有冲击力且地道的${cleanName}表达，完整覆盖原意。保持原标题的行数、换行意图与原对齐方式：原图为多行则译文必须为相同行数并只在自然语义断点换行，不得合并成更少行或拆成更多行；原图为居中则保持居中，原图为左/右对齐则保持原对齐方式。不得把单个词拆到两行。`,
    `2. 译文偏长时，可调整断行位置、字距或适度缩小字号以完整容纳在原文本区域，但不得改变词句、漏译，也不得遮挡主体或其它元素。`,
    `3. 多图模式：同一目标语言下整套图片的同层级标题要使用相同的行数结构、相近的视觉长度与一致的字体风格、字重、字号层级，像同一套设计系统。`,
    `三、其余文案与画面保真：`,
    `1. 按钮、标签、导航、角标、图标说明等短文案用${cleanName}里最简短地道的常用表达，必须完整容纳在原控件/色块/安全区内，必要时自然换行但不溢出、不压迫相邻元素；正文、列表等文案完整准确翻译并延续原对齐方式。`,
    `2. 只替换文字，并保持原图画幅比例、构图、主体、图标、插画、背景纹理、渐变、光影与装饰不变；擦除旧字后的区域用周围背景自然无缝填充。`,
    `3. 极小、确实模糊不可辨或纯装饰性的文字可保持原样；其余清晰可读的文案不要省略。`
  );

  if (code === 'zh-TW') {
    lines.push(
      ``,
      `补充规范（繁体中文）：仅使用标准繁体汉字与港台自然用词，严禁混入简体字；字体风格与字重必须严格跟随原图（原图为现代无衬线黑体时，繁体中文也必须使用同字重的现代无衬线黑体，严禁擅自改为明体、宋体或楷体）。`
    );
  } else if (isRtl) {
    lines.push(
      ``,
      `补充规范（RTL 排版）：${cleanName}为从右向左（RTL）书写语言，请确保字母连写清晰准确、无多余标音点画、无断笔或粘连畸变；文本按从右向左方向书写，标题须保持原文对齐方式（原文居中则仍水平居中），不得擅自改为其他对齐方式。`
    );
  }

  return lines.join('\n');
}

function formatLanguageMeta(targetLanguage) {
  const code = String(targetLanguage?.code || '').trim();
  const rawName = String(targetLanguage?.name || '').trim();
  const enName = String(targetLanguage?.enName || '').trim();
  const cleanName =
    code === 'zh-CN' || rawName === '中文（简体）'
      ? '简体中文'
      : code === 'zh-TW' || rawName === '中文（繁体）'
        ? '繁体中文'
        : rawName;
  const langLabel =
    enName && enName !== cleanName ? `${cleanName} (${enName})` : cleanName;
  return { code, cleanName, langLabel };
}

/**
 * Layout-agnostic prompt for the VLM to extract ALL readable, meaningful text from ANY image
 * (posters, banners, product shots, social cards, interface screenshots, packaging, etc.),
 * tagging semantic role, geometry and keepOriginal protection.
 */
export function buildExtractTextsPrompt() {
  return `你是一名专业的视觉文案提取专家。请把这张图片当作任意类型的平面设计稿（海报、Banner、商品图、社交媒体卡片、界面截图、包装或其他任意版式），客观找出其中所有正常可读、有实义的文字，并判断每条文字的视觉层级与是否应当翻译。

请严格返回一个合法 JSON 对象（不要输出任何 Markdown 代码块或多余说明），格式如下：
{
  "appContext": "用 1 句简短中文概括画面类型（如「海报」「商品图」「应用界面截图」等）、主题与用途",
  "textItems": [
    {
      "id": "t_1",
      "role": "headline | subtitle | callout | ui | other",
      "text": "完整原文（原视觉上为多行的标题用 \\n 保留换行；单行文案不要插入换行）",
      "lines": 2,
      "keepOriginal": false,
      "reason": "简短说明：文字在画面中的位置/层级/样式（如是否带高亮底色或描边），或保留/翻译的理由",
      "bbox": [120, 60, 880, 260],
      "textColor": "#FFFFFF",
      "textAlign": "center",
      "decorated": false
    }
  ]
}

提取与分类规则：
1. **通用提取原则（不预设场景）**：
   - 按画面实际的视觉层级识别文字：不要假设标题一定在顶部、一定两行或一定居中，也不要因为画面不是常见的某类设计就跳过任何区域。
   - 提取所有正常可读、有实义的文字：主/副标题、正文、列表、按钮、标签、卡片文案、导航、日期、徽章、角标、气泡等。仅跳过确实无法辨认的文字（严重模糊、被遮挡、透视变形到无法读出）与纯装饰性符号/无意义水印。
   - 同一视觉块内的多行文案（如一个多行标题块或一段折行文案）合并为一个条目，用 \\n 保留原视觉换行，lines 等于实际行数；被明显空白、图标或独立控件分隔的字段要拆成不同条目。
   - 不要因为文字位于内嵌的卡片、截图、宣传图或插图里就跳过；其中清晰可见的说明、功能标签、属性说明、营销短句都要提取并翻译。只有品牌名、产品名、平台名、人名、URL、纯数字/价格/版本号等专有名词才标记 keepOriginal=true。
   - 日期与月份标记 keepOriginal=false，按目标语言习惯本地化；混合普通动作与品牌名的短语（如 "Pre-save on Spotify"）也标记 false，并在 reason 中注明要保留的品牌名。
2. **role 角色判定（只看文字的视觉层级，不依赖场景）**：
   - "headline"：画面中最主要、最醒目的标题块（通常字号最大、字重最重，可以是 1 行、2 行或更多行，不限定位置）；
   - "subtitle"：紧邻主标题的次级标题/副标题；
   - "callout"：独立强调的角标、气泡、悬浮徽章、促销贴片等；
   - "ui"：按钮、标签、导航、列表项、图标说明等简短的界面/控件文案（不限于真实软件界面，海报里的按钮、标签、卡片短文案也用它）；
   - "other"：正文、描述、日期及其他未能归入以上的文字。
3. **换行、图标与字段（极其重要）**：
   - 只有 role="headline" / "subtitle" 在原图有视觉换行时才用 \\n 保留（lines 为实际行数）；其他 role 一律合并为单行纯文本，不插入 \\n。
   - 不要把文字前后的独立图标（如 +、放大镜、相机、日历、人数、搜索图标等）拼进 text，也不要擅自改写成 "|" 分隔符（例如 "+ Add Memory" 只提取纯文字 "Add Memory"）。
   - 同一行内由「彩色胶囊/底色块 + 普通文字」组合的标题视为同一个 headline 条目；若出现，在 reason 中说明哪一行的哪段词位于胶囊内、是否带内嵌图标。
4. **保留原文（keepOriginal）判定**：
   - 标记 keepOriginal=true：纯数字/价格/版本号、网址 URL、品牌/平台名、人名、作品名等专有名词，及按原样保留的符号性文字。
   - 标记 keepOriginal=false：其他需要翻译的文案，包括带月份/日期的文案及带品牌的混合动作短语。
5. **主标题的几何与样式信息（仅 role="headline" 必须返回，极其重要）**：
   - \`bbox\`：整个标题块（包含它的全部行）的归一化外接框 \`[x0, y0, x1, y1]\`，取 0~1000 的整数，原点在图片左上角（x 向右、y 向下）；必须紧贴文字外沿，多行时用一个框包住所有行，不要把无关背景/插画框进去。
   - \`textColor\`：标题文字的主色，\`#RRGGBB\` 十六进制。
   - \`textAlign\`：该标题在原图中的对齐方式："left" | "center" | "right"。
   - \`decorated\`：原图标题是否使用彩色高亮胶囊/底色块/描边/渐变/阴影/内嵌图标等非纯色文字效果（true/false）。
   - 即使该标题保留原文（keepOriginal=true）也要返回 bbox / textColor / textAlign / decorated。
   - 除 \`headline\` 外，其他角色不要输出 \`bbox\`、\`textColor\`、\`textAlign\`、\`decorated\` 字段（仅 \`subtitle\` 可选返回 \`textAlign\`）；\`reason\` 尽量简短（不超过 20 个汉字），保持 JSON 紧凑。
6. **JSON 转义规范（极其重要）**：所有字符串值（appContext / text / reason）内部若需引用词语，优先使用「」替代英文双引号；若原文确实含英文双引号（"）或换行，必须严格转义为 \\" 与 \\n，严禁输出未转义的英文双引号。严禁重复输出相同条目或循环复读文本。`;
}

export function buildTranslateTextsPrompt({
  items,
  targetLanguages,
  customPrompt,
  appContext = '',
  multiImageMode = false,
  retranslate = false,
  previousTranslations = null,
}) {
  const trimmedCustom = String(customPrompt || '').trim();
  const trimmedContext = String(appContext || '').trim();

  const langSpecs = (Array.isArray(targetLanguages) ? targetLanguages : []).map((lang) => {
    const meta = formatLanguageMeta(lang);
    return `- "${meta.code}": ${meta.langLabel}`;
  });

  const itemSpecs = (Array.isArray(items) ? items : []).map((it) => {
    const prevRaw =
      retranslate && previousTranslations && typeof previousTranslations === 'object'
        ? previousTranslations[it.id]
        : undefined;
    const prevTrimmed = typeof prevRaw === 'string' ? prevRaw.trim() : '';
    return {
      id: it.id,
      role: it.role || 'other',
      text: it.text,
      lines: it.lines || 1,
      hint: it.hint || '',
      ...(prevTrimmed ? { previousTranslation: prevTrimmed } : {}),
    };
  });

  const extraRules = [];
  if (trimmedCustom) {
    extraRules.push(`- 最高优先级用户要求：${trimmedCustom}`);
  }
  if (retranslate) {
    const withPrev = itemSpecs.filter(
      (it) => typeof it.previousTranslation === 'string' && it.previousTranslation
    );
    if (
      withPrev.length > 0 &&
      withPrev.every((it) => it.previousTranslation === String(it.text || '').trim())
    ) {
      extraRules.push(
        '- 单条重译要求：用户明确要求将本条文案翻译为目标语言，请直接给出自然地道的目标语言译文，不要照抄原文返回。'
      );
    } else if (withPrev.length > 0) {
      extraRules.push(
        '- 单条重译要求：用户对 previousTranslation 中的现有译文不满意，请换一种更地道、自然且措辞不同的替代译法，不要原样重复 previousTranslation，也不要照抄原文。'
      );
    } else {
      extraRules.push(
        '- 单条重译要求：请重新给出一条自然地道的目标语言译文，不要照抄原文。'
      );
    }
    const hasMultiLineHeadline = itemSpecs.some(
      (it) =>
        it.role === 'headline' &&
        (Number(it.lines) > 1 || String(it.text || '').includes('\n'))
    );
    if (hasMultiLineHeadline) {
      extraRules.push(
        '- 主标题多行均衡要求：当前重译为主标题（headline），输出必须保持与原文相同的行数，且两行（各行）的字数与视觉长度不能相差太大（严禁一行很长、另一行极短的失衡排版），请主动调整措辞与断句位置使各行长度尽量接近。'
      );
    }
  }

  const multiImageModeNotice = multiImageMode
    ? `\n当前为多图批量模式：同批包含多张图片。同一目标语言下的整套文案应像出自同一位设计师之手：层级相同的文案保持一致的风格，标题保持相同的行数结构与相近的视觉长度。\n`
    : '';

  return `你是一名资深本地化创意总监，擅长地道的母语营销与产品文案（绝不写生硬的翻译腔）。请结合画面场景，将下方待翻译文案精准意译为指定目标语言。每条文案的 role 表示它在画面中的视觉层级，请按层级本身处理，不要预设任何特定版式。

${trimmedContext ? `\n产品与画面场景参考：${trimmedContext}\n` : ''}
目标语言列表：
${langSpecs.join('\n')}

待翻译文案（JSON）：
${JSON.stringify(itemSpecs, null, 2)}

核心翻译规范：${multiImageModeNotice}
一、通用规则：
1. 完整准确地传达原意，不遗漏修饰词或连接词，不自行增删信息，不残留源语言文字，不出现重复词句。
2. 尊重原文换行：text 中含 \\n（lines > 1）的 headline / subtitle 必须用且仅用相同数量的 \\n 输出相同行数（如原文两行则译文恰好两行）；原文只有一行的必须保持单行。callout / ui / other 一律输出单行纯文本，严禁插入 \\n。
3. 译文措辞要自然、精炼，视觉长度尽量贴近原文，避免明显变长导致溢出；但不得为了简短而漏译或改变语义。
4. 品牌名、平台名、专有名词、URL、纯数字、价格与版本号按目标市场习惯保留原文；带月份或日期的文案按目标语言习惯本地化（如简体中文 "6月18日"、阿拉伯语 "18 يونيو"）；不要在译文首尾添加 "+"、"|" 等装饰符号。
5. 多图模式：同一目标语言下，各图同 role 的文案要保持一致的风格与层级；尤其 headline 在各图中必须保持相同的行数结构（原文都是两行则整套译文都是两行，原文一行则保持一行），总字数与每行视觉长度尽量对称一致，让人一眼看出是同一套设计系统。
二、role="headline" / "subtitle"：
1. 这是画面的视觉焦点，要投入最高打磨精度：用地道、自然、有传播力的母语标题文案，避免词对词直译；完整覆盖原意。
2. 若 hint 说明某一行包含「高亮胶囊/底色块/内嵌图标」，必须让对应的核心概念或关键词保持在原来同一行，不要对调上下两行；去掉胶囊短语末尾多余的中文逗号或顿号。
3. 若原文是多行，要在自然语义断点处切分（不得把一个词拆到两行），两行（各行）的视觉长度必须尽量接近、不能相差太大（避免一行很长、另一行过短）；若原文只有一行，不得为了对齐而强行拆成多行。
三、role="callout" / "ui"（角标、气泡、按钮、标签、导航、列表项、图标说明等短文案）：
1. 优先用目标语言中最简短、地道、常用的表达（通常 1~3 个高频短词），尽量贴近原文视觉宽度，确保能在原有控件/色块内完整容纳、不溢出；但须以准确完整为前提。
2. 一律单行纯文本，禁止 \\n。
3. 动植物、商品、地点等实体标签使用当地最常见、简短的通用名；日期与月份按目标语言习惯本地化。
四、role="other"（正文、描述、列表、日期等）：
1. 完整准确地翻译，不遗漏、不擅自增删，保持原文的单行结构。
2. 语言风格与整张图的基调一致；短空间文案同样优先简洁。
- 繁体中文 (zh-TW)：使用台湾/香港地区自然用词与标准繁体字形。
- 阿拉伯语 (ar) / 希伯来语 (he) / 乌尔都语 (ur) 专项规范：
  1. **严禁添加可选标音符号（تشكيل / tashkeel）**：阿拉伯语一律输出干净的无音符现代标准拼写，禁止使用 shadda (ّ)、tanwin (ً ٌ ٍ) 及短元音符号（例如写 "تصفح"、"عما"、"مؤخرا"、"نسهل" 而非 "تصفّح"、"عمّا"、"مؤخرًا"、"نسهّل"），防止生图模型在小字渲染时产生笔画粘连畸变。
  2. 严格遵守标准正字法（例如阿拉伯语介词拼写为 "إلى" 而非 "إلي"，"ذكرى" 末尾使用 ألف مقصورة "ى" 而非 "ي"，地名采用当地常见标准音译）。
  3. 阿拉伯语中数字与名词组合按自然语序写作「数字在前、名词在后」（如 "3 Travellers" → "3 مسافرين"）；若原短语含方向箭头（如 "View All →"），镜像为 "←"（如 "عرض الكل ←"）；标题按原文对齐方式排版，原文居中的仍保持居中，不要擅自改为右对齐。
  4. 严禁在译文首尾附加 "+"、"|" 等中性双向符号，防止生图模型在 RTL 双向排版时重复渲染符号。
${extraRules.join('\n')}

请严格返回一个合法 JSON 对象（不要输出 Markdown 代码块或任何解释；所有译文字符串内严禁出现未转义英文双引号 " 或原始换行，内部引号须转义为 \\" 或改用弯引号/书名号，headline / subtitle 的换行须写为 \\n），结构如下：
{
  "translations": {
    "<语言code>": {
      "<item.id>": "译文（仅 headline / subtitle 且原文多行时用 \\n 分行，其余保持单行）"
    }
  }
}`;
}

/**
 * Strip optional Arabic tashkeel / harakat diacritics (U+064B..U+065F, U+0670)
 * which frequently cause glyph smearing and misspellings in image generation models.
 */
function stripArabicDiacritics(str) {
  return String(str || '').replace(/[\u064B-\u065F\u0670]/g, '');
}

/**
 * Collapse internal line breaks cleanly into a single line:
 * joins adjacent CJK characters without inserting an artificial space,
 * and joins Latin/Arabic/other words with a single space.
 */
function collapseLineBreaks(str) {
  const parts = String(str || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  let acc = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const prevLast = acc.slice(-1);
    const nextFirst = parts[i].slice(0, 1);
    const isBothCjk =
      /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(prevLast) &&
      /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(nextFirst);
    acc += (isBothCjk ? '' : ' ') + parts[i];
  }
  return acc;
}

/**
 * Sanitize a (source, target) translation pair before embedding into the Seedream prompt:
 * 1. Strip matching leading/trailing neutral decorative symbols (e.g. "+ Add Memory" -> "+ إضافة ذكرى")
 *    so RTL Bidi rendering never duplicates the symbol on both ends while the original icon stays intact.
 * 2. If a composite string joined by "|" keeps one side completely unchanged (e.g. English date + translated count),
 *    split out the unchanged segment into keepTerms and only replace the changed segment.
 * 3. For RTL languages, strip optional Arabic tashkeel diacritics to prevent small-text glyph distortion.
 */
function sanitizeLockedPair(srcClean, tgtClean, isRtl, extraKeepTerms) {
  let src = srcClean;
  let tgt = isRtl ? stripArabicDiacritics(tgtClean) : tgtClean;

  // Split composite "|" strings when one segment is identical on both sides
  if (src.includes('|') && tgt.includes('|')) {
    const srcParts = src.split('|').map((s) => s.trim()).filter(Boolean);
    const tgtParts = tgt.split('|').map((s) => s.trim()).filter(Boolean);
    if (srcParts.length === tgtParts.length && srcParts.length >= 2) {
      const changedSrc = [];
      const changedTgt = [];
      for (let i = 0; i < srcParts.length; i++) {
        if (srcParts[i] === tgtParts[i]) {
          extraKeepTerms.push(srcParts[i]);
        } else {
          changedSrc.push(srcParts[i]);
          changedTgt.push(tgtParts[i]);
        }
      }
      if (changedSrc.length === 1 && changedTgt.length === 1) {
        src = changedSrc[0];
        tgt = changedTgt[0];
      }
    }
  }

  // Strip matching leading/trailing "+" icon symbol (especially critical for RTL Bidi)
  const srcHasLeadingPlus = /^\+\s*/.test(src);
  const tgtHasEdgePlus = /^\+\s*|\s*\+$/.test(tgt);
  if (srcHasLeadingPlus && (tgtHasEdgePlus || isRtl)) {
    const strippedSrc = src.replace(/^\+\s*/, '').trim();
    const strippedTgt = tgt.replace(/^\+\s*/, '').replace(/\s*\+$/, '').trim();
    if (strippedSrc && strippedTgt) {
      src = strippedSrc;
      tgt = strippedTgt;
    }
  }

  return { src, tgt };
}

/**
 * Layout-agnostic Seedream redraw prompt using VLM-locked translations, protected terms,
 * and strict typography consistency rules.
 */
export function buildLockedTranslationPrompt({
  targetLanguage,
  translations = [],
  keepOriginalTerms = [],
  customPrompt,
  multiImageMode = false,
  programmaticHeadlineSources = [],
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const isRtl = RTL_LANG_CODES.has(code);
  const extraKeepFromPairs = [];
  const trimmedCustom = String(customPrompt || '').trim().replace(/[。.]$/, '');
  const eraseSources = (Array.isArray(programmaticHeadlineSources) ? programmaticHeadlineSources : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  // When a headline is rendered later by the deterministic canvas overlay, Seedream only
  // has to erase the original title and must NOT draw any replacement title itself.
  const hasProgrammaticHeadlines = eraseSources.length > 0;
  const eraseSourceKeys = new Set(eraseSources.map((t) => t.replace(/\s+/g, ' ').trim()));
  const headlinePairs = [];
  const otherPairs = [];
  let hasHeadlineVisualBadge = false;

  for (const pair of Array.isArray(translations) ? translations : []) {
    if (!pair || !pair.source || !pair.target) continue;
    const rawSrc = String(pair.source).replace(/\r\n/g, '\n').trim();
    const rawTgt = String(pair.target).replace(/\r\n/g, '\n').trim();
    if (!rawSrc || !rawTgt) continue;
    const isHeadlineRole = pair.role === 'headline' || pair.role === 'subtitle';
    const rawSrcKey = rawSrc.replace(/\s+/g, ' ').trim();
    if (isHeadlineRole && hasProgrammaticHeadlines && eraseSourceKeys.has(rawSrcKey)) {
      // The translated headline is drawn by the shared typography overlay after generation.
      // Skip before sanitizeLockedPair so no leftover title fragments leak into keep-terms.
      continue;
    }
    const { src: srcClean, tgt: tgtClean } = sanitizeLockedPair(
      rawSrc,
      rawTgt,
      isRtl,
      extraKeepFromPairs
    );
    if (!srcClean || !tgtClean || srcClean === tgtClean) continue;

    if (isHeadlineRole) {
      const styleNote = String(pair.styleNote || '').trim();
      const hasPillHint = /(胶囊|高亮|色块|底色|徽章|图标)/.test(styleNote);
      if (hasPillHint) hasHeadlineVisualBadge = true;

      const srcLines = srcClean.split(/\n+/).map((s) => s.trim()).filter(Boolean);
      const tgtLines = tgtClean.split(/\n+/).map((s) => s.trim()).filter(Boolean);
      const srcDesc =
        srcLines.length > 1
          ? srcLines.map((l, i) => `第${i + 1}行"${l}"`).join('，')
          : `"${srcLines[0] || srcClean}"`;
      const pillSuffix = hasPillHint
        ? '（完全清空原行胶囊内外的全部旧字，本行译文仅渲染一次、严禁在胶囊内外重复出现同一短语或残留原字；完整保留原彩色高亮胶囊底色与内嵌图标，并随对应译文长度自适应胶囊宽度）'
        : '';
      const rawAlign = String(pair.textAlign || '').trim().toLowerCase();
      const align = rawAlign === 'left' || rawAlign === 'right' ? rawAlign : 'center';
      const alignDesc =
        align === 'left' ? '保持左对齐' : align === 'right' ? '保持右对齐' : '各行分别水平居中';
      // 以原图的视觉行数为准，而不是写死“两行”：1 行、2 行、3 行标题都按实际行数处理。
      const desiredLineCount = Math.max(1, Math.min(4, srcLines.length || 1));

      if (desiredLineCount > 1) {
        if (tgtLines.length === desiredLineCount) {
          const tgtDesc = tgtLines.map((l, i) => `第${i + 1}行 "${l}"`).join('，');
          headlinePairs.push(
            `  - 原标题（${srcDesc}）→ 彻底替换为 ${desiredLineCount} 行（${alignDesc}）：${tgtDesc}${pillSuffix}`
          );
        } else {
          // Keep the redraw instruction aligned with the title layout rule even if the locked
          // target was manually edited to a different number of lines.
          const reflowText = collapseLineBreaks(tgtClean);
          headlinePairs.push(
            `  - 原标题（${srcDesc}）→ 彻底替换为 "${reflowText}"：必须在不改动、遗漏或重复任何词句的前提下，于自然语义断点处排成恰好 ${desiredLineCount} 行，${alignDesc}${pillSuffix}`
          );
        }
      } else if (tgtLines.length <= 1) {
        headlinePairs.push(
          `  - 原标题（${srcDesc}）→ 彻底替换为 "${tgtLines[0] || tgtClean}"（${alignDesc}）${pillSuffix}`
        );
      } else {
        const reflowText = collapseLineBreaks(tgtClean);
        headlinePairs.push(
          `  - 原标题（${srcDesc}）→ 彻底替换为 "${reflowText}"：保持单行，${alignDesc}${pillSuffix}`
        );
      }
    } else {
      // Collapse line breaks for non-headline items so no "/" separator is ever drawn literally
      const srcFlat = collapseLineBreaks(srcClean);
      const tgtFlat = collapseLineBreaks(tgtClean);
      if (!srcFlat || !tgtFlat || srcFlat === tgtFlat) continue;
      otherPairs.push(`  - "${srcFlat}" → "${tgtFlat}"`);
    }
  }

  // Collapse hard newlines inside keep-original terms (e.g. "Jun\n18" -> "Jun 18") to avoid parser jitter
  const keepTerms = Array.from(
    new Set(
      [
        ...(Array.isArray(keepOriginalTerms) ? keepOriginalTerms : []),
        ...extraKeepFromPairs,
      ]
        .map((t) => collapseLineBreaks(t).replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    )
  );

  const lines = [
    `请对这张图片进行专业视觉本地化重绘（目标语言：${langLabel}）：`,
    `核心要求：`,
  ];

  let idx = 1;
  if (trimmedCustom) {
    lines.push(`${idx++}. 最高优先级指令：${trimmedCustom}（若与下方规则冲突，以本条为准）。`);
  }

  if (hasProgrammaticHeadlines) {
    const eraseDesc = eraseSources
      .slice(0, 8)
      .map((source) => {
        const sourceLines = source
          .split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return sourceLines.length > 1
          ? sourceLines.map((l, i) => `第${i + 1}行"${l}"`).join('，')
          : `"${sourceLines[0] || source}"`;
      })
      .join('；');
    lines.push(
      `${idx++}. 标题区域留空（后期程序化排版，极其重要）：必须把被程序接管的原标题（原标题：${eraseDesc}）彻底擦除，并用周围背景的原始渐变、光影与纹理自然无缝填充，使该区域成为完全不含任何文字的干净背景。绝对不要在该区域渲染任何新的标题、翻译文字、占位符、横线、边框、图标或装饰，也不要保留或重画原标题；标题由程序在后期统一排版。你只需生成干净背景并本地化其余文案。`
    );
  }

  if (headlinePairs.length > 0) {
    lines.push(
      `${idx++}. 主/副标题严格替换（彻底擦除原标题全部旧字，严禁残留任何源语言字词，逐字精准渲染，禁止自行改词、漏行、重复词或错字）：\n${headlinePairs.join('\n')}`
    );
    lines.push(`${idx++}. 标题版式约束：${MULTILINE_HEADLINE_LAYOUT_RULE}`);
    if (multiImageMode) {
      lines.push(`${idx++}. ${MULTI_IMAGE_TITLE_FONT_RULE}`);
    }
  }

  if (otherPairs.length > 0) {
    const titlePriorityNote = hasProgrammaticHeadlines
      ? '被程序接管的标题区已另行要求擦空，不要把任何标题文字画回该区域'
      : '优先把渲染精度集中于主/副标题';
    lines.push(
      `${idx++}. 其余文案原位替换（清单中每一条都必须在其原本精确位置完成替换，严禁漏项、禁止画出多余斜杠或符号；${titlePriorityNote}）：\n${otherPairs.join('\n')}`
    );
  }

  if (keepTerms.length > 0) {
    lines.push(
      `${idx++}. 强制保留原文（严禁翻译、覆盖或错位）：以下内容保持原位置、原拼写、大小写、数字及样式完全不变：${keepTerms.slice(0, 16).map((t) => `"${t}"`).join('、')}。`
    );
  }

  const pillPreservationClause = hasHeadlineVisualBadge
    ? '；原标题内的彩色高亮胶囊/底色块与内嵌图标（如搜索、相机/镜头等图标）须完整保留并随译文长度自然调整宽度，绝不删除图标或丢失胶囊底色'
    : '；若标题或标签含彩色高亮胶囊及内嵌图标，须保留原胶囊样式与图标并随译文自适应宽度';

  if (hasProgrammaticHeadlines && headlinePairs.length === 0) {
    lines.push(
      `${idx++}. 字体与视觉一致性：被接管的标题区域已要求擦空，严禁恢复其中任何文字；除该区域外严格延续原图其余文字的字体风格、字重层级、文字颜色及描边/阴影效果，其他文本延续原图对齐方式；同一行及同级文案字号一致、笔画清晰饱满无畸变；短标签、按钮等控件内文字须完整容纳于原控件安全区内（必要时在控件宽内自然换行，不溢出不压迫邻项）。`
    );
  } else {
    lines.push(
      `${idx++}. 字体与视觉一致性：严格延续原图的字体风格、字重层级、文字颜色及描边/阴影效果；标题须按前述版式约束排版，其他文本延续原图对齐方式；同一行及同级文案字号一致、笔画清晰饱满无畸变，严禁随意放大缩小字号${pillPreservationClause}；缩略标签、按钮等控件内文字须完整容纳于原控件安全区内（必要时在控件宽内自然换行，不溢出不压迫邻项）。`
    );
  }
  lines.push(
    `${idx++}. 画面保真：仅替换上述指定文字，原文字擦除后的区域用周围背景的原始渐变与纹理自然无缝填充；100% 保持原图的画幅比例、构图、主体外观、图标、插画、背景装饰与整体光影色彩不变。`
  );

  if (code === 'zh-TW') {
    lines.push(
      `${idx++}. 繁体中文规范：仅使用标准繁体汉字，严禁混入简体字；字体风格与字重必须严格跟随原图（原图为现代无衬线黑体时，繁体中文也必须使用同字重的现代无衬线黑体，严禁擅自改为明体、宋体或楷体）。`
    );
  } else if (isRtl) {
    lines.push(
      `${idx++}. RTL 排版适配：${cleanName}为从右向左（RTL）书写语言，请确保所有字母连写笔画清晰准确、无多余标音点画、无断笔或粘连畸变、严禁混入源语言残字或错拼字母；文本按从右向左方向书写，标题须遵循前述版式约束（原文居中的标题仍保持居中），不得擅自改变对齐方式。`
    );
  }

  return lines.join('\n');
}

export function buildInspectImagePrompt({
  targetLanguage,
  lockedPlan = null,
  customPrompt = '',
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const isRtl = RTL_LANG_CODES.has(code);
  const trimmedCustom = String(customPrompt || '').trim();

  const corePairs = [];
  const secondaryPairs = [];
  if (lockedPlan && Array.isArray(lockedPlan.translations)) {
    for (const pair of lockedPlan.translations) {
      if (!pair?.source || !pair?.target) continue;
      const src = collapseLineBreaks(pair.source);
      const tgt = collapseLineBreaks(pair.target);
      if (!src || !tgt || src === tgt) continue;
      if (pair.role === 'headline' || pair.role === 'subtitle') {
        corePairs.push(`- "${src}" → "${tgt}"`);
      } else {
        secondaryPairs.push(`- "${src}" → "${tgt}"`);
      }
    }
  }

  const keepTerms = Array.isArray(lockedPlan?.keepOriginalTerms)
    ? lockedPlan.keepOriginalTerms
        .map((t) => collapseLineBreaks(t).replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    : [];

  const lines = [
    `你是一名客观务实的视觉本地化**轻量质检**专家。请对比「图 1（原图）」与「图 2（生成图）」，快速判断图 2 的${langLabel}本地化结果是否存在**明显影响交付的严重硬伤**。`,
  ];

  if (trimmedCustom) {
    lines.push(`\n用户额外要求参考：${trimmedCustom}`);
  }
  if (corePairs.length > 0) {
    lines.push(
      `\n【核心标题替换清单（必检重点，视觉层级最高的主/副标题）】：\n${corePairs.slice(0, 12).join('\n')}`
    );
  } else {
    lines.push(
      `\n注：本次为图像模型直接本地化出图（无预设固定译文清单），只要核心标题语义准确、符合${cleanName}自然表达，**任何合理的同义意译均为合格**，切勿因为措辞风格不同而判不通过。`
    );
  }
  if (secondaryPairs.length > 0) {
    lines.push(
      `\n【其余文案替换清单（轻量参考，允许简化表达）】：\n${secondaryPairs.slice(0, 12).join('\n')}`
    );
  }
  if (keepTerms.length > 0) {
    lines.push(
      `\n预期应保持原样不变的内容：${keepTerms.slice(0, 16).map((t) => `"${t}"`).join('、')}`
    );
  }

  lines.push(`
轻量质检标准（仅抓严重硬伤，宁可放行绝不误杀）：
1. **核心标题明显漏译**：主标题或副标题是否仍大片残留源语言未翻译，或整体语言明显搞错。
2. **严重乱码 / 毁字 / 重复渲染**：核心主/副标题是否出现明显不可读的乱码方块、整句重复画两遍、或关键单词被严重截断缺失。${
    isRtl
      ? `\n   - RTL 专项：核心主/副标题中的${cleanName}文字是否出现大面积断笔错乱或混入英文/中文残字。`
      : ''
  }
3. **关键主体或品牌损坏**：画面主体、设备边框、主插画、内嵌图标是否严重变形破损，或品牌/平台名称、关键价格/数字被错误翻译、音译或损坏。
4. **标题版式明显异常**：若原图主标题为多行或居中，生成图必须保持原文的行数与对齐方式；只有一眼可见的明显违规才判不通过——如明显压成一行、标题多行被拆乱，或原图居中的标题明显偏左/偏右、左右留白严重失衡。轻微字距、对齐误差或字体风格细微差异予以放行。

宽容放行原则（极其重要，严格控制误报率）：
- **非核心小字宽容放行**：除核心主/副标题外的辅助文案（按钮、标签、列表、卡片说明、小字等）——哪怕保留原文、简化翻译、或小字略糊，只要没有大面积毁图级乱码，**一律判为通过（passed: true）**。
- **不苛求极细微的笔画/声调争议**：若整体文字清晰可辨、语义正确，对于极微小的个别声调符号或字体微调（或因图片压缩看不太清的细节），**一律判为通过（passed: true）**，严禁吹毛求疵。
- **只有存在一眼就能看出的明显硬伤时**，才判为不通过（passed: false）。

请严格返回一个合法 JSON 对象（不要输出 Markdown 代码块或任何额外解释）：
{
  "passed": true,
  "summary": "简短中文总结（≤40字；通过时简述整体合格，不通过时点出最核心硬伤）",
  "issues": ["若不通过，列出 1~2 条明确具体的硬伤；通过则返回空数组 []"]
}`);
  return lines.join('\n');
}

export const DEFAULT_ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

export const PROVIDER_INFO = {
  id: 'doubao',
  name: '豆包 · 火山方舟',
  shortName: '火山方舟',
  engineHint: 'Seedream 图像重绘',
  defaultBaseUrl: DEFAULT_ARK_BASE_URL,
  keyPlaceholder: '输入火山方舟 ARK API Key',
  keyManagementUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
  activationUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement',
};
