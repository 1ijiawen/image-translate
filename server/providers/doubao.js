/**
 * Volcengine Ark (Doubao Seedream) Image Translation Provider.
 */

import {
  inferSeedreamResolutions,
  resolveSeedreamPixelSize,
  RESOLUTION_ORDER,
  MAX_PROBE_CONCURRENCY,
  sortModelsByReleaseTime,
  buildTranslationPrompt,
  buildExtractTextsPrompt,
  buildTranslateTextsPrompt,
  buildLockedTranslationPrompt,
  buildInspectImagePrompt,
  getCachedModelList,
  setCachedModelList,
  getCachedProbeResult,
  setCachedProbeResult,
  runWithBoundedConcurrency,
  fetchWithConnectRetry,
} from './base.js';

function normalizeBaseUrl(url) {
  const clean = (url || 'https://ark.cn-beijing.volces.com/api/v3').trim();
  return clean.replace(/\/+$/, '');
}

/**
 * Call Volcengine Ark /images/generations with Seedream image-to-image editing.
 */
export async function translateImageWithDoubao({
  apiKey,
  baseUrl,
  imageModel,
  imageDataUri,
  targetLanguage,
  resolution = '2K',
  sourceWidth = 0,
  sourceHeight = 0,
  matchSourceSize = true,
  watermark = false,
  customPrompt = '',
  lockedPlan = null,
  multiImageMode = false,
  programmaticHeadlineSources = [],
}) {
  if (!apiKey) {
    throw new Error(
      '未配置火山方舟 API Key，请先在右上角「模型配置」中填入 ARK API Key，或在服务端 .env 文件中配置 ARK_API_KEY。'
    );
  }

  const resolvedBaseUrl = normalizeBaseUrl(baseUrl);
  const resolvedImageModel = (imageModel || '').trim();

  if (!resolvedImageModel) {
    throw new Error('未选择图像翻译模型，请先在右上角「设置」中绑定 API Key 并拉取模型。');
  }

  const hasLockedTranslations = Boolean(
    lockedPlan && Array.isArray(lockedPlan.translations) && lockedPlan.translations.length > 0
  );
  const hasProgrammaticHeadlines =
    Array.isArray(programmaticHeadlineSources) && programmaticHeadlineSources.length > 0;
  const prompt =
    hasLockedTranslations || hasProgrammaticHeadlines
      ? buildLockedTranslationPrompt({
          targetLanguage,
          translations: lockedPlan?.translations || [],
          keepOriginalTerms: lockedPlan?.keepOriginalTerms || [],
          customPrompt,
          multiImageMode: Boolean(multiImageMode),
          programmaticHeadlineSources,
        })
      : buildTranslationPrompt({
          targetLanguage,
          customPrompt,
          multiImageMode: Boolean(multiImageMode),
        });

  const endpoint = `${resolvedBaseUrl}/images/generations`;

  // Prefer an explicit "WIDTHxHEIGHT" that keeps the source aspect ratio (exact source pixels when in range)
  const pixelSize = resolveSeedreamPixelSize({
    modelId: resolvedImageModel,
    resolution,
    sourceWidth,
    sourceHeight,
    matchSource: matchSourceSize !== false,
  });
  let requestedSize = pixelSize ? pixelSize.size : resolution;
  let sizeMode = pixelSize ? pixelSize.mode : 'tier';

  let payload = {
    model: resolvedImageModel,
    prompt,
    image: imageDataUri,
    size: requestedSize,
    response_format: 'url',
    watermark: Boolean(watermark),
  };

  async function postGenerate(bodyObj) {
    const res = await fetchWithConnectRetry(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(120000),
    });
    const retryAfterRaw = res.headers.get('retry-after');
    const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
    const retryAfterMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.round(retryAfterSec * 1000) : 0;
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`火山方舟返回非 JSON 响应 (${res.status}): ${text.slice(0, 300)}`);
    }
    return { ok: res.ok, status: res.status, json: parsed, rawText: text, retryAfterMs };
  }

  let result = await postGenerate(payload);

  // If this model rejects the explicit pixel size (out of range / unsupported format), retry once with the tier string
  if (!result.ok && pixelSize && result.status === 400) {
    const errMsg = String(result.json?.error?.message || result.json?.message || '');
    const errCode = String(result.json?.error?.code || '');
    const isSizeError = /size|pixel|resolution|aspect|ratio/i.test(errMsg) && !/ModelNotOpen/i.test(errCode);
    if (isSizeError) {
      console.warn(
        `[doubao] size "${requestedSize}" rejected by ${resolvedImageModel}, falling back to "${resolution}": ${errMsg}`
      );
      requestedSize = resolution;
      sizeMode = 'tier-fallback';
      payload = { ...payload, size: resolution };
      result = await postGenerate(payload);
    }
  }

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
    const errMsg =
      result.json?.error?.message || result.json?.message || result.rawText.slice(0, 400);
    const errCode = result.json?.error?.code || result.status;
    const isRateLimit =
      result.status === 429 ||
      String(errCode).toLowerCase().includes('ratelimit') ||
      String(errCode).toLowerCase().includes('toomanyrequests');
    if (isRateLimit) {
      const rateErr = new Error(
        `触发接口频率限制 [429]，建议调低并发或换用 500 IPM 模型后重试：${errMsg}`
      );
      rateErr.status = 429;
      rateErr.isRateLimit = true;
      if (result.retryAfterMs > 0) {
        rateErr.retryAfterMs = result.retryAfterMs;
      }
      throw rateErr;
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
    size: firstItem.size || requestedSize,
    requestedSize,
    sizeMode,
    prompt,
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
  return candidates.sort((a, b) => RESOLUTION_ORDER.indexOf(a) - RESOLUTION_ORDER.indexOf(b));
}

