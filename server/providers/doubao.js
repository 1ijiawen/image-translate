/**
 * Volcengine Ark (Doubao Seedream + optional Doubao Vision) Image Translation Provider.
 */

import zlib from 'node:zlib';
import { inferSeedreamResolutions, RESOLUTION_ORDER } from './base.js';

function createSolidPngDataUri(width = 32, height = 32) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Each scanline: 1 filter byte (0) + width * 3 RGB bytes (255 = white)
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height, 255);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
  }
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

const TEST_PROBE_PNG_URI = createSolidPngDataUri(32, 32);

function normalizeBaseUrl(url) {
  const clean = (url || 'https://ark.cn-beijing.volces.com/api/v3').trim();
  return clean.replace(/\/+$/, '');
}

/**
 * Optional Stage 1: Use Doubao Vision model to extract source text blocks
 * and produce accurate, idiomatic e-commerce translations.
 */
async function extractAndTranslateText({
  apiKey,
  baseUrl,
  visionModel,
  imageDataUri,
  targetLanguage,
  keepWords,
  customPrompt,
}) {
  const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
  const keepLine = keepWords?.trim()
    ? `以下品牌词/专有名词必须原样保留，不得翻译：${keepWords.trim()}。`
    : '';
  const extraLine = customPrompt?.trim()
    ? `补充风格与翻译要求：${customPrompt.trim()}。`
    : '';

  const systemPrompt = `你是资深跨境电商视觉本地化与图片翻译专家。请精准识别图片中所有可见的文字内容，并将其翻译为自然、地道、适合海报/商品图排版的目标语言文案。
只输出严格合法的 JSON，不要输出任何额外说明或 Markdown 代码块之外的文本。
JSON 格式：
{
  "pairs": [
    { "original": "原文字", "translated": "目标语言译文", "area": "位置简述（如顶部主标题/左下卖点/按钮文字）" }
  ]
}`;

  const userText = `请识别图片中的所有可见文字，并将其翻译为【${targetLanguage.name}（${targetLanguage.enName} / ${targetLanguage.nativeName}）】。
要求：
1. 尽量保持每条译文字数与原文长度相近，便于原位排版替换。
2. 保持营销感、简洁专业、符合当地母语表达习惯。
3. ${keepLine || '如有明显品牌 Logo 或型号编号（如 Pro/5G/USB-C），请合理保留。'}
4. ${extraLine || '不需要翻译纯数字或计量单位中通用的国际符号。'}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: visionModel,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: imageDataUri } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`视觉校对模型调用失败 (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content || '';
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return [];
  }
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    if (Array.isArray(parsed?.pairs)) {
      return parsed.pairs.filter((p) => p && p.original && p.translated);
    }
  } catch {
    return [];
  }
  return [];
}

/**
 * Build an accurate prompt for Doubao Seedream image-to-image text translation.
 */
function buildTranslationPrompt({
  targetLanguage,
  keepWords,
  customPrompt,
  textPairs,
}) {
  const lines = [
    `请对这张图片进行专业的多语言图片翻译：将图片中所有可见文字精准翻译并替换为【${targetLanguage.name}（${targetLanguage.nativeName} / ${targetLanguage.enName}）】。`,
    `核心要求：`,
    `1. 严格保持原图的商品主体、人物、背景、构图、色彩、光影、图标、按钮形状、装饰元素和整体视觉风格完全不变。`,
    `2. 所有文字在原位置自然替换，保持与原图一致的字体风格、字号层级、对齐方式、文字颜色、描边/阴影特效与高清晰可读性，避免乱码、错别字或文字重叠溢出。`,
    `3. 译文需地道自然、简洁有质感，符合【${targetLanguage.name}】母语地区的电商与海报表达习惯。`,
  ];

  if (keepWords?.trim()) {
    lines.push(`4. 保留以下品牌名/专有名词不翻译，维持原样：${keepWords.trim()}。`);
  }

  if (customPrompt?.trim()) {
    lines.push(`5. 额外要求：${customPrompt.trim()}。`);
  }

  if (Array.isArray(textPairs) && textPairs.length > 0) {
    lines.push(`请严格按照以下文案对照表逐条精准替换画面中的文字：`);
    for (const pair of textPairs) {
      const areaNote = pair.area ? `（${pair.area}）` : '';
      lines.push(`- ${areaNote}将 "${pair.original}" 替换为 "${pair.translated}"`);
    }
  }

  return lines.join('\n');
}

