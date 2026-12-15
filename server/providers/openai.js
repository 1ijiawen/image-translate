/**
 * OpenAI (GPT Image) Image Translation Provider.
 * Also supports OpenAI-compatible gateways via custom Base URL.
 */

import {
  inferOpenAIResolutions,
  sortModelsByReleaseTime,
  parseDataUri,
  buildTranslationPrompt,
  getCachedModelList,
  setCachedModelList,
  getCachedProbeResult,
  setCachedProbeResult,
} from './base.js';

function normalizeBaseUrl(url) {
  const clean = (url || 'https://api.openai.com/v1').trim();
  return clean.replace(/\/+$/, '');
}

function classifyOpenAIModel(raw) {
  const id = String(raw?.id || '').trim();
  const idLower = id.toLowerCase();

  const isImageGen =
    idLower.includes('gpt-image') ||
    idLower.includes('chatgpt-image') ||
    idLower.includes('dall-e');

  if (!isImageGen) return null;

  return {
    id,
    name: id,
    domain: 'ImageEditing',
    ownedBy: raw?.owned_by || 'openai',
    created: typeof raw?.created === 'number' ? raw.created : 0,
    category: 'image',
    supportedResolutions: inferOpenAIResolutions(id),
    availability: 'available',
    availabilityMessage: '账号列表可见',
  };
}

function resolveOpenAISize(resolution, sourceWidth = 0, sourceHeight = 0) {
  // GPT Image supports '1024x1024', '1536x1024', '1024x1536', 'auto'
  if (resolution === '1.5K') {
    if (sourceWidth > 0 && sourceHeight > 0) {
      const ratio = sourceWidth / sourceHeight;
      if (ratio < 0.85) return '1024x1536';
      if (ratio > 1.15) return '1536x1024';
      return '1024x1024';
    }
    return '1536x1024';
  }
  return 'auto';
}

export async function translateImageWithOpenAI({
  apiKey,
  baseUrl,
  imageModel,
  imageDataUri,
  targetLanguage,
  resolution = '1K',
  sourceWidth = 0,
  sourceHeight = 0,
  keepWords = '',
  customPrompt = '',
}) {
  if (!apiKey) {
    throw new Error('未配置 OpenAI API Key，请先在「API 与模型配置」中填入 Key。');
  }

  const resolvedBaseUrl = normalizeBaseUrl(baseUrl);
  const resolvedImageModel = (imageModel || '').trim();

  if (!resolvedImageModel) {
    throw new Error('未选择 OpenAI 图像模型。');
  }

  const prompt = buildTranslationPrompt({
    targetLanguage,
    keepWords,
    customPrompt,
  });

  const { mimeType, buffer } = parseDataUri(imageDataUri);
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';

  const form = new FormData();
  form.append('model', resolvedImageModel);
  form.append('prompt', prompt);
  form.append('size', resolveOpenAISize(resolution, sourceWidth, sourceHeight));
  form.append('image', new Blob([buffer], { type: mimeType }), `source.${ext}`);

  const endpoint = `${resolvedBaseUrl}/images/edits`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(120000),
  });

  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`OpenAI 返回非 JSON 响应 (${res.status}): ${text.slice(0, 300)}`);
  }

  if (!res.ok) {
    const errMsg = parsed?.error?.message || parsed?.message || text.slice(0, 320);
    const errCode = parsed?.error?.code || res.status;
    throw new Error(`OpenAI 图像编辑失败 [${errCode}]: ${errMsg}`);
  }

  const firstItem = parsed?.data?.[0];
  if (!firstItem || (!firstItem.url && !firstItem.b64_json)) {
    throw new Error('OpenAI 未返回有效图片数据，请检查所选模型是否支持 /images/edits。');
  }

  return {
    remoteUrl: firstItem.url || null,
    b64Json: firstItem.b64_json || null,
    size: resolution,
    prompt,
    model: resolvedImageModel,
  };
}

export async function listOpenAIModels({ apiKey, baseUrl, forceRefresh = false }) {
  const startedAt = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'openai',
      probed: true,
      latencyMs: 0,
      message: '请先输入 OpenAI API Key',
      imageModels: [],
      allModels: [],
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!forceRefresh) {
    const cached = getCachedModelList('openai', apiKey, normalizedUrl);
    if (cached) {
      return {
        ...cached,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  const endpoint = `${normalizedUrl}/models`;
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(15000),
    });

    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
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
        provider: 'openai',
        probed: true,
        latencyMs,
        message:
          response.status === 401 || response.status === 403
            ? `鉴权失败 (${response.status})：${errDetail || 'API Key 无效或无权限'}`
            : `拉取模型列表失败 (${response.status})：${errDetail}`,
        imageModels: [],
        allModels: [],
      };
    }

    const data = await response.json().catch(() => ({}));
    const rawList = Array.isArray(data?.data) ? data.data : [];
    const imageModels = sortModelsByReleaseTime(
      rawList.map(classifyOpenAIModel).filter((m) => m && m.id),
      { preferPrefix: 'gpt-image' }
    );

    const payload = {
      ok: true,
      provider: 'openai',
      probed: true,
      latencyMs,
      message:
        imageModels.length > 0
          ? `已连接 OpenAI，发现 ${imageModels.length} 个图像模型`
          : '认证通过，但未检测到 GPT Image 模型',
      imageModels,
      allModels: imageModels,
    };

    setCachedModelList('openai', apiKey, normalizedUrl, payload);
    return payload;
  } catch (err) {
    return {
      ok: false,
      provider: 'openai',
      probed: true,
      latencyMs: Date.now() - startedAt,
      message: `网络请求失败：${err.message}`,
      imageModels: [],
      allModels: [],
    };
  }
}

export async function testOpenAIModel({ apiKey, baseUrl, modelId, forceRefresh = false }) {
  const startedAt = Date.now();
  const target = String(modelId || '').trim();
  if (!apiKey || !target) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: !apiKey ? '请先输入 OpenAI API Key' : '请先选择模型 ID',
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!forceRefresh) {
    const cached = getCachedProbeResult('openai', apiKey, normalizedUrl, target);
    if (cached) {
      return {
        ok: cached.availability === 'available',
        availability: cached.availability,
        latencyMs: 0,
        message: cached.message,
        probe_ttl: cached.probe_ttl,
      };
    }
  }

  try {
    const response = await fetch(`${normalizedUrl}/models/${encodeURIComponent(target)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Date.now() - startedAt;

    if (response.ok) {
      const probe_ttl = setCachedProbeResult('openai', apiKey, normalizedUrl, target, {
        availability: 'available',
        message: `模型可访问（${latencyMs}ms）`,
      });
      return {
        ok: true,
        availability: 'available',
        latencyMs,
        message: `模型可访问（${latencyMs}ms）`,
        probe_ttl,
      };
    }

    const errText = await response.text().catch(() => '');
    let errMsg = errText.slice(0, 200);
    try {
      const parsed = JSON.parse(errText);
      errMsg = parsed?.error?.message || errMsg;
    } catch {
      // ignore
    }
    const availability = response.status === 404 ? 'not_open' : 'unavailable';
    const probe_ttl = setCachedProbeResult('openai', apiKey, normalizedUrl, target, {
      availability,
      message: `校验失败 (${response.status})：${errMsg}`,
    });
    return {
      ok: false,
      availability,
      latencyMs,
      message: `校验失败 (${response.status})：${errMsg}`,
      probe_ttl,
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