function classifyArkModel(raw) {
  const id = String(raw?.id || '').trim();
  const idLower = id.toLowerCase();
  const domain = String(raw?.domain || raw?.task_type || '').trim();
  const domainLower = domain.toLowerCase();

  const cap = raw?.capability || raw?.capabilities || {};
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

  if (!isImageGen) return null;

  const explicitResolutions = extractExplicitResolutions(raw);
  const supportedResolutions = explicitResolutions || inferSeedreamResolutions(id);

  return {
    id,
    name: raw?.name || raw?.display_name || id,
    domain: domain || 'ImageGeneration',
    ownedBy: raw?.owned_by || 'volcengine',
    created: typeof raw?.created === 'number' ? raw.created : 0,
    category: 'image',
    supportedResolutions,
    availability: 'unknown',
  };
}

function classifyArkVisionModel(raw) {
  const id = String(raw?.id || '').trim();
  if (!id) return null;
  const idLower = id.toLowerCase();
  const domain = String(raw?.domain || raw?.task_type || '').trim();
  const domainLower = domain.toLowerCase();

  const cap = raw?.capability || raw?.capabilities || {};
  const inputMods = [
    ...(Array.isArray(raw?.input_modalities) ? raw.input_modalities : []),
    ...(Array.isArray(cap?.input_modalities) ? cap.input_modalities : []),
  ].map((s) => String(s).toLowerCase());
  const outputMods = [
    ...(Array.isArray(raw?.output_modalities) ? raw.output_modalities : []),
    ...(Array.isArray(cap?.output_modalities) ? cap.output_modalities : []),
  ].map((s) => String(s).toLowerCase());

  const isExcluded =
    domainLower.includes('video') ||
    domainLower.includes('image') ||
    domainLower.includes('embed') ||
    domainLower.includes('rerank') ||
    domainLower.includes('audio') ||
    domainLower.includes('speech') ||
    outputMods.includes('image') ||
    outputMods.includes('video') ||
    idLower.includes('seedream') ||
    idLower.includes('seedance') ||
    idLower.includes('embedding') ||
    idLower.includes('rerank') ||
    idLower.includes('audio') ||
    idLower.includes('speech') ||
    idLower.includes('tts') ||
    idLower.includes('asr') ||
    idLower.includes('realtime') ||
    idLower.includes('seed-code') ||
    idLower.includes('translation');

  if (isExcluded) return null;

  const isVision =
    inputMods.includes('image') ||
    domainLower.includes('vision') ||
    domainLower.includes('vlm') ||
    domainLower.includes('multimodal') ||
    idLower.includes('vision') ||
    idLower.includes('doubao-seed-2-0') ||
    idLower.includes('doubao-seed-2.0') ||
    idLower.includes('doubao-seed-1-8') ||
    idLower.includes('doubao-seed-1.8') ||
    idLower.includes('doubao-seed-1-6') ||
    idLower.includes('doubao-seed-1.6') ||
    idLower.includes('qwen2.5-vl') ||
    idLower.includes('qwen2-5-vl') ||
    idLower.includes('vl-');

  if (!isVision) return null;

  return {
    id,
    name: raw?.name || raw?.display_name || id,
    domain: domain || 'VisionLanguage',
    ownedBy: raw?.owned_by || 'volcengine',
    created: typeof raw?.created === 'number' ? raw.created : 0,
    category: 'vision',
    availability: 'unknown',
  };
}

/**
 * Official Volcengine Ark Seedream model IDs that may be omitted by data-plane GET /api/v3/models
 * even though they appear in Ark Console and are callable on /api/v3/images/generations.
 * Merged without duplicates and verified via zero-cost activation probing.
 */
const KNOWN_ARK_SEEDREAM_SUPPLEMENTS = [
  {
    id: 'doubao-seedream-5-0-lite',
    name: 'Doubao-Seedream-5.0-lite',
    domain: 'ImageGeneration',
    ownedBy: 'volcengine',
    created: 1769558400, // 2026-01-28
    category: 'image',
    supportedResolutions: inferSeedreamResolutions('doubao-seedream-5-0-lite'),
    availability: 'unknown',
  },
];