/**
 * Call Volcengine Ark /images/generations with Seedream image-to-image editing.
 */
export async function translateImageWithDoubao({
  apiKey,
  baseUrl,
  imageModel,
  visionModel,
  imageDataUri,
  targetLanguage,
  resolution = '2K',
  watermark = false,
  keepWords = '',
  customPrompt = '',
  useVisionAssist = false,
}) {
  if (!apiKey) {
    throw new Error('未配置火山方舟 API Key，请先在右上角「模型配置」中填入 ARK API Key，或在服务端 .env 文件中配置 ARK_API_KEY。');
  }

  const resolvedBaseUrl = normalizeBaseUrl(baseUrl);
  const resolvedImageModel = (imageModel || '').trim();
  const resolvedVisionModel = (visionModel || '').trim();

  if (!resolvedImageModel) {
    throw new Error('未选择图像翻译模型，请先在右上角「设置」中绑定 API Key 并拉取模型。');
  }

  let textPairs = [];
  if (useVisionAssist && resolvedVisionModel) {
    try {
      textPairs = await extractAndTranslateText({
        apiKey,
        baseUrl: resolvedBaseUrl,
        visionModel: resolvedVisionModel,
        imageDataUri,
        targetLanguage,
        keepWords,
        customPrompt,
      });
    } catch (visionErr) {
      // Non-fatal fallback: continue with direct Seedream translation while noting warning
      console.warn('[Doubao Vision Assist warning]', visionErr.message);
    }
  }

  const prompt = buildTranslationPrompt({
    targetLanguage,
    keepWords,
    customPrompt,
    textPairs,
  });

  const endpoint = `${resolvedBaseUrl}/images/generations`;
  const payload = {
    model: resolvedImageModel,
    prompt,
    image: imageDataUri,
    size: resolution,
    response_format: 'url',
    watermark: Boolean(watermark),
  };

  async function postGenerate(bodyObj) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(120000),
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`火山方舟返回非 JSON 响应 (${res.status}): ${text.slice(0, 300)}`);
    }
    return { ok: res.ok, status: res.status, json: parsed, rawText: text };
  }

  let result = await postGenerate(payload);

  // If a specific Seedream version rejects an optional param (e.g. watermark), strip it and retry once
  if (!result.ok) {
    const errMsg = result.json?.error?.message || result.json?.message || '';
    const errCode = result.json?.error?.code || '';
    const unsupportedMatch = errMsg.match(/parameter\s+'([a-zA-Z0-9_]+)'[\s\S]*not supported/i);
    if (
      errCode === 'InvalidParameter' &&
      unsupportedMatch &&
      unsupportedMatch[1] &&
      ['watermark', 'response_format'].includes(unsupportedMatch[1]) &&
      unsupportedMatch[1] in payload
    ) {
      const retryPayload = { ...payload };
      delete retryPayload[unsupportedMatch[1]];
      result = await postGenerate(retryPayload);
    }
  }

  if (!result.ok) {
    const errMsg = result.json?.error?.message || result.json?.message || result.rawText.slice(0, 400);
    const errCode = result.json?.error?.code || result.status;
    const isRateLimit =
      result.status === 429 ||
      String(errCode).toLowerCase().includes('ratelimit') ||
      String(errCode).toLowerCase().includes('toomanyrequests');
    if (isRateLimit) {
      throw new Error(
        `触发接口频率限制 [429]，建议在「设置」中适当调低并发请求数后重试：${errMsg}`
      );
    }
    throw new Error(`豆包模型调用失败 [${errCode}]: ${errMsg}`);
  }

  const firstItem = result.json?.data?.[0];
  if (!firstItem || (!firstItem.url && !firstItem.b64_json)) {
    throw new Error('豆包模型未返回有效图片结果，请检查模型版本是否为支持图生图的 Seedream 模型。');
  }

  return {
    remoteUrl: firstItem.url || null,
    b64Json: firstItem.b64_json || null,
    size: firstItem.size || resolution,
    prompt,
    textPairs,
    model: resolvedImageModel,
  };
}

