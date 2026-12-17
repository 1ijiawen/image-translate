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

const APP_SCREENSHOT_TITLE_LAYOUT_RULE =
  '应用截图顶部两行标题版式（最高视觉优先级）：凡顶部营销标题在原图或译文中为两行（包括主/副标题分别给出但共同构成顶部两行标题的情况），最终必须严格按 2 行展示：必须且只能有 2 行，不得合并为 1 行，也不得拆成 3 行及以上；两行文案都必须各自在标题区域内水平居中显示，做到沿标题中轴线居中、两行视觉长度均衡、左右留白对称，严禁左对齐、右对齐或偏斜；即使给定译文只有一行，也必须在自然语义断点处排成 2 行，且不得改动、遗漏或重复任何词句。';

const MULTI_IMAGE_TITLE_FONT_RULE =
  '多图模式字体一致性（高优先级）：本任务为多图批量生成，同批所有应用截图的顶部两行标题必须使用同一套字体规范——字体家族、字重、字号层级、字距与字形风格完全一致，整套图应呈现统一的标题设计系统；严禁逐张更换字体，禁止不同图片之间出现明显字重或字号层级不一致。';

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

  const lines = [`请将这张图片本地化为${langLabel}：`];

  if (hasCustomPrompt) {
    lines.push(
      `最高优先级指令：${trimmedCustom}（若与下方常规规则冲突，以本条为准）。`
    );
  }

  lines.push(
    ``,
    `一、若画面为应用商店截图（上方有主标题 + 下方有设备屏幕展示），按以下优先级执行：`,
    `1. 【第一优先】顶部两行主标题的 UI 与排版：`,
    `   - 仅替换上方 2 行营销大标题文字，严格延续原标题的字体风格、粗细字重与纯正字色；`,
    `   - ${APP_SCREENSHOT_TITLE_LAYOUT_RULE}`,
    `   - 两行文字字号与视觉份量须保持协调统一，笔画清晰饱满不畸变；译文偏长时合理调整换行位置或微调字号（不低于原大小 85%），确保完整容纳于顶部留白区、不遮挡下方设备边框。`,
    ...(multiImageMode ? [`   - ${MULTI_IMAGE_TITLE_FONT_RULE}`] : []),
    `2. 【第二优先】翻译文案准确性与专有名词保留：`,
    `   - 顶部主标题必须准确传达原意，使用地道、简练、有感染力的${cleanName}母语营销表达，逐词完整渲染，严禁漏译、残留英文、错拼或重复词；`,
    `   - 严格保留原文不翻译：所有第三方平台名称（如 Spotify、Apple Music、YouTube、YouTube Music、SoundCloud、Google、Instagram、TikTok 等）、艺人/歌手/主题专名（如全大写艺名与专有名称）、歌曲/专辑/演出作品名、网址 URL、纯数字、百分比与统计数值，${hasCustomPrompt ? '除非上方最高优先级指令另有要求，否则' : ''}必须 100% 保持原拼写与大小写不变，绝对禁止翻译或音译成${cleanName}。`,
    `3. 【第三优先】设备屏幕内部与画面保真：`,
    `   - 屏幕内部仅需将悬浮提示气泡、页面导航标题、主功能按钮、栏目小标题、倒计时单位与通用状态提示轻量本地化为简短地道的${cleanName}；若按钮或短语中包含平台名（如 Pre-save on Spotify、Listen on Spotify），仅翻译动作词并保留平台英文原名；`,
    `   - 屏幕内极小次要标签保持简洁不溢出即可，未要求改动的元素保持整洁；`,
    `   - 100% 保持设备外观、边框、图标（如播放、波形、箭头、平台徽标）、背景渐变光效与悬浮装饰卡片不变，擦除旧字处用原背景无缝填充。`,
    ``,
    `二、若画面不是应用截图（普通海报、Banner、产品图等基础兜底规则）：`,
    `- 将画面中的营销与通用文字精准自然地翻译为${cleanName}，保留品牌名、平台名、专有名词、URL 与数字原文不变；`,
    `- 延续原图字体风格、颜色与对齐方式，保持主体画面、图标与背景光影构图不变，文字清晰不溢出。`
  );

  if (code === 'zh-TW') {
    lines.push(``, `补充规范（繁体中文）：统一采用标准繁体中文传统字形与港台自然用词。`);
  } else if (isRtl) {
    lines.push(
      ``,
      `补充规范（RTL 排版）：${cleanName}为从右向左（RTL）书写语言，请确保字母连写清晰准确、无多余标音点画、无断笔或粘连畸变；文本按从右向左方向书写，顶部两行标题仍须按上述规则两行分别水平居中，不得改为右对齐。`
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
 * Layout-agnostic prompt for Doubao VLM to extract ALL visible text items from ANY image
 * (App Store screenshots of any layout, posters, banners, horizontal/vertical, tilted mockups),
 * tagging semantic role & keepOriginal protection.
 */
export function buildExtractTextsPrompt() {
  return `你是一名专业的视觉本地化文案提取专家。请识别这张图片中的核心可见文字（无论版式是竖版、横版、设备框、海报还是多卡片），并判断每条文字的层级角色和是否应该翻译。

请严格返回一个合法 JSON 对象（不要输出任何 Markdown 代码块或多余说明），格式如下：
{
  "appContext": "用 1 句简短中文概括画面类型（若为 App Store 应用截图请以「App Store 应用截图，……」开头）、产品品类与核心卖点",
  "textItems": [
    {
      "id": "t_1",
      "role": "headline | subtitle | callout | ui | other",
      "text": "完整原文（仅主/副标题用 \\n 保留原视觉换行，其余 UI 文案保持单行）",
      "lines": 2,
      "keepOriginal": false,
      "reason": "简短说明角色、高亮胶囊/图标样式或保留/翻译提示"
    }
  ]
}

提取与分类规则：
1. **App Store 应用截图主次分级提取（极其重要）**：
   - 若画面是 **App Store / 应用商店截图**（通常为顶部 1~2 行营销主副标题 + 下方/中间的手机或平板设备屏幕展示）：
     - **重点必提**：设备外部/顶部的核心营销主标题与副标题（通常为画面最上方前两行大字，标为 role="headline" / "subtitle"）以及外部醒目的悬浮角标（role="callout"）。
     - **顶部两行标题必须成组保留**：若应用截图顶部营销标题在原图中占两行，必须将这两行合并为同一个 role="headline" 条目，text 用且仅用 1 个 \\n 分成 2 行，lines 必须为 2；严禁拆成两个独立条目或合并成一行。并在 reason 中明确注明「顶部两行标题；输出必须恰好两行且两行分别水平居中」。
     - **手机屏幕内部实行轻量提取**：仅挑选手机屏幕内**字号较大、独立清晰、最核心的少量关键 UI 元素**（例如屏幕内的主页面大标题、主要 CTA 按钮，一般不超过 2~4 条，标为 role="ui"）；**直接跳过不提取**手机屏幕内字号较小、密集排布的次要正文、列表细节、卡片长句、模拟动态/聊天/新闻内容、微缩图标小标签、底部导航细小文字、状态栏以及带透视倾斜或轻微模糊的小字，避免生图时在小控件内强行重绘引发糊字或质检误报。
   - 若画面为非 App Store 截图的常规营销海报/Banner/多卡片图，则按视觉从上到下、从重要到次要的顺序完整提取各区块可见文字。
2. **主/副标题与行内高亮胶囊处理**：
   - 同一块主营销标题（包括同一行内由「彩色圆角高亮胶囊/底色块 + 普通文字」组合而成的标题，如「[搜索图标 浏览快速，] 当属 / Google Chrome」或「使用 [镜头图标 智能镜头] / 搜索眼前所见」）请合并为一个 role="headline" 项，并用 \\n 保留原视觉分行。
   - **若主/副标题中含有彩色高亮胶囊/底色块及其内嵌图标**，务必在 reason 中明确注明「哪一行的哪段词位于彩色高亮胶囊内、是否含内嵌图标」（例如：「主标题；第1行「智能镜头」位于蓝色高亮胶囊内且左侧含镜头图标，翻译时保持该核心概念在第1行」）。
   - 副标题标为 role="subtitle"；悬浮角标/引导气泡标为 role="callout"；应用界面内的标题/按钮/图标标签/资讯卡片/日期标为 role="ui"。
3. **图标与字段严格拆分、UI 文案不硬换行（极其重要）**：
   - 不要把按钮、胶囊或标签前后的独立 UI 图标（如 "+" 加号、放大镜、相机/镜头、日历、人数、搜索图标）拼进文字，也不要擅自改写成 "|" 分隔符（例如按钮 "+ Add Memory" 只提取纯文字 "Add Memory"）。
   - 被图标或明显空白隔开的独立信息字段（例如日期 "Jun 18 – Jun 24, 2026" 与人数 "3 Travellers"）必须拆分成**两条独立的 textItems**，严禁合并成一条。
   - 仅 role="headline" 与 role="subtitle" 保留 \\n 视觉分行；**所有 role="ui" / "callout" / "other" 文案（包括图标下方窄列折行标签、新闻卡片标题、日历圆圈徽章等）一律拼接为单行纯文本，不要插入 \\n 硬换行**。
4. 以下内容务必标记 keepOriginal=true：状态栏时间（如 9:41）、纯数字/价格/版本号、网址 URL（如 https://... 或 lens.google.com）、品牌与第三方平台名（如 Google、Spotify、Apple Music、YouTube、Gmail、SoundCloud）、虚构人名/歌手名/歌曲名/专辑名等专有名词。
5. 带有月份缩写或英文日期的文案（如 "Jun 18 – Jun 24, 2026"、"Jun 18"、"JAN 22"）标记 keepOriginal=false，便于按目标语言本地化；对于混合了通用动作与品牌名的短语（如 "Pre-save on Spotify"、"Google 智能镜头"），标记 keepOriginal=false，并在 reason 中注明需保留的品牌名。
6. **JSON 转义规范（极其重要）**：所有字符串值（appContext / text / reason）内部若需引用词语，优先使用「」替代英文双引号；若原文确实含英文双引号（"）或换行，必须严格转义为 \\" 与 \\n，严禁输出未转义的英文双引号。`;
}

/**
 * Layout-agnostic prompt for Doubao LLM to translate all extracted text items across
 * one or multiple screenshots into target languages, keeping same-role headlines balanced
 * in visual length and line count across the entire batch!
 */
export function buildTranslateTextsPrompt({
  items,
  targetLanguages,
  customPrompt,
  appContext = '',
  multiImageMode = false,
}) {
  const trimmedCustom = String(customPrompt || '').trim();
  const trimmedContext = String(appContext || '').trim();

  const langSpecs = (Array.isArray(targetLanguages) ? targetLanguages : []).map((lang) => {
    const meta = formatLanguageMeta(lang);
    return `- "${meta.code}": ${meta.langLabel}`;
  });

  const itemSpecs = (Array.isArray(items) ? items : []).map((it) => ({
    id: it.id,
    role: it.role || 'ui',
    text: it.text,
    lines: it.lines || 1,
    hint: it.hint || '',
  }));

  const extraRules = [];
  if (trimmedCustom) {
    extraRules.push(`- 最高优先级用户要求：${trimmedCustom}`);
  }

  const multiImageModeNotice = multiImageMode
    ? `\n当前为多图批量模式：同批包含多张应用截图，以下套图一致性规则必须全部强制遵守。\n`
    : '';

  return `你是一名顶级应用商店与营销物料本地化创意总监（擅长母语营销意译，绝不写生硬的翻译腔）。请结合产品场景，将下方待翻译文案精准意译为指定的目标语言。
${trimmedContext ? `\n产品与画面场景参考：${trimmedContext}\n` : ''}
目标语言列表：
${langSpecs.join('\n')}

待翻译文案（JSON）：
${JSON.stringify(itemSpecs, null, 2)}

核心翻译与套图一致性规范：${multiImageModeNotice}
- role="headline" / "subtitle"（营销主/副标题，如 App Store 截图顶部前两行核心文案）：
  1. **最高翻译权重**：对于 App Store 应用截图，顶部前两行的 headline / subtitle 是整张图的核心视觉焦点，务必投入最高打磨精度；**严禁词对词生硬直译**，必须像母语产品增长团队写的宣传主图一样自然顺口、有传播力，且必须完整覆盖原行语义（严禁漏译原行中的任何修饰词或连接词导致生图时残留原文）。
  2. **行内高亮胶囊与分行锚定（极其重要）**：如果 hint 中注明某一行包含「彩色高亮胶囊/底色块」包裹的核心词（例如第1行包含「浏览快速」或「智能镜头」），翻译时务必**保持该核心概念仍在同一行**，切勿将上下两行语序对调导致高亮胶囊错位或丢失（例如「使用 智能镜头\\n搜索眼前所见」优先译为英文 "Use Google Lens\\nSearch what you see"、日语 "Google レンズで\\n目の前を検索"、韩语 "Google 렌즈로\\n눈앞을 바로 검색"、西语 "Usa Google Lens\\nBusca lo que ves"、德语 "Mit Google Lens\\nsuchen, was du siehst"、阿语 "استخدم Google Lens\\nللبحث عما تراه"）。同时去掉胶囊短语末尾多余的中文逗号或顿号（不要译成 "Fast Browsing," 这种孤立逗号结尾）。
  3. **App Store 截图顶部两行标题的版式约束（极其重要）**：
     - **严格两行展示**：若顶部营销标题属于应用截图且原图为两行（包括合并为一个双行 headline，或分别给出 headline / subtitle 两项共同构成顶部两行标题），译文必须严格输出为恰好 2 行，两行之间用且仅用 1 个 \\n 分隔；严禁合并成 1 行，也不得拆成 3 行及以上（原图明确只有 1 行标题时则保持 1 行）。
     - **两行均须居中**：两行译文用于顶部标题区域各自水平居中展示，必须保证两行语义完整、视觉长度均衡、沿标题中轴左右对称，避免上长下短、头重脚轻或偏向一侧。
  4. **多图模式字体与套图一致性（极其重要）**：多图模式下，同一目标语言下整套截图顶部两行标题必须保持相同的两行结构，各张图标题的总字数、每行视觉长度尽量对称一致；同一批标题应让人一眼看出使用同一套字体家族、字重与字号层级，为后续生图阶段整套图保持统一字体创造条件，从源头避免某张图字体或字号明显跳变。
  5. 用 \\n 在自然语义断点处给出美观断行（禁止把一个词硬拆成两行）；除上述顶部两行标题外，其余单行文案不得插入换行。
- role="callout" / "ui"（气泡提示、手机屏幕内按钮、图标下方短标签、界面标签、资讯卡片、日期）：
  1. **轻量极简优先**：对于 App Store 截图手机屏幕内的 ui 文案，务必做到轻量、简短、好排版（优先用 1~3 个高频短词，字数不超过原文视觉宽度），避免长译文在窄小 UI 空间内溢出或糊字。
  2. **严禁对 ui / callout / other 插入 \\n 换行符**，全部输出单行文本。
  3. **窄空间极致简练（极其重要）**：图标下方短标签、底部导航栏和胶囊按钮空间极窄，务必选用目标语言原生应用中最简短地道的常用词（字数尽量贴近原文视觉宽度），严禁译成冗长短语撑爆列宽或导致小字糊成一团（例如德语「最近打开的标签页」优先用 "Letzte Tabs" 而非 "Zuletzt geöffnete Tabs"；阿拉伯语「书签」优先用 "المفضلة" 或 "الإشارات" 而非 "الإشارات المرجعية"、「最近打开的标签页」用 "أحدث التبويبات" 而非 "علامات التبويب المفتوحة مؤخرا"）。
  4. **实体与百科名称准确简短**：动植物、商品、地点等视觉识别结果标签应采用目标语言最常见、简短的通用名（例如日语「红姜」用 "レッドジンジャー"、「山姜」用 "ゲットウ"，避免生僻超长片假名）；官方栏目专名（如 Google 官方博客「关键词」）简短处理或保留 "Keyword"，避免冗长直译。
  5. 日期与月份（如 "Jun 18"、"Jun 18 – Jun 24, 2026"）按目标语言习惯本地化（如简体中文 "6月18日"、阿拉伯语 "18 يونيو" / "18 – 24 يونيو 2026"）。
  6. 句子中的知名品牌名（如 Google、Chrome、Lens、Spotify、Apple Music、YouTube、Gmail）按目标市场官方习惯保留或规范音译（如 Google Chrome 保持英文原样）；不要在纯文字首尾额外添加 "+"、"|" 等装饰符号。
- 繁体中文 (zh-TW) 请使用台湾/香港地区自然用词与标准繁体字形。
- 阿拉伯语 (ar) / 希伯来语 (he) / 乌尔都语 (ur) 专项规范：
  1. **严禁添加可选标音符号（تشكيل / tashkeel）**：阿拉伯语一律输出干净的无音符现代标准拼写，禁止使用 shadda (ّ)、tanwin (ً ٌ ٍ) 及短元音符号（例如写 "تصفح"、"عما"、"مؤخرا"、"نسهل" 而非 "تصفّح"、"عمّا"、"مؤخرًا"、"نسهّل"），防止生图模型在小字渲染时产生笔画粘连畸变。
  2. 严格遵守标准正字法（例如阿拉伯语介词拼写为 "إلى" 而非 "إلي"，"ذكرى" 末尾使用 ألف مقصورة "ى" 而非 "ي"，地名采用当地常见标准音译）。
  3. 阿拉伯语中数字与名词组合按自然语序写作「数字在前、名词在后」（如 "3 Travellers" → "3 مسافرين"）；若原短语含方向箭头（如 "View All →"），镜像为 "←"（如 "عرض الكل ←"）。
  4. 严禁在译文首尾附加 "+"、"|" 等中性双向符号，防止生图模型在 RTL 双向排版时重复渲染符号。
${extraRules.join('\n')}

请严格返回一个合法 JSON 对象（不要输出 Markdown 代码块或任何解释；所有译文字符串内严禁出现未转义英文双引号 " 或原始换行，内部引号须转义为 \\" 或改用弯引号/书名号，主/副标题换行须写为 \\n），结构如下：
{
  "translations": {
    "<语言code>": {
      "<item.id>": "译文（仅主/副标题用 \\n 分行，其余 UI 项保持单行）"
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
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const isRtl = RTL_LANG_CODES.has(code);
  const extraKeepFromPairs = [];
  const trimmedCustom = String(customPrompt || '').trim().replace(/[。.]$/, '');

  const headlinePairs = [];
  const otherPairs = [];
  let hasHeadlineVisualBadge = false;

  for (const pair of Array.isArray(translations) ? translations : []) {
    if (!pair || !pair.source || !pair.target) continue;
    const rawSrc = String(pair.source).replace(/\r\n/g, '\n').trim();
    const rawTgt = String(pair.target).replace(/\r\n/g, '\n').trim();
    if (!rawSrc || !rawTgt) continue;
    const { src: srcClean, tgt: tgtClean } = sanitizeLockedPair(
      rawSrc,
      rawTgt,
      isRtl,
      extraKeepFromPairs
    );
    if (!srcClean || !tgtClean || srcClean === tgtClean) continue;

    const isHeadlineRole = pair.role === 'headline' || pair.role === 'subtitle';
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

      const requiresTwoLineLayout = srcLines.length === 2 || tgtLines.length > 1;
      if (requiresTwoLineLayout && tgtLines.length !== 2) {
        // Keep the redraw instruction aligned with the title layout rule even if
        // the locked target was manually edited to one line or three-or-more lines.
        const reflowText =
          tgtLines.length > 2 ? collapseLineBreaks(tgtClean) : tgtLines[0] || tgtClean;
        headlinePairs.push(
          `  - 原标题（${srcDesc}）→ 彻底替换为 "${reflowText}"：必须在不改动、遗漏或重复任何词句的前提下，于自然语义断点处排成恰好 2 行，两行分别水平居中显示${pillSuffix}`
        );
      } else if (tgtLines.length === 2) {
        const tgtDesc = tgtLines.map((l, i) => `第${i + 1}行 "${l}"`).join('，');
        headlinePairs.push(
          `  - 原标题（${srcDesc}）→ 彻底替换为 2 行（两行分别水平居中）：${tgtDesc}${pillSuffix}`
        );
      } else {
        headlinePairs.push(
          `  - 原标题（${srcDesc}）→ 彻底替换为 "${tgtLines[0] || tgtClean}"${pillSuffix}`
        );
      }
    } else {
      // Collapse line breaks for UI/callout/other items so no "/" separator is ever drawn literally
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

  if (headlinePairs.length > 0) {
    lines.push(
      `${idx++}. 主/副营销标题严格替换（彻底擦除原主标题全部旧字，严禁残留任何源语言字词，逐字精准渲染，禁止自行改词、漏行、重复词或错字）：\n${headlinePairs.join('\n')}`
    );
    lines.push(`${idx++}. 顶部两行标题版式约束：${APP_SCREENSHOT_TITLE_LAYOUT_RULE}`);
    if (multiImageMode) {
      lines.push(`${idx++}. ${MULTI_IMAGE_TITLE_FONT_RULE}`);
    }
  }

  if (otherPairs.length > 0) {
    lines.push(
      `${idx++}. 界面与辅助文字轻量原位替换（每条原文仅在其原本精确位置简洁替换，禁止画出多余斜杠或符号；若为 App Store 应用截图，手机屏幕内未列出的极小文字或次要细节保持画面干净或维持原貌即可，优先把渲染精度集中于上方主/副标题）：\n${otherPairs.join('\n')}`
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

  lines.push(
    `${idx++}. 字体与视觉一致性：严格延续原图字体风格、饱满厚重的字重层级、文字颜色及描边/阴影效果；除顶部两行标题须按前述规则分别水平居中外的其他文本延续原图对齐方式；同一行及同级标题必须字号完全一致、笔画清晰饱满无畸变，严禁随意放大缩小字号${pillPreservationClause}；图标下方短标签、按钮与悬浮气泡内文字须完整居中容纳于原控件安全区内（必要时在控件宽内自然换行，不溢出不压迫邻项）。`,
    `${idx++}. 画面保真：仅替换上述指定文字，原文字擦除后的区域用周围背景的原始渐变与纹理自然无缝填充；100% 保持原图的画幅比例、构图边缘、设备外观、UI 组件边框、状态栏、按钮与标题内嵌图标、插画与整体光影色彩不变。`
  );

  if (code === 'zh-TW') {
    lines.push(`${idx++}. 字形规范：统一采用标准繁体中文传统字形。`);
  } else if (isRtl) {
    lines.push(
      `${idx++}. RTL 排版适配：${cleanName}为从右向左（RTL）书写语言，请确保所有字母连写笔画清晰准确、无多余标音点画、无断笔或粘连畸变、严禁混入源语言残字或错拼字母；文本按从右向左方向书写，顶部两行标题仍须按前述规则各自水平居中，不得改为右对齐。`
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
    `你是一名客观务实的视觉本地化**轻量质检**专家。请对比「图 1（原图）」与「图 2（生成图）」，快速判断图 2 的${langLabel}本地化结果是否存在**明显影响上架或交付的严重硬伤**。`,
  ];

  if (trimmedCustom) {
    lines.push(`\n用户额外要求参考：${trimmedCustom}`);
  }
  if (corePairs.length > 0) {
    lines.push(
      `\n【核心主/副标题替换清单（必检重点，通常为画面顶部前两行文案）】：\n${corePairs.slice(0, 12).join('\n')}`
    );
  } else {
    lines.push(
      `\n注：本次为图像模型直接本地化出图（无预设固定译文清单），只要核心营销标题语义准确、符合${cleanName}自然表达，**任何合理的同义意译均为合格**，切勿因为措辞风格不同而判不通过。`
    );
  }
  if (secondaryPairs.length > 0) {
    lines.push(
      `\n【界面与辅助文案替换清单（轻量参考，允许简化或保留原貌）】：\n${secondaryPairs.slice(0, 12).join('\n')}`
    );
  }
  if (keepTerms.length > 0) {
    lines.push(
      `\n预期应保持原样不变的内容：${keepTerms.slice(0, 16).map((t) => `"${t}"`).join('、')}`
    );
  }

  lines.push(`
轻量质检标准（仅抓严重硬伤，宁可放行绝不误杀）：
1. **核心大标题明显漏译**：主标题或副标题（尤其是 App Store 截图顶部前两行）是否仍大片残留源语言未翻译，或整体语言明显搞错。
2. **严重乱码 / 毁字 / 重复渲染**：核心主/副标题是否出现明显不可读的乱码方块、整句重复画两遍、或关键单词被严重截断缺失。${
    isRtl
      ? `\n   - RTL 专项：核心主/副标题中的${cleanName}文字是否出现大面积断笔错乱或混入英文/中文残字。`
      : ''
  }
3. **关键主体或品牌损坏**：设备边框、主插画、内嵌图标是否严重变形破损，或第三方平台/品牌名称（如 Spotify、Apple Music、YouTube、SoundCloud、Google）、关键价格/数字被错误翻译、音译或损坏。
4. **顶部两行标题版式明显异常**：若原图为应用截图且顶部营销标题为两行，生成图必须仍为两行并两行分别水平居中；只有一眼可见的明显违规才判不通过——如明显压成一行、拆成三行及以上，或两行明显偏左/偏右、左右留白严重失衡未沿中轴居中。轻微字距或居中误差、字体风格细微差异予以放行。

宽容放行原则（极其重要，严格控制误报率）：
- **App Store 截图手机屏幕内部完全放行**：手机屏幕内部的界面文案、列表、按钮、卡片、状态栏（如 9:41）、小标签属于辅助展示区——哪怕保留原文、简化翻译、或小字略糊，只要没有大面积毁图级乱码，**一律判为通过（passed: true）**。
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