function mergeArkSupplements(discovered) {
  const existingIds = new Set(discovered.map((m) => String(m.id || '').toLowerCase()));
  const merged = [...discovered];
  for (const sup of KNOWN_ARK_SEEDREAM_SUPPLEMENTS) {
    if (!existingIds.has(sup.id.toLowerCase())) {
      merged.push({ ...sup });
    }
  }
  return merged;
}

function sortArkImageModels(list) {
  return sortModelsByReleaseTime(list, {
    respectAvailability: true,
    preferIdDate: true,
  });
}

/**
 * Fetch full catalog of image generation models from Volcengine Ark GET /models (with pagination).
 */
export async function listDoubaoModels({ apiKey, baseUrl, probe = false, forceRefresh = false }) {
  const startedAt = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      probed: false,
      latencyMs: 0,
      message: '请先输入火山方舟 API Key',
      imageModels: [],
      visionModels: [],
      allModels: [],
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!forceRefresh && !probe) {
    const cached = getCachedModelList(apiKey, normalizedUrl);
    if (cached && Array.isArray(cached.visionModels)) {
      const hydrate = (list) =>
        sortArkImageModels(
          list.map((m) => {
            const p = getCachedProbeResult(apiKey, normalizedUrl, m.id);
            if (!p) return m;
            return {
              ...m,
              availability: p.availability,
              availabilityMessage: p.message || m.availabilityMessage,
              available: p.availability === 'available',
              probe_ttl: p.probe_ttl || m.probe_ttl,
            };
          })
        );
      const imageModels = hydrate(cached.imageModels);
      const visionModels = hydrate(cached.visionModels);
      const allProbed =
        imageModels.every((m) => m.availability && m.availability !== 'unknown') &&
        visionModels.every((m) => m.availability && m.availability !== 'unknown');
      return {
        ...cached,
        probed: cached.probed || allProbed,
        latencyMs: Date.now() - startedAt,
        imageModels,
        visionModels,
        allModels: [...imageModels, ...visionModels],
      };
    }
  }

  try {
    const rawList = [];
    const seenRawIds = new Set();
    let pageToken = '';
    const MAX_PAGES = 5;

    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(`${normalizedUrl}/models`);
      if (pageToken) {
        url.searchParams.set('page_token', pageToken);
      }
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        if (page > 0 && rawList.length > 0) break;
        const errText = await response.text().catch(() => '');
        let errDetail = errText.slice(0, 200);
        try {
          const parsed = JSON.parse(errText);
          errDetail = parsed?.error?.message || errDetail;
        } catch {
          // ignore
        }
        return {
          ok: false,
          probed: false,
          latencyMs: Date.now() - startedAt,
          message:
            response.status === 401 || response.status === 403
              ? `鉴权失败 (${response.status})：${errDetail || 'API Key 无效或无权限'}`
              : `拉取模型列表失败 (${response.status})：${errDetail}`,
          imageModels: [],
          visionModels: [],
          allModels: [],
        };
      }

      const data = await response.json().catch(() => ({}));
      const pageItems = Array.isArray(data?.data) ? data.data : [];
      for (const item of pageItems) {
        const id = String(item?.id || '').trim();
        if (id && !seenRawIds.has(id)) {
          seenRawIds.add(id);
          rawList.push(item);
        }
      }

      const nextToken = String(data?.next_page_token || data?.page_token || '').trim();
      if (!data?.has_more || !nextToken || nextToken === pageToken) {
        break;
      }
      pageToken = nextToken;
    }

    const discoveredImages = rawList.map(classifyArkModel).filter((m) => m && m.id);
    let imageModels = sortArkImageModels(mergeArkSupplements(discoveredImages));
    let visionModels = sortArkImageModels(
      rawList.map(classifyArkVisionModel).filter((m) => m && m.id)
    ).slice(0, 24);

    if (probe) {
      const probeRes = await probeDoubaoModels({
        apiKey,
        baseUrl,
        imageModelIds: imageModels.map((m) => m.id),
        visionModelIds: visionModels.map((m) => m.id),
      });
      const applyProbe = (list) => {
        for (const m of list) {
          const info = probeRes.results[m.id];
          if (info) {
            m.availability = info.availability;
            m.availabilityMessage = info.message;
            m.available = info.availability === 'available';
            if (info.probe_ttl) m.probe_ttl = info.probe_ttl;
          }
        }
        return sortArkImageModels(list);
      };
      imageModels = applyProbe(imageModels);
      visionModels = applyProbe(visionModels);
    }

    const latencyMs = Date.now() - startedAt;
    const resultPayload = {
      ok: true,
      probed: Boolean(probe),
      latencyMs,
      message:
        imageModels.length > 0
          ? `已连接火山方舟，发现 ${imageModels.length} 个图像模型、${visionModels.length} 个视觉分析模型`
          : '认证通过，但未检测到可用的图像模型（请前往方舟控制台确认权限）',
      imageModels,
      visionModels,
      allModels: [...imageModels, ...visionModels],
    };

    setCachedModelList(apiKey, normalizedUrl, resultPayload);
    return resultPayload;
  } catch (err) {
    return {
      ok: false,
      probed: false,
      latencyMs: Date.now() - startedAt,
      message: `网络请求失败：${err.message}`,
      imageModels: [],
      visionModels: [],
      allModels: [],
    };
  }
}