function extractExplicitResolutions(raw) {
  const candidates = [];
  const collect = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const item of val) collect(item);
    } else if (typeof val === 'string') {
      const m = val.trim().match(/^(1K|1\.5K|2K|3K|4K)$/i);
      if (m) {
        const norm = m[1].toUpperCase();
        if (!candidates.includes(norm)) candidates.push(norm);
      }
    }
  };

  // Check common Ark capability / supported_params metadata shapes
  collect(raw?.supported_resolutions);
  collect(raw?.resolutions);
  collect(raw?.sizes);
  collect(raw?.capability?.image?.sizes);
  collect(raw?.capability?.image?.resolutions);
  collect(raw?.capabilities?.image?.sizes);
  collect(raw?.capabilities?.image?.resolutions);
  collect(raw?.features?.image?.sizes);
  collect(raw?.features?.image?.resolutions);

  if (Array.isArray(raw?.supported_params)) {
    const sizeParam = raw.supported_params.find((p) => p?.name === 'size');
    if (sizeParam) collect(sizeParam.enum);
  }

  if (candidates.length === 0) return null;
  return candidates.sort(
    (a, b) => RESOLUTION_ORDER.indexOf(a) - RESOLUTION_ORDER.indexOf(b)
  );
}

function classifyArkModel(raw) {
  const id = String(raw?.id || '').trim();
  const idLower = id.toLowerCase();
  const domain = String(raw?.domain || raw?.task_type || '').trim();
  const domainLower = domain.toLowerCase();

  // Inspect structured modality metadata if provided by Ark
  const cap = raw?.capability || raw?.capabilities || {};
  const inputMods = [
    ...(Array.isArray(raw?.input_modalities) ? raw.input_modalities : []),
    ...(Array.isArray(cap?.input_modalities) ? cap.input_modalities : []),
    ...(Array.isArray(cap?.text?.input_modalities) ? cap.text.input_modalities : []),
    ...(Array.isArray(cap?.vision?.input_modalities) ? cap.vision.input_modalities : []),
  ].map((s) => String(s).toLowerCase());

  const outputMods = [
    ...(Array.isArray(raw?.output_modalities) ? raw.output_modalities : []),
    ...(Array.isArray(cap?.output_modalities) ? cap.output_modalities : []),
    ...(Array.isArray(cap?.image?.output_modalities) ? cap.image.output_modalities : []),
  ].map((s) => String(s).toLowerCase());

  const isVideo =
    domainLower.includes('video') ||
    outputMods.includes('video') ||
    idLower.includes('seedance') ||
    idLower.includes('video');

  const isImageGen =
    !isVideo &&
    (domainLower.includes('image') ||
      outputMods.includes('image') ||
      idLower.includes('seedream') ||
      idLower.includes('t2i') ||
      idLower.includes('i2i') ||
      idLower.includes('image-gen'));

  const isExcludedFromVision =
    idLower.includes('embedding') ||
    idLower.includes('rerank') ||
    idLower.includes('audio') ||
    idLower.includes('tts') ||
    idLower.includes('asr') ||
    idLower.includes('code') ||
    idLower.includes('translation');

  const isVision =
    !isVideo &&
    !isImageGen &&
    !isExcludedFromVision &&
    (domainLower === 'vlm' ||
      domainLower.includes('vision') ||
      domainLower.includes('multimodal') ||
      inputMods.includes('image') ||
      idLower.includes('vision') ||
      idLower.includes('-vl') ||
      idLower.includes('seed-1-6') ||
      idLower.includes('seed-1-8') ||
      idLower.includes('seed-1.8') ||
      idLower.includes('seed-2-0') ||
      idLower.includes('seed-2.0') ||
      idLower.includes('seed-2-1') ||
      idLower.includes('seed-2.1'));

  let category = 'other';
  if (isImageGen) category = 'image';
  else if (isVision) category = 'vision';
  else if (isVideo) category = 'video';
  else if (domainLower.includes('llm') || domainLower.includes('text')) category = 'llm';

  const explicitResolutions = isImageGen ? extractExplicitResolutions(raw) : null;
  const supportedResolutions = isImageGen
    ? explicitResolutions || inferSeedreamResolutions(id)
    : undefined;

  return {
    id,
    name: raw?.name || raw?.display_name || id,
    domain: domain || (isImageGen ? 'ImageGeneration' : isVision ? 'VLM' : isVideo ? 'VideoGeneration' : 'LLM'),
    ownedBy: raw?.owned_by || 'volcengine',
    created: typeof raw?.created === 'number' ? raw.created : 0,
    category,
    supportedResolutions,
  };
}

