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
  getCachedModelList,
  setCachedModelList,
  getCachedProbeResult,
  setCachedProbeResult,
  runWithBoundedConcurrency,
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
  keepWords = '',
  customPrompt = '',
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

  const prompt = buildTranslationPrompt({
    targetLanguage,
    keepWords,
    customPrompt,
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
    const res = await fetch(endpoint, {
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
      provider: 'doubao',
      probed: false,
      latencyMs: 0,
      message: '请先输入火山方舟 API Key',
      imageModels: [],
      allModels: [],
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!forceRefresh && !probe) {
    const cached = getCachedModelList('doubao', apiKey, normalizedUrl);
    if (cached) {
      const imageModels = sortArkImageModels(
        cached.imageModels.map((m) => {
          const p = getCachedProbeResult('doubao', apiKey, normalizedUrl, m.id);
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
      const allProbed = imageModels.every(
        (m) => m.availability && m.availability !== 'unknown'
      );
      return {
        ...cached,
        probed: cached.probed || allProbed,
        latencyMs: Date.now() - startedAt,
        imageModels,
        allModels: imageModels,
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
          provider: 'doubao',
          probed: false,
          latencyMs: Date.now() - startedAt,
          message:
            response.status === 401 || response.status === 403
              ? `鉴权失败 (${response.status})：${errDetail || 'API Key 无效或无权限'}`
              : `拉取模型列表失败 (${response.status})：${errDetail}`,
          imageModels: [],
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

    if (probe) {
      const probeRes = await probeDoubaoModels({
        apiKey,
        baseUrl,
        imageModelIds: imageModels.map((m) => m.id),
      });
      for (const m of imageModels) {
        const info = probeRes.results[m.id];
        if (info) {
          m.availability = info.availability;
          m.availabilityMessage = info.message;
          m.available = info.availability === 'available';
          if (info.probe_ttl) m.probe_ttl = info.probe_ttl;
        }
      }
      imageModels = sortArkImageModels(imageModels);
    }

    const latencyMs = Date.now() - startedAt;
    const resultPayload = {
      ok: true,
      provider: 'doubao',
      probed: Boolean(probe),
      latencyMs,
      message:
        imageModels.length > 0
          ? `已连接火山方舟，发现 ${imageModels.length} 个图像模型`
          : '认证通过，但未检测到可用的图像模型（请前往方舟控制台确认权限）',
      imageModels,
      allModels: imageModels,
    };

    setCachedModelList('doubao', apiKey, normalizedUrl, resultPayload);
    return resultPayload;
  } catch (err) {
    return {
      ok: false,
      provider: 'doubao',
      probed: false,
      latencyMs: Date.now() - startedAt,
      message: `网络请求失败：${err.message}`,
      imageModels: [],
      allModels: [],
    };
  }
}

/**
 * Zero-cost batch activation probing for Volcengine Ark image models (5 concurrency, 24h TTL cache).
 */
export async function probeDoubaoModels({
  apiKey,
  baseUrl,
  imageModelIds = [],
  forceRefresh = false,
}) {
  const startedAt = Date.now();
  if (!apiKey) {
    return { ok: false, latencyMs: 0, results: {} };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  const ids = imageModelIds.slice(0, 40);

  const entries = await runWithBoundedConcurrency(ids, MAX_PROBE_CONCURRENCY, async (id) => {
    if (!forceRefresh) {
      const cached = getCachedProbeResult('doubao', apiKey, normalizedUrl, id);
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

    const r = await testDoubaoImageModel({ apiKey, baseUrl: normalizedUrl, imageModel: id });
    const availability = r.availability || 'unknown';
    let probe_ttl = '';
    if (availability !== 'unknown') {
      probe_ttl = setCachedProbeResult('doubao', apiKey, normalizedUrl, id, {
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