/**
 * Zero-cost batch activation probing for Volcengine Ark image & vision models (5 concurrency, 24h TTL cache).
 */
export async function probeDoubaoModels({
  apiKey,
  baseUrl,
  imageModelIds = [],
  visionModelIds = [],
  forceRefresh = false,
}) {
  const startedAt = Date.now();
  if (!apiKey) {
    return { ok: false, latencyMs: 0, results: {} };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  const targets = [
    ...imageModelIds.slice(0, 40).map((id) => ({ id, kind: 'image' })),
    ...visionModelIds.slice(0, 24).map((id) => ({ id, kind: 'vision' })),
  ];

  const entries = await runWithBoundedConcurrency(targets, MAX_PROBE_CONCURRENCY, async ({ id, kind }) => {
    if (!forceRefresh) {
      const cached = getCachedProbeResult(apiKey, normalizedUrl, id);
      if (cached) {
        return [
          id,
          {
            availability: cached.availability,
            message: cached.message || '',
            probe_ttl: cached.probe_ttl,
          },
        ];
      }
    }

    const r =
      kind === 'vision'
        ? await testDoubaoVisionModel({ apiKey, baseUrl: normalizedUrl, visionModel: id })
        : await testDoubaoImageModel({ apiKey, baseUrl: normalizedUrl, imageModel: id });
    const availability = r.availability || 'unknown';
    let probe_ttl = '';
    if (availability !== 'unknown') {
      probe_ttl = setCachedProbeResult(apiKey, normalizedUrl, id, {
        availability,
        message: r.message || '',
      });
    }

    return [
      id,
      {
        availability,
        message: r.message || '',
        probe_ttl,
      },
    ];
  });

  return {
    ok: true,
    latencyMs: Date.now() - startedAt,
    results: Object.fromEntries(entries),
  };
}

/**
 * Zero-cost activation probe for a Volcengine Ark image generation model.
 * Sends an intentionally invalid tiny size ("1x1") so Ark checks account activation (ModelNotOpen)
 * before parameter validation, without ever generating or billing an image.
 */
export async function testDoubaoImageModel({ apiKey, baseUrl, imageModel }) {
  const startedAt = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: '请先输入火山方舟 API Key',
    };
  }
  const targetModel = String(imageModel || '').trim();
  if (!targetModel) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: '请选择图像模型 ID',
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

    const latencyMs = Date.now() - startedAt;

    if (response.ok) {
      return {
        ok: true,
        availability: 'available',
        latencyMs,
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
        latencyMs,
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
        latencyMs,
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
        latencyMs,
        message: `模型已开通且可用（${targetModel}）`,
      };
    }

    if (response.status === 429) {
      return {
        ok: true,
        availability: 'available',
        latencyMs,
        message: `模型已开通（当前触发限流，请稍后重试）`,
      };
    }

    return {
      ok: false,
      availability: 'unknown',
      latencyMs,
      message: `状态待确认 [${errCode}]：${errMsg}`,
    };
  } catch (err) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: Date.now() - startedAt,
      message: `检测超时或网络异常：${err.message}`,
    };
  }
}

export async function testDoubaoConnection({ apiKey, baseUrl }) {
  return listDoubaoModels({ apiKey, baseUrl, probe: false });
}

/**
 * Zero-cost activation probe for a Volcengine Ark vision/chat model.
 * Sends an intentionally empty messages array so Ark checks activation (ModelNotOpen)
 * before parameter validation, without consuming any tokens.
 */
export async function testDoubaoVisionModel({ apiKey, baseUrl, visionModel }) {
  const startedAt = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: '请先输入火山方舟 API Key',
    };
  }
  const targetModel = String(visionModel || '').trim();
  if (!targetModel) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: '请选择视觉分析模型 ID',
    };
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
        messages: [],
        max_tokens: 1,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const latencyMs = Date.now() - startedAt;
    if (response.ok) {
      return {
        ok: true,
        availability: 'available',
        latencyMs,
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
        latencyMs,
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
        latencyMs,
        message: `该模型不可用或无权限 [${errCode}]：${errMsg}`,
      };
    }

    if (
      response.status === 400 ||
      codeLower.includes('invalidparameter') ||
      codeLower.includes('missingparameter')
    ) {
      return {
        ok: true,
        availability: 'available',
        latencyMs,
        message: `模型已开通且可用（${targetModel}）`,
      };
    }

    if (response.status === 429) {
      return {
        ok: true,
        availability: 'available',
        latencyMs,
        message: `模型已开通（当前触发限流，请稍后重试）`,
      };
    }

    return {
      ok: false,
      availability: 'unknown',
      latencyMs,
      message: `状态待确认 [${errCode}]：${errMsg}`,
    };
  } catch (err) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: Date.now() - startedAt,
      message: `检测超时或网络异常：${err.message}`,
    };
  }
}