/**
 * Fetch available models from Volcengine Ark GET /models using the bound API Key.
 */
export async function listDoubaoModels({ apiKey, baseUrl }) {
  if (!apiKey) {
    return {
      ok: false,
      message: '请先输入火山方舟 API Key',
      imageModels: [],
      visionModels: [],
      allModels: [],
    };
  }

  const endpoint = `${normalizeBaseUrl(baseUrl)}/models`;
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      let errDetail = errText.slice(0, 200);
      try {
        const parsed = JSON.parse(errText);
        errDetail = parsed?.error?.message || errDetail;
      } catch {
        // ignore
      }
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          message: `鉴权失败 (${response.status})：${errDetail || 'API Key 无效或无权限'}`,
          imageModels: [],
          visionModels: [],
          allModels: [],
        };
      }
      return {
        ok: false,
        message: `拉取模型列表失败 (${response.status})：${errDetail}`,
        imageModels: [],
        visionModels: [],
        allModels: [],
      };
    }

    const data = await response.json().catch(() => ({}));
    const rawList = Array.isArray(data?.data) ? data.data : [];
    const normalized = rawList
      .map(classifyArkModel)
      .filter((m) => m.id)
      .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));

    const imageModels = normalized.filter((m) => m.category === 'image');
    const visionModels = normalized
      .filter((m) => m.category === 'vision')
      .sort((a, b) => {
        const aDoubao = a.id.toLowerCase().startsWith('doubao') ? 0 : 1;
        const bDoubao = b.id.toLowerCase().startsWith('doubao') ? 0 : 1;
        return aDoubao - bDoubao || b.created - a.created || a.id.localeCompare(b.id);
      });

    // Zero-cost activation probe for image & vision models (GET /models returns public catalog, not activation status)
    const imageProbeTargets = imageModels.slice(0, 12);
    const visionProbeTargets = visionModels.slice(0, 20);
    const [imageProbeResults, visionProbeResults] = await Promise.all([
      Promise.all(
        imageProbeTargets.map((m) =>
          testDoubaoImageModel({ apiKey, baseUrl, imageModel: m.id }).then((r) => ({
            id: m.id,
            availability: r.availability,
            availabilityMessage: r.message,
          }))
        )
      ),
      Promise.all(
        visionProbeTargets.map((m) =>
          probeDoubaoVisionModel({ apiKey, baseUrl, visionModel: m.id }).then((r) => ({
            id: m.id,
            availability: r.availability,
            availabilityMessage: r.message,
          }))
        )
      ),
    ]);

    const probeMap = new Map(
      [...imageProbeResults, ...visionProbeResults].map((r) => [r.id, r])
    );
    for (const m of normalized) {
      const probed = probeMap.get(m.id);
      if (probed) {
        m.availability = probed.availability;
        m.availabilityMessage = probed.availabilityMessage;
      }
    }

    // Exclude deprecated/inaccessible models (e.g. InvalidEndpointOrModel.NotFound)
    const usableImageModels = imageModels.filter((m) => m.availability !== 'unavailable');
    const usableVisionModels = visionModels.filter((m) => m.availability !== 'unavailable');

    const extractDateScore = (id) => {
      const m = String(id || '').match(/(\d{6,8})$/);
      if (!m) return 0;
      const digits = m[1];
      return Number(digits.length === 6 ? `20${digits}` : digits) || 0;
    };

    const availabilityRank = {
      available: 0,
      unknown: 1,
      not_open: 2,
    };
    usableImageModels.sort((a, b) => {
      const ra = availabilityRank[a.availability || 'unknown'] ?? 1;
      const rb = availabilityRank[b.availability || 'unknown'] ?? 1;
      return (
        ra - rb ||
        b.created - a.created ||
        extractDateScore(b.id) - extractDateScore(a.id) ||
        a.id.localeCompare(b.id)
      );
    });
    usableVisionModels.sort((a, b) => {
      const ra = availabilityRank[a.availability || 'unknown'] ?? 1;
      const rb = availabilityRank[b.availability || 'unknown'] ?? 1;
      const aDoubao = a.id.toLowerCase().startsWith('doubao') ? 0 : 1;
      const bDoubao = b.id.toLowerCase().startsWith('doubao') ? 0 : 1;
      return (
        ra - rb ||
        aDoubao - bDoubao ||
        b.created - a.created ||
        extractDateScore(b.id) - extractDateScore(a.id) ||
        a.id.localeCompare(b.id)
      );
    });

    const relevantModels = [...usableImageModels, ...usableVisionModels];

    return {
      ok: true,
      message:
        relevantModels.length > 0
          ? `连接成功！检测到图像模型 ${usableImageModels.length} 个，多模态语言模型 ${usableVisionModels.length} 个`
          : '连接成功！认证通过，但未检测到可用的图像或多模态语言模型（请前往方舟开通管理开启对应模型）',
      imageModels: usableImageModels,
      visionModels: usableVisionModels,
      allModels: relevantModels,
    };
  } catch (err) {
    return {
      ok: false,
      message: `网络请求失败：${err.message}`,
      imageModels: [],
      visionModels: [],
      allModels: [],
    };
  }
}

