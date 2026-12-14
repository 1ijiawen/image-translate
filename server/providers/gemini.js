/**
 * Google Gemini (Nano Banana / Gemini Native Image Editing) Provider.
 */

import {
  inferGeminiResolutions,
  getGeminiReleaseDateMap,
  sortGeminiModelsByReleaseTime,
  parseDataUri,
  buildTranslationPrompt,
  getCachedModelList,
  setCachedModelList,
  getCachedProbeResult,
  setCachedProbeResult,
} from './base.js';

function normalizeBaseUrl(url) {
  const clean = (url || 'https://generativelanguage.googleapis.com/v1beta').trim();
  return clean.replace(/\/+$/, '');
}

function stripModelPrefix(name) {
  return String(name || '').replace(/^models\//, '').trim();
}

function classifyGeminiModel(raw) {
  const id = stripModelPrefix(raw?.name || raw?.id);
  const idLower = id.toLowerCase();
  const displayName = raw?.displayName || id;
  const methods = Array.isArray(raw?.supportedGenerationMethods)
    ? raw.supportedGenerationMethods
    : [];

  const canGenerateContent =
    methods.length === 0 || methods.includes('generateContent');

  const isImageGen =
    canGenerateContent &&
    (idLower.includes('-image') ||
      idLower.includes('nano-banana') ||
      idLower.includes('image-generation'));

  if (!isImageGen) return null;

  return {
    id,
    name: displayName,
    domain: 'ImageGeneration',
    ownedBy: 'google',
    created: 0,
    category: 'image',
    supportedResolutions: inferGeminiResolutions(id),
    availability: 'available',
    availabilityMessage: 'API Key 可访问',
  };
}

export async function translateImageWithGemini({
  apiKey,
  baseUrl,
  imageModel,
  imageDataUri,
  targetLanguage,
  resolution = '1K',
  keepWords = '',
  customPrompt = '',
}) {
  if (!apiKey) {
    throw new Error('未配置 Google Gemini API Key，请先在「API 与模型配置」中填入 Key。');
  }

  const resolvedBaseUrl = normalizeBaseUrl(baseUrl);
  const resolvedImageModel = stripModelPrefix(imageModel);

  if (!resolvedImageModel) {
    throw new Error('未选择 Gemini 图像模型。');
  }

  const prompt = buildTranslationPrompt({
    targetLanguage,
    keepWords,
    customPrompt,
  });

  const { mimeType, base64 } = parseDataUri(imageDataUri);
  const endpoint = `${resolvedBaseUrl}/models/${encodeURIComponent(
    resolvedImageModel
  )}:generateContent`;

  const makePayload = (includeImageConfig) => ({
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: base64 } },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['IMAGE'],
      ...(includeImageConfig && ['1K', '2K', '4K'].includes(resolution)
        ? { imageConfig: { imageSize: resolution } }
        : {}),
    },
  });

  async function postGenerate(payload) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Gemini 返回非 JSON 响应 (${res.status}): ${text.slice(0, 300)}`);
    }
    return { ok: res.ok, status: res.status, json: parsed, rawText: text };
  }

  let result = await postGenerate(makePayload(true));

  // Fallback without imageConfig if the specific Gemini model doesn't accept imageSize
  if (!result.ok && result.status === 400) {
    const errMsg = String(result.json?.error?.message || '').toLowerCase();
    if (errMsg.includes('imageconfig') || errMsg.includes('imagesize') || errMsg.includes('unknown name')) {
      result = await postGenerate(makePayload(false));
    }
  }

  if (!result.ok) {
    const errMsg = result.json?.error?.message || result.rawText.slice(0, 320);
    const errCode = result.json?.error?.status || result.status;
    throw new Error(`Gemini 图像生成失败 [${errCode}]: ${errMsg}`);
  }

  const parts = result.json?.candidates?.[0]?.content?.parts || [];
  const imagePart = parts.find((p) => p?.inlineData?.data);
  if (!imagePart?.inlineData?.data) {
    throw new Error('Gemini 未返回图片输出，请确认所选模型为支持图像生成的 Gemini Image 模型。');
  }

  return {
    remoteUrl: null,
    b64Json: imagePart.inlineData.data,
    size: resolution,
    prompt,
    model: resolvedImageModel,
  };
}

export async function listGeminiModels({ apiKey, baseUrl, forceRefresh = false }) {
  const startedAt = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'gemini',
      probed: true,
      latencyMs: 0,
      message: '请先输入 Google Gemini API Key',
      imageModels: [],
      allModels: [],
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  const releaseDateMap = await getGeminiReleaseDateMap();

  if (!forceRefresh) {
    const cached = getCachedModelList('gemini', apiKey, normalizedUrl);
    if (cached) {
      return {
        ...cached,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  const endpoint = `${normalizedUrl}/models?pageSize=200`;
  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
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
        provider: 'gemini',
        probed: true,
        latencyMs,
        message:
          response.status === 400 || response.status === 401 || response.status === 403
            ? `鉴权失败 (${response.status})：${errDetail || 'API Key 无效或无权限'}`
            : `拉取模型列表失败 (${response.status})：${errDetail}`,
        imageModels: [],
        allModels: [],
      };
    }

    const data = await response.json().catch(() => ({}));
    const rawList = Array.isArray(data?.models) ? data.models : [];
    const imageModels = sortGeminiModelsByReleaseTime(
      rawList.map(classifyGeminiModel).filter((m) => m && m.id),
      releaseDateMap
    );

    const payload = {
      ok: true,
      provider: 'gemini',
      probed: true,
      latencyMs,
      message:
        imageModels.length > 0
          ? `已连接 Google Gemini，发现 ${imageModels.length} 个图像模型`
          : '认证通过，但未检测到支持的图像模型',
      imageModels,
      allModels: imageModels,
    };

    setCachedModelList('gemini', apiKey, normalizedUrl, payload);
    return payload;
  } catch (err) {
    return {
      ok: false,
      provider: 'gemini',
      probed: true,
      latencyMs: Date.now() - startedAt,
      message: `网络请求失败：${err.message}`,
      imageModels: [],
      allModels: [],
    };
  }
}

export async function testGeminiModel({ apiKey, baseUrl, modelId, forceRefresh = false }) {
  const startedAt = Date.now();
  const target = stripModelPrefix(modelId);
  if (!apiKey || !target) {
    return {
      ok: false,
      availability: 'unknown',
      latencyMs: 0,
      message: !apiKey ? '请先输入 Google Gemini API Key' : '请先选择模型 ID',
    };
  }

  const normalizedUrl = normalizeBaseUrl(baseUrl);
  if (!forceRefresh) {
    const cached = getCachedProbeResult('gemini', apiKey, normalizedUrl, target);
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
    const response = await fetch(
      `${normalizedUrl}/models/${encodeURIComponent(target)}`,
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(10000),
      }
    );
    const latencyMs = Date.now() - startedAt;

    if (response.ok) {
      const probe_ttl = setCachedProbeResult('gemini', apiKey, normalizedUrl, target, {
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
    const probe_ttl = setCachedProbeResult('gemini', apiKey, normalizedUrl, target, {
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