function skipJsonWs(str, idx) {
  let i = idx;
  while (i < str.length && /\s/.test(str[i])) i++;
  return i;
}

/**
 * Repair common LLM JSON formatting defects (unescaped inner quotes, literal control chars
 * inside strings, and trailing commas outside strings) using a JSON-aware state machine.
 */
function repairJsonCandidate(input) {
  const str = String(input || '');
  const stack = [];
  let out = '';
  let inString = false;
  let stringRole = 'value';
  let i = 0;

  while (i < str.length) {
    const ch = str[i];

    if (!inString) {
      if (ch === '{') {
        stack.push({ type: 'object', expecting: 'key' });
        out += ch;
      } else if (ch === '[') {
        stack.push({ type: 'array', expecting: 'value' });
        out += ch;
      } else if (ch === '}' || ch === ']') {
        // Strip trailing comma immediately preceding a closing brace/bracket
        out = out.replace(/,\s*$/, '');
        stack.pop();
        if (stack.length > 0) {
          stack[stack.length - 1].expecting = 'comma';
        }
        out += ch;
      } else if (ch === ':') {
        if (stack.length > 0 && stack[stack.length - 1].type === 'object') {
          stack[stack.length - 1].expecting = 'value';
        }
        out += ch;
      } else if (ch === ',') {
        if (stack.length > 0) {
          const top = stack[stack.length - 1];
          top.expecting = top.type === 'object' ? 'key' : 'value';
        }
        out += ch;
      } else if (ch === '"') {
        inString = true;
        const top = stack[stack.length - 1];
        stringRole = top && top.type === 'object' && top.expecting === 'key' ? 'key' : 'value';
        out += ch;
      } else {
        out += ch;
      }
      i++;
      continue;
    }

    // Inside string
    if (ch === '\\') {
      if (i + 1 < str.length) {
        out += ch + str[i + 1];
        i += 2;
      } else {
        out += '\\\\';
        i++;
      }
      continue;
    }

    if (ch === '\n') {
      out += '\\n';
      i++;
      continue;
    }
    if (ch === '\r') {
      if (str[i + 1] !== '\n') out += '\\n';
      i++;
      continue;
    }
    if (ch === '\t') {
      out += '\\t';
      i++;
      continue;
    }
    if (ch.charCodeAt(0) < 0x20) {
      i++;
      continue;
    }

    if (ch === '"') {
      const nextIdx = skipJsonWs(str, i + 1);
      const nextChar = nextIdx < str.length ? str[nextIdx] : '';
      const top = stack[stack.length - 1];
      let shouldClose = false;

      if (stringRole === 'key') {
        shouldClose = nextChar === ':';
      } else if (nextChar === '') {
        shouldClose = true;
      } else if (nextChar === '}') {
        if (top?.type === 'object') {
          const afterCloseIdx = skipJsonWs(str, nextIdx + 1);
          const afterClose = afterCloseIdx < str.length ? str[afterCloseIdx] : '';
          shouldClose = afterClose === '' || ',}]'.includes(afterClose);
        }
      } else if (nextChar === ']') {
        if (top?.type === 'array') {
          const afterCloseIdx = skipJsonWs(str, nextIdx + 1);
          const afterClose = afterCloseIdx < str.length ? str[afterCloseIdx] : '';
          shouldClose = afterClose === '' || ',}]'.includes(afterClose);
        }
      } else if (nextChar === ',') {
        const afterCommaIdx = skipJsonWs(str, nextIdx + 1);
        const afterComma = afterCommaIdx < str.length ? str[afterCommaIdx] : '';
        if (top?.type === 'object') {
          shouldClose = afterComma === '"' || afterComma === '}';
        } else if (top?.type === 'array') {
          shouldClose =
            afterComma === '"' ||
            afterComma === '{' ||
            afterComma === '[' ||
            afterComma === ']' ||
            afterComma === 't' ||
            afterComma === 'f' ||
            afterComma === 'n' ||
            afterComma === '-' ||
            (afterComma >= '0' && afterComma <= '9');
        }
      }

      if (shouldClose) {
        inString = false;
        if (top) {
          top.expecting = 'comma';
        }
        out += '"';
      } else {
        out += '\\"';
      }
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function buildJsonParseError(err, candidate) {
  const rawMsg = err instanceof Error ? err.message : String(err || 'JSON 解析失败');
  const posMatch = rawMsg.match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = Number(posMatch[1]);
    if (Number.isFinite(pos) && pos >= 0) {
      const snippet = candidate.slice(Math.max(0, pos - 60), Math.min(candidate.length, pos + 60));
      console.warn(`[doubao] JSON parse error at ${pos}: ...${snippet}...`);
    }
  }
  const outErr = new Error(`视觉模型返回 JSON 格式异常：${rawMsg}`);
  outErr.isJsonParseError = true;
  return outErr;
}

export function parseJsonFromChatText(rawText) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) {
    const err = new Error('视觉模型返回空响应');
    err.isJsonParseError = true;
    throw err;
  }
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();

  try {
    return JSON.parse(candidate);
  } catch (firstErr) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    const sliced = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;

    if (sliced !== candidate) {
      try {
        return JSON.parse(sliced);
      } catch {
        // continue to repair
      }
    }

    try {
      const repaired = repairJsonCandidate(sliced);
      const parsed = JSON.parse(repaired);
      console.warn('[doubao] Repaired malformed JSON output from VLM');
      return parsed;
    } catch {
      throw buildJsonParseError(firstErr, sliced);
    }
  }
}