/**
 * Zero-cost activation probe for a Volcengine Ark image generation model.
 * Sends an intentionally invalid tiny size ("1x1") so Ark checks account activation (ModelNotOpen)
 * before parameter validation, without ever generating or billing an image.
 */
export async function testDoubaoImageModel({ apiKey, baseUrl, imageModel }) {
  if (!apiKey) {
    return {
      ok: false,
      availability: 'unknown',
      message: '请先输入火山方舟 API Key',
    };
  }
  const targetModel = String(imageModel || '').trim();
  if (!targetModel) {
    return {
      ok: false,
      availability: 'unknown',
      message: '请选择或输入图像模型 ID',
    };
  }

  const endpoint = `${normalizeBaseUrl(baseUrl)}/images/generations`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: targetModel,
        prompt: 'probe',
        size: '1x1',
        watermark: false,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (response.ok) {
      return {
        ok: true,
        availability: 'available',
        message: `模型已开通且可用（${targetModel}）`,
      };
    }

    const errText = await response.text().catch(() => '');
    let errCode = String(response.status);
    let errMsg = errText.slice(0, 220);
    try {
      const parsed = JSON.parse(errText);
      errCode = String(parsed?.error?.code || errCode);
      errMsg = parsed?.error?.message || errMsg;
    } catch {
      // ignore
    }

    const codeLower = errCode.toLowerCase();
    const msgLower = errMsg.toLowerCase();

    if (
      codeLower.includes('modelnotopen') ||
      msgLower.includes('has not activated') ||
      msgLower.includes('not activated the model')
    ) {
      return {
        ok: false,
        availability: 'not_open',
        message: `当前账号尚未开通该模型（${targetModel}），请前往方舟开通管理开启`,
      };
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      codeLower.includes('accessdenied') ||
      codeLower.includes('accountoverdue') ||
      codeLower.includes('invalidendpointormodel.notfound') ||
      codeLower.includes('modelnotfound') ||
      codeLower.includes('notfound')
    ) {
      return {
        ok: false,
        availability: 'unavailable',
        message: `该模型不可用或无权限 [${errCode}]：${errMsg}`,
      };
    }

    // 400 InvalidParameter / MissingParameter means auth + activation passed, rejected on probe size "1x1" (0 cost)
    if (
      response.status === 400 ||
      codeLower.includes('invalidparameter') ||
      codeLower.includes('missingparameter')
    ) {
      return {
        ok: true,
        availability: 'available',
        message: `模型已开通且可用（${targetModel}）`,
      };
    }

    if (response.status === 429) {
      return {
        ok: true,
        availability: 'available',
        message: `模型已开通（当前触发限流，请稍后重试）`,
      };
    }

    return {
      ok: false,
      availability: 'unknown',
      message: `状态待确认 [${errCode}]：${errMsg}`,
    };
  } catch (err) {
    return {
      ok: false,
      availability: 'unknown',
      message: `检测超时或网络异常：${err.message}`,
    };
  }
}

