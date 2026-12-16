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

/**
 * Fallback prompt builder for direct image-to-image visual localization
 * (used when no VLM-extracted locked text pairs are present).
 */
export function buildTranslationPrompt({
  targetLanguage,
  customPrompt,
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const trimmedCustom = String(customPrompt || '').trim().replace(/[。.]$/, '');
  const hasCustomPrompt = Boolean(trimmedCustom);

  const lines = [
    `请对这张图片进行专业视觉本地化翻译：将图片中的可见文字（包括营销主副标题、UI 界面按钮及说明文案）精准翻译并替换为${langLabel}。`,
    `核心要求：`,
  ];

  let idx = 1;
  if (hasCustomPrompt) {
    lines.push(
      `${idx++}. 最高优先级指令：${trimmedCustom}（若与下方常规规则冲突，以本条为准）。`
    );
  }

  const isRtl = RTL_LANG_CODES.has(code);
  const alignmentClause = isRtl ? '' : '、对齐方式';

  lines.push(
    `${idx++}. 画面保真：仅替换文字内容，原文字擦除后的区域用周围背景的纹理与渐变自然无缝填充；完整保留原图的画幅比例与构图边缘，严格保持设备外观、UI 组件边框、图标、状态栏、插画与主体元素、背景色彩及光影构图不变。`,
    `${idx++}. 排版与字号一致：文字在原位置自然重绘，严格延续原字体风格、笔画粗细${alignmentClause}、文字颜色及描边/阴影效果；同层级标题与同组按钮必须保持统一字号和字重，严禁出现同一行或同级标题字号忽大忽小；译文较长时优先合理换行，仅在必要时微调字号（不低于原视觉大小的 85%），确保清晰可读并完整容纳于安全区域内。`,
    `${idx++}. 本地化与数据：译文需地道简练、符合${cleanName}母语区自然表达习惯（如含应用界面，按钮与标签文案需符合原生应用用语）；准确保留数字、百分比、价格数值、版本号及${hasCustomPrompt ? '未在上方指定修改的品牌 Logo 与型号标识' : '未要求翻译的品牌 Logo 与型号标识'}不变。`
  );

  if (code === 'zh-TW') {
    lines.push(
      `${idx++}. 字形规范：统一采用标准繁体中文用词与传统字形。`
    );
  } else if (isRtl) {
    lines.push(
      `${idx++}. RTL 排版适配：${cleanName}为从右向左（RTL）书写语言，请确保所有连写笔画清晰准确、无断笔、无粘连畸变、无英文字母残留，文本框内文字自右向左自然对齐排版。`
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
  return `你是一名专业的视觉本地化文案提取专家。请全面识别这张图片中的所有可见文字（无论版式是竖版、横版、设备框、海报还是多卡片），并判断每条文字的层级角色和是否应该翻译。

请严格返回一个合法 JSON 对象（不要输出任何 Markdown 代码块或多余说明），格式如下：
{
  "appContext": "用 1 句简短中文概括画面所属产品品类与核心卖点（例如：面向音乐人的新歌推广工具，帮助在新歌发行前收集 Spotify/Apple Music 提前预约）",
  "textItems": [
    {
      "id": "t_1",
      "role": "headline | subtitle | callout | ui | other",
      "text": "完整原文（多行标题可用 \\n 保留原视觉换行）",
      "lines": 2,
      "keepOriginal": false,
      "reason": "简短说明角色或保留/翻译提示"
    }
  ]
}

提取与分类规则：
1. 按视觉从上到下、从重要到次要的顺序提取全部可见文字，不要遗漏营销大标题、副标题、悬浮气泡提示、按钮文案、倒计时单位、日期等。
2. 同一段紧凑排布的多行主标题（字号、字重、颜色相同）请合并为一个 role="headline" 项，并用 \\n 保留原换行；副标题标为 role="subtitle"；悬浮角标/引导气泡标为 role="callout"；应用界面内的标题/按钮/标签/日期/倒计时单位标为 role="ui"。
3. **图标与字段严格拆分（极其重要）**：
   - 不要把按钮或标签前后的独立 UI 图标（如 "+" 加号图标、日历图标、人数图标、搜索图标）拼进文字或擅自改写成 "|" 分隔符（例如按钮 "+ Add Memory" 只提取纯文字 "Add Memory"）。
   - 被图标或明显空白隔开的独立信息字段（例如日期 "Jun 18 – Jun 24, 2026" 与人数 "3 Travellers"）必须拆分成**两条独立的 textItems**，严禁合并成一条。
   - 非主标题的短小徽章文字（如日历圆圈内的 "Jun 18"）用空格连接即可，不要强行插入 \\n 硬换行。
4. 以下内容务必标记 keepOriginal=true：状态栏时间（如 9:41）、纯数字/价格/版本号、网址 URL（如 https://...）、品牌与第三方平台名（如 Spotify、Apple Music、YouTube、SoundCloud）、虚构人名/歌手名/歌曲名/专辑名等专有名词（如 LUNA WAVES、MIDNIGHT TIDES）。
5. 带有月份缩写或英文日期的文案（如 "Jun 18 – Jun 24, 2026"、"Jun 18"、"JAN 22"）标记 keepOriginal=false，便于按目标语言本地化；对于混合了通用动作与品牌名的短语（如 "Pre-save on Spotify"），标记 keepOriginal=false，并在 reason 中注明「保留品牌名 Spotify」。`;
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

  return `你是一名顶级应用商店与营销物料本地化创意总监（擅长母语营销意译，绝不写生硬的翻译腔）。请结合产品场景，将下方待翻译文案精准意译为指定的目标语言。
${trimmedContext ? `\n产品与画面场景参考：${trimmedContext}\n` : ''}
目标语言列表：
${langSpecs.join('\n')}

待翻译文案（JSON）：
${JSON.stringify(itemSpecs, null, 2)}

核心翻译与套图一致性规范：
- role="headline" / "subtitle"（营销主/副标题）：
  1. **严禁词对词生硬直译**（例如不要把 "Get Pre-Saves Before Release Day" 生硬拼成"抢占预保存"这类非母语病句），必须像母语产品增长团队写的宣传主图一样自然顺口、有传播力（如"新歌上线前\\n提前锁定预约"）。
  2. **同批套图长度拉齐（极其重要）**：如果待翻译列表里有多张图的 headline，在同一目标语言下，务必让各张图主标题的**总字数和行数尽量一致**（例如中/日/韩均控制在 2 行、每行 4~7 字，视觉长度对称），这样后续生图模型渲染出的整套截图字号才会高度统一！
  3. 用 \\n 在自然语义断点处给出美观断行（禁止把一个词硬拆成两行）。
- role="callout" / "ui"（气泡提示、按钮、界面标签、日期、时间单位）：
  1. 使用目标语言原生应用的地道短语（如"即将上线""已找到歌曲""一键创建""天/时/分/秒"），严格控制字数，避免撑爆按钮或气泡容器。
  2. 日期与月份（如 "Jun 18"、"Jun 18 – Jun 24, 2026"）按目标语言习惯本地化（如简体中文 "6月18日"、阿拉伯语 "18 يونيو" / "18 – 24 يونيو 2026"）。
  3. 句子中的知名品牌名（如 Spotify、Apple Music、YouTube、SoundCloud）保持英文原样；不要在纯文字首尾额外添加 "+"、"|" 等装饰符号。
- 繁体中文 (zh-TW) 请使用台湾/香港地区自然用词与标准繁体字形。
- 阿拉伯语 (ar) / 希伯来语 (he) / 乌尔都语 (ur) 专项规范：
  1. 严格遵守标准正字法（例如阿拉伯语介词拼写为 "إلى" 而非 "إلي"，"ذكرى" 末尾使用 ألف مقصورة "ى" 而非 "ي"，地名采用当地常见标准音译如 "Santorini"→"سانتوريني"、"Oia"→"أويا"）。
  2. 阿拉伯语中数字与名词组合按自然语序写作「数字在前、名词在后」（如 "3 Travellers" → "3 مسافرين"）；若原短语含方向箭头（如 "View All →"），镜像为 "←"（如 "عرض الكل ←"）。
  3. 严禁在译文首尾附加 "+"、"|" 等中性双向符号，防止生图模型在 RTL 双向排版时重复渲染符号。
${extraRules.join('\n')}

请严格返回一个合法 JSON 对象（不要输出 Markdown 代码块或任何解释），结构如下：
{
  "translations": {
    "<语言code>": {
      "<item.id>": "译文（多行标题用 \\n 分行）"
    }
  }
}`;
}

/**
 * Sanitize a (source, target) translation pair before embedding into the Seedream prompt:
 * 1. Strip matching leading/trailing neutral decorative symbols (e.g. "+ Add Memory" -> "+ إضافة ذكرى")
 *    so RTL Bidi rendering never duplicates the symbol on both ends while the original icon stays intact.
 * 2. If a composite string joined by "|" keeps one side completely unchanged (e.g. English date + translated count),
 *    split out the unchanged segment into keepTerms and only replace the changed segment.
 */
function sanitizeLockedPair(srcClean, tgtClean, isRtl, extraKeepTerms) {
  let src = srcClean;
  let tgt = tgtClean;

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
}) {
  const { code, cleanName, langLabel } = formatLanguageMeta(targetLanguage);
  const isRtl = RTL_LANG_CODES.has(code);
  const extraKeepFromPairs = [];
  const trimmedCustom = String(customPrompt || '').trim().replace(/[。.]$/, '');

  const headlinePairs = [];
  const otherPairs = [];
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
    const formattedSrc = srcClean.replace(/\n+/g, ' / ');
    const formattedTgt = tgtClean.replace(/\n+/g, ' / ');
    const line =
      tgtClean.includes('\n')
        ? `  - "${formattedSrc}" → "${formattedTgt}"（请按 "/" 处分成 ${tgtClean.split('\n').filter(Boolean).length} 行排版）`
        : `  - "${formattedSrc}" → "${formattedTgt}"`;
    if (pair.role === 'headline' || pair.role === 'subtitle') {
      headlinePairs.push(line);
    } else {
      otherPairs.push(line);
    }
  }

  // Collapse hard newlines inside keep-original terms (e.g. "Jun\n18" -> "Jun 18") to avoid parser jitter
  const keepTerms = Array.from(
    new Set(
      [
        ...(Array.isArray(keepOriginalTerms) ? keepOriginalTerms : []),
        ...extraKeepFromPairs,
      ]
        .map((t) => String(t || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim())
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
      `${idx++}. 主/副营销标题严格替换（逐字精准渲染，禁止自行改词、漏字或错字）：\n${headlinePairs.join('\n')}`
    );
  }

  if (otherPairs.length > 0) {
    lines.push(
      `${idx++}. 界面与说明文字严格替换（逐字精准渲染，禁止自行改词、漏字或错字）：\n${otherPairs.join('\n')}`
    );
  }

  if (keepTerms.length > 0) {
    lines.push(
      `${idx++}. 强制保留原文（严禁翻译或修改）：以下内容保持原图拼写、大小写、数字及样式完全不变：${keepTerms.slice(0, 16).map((t) => `"${t}"`).join('、')}。`
    );
  }

  const alignmentClause = isRtl ? '' : '、对齐方式';
  lines.push(
    `${idx++}. 字体与视觉一致性：严格延续原图字体风格、饱满厚重的字重层级、文字颜色${alignmentClause}及描边/阴影效果；同一行及同级标题必须字号完全一致、笔画清晰饱满无畸变，优先按上方标注的分行断句，不要随意缩小或放大字号；按钮与悬浮气泡内文字须完整居中容纳于原控件安全区内。`,
    `${idx++}. 画面保真：仅替换上述指定文字，原文字擦除后的区域用周围背景的原始渐变与纹理自然无缝填充；100% 保持原图的画幅比例、构图边缘、设备外观、UI 边框、人数与状态栏图标、插画与整体光影色彩不变。`
  );

  if (code === 'zh-TW') {
    lines.push(`${idx++}. 字形规范：统一采用标准繁体中文传统字形。`);
  } else if (isRtl) {
    lines.push(
      `${idx++}. RTL 排版适配：${cleanName}为从右向左（RTL）书写语言，请确保所有连写笔画清晰准确、无断笔、无粘连畸变、严禁混入英文字母残留，文本框内文字自右向左自然对齐排版。`
    );
  }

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