async function callDoubaoChatJson({
  apiKey,
  baseUrl,
  visionModel,
  messages,
  maxTokens = 2400,
  timeoutMs = 60000,
  initialTemperature = 0.1,
}) {
  if (!apiKey) {
    throw new Error('未配置火山方舟 API Key，请先在右上角「设置」中填入 ARK API Key。');
  }
  const resolvedModel = String(visionModel || '').trim();
  if (!resolvedModel) {
    throw new Error('未选择豆包视觉分析模型，请先在右上角「设置」中连接并选择视觉模型。');
  }

  const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
  let stripThinking = false;
  let stripResponseFormat = false;
  let stripFrequencyPenalty = false;

  async function postChat(bodyObj) {
    const res = await fetchWithConnectRetry(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(timeoutMs),
      },
      { retryOnSocketReset: true }
    );
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`火山方舟返回非 JSON 响应 (${res.status}): ${text.slice(0, 300)}`);
    }
    return { ok: res.ok, status: res.status, json: parsed, rawText: text };
  }

  let lastJsonErr = null;
  let lastFinishReason = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const effectiveMaxTokens =
      attempt === 0
        ? maxTokens
        : attempt === 1
          ? Math.min(8192, Math.max(maxTokens * 2, 4096))
          : 8192;
    const temperature =
      attempt === 0
        ? initialTemperature
        : attempt === 1
          ? Math.max(0.25, initialTemperature)
          : Math.max(0.4, initialTemperature);
    const frequencyPenalty = attempt === 0 ? undefined : attempt === 1 ? 0.2 : 0.4;
    let payload = {
      model: resolvedModel,
      messages,
      temperature,
      max_tokens: effectiveMaxTokens,
      ...(frequencyPenalty !== undefined && !stripFrequencyPenalty
        ? { frequency_penalty: frequencyPenalty }
        : {}),
      ...(stripThinking ? {} : { thinking: { type: 'disabled' } }),
      ...(stripResponseFormat ? {} : { response_format: { type: 'json_object' } }),
    };

    let result = await postChat(payload);

    // Strip optional fields if a specific Doubao VLM doesn't accept thinking / response_format / frequency_penalty
    for (let retry = 0; retry < 3 && !result.ok && result.status === 400; retry++) {
      const errMsg = String(result.json?.error?.message || result.json?.message || '');
      const errCode = String(result.json?.error?.code || '');
      if (/ModelNotOpen/i.test(errCode)) break;
      let stripped = false;
      if (/thinking/i.test(errMsg) && 'thinking' in payload) {
        stripThinking = true;
        const next = { ...payload };
        delete next.thinking;
        payload = next;
        stripped = true;
      } else if (/response_format|json_object/i.test(errMsg) && 'response_format' in payload) {
        stripResponseFormat = true;
        const next = { ...payload };
        delete next.response_format;
        payload = next;
        stripped = true;
      } else if (/frequency_penalty/i.test(errMsg) && 'frequency_penalty' in payload) {
        stripFrequencyPenalty = true;
        const next = { ...payload };
        delete next.frequency_penalty;
        payload = next;
        stripped = true;
      }
      if (!stripped) break;
      result = await postChat(payload);
    }

    if (!result.ok) {
      const errMsg =
        result.json?.error?.message || result.json?.message || result.rawText.slice(0, 360);
      const errCode = result.json?.error?.code || result.status;
      throw new Error(`豆包视觉分析调用失败 [${errCode}]: ${errMsg}`);
    }

    const choice = result.json?.choices?.[0];
    const finishReason = String(choice?.finish_reason || '').toLowerCase();
    lastFinishReason = finishReason;
    const content = choice?.message?.content;
    const textContent = Array.isArray(content)
      ? content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('\n')
      : String(content || '');

    try {
      const parsedJson = parseJsonFromChatText(textContent);
      if (finishReason === 'length' && attempt < 2) {
        console.warn(
          `[doubao] Chat output hit length limit (${effectiveMaxTokens}) on attempt ${attempt + 1}, retrying`
        );
        continue;
      }
      return {
        json: parsedJson,
        model: resolvedModel,
      };
    } catch (err) {
      lastJsonErr = err;
      if (attempt < 2 && (err?.isJsonParseError || finishReason === 'length')) {
        console.warn(
          `[doubao] Retrying chat JSON request (attempt ${attempt + 1}/3, finish_reason=${finishReason || 'unknown'}, length=${textContent.length})`
        );
        continue;
      }
      if (finishReason === 'length') {
        const truncErr = new Error(
          '视觉模型输出超长被截断（可能触发了模型复读或单批文案过多），请点击重试或减少单批图片数量'
        );
        truncErr.isJsonParseError = true;
        throw truncErr;
      }
      throw err;
    }
  }

  if (lastFinishReason === 'length') {
    const truncErr = new Error(
      '视觉模型输出超长被截断（可能触发了模型复读或单批文案过多），请点击重试或减少单批图片数量'
    );
    truncErr.isJsonParseError = true;
    throw truncErr;
  }
  throw lastJsonErr || new Error('视觉模型返回 JSON 解析失败');
}