/**
 * Zero-cost availability probe for a Volcengine Ark multimodal chat model.
 * Uses an out-of-range positive max_tokens (99999999) so Ark checks model existence & activation
 * before rejecting on model-specific parameter validation, with zero token billing.
 */
async function probeDoubaoVisionModel({ apiKey, baseUrl, visionModel }) {
  const targetModel = String(visionModel || '').trim();
  if (!apiKey || !targetModel) {
    return { ok: false, availability: 'unknown', message: '' };
  }

  const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 99999999,
        messages: [{ role: 'user', content: 'p' }],
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (response.ok) {
      return { ok: true, availability: 'available', message: `模型已开通且可用（${targetModel}）` };
    }

    const errText = await response.text().catch(() => '');
    let errCode = String(response.status);
    let errMsg = errText.slice(0, 220);
    try {
      const parsed = JSON.parse(errText);
      errCode = String(parsed?.error?.code || errCode);
      errMsg = parsed?.error?.message || errMsg;
    } catch {
      // ignore
    }

    const codeLower = errCode.toLowerCase();
    const msgLower = errMsg.toLowerCase();

    if (
      codeLower.includes('modelnotopen') ||
      msgLower.includes('has not activated') ||
      msgLower.includes('not activated the model')
    ) {
      return {
        ok: false,
        availability: 'not_open',
        message: `账号尚未开通此模型（${targetModel}），请前往方舟开通管理开启`,
      };
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      codeLower.includes('accessdenied') ||
      codeLower.includes('accountoverdue') ||
      codeLower.includes('invalidendpointormodel.notfound') ||
      codeLower.includes('modelnotfound') ||
      codeLower.includes('notfound')
    ) {
      return {
        ok: false,
        availability: 'unavailable',
        message: `该模型不可用或无权限 [${errCode}]：${errMsg}`,
      };
    }

    if (
      response.status === 400 ||
      codeLower.includes('invalidparameter') ||
      codeLower.includes('missingparameter') ||
      response.status === 429
    ) {
      return {
        ok: true,
        availability: 'available',
        message: `模型已开通且可用（${targetModel}）`,
      };
    }

    return { ok: false, availability: 'unknown', message: `状态待确认 [${errCode}]：${errMsg}` };
  } catch (err) {
    return { ok: false, availability: 'unknown', message: `检测超时：${err.message}` };
  }
}

/**
 * Lightweight connectivity check against Volcengine Ark without generating paid images.
 */
export async function testDoubaoConnection({ apiKey, baseUrl }) {
  return listDoubaoModels({ apiKey, baseUrl });
}

/**
 * Verify whether a specific vision model is activated and accepts image_url input.
 */
export async function testDoubaoVisionModel({ apiKey, baseUrl, visionModel }) {
  if (!apiKey) {
    return { ok: false, message: '请先输入火山方舟 API Key' };
  }
  if (!visionModel || !visionModel.trim()) {
    return { ok: false, message: '请选择或输入视觉模型 ID' };
  }

  // Minimal 32x32 PNG (>= 14px ViT patch minimum) to verify multimodal image_url acceptance + activation
  const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: visionModel.trim(),
        max_tokens: 4,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'ok' },
              { type: 'image_url', image_url: { url: TEST_PROBE_PNG_URI } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (response.ok) {
      return { ok: true, message: `支持且已开通（${visionModel.trim()} 可正常用于双阶段识图）` };
    }

    const errText = await response.text().catch(() => '');
    let errCode = response.status;
    let errMsg = errText.slice(0, 220);
    try {
      const parsed = JSON.parse(errText);
      errCode = parsed?.error?.code || errCode;
      errMsg = parsed?.error?.message || errMsg;
    } catch {
      // ignore
    }

    if (String(errCode).includes('ModelNotOpen') || errMsg.includes('has not activated')) {
      return { ok: false, message: `账号尚未开通此模型（${visionModel.trim()}），请切换其他模型或在方舟开通管理中开启` };
    }
    return { ok: false, message: `暂不支持或调用失败 [${errCode}]：${errMsg}` };
  } catch (err) {
    return { ok: false, message: `检测超时或网络异常：${err.message}` };
  }
}