/**
 * Normalize the headline bounding box returned by the VLM into a [x0, y0, x1, y1]
 * tuple with each value in 0..1 relative to the image.
 */
function normalizeExtractedBbox(raw) {
  let values = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return undefined;
    try {
      values = JSON.parse(text);
    } catch {
      values = text.split(/[\s,]+/);
    }
  }
  if (!Array.isArray(values) || values.length !== 4) return undefined;
  let nums = values.map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  // The prompt asks for 0..1000 normalized coordinates; also accept an already normalized 0..1 box.
  if (nums.some((n) => n > 1.5)) nums = nums.map((n) => n / 1000);
  nums = nums.map((n) => Math.max(0, Math.min(1, n)));
  let [x0, y0, x1, y1] = nums;
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  const width = x1 - x0;
  const height = y1 - y0;
  // Reject degenerate / clearly bogus boxes rather than drawing over the image.
  if (width < 0.02 || height < 0.008) return undefined;
  return [x0, y0, x1, y1].map((n) => Math.round(n * 10000) / 10000);
}

function normalizeExtractedTextColor(raw) {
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

function normalizeExtractedTextAlign(raw) {
  const text = String(raw || '').trim().toLowerCase();
  if (text === 'left' || text === '左对齐' || text === 'left-aligned') return 'left';
  if (text === 'center' || text === 'centre' || text === '居中' || text === 'center-aligned') return 'center';
  if (text === 'right' || text === '右对齐' || text === 'right-aligned') return 'right';
  return undefined;
}

function normalizeExtractedDecorated(raw) {
  if (raw === true || raw === 1) return true;
  if (raw === false || raw === 0) return false;
  const text = String(raw ?? '').trim().toLowerCase();
  if (['true', 'yes', '1', '是'].includes(text)) return true;
  if (['false', 'no', '0', '否'].includes(text)) return false;
  return undefined;
}

/**
 * Use Doubao VLM to extract ALL visible text items & product context from ANY image layout.
 */
export async function extractTextsWithDoubao({
  apiKey,
  baseUrl,
  visionModel,
  imageDataUri,
}) {
  const prompt = buildExtractTextsPrompt();
  const { json, model } = await callDoubaoChatJson({
    apiKey,
    baseUrl,
    visionModel,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageDataUri } },
        ],
      },
    ],
    maxTokens: 6144,
    timeoutMs: 60000,
  });

  const VALID_ROLES = new Set(['headline', 'subtitle', 'callout', 'ui', 'other']);
  const rawItems = Array.isArray(json?.textItems) ? json.textItems : [];
  const textItems = rawItems
    .map((item, idx) => {
      const text = String(item?.text || '').trim();
      if (!text) return null;
      const role = VALID_ROLES.has(item?.role) ? item.role : 'ui';
      const lines = Math.max(
        1,
        Math.min(6, Number(item?.lines) || text.split(/\r?\n/).filter(Boolean).length || 1)
      );
      const bbox = normalizeExtractedBbox(item?.bbox);
      const textColor = normalizeExtractedTextColor(item?.textColor);
      const textAlign = normalizeExtractedTextAlign(item?.textAlign);
      const decorated = normalizeExtractedDecorated(item?.decorated);
      return {
        id: String(item?.id || `t_${idx + 1}`),
        role,
        text,
        lines,
        keepOriginal: Boolean(item?.keepOriginal),
        reason: String(item?.reason || '').trim(),
        ...(bbox ? { bbox } : {}),
        ...(textColor ? { textColor } : {}),
        ...(textAlign ? { textAlign } : {}),
        ...(decorated !== undefined ? { decorated } : {}),
      };
    })
    .filter(Boolean);

  return {
    appContext: String(json?.appContext || '').trim(),
    textItems,
    model,
  };
}

/**
 * Partition translation items into bounded chunks so a large multi-image batch
 * never overflows the chat completion token limit. Headlines and subtitles are
 * placed first so cross-image titles stay grouped together in multi-image mode.
 */
export function chunkItemsForTranslation(items, maxItems = 36, maxChars = 2400) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const itemCost = (it) => String(it?.text || '').length + String(it?.hint || '').length;
  const totalChars = list.reduce((sum, it) => sum + itemCost(it), 0);
  if (list.length <= maxItems && totalChars <= maxChars) {
    return [list];
  }

  const ordered = [
    ...list.filter((it) => it?.role === 'headline' || it?.role === 'subtitle'),
    ...list.filter((it) => it?.role !== 'headline' && it?.role !== 'subtitle'),
  ];

  const chunks = [];
  let current = [];
  let currentChars = 0;

  for (const item of ordered) {
    const cost = itemCost(item);
    if (
      current.length > 0 &&
      (current.length >= maxItems || currentChars + cost > maxChars)
    ) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += cost;
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Batch translate all extracted text items into multiple target languages.
 * Automatically chunks both items and targetLanguages to avoid JSON output truncation.
 */
export async function translateTextsWithDoubao({
  apiKey,
  baseUrl,
  visionModel,
  items = [],
  targetLanguages = [],
  customPrompt = '',
  appContext = '',
  multiImageMode = false,
  retranslate = false,
  previousTranslations = null,
}) {
  const cleanItems = (Array.isArray(items) ? items : []).filter((it) => it && it.id && it.text);
  const cleanLangs = (Array.isArray(targetLanguages) ? targetLanguages : []).filter(
    (l) => l && l.code && l.name
  );
  if (cleanItems.length === 0 || cleanLangs.length === 0) {
    return { translations: {}, model: visionModel || '' };
  }

  const itemChunks = chunkItemsForTranslation(cleanItems);
  const tasks = [];
  for (const itemChunk of itemChunks) {
    const langChunkSize = Math.max(
      1,
      Math.min(6, Math.floor(48 / Math.max(1, itemChunk.length)))
    );
    for (let i = 0; i < cleanLangs.length; i += langChunkSize) {
      tasks.push({
        itemChunk,
        langChunk: cleanLangs.slice(i, i + langChunkSize),
      });
    }
  }

  const mergedTranslations = {};
  let usedModel = visionModel || '';

  const chunkResults = await runWithBoundedConcurrency(tasks, 5, async (task) => {
    const prompt = buildTranslateTextsPrompt({
      items: task.itemChunk,
      targetLanguages: task.langChunk,
      customPrompt,
      appContext,
      multiImageMode: Boolean(multiImageMode),
      retranslate: Boolean(retranslate),
      previousTranslations,
    });
    const { json, model } = await callDoubaoChatJson({
      apiKey,
      baseUrl,
      visionModel,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 4096,
      timeoutMs: 60000,
      initialTemperature: retranslate ? 0.65 : 0.1,
    });
    usedModel = model || usedModel;
    return json?.translations && typeof json.translations === 'object' ? json.translations : {};
  });

  for (const part of chunkResults) {
    for (const [langCode, map] of Object.entries(part || {})) {
      if (map && typeof map === 'object') {
        mergedTranslations[langCode] = {
          ...(mergedTranslations[langCode] || {}),
          ...map,
        };
      }
    }
  }

  return {
    translations: mergedTranslations,
    model: usedModel,
  };
}

/**
 * Use Doubao VLM to compare source and generated images and determine whether localization QC passed.
 */
export async function inspectTranslatedImageWithDoubao({
  apiKey,
  baseUrl,
  visionModel,
  sourceImageDataUri,
  outputImageDataUri,
  targetLanguage,
  lockedPlan = null,
  customPrompt = '',
}) {
  const prompt = buildInspectImagePrompt({
    targetLanguage,
    lockedPlan,
    customPrompt,
  });

  const contentParts = [];
  if (sourceImageDataUri) {
    contentParts.push(
      { type: 'text', text: '图 1（原图）：' },
      { type: 'image_url', image_url: { url: sourceImageDataUri } }
    );
  }
  contentParts.push(
    { type: 'text', text: sourceImageDataUri ? '图 2（生成图）：' : '待质检生成图：' },
    { type: 'image_url', image_url: { url: outputImageDataUri } },
    { type: 'text', text: prompt }
  );

  const { json, model } = await callDoubaoChatJson({
    apiKey,
    baseUrl,
    visionModel,
    messages: [{ role: 'user', content: contentParts }],
    maxTokens: 800,
    timeoutMs: 60000,
  });

  const rawIssues = Array.isArray(json?.issues) ? json.issues : [];
  const issues = rawIssues
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 4);

  const passed = typeof json?.passed === 'boolean' ? json.passed : issues.length === 0;
  let summary = String(json?.summary || '').trim();
  if (!summary) {
    summary = passed
      ? '译文完整清晰，画面与版式符合要求'
      : issues[0] || 'AI 质检发现图文或排版异常';
  }

  return {
    passed,
    summary,
    issues: passed ? [] : issues.length > 0 ? issues : [summary],
    model,
  };
}
