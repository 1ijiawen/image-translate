import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ARK_BASE_URL, PROVIDER_INFO } from './providers/base.js';
import {
  translateImageWithDoubao,
  extractTextsWithDoubao,
  translateTextsWithDoubao,
  inspectTranslatedImageWithDoubao,
  testDoubaoConnection,
  listDoubaoModels,
  probeDoubaoModels,
  testDoubaoImageModel,
  testDoubaoVisionModel,
} from './providers/doubao.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

function getServerEnvKey() {
  return (process.env.ARK_API_KEY || '').trim();
}

function getServerEnvBaseUrl() {
  return (process.env.ARK_BASE_URL || '').trim();
}

function resolveCredentials(apiKey, baseUrl) {
  return {
    apiKey: (apiKey && String(apiKey).trim()) || getServerEnvKey(),
    baseUrl: (baseUrl && String(baseUrl).trim()) || getServerEnvBaseUrl() || DEFAULT_ARK_BASE_URL,
  };
}

/**
 * Fetch remote image in memory and convert directly to Data URI (zero disk writes).
 */
async function resolveOutputDataUri({ remoteUrl, b64Json }) {
  if (b64Json) {
    return `data:image/png;base64,${b64Json}`;
  }
  if (remoteUrl) {
    const res = await fetch(remoteUrl, { signal: AbortSignal.timeout(45000) });
    if (!res.ok) {
      throw new Error(`拉取生成图片失败 (${res.status})`);
    }
    const contentType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
    const mime = contentType.startsWith('image/') ? contentType : 'image/png';
    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString('base64');
    return `data:${mime};base64,${base64}`;
  }
  throw new Error('模型未返回有效图片数据');
}

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, stateless: true });
});

// Server default config (never expose raw server API keys)
app.get('/api/config', (_req, res) => {
  res.json({
    hasServerApiKey: Boolean(getServerEnvKey()),
    defaults: {
      baseUrl: getServerEnvBaseUrl() || DEFAULT_ARK_BASE_URL,
      imageModel: (process.env.ARK_IMAGE_MODEL || '').trim(),
      visionModel: (process.env.ARK_VISION_MODEL || '').trim(),
    },
    provider: PROVIDER_INFO,
  });
});

// Test Ark connectivity (fast discovery)
app.post('/api/test-connection', async (req, res) => {
  try {
    const { apiKey, baseUrl } = req.body || {};
    const result = await testDoubaoConnection(resolveCredentials(apiKey, baseUrl));
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message || '连接测试失败' });
  }
});

// Fast dynamic model discovery (6h TTL cache; pass forceRefresh=true to bypass)
app.post('/api/models', async (req, res) => {
  try {
    const { apiKey, baseUrl, probe = false, forceRefresh = false } = req.body || {};
    const result = await listDoubaoModels({
      ...resolveCredentials(apiKey, baseUrl),
      probe: Boolean(probe),
      forceRefresh: Boolean(forceRefresh),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      probed: false,
      latencyMs: 0,
      message: err.message || '获取模型列表失败',
      imageModels: [],
      visionModels: [],
      allModels: [],
    });
  }
});

// Async batch availability probe (max 5 concurrency, 24h TTL cache)
app.post('/api/models/probe', async (req, res) => {
  try {
    const {
      apiKey,
      baseUrl,
      imageModelIds = [],
      visionModelIds = [],
      forceRefresh = false,
    } = req.body || {};
    const result = await probeDoubaoModels({
      ...resolveCredentials(apiKey, baseUrl),
      imageModelIds: Array.isArray(imageModelIds) ? imageModelIds : [],
      visionModelIds: Array.isArray(visionModelIds) ? visionModelIds : [],
      forceRefresh: Boolean(forceRefresh),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      latencyMs: 0,
      results: {},
      message: err.message || '批量探测失败',
    });
  }
});

// Zero-cost probe whether a selected image model or custom Endpoint ID is activated
app.post('/api/test-image-model', async (req, res) => {
  try {
    const { apiKey, baseUrl, imageModel } = req.body || {};
    const result = await testDoubaoImageModel({
      ...resolveCredentials(apiKey, baseUrl),
      imageModel,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      availability: 'unknown',
      message: err.message || '图像模型检测失败',
    });
  }
});

// Zero-cost probe whether a selected vision/chat model is activated
app.post('/api/test-vision-model', async (req, res) => {
  try {
    const { apiKey, baseUrl, visionModel } = req.body || {};
    const result = await testDoubaoVisionModel({
      ...resolveCredentials(apiKey, baseUrl),
      visionModel,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      availability: 'unknown',
      message: err.message || '视觉模型检测失败',
    });
  }
});

// Extract ALL visible text items & product context from ANY image layout via Doubao VLM
app.post('/api/extract-texts', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      apiKey,
      baseUrl,
      visionModel,
      imageDataUri,
    } = req.body || {};

    if (!imageDataUri || typeof imageDataUri !== 'string') {
      return res.status(400).json({ error: '缺少源图片数据 (imageDataUri)' });
    }
    const creds = resolveCredentials(apiKey, baseUrl);
    const effectiveVisionModel =
      (visionModel && String(visionModel).trim()) || (process.env.ARK_VISION_MODEL || '').trim();
    if (!effectiveVisionModel) {
      return res
        .status(400)
        .json({ error: '请先在「API 与模型配置 → 视觉分析」中选择已开通的视觉分析模型' });
    }

    const extracted = await extractTextsWithDoubao({
      apiKey: creds.apiKey,
      baseUrl: creds.baseUrl,
      visionModel: effectiveVisionModel,
      imageDataUri,
    });

    res.json({
      ...extracted,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[extract-texts error]', err);
    res.status(500).json({
      error: err.message || '图片文案提取失败',
      durationMs: Date.now() - startedAt,
    });
  }
});

// Batch translate extracted text items across target languages
app.post('/api/translate-texts', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      apiKey,
      baseUrl,
      visionModel,
      items = [],
      targetLanguages = [],
      customPrompt = '',
      appContext = '',
    } = req.body || {};

    const creds = resolveCredentials(apiKey, baseUrl);
    const effectiveVisionModel =
      (visionModel && String(visionModel).trim()) || (process.env.ARK_VISION_MODEL || '').trim();
    if (!effectiveVisionModel) {
      return res
        .status(400)
        .json({ error: '请先在「API 与模型配置 → 视觉分析」中选择已开通的视觉分析模型' });
    }

    const result = await translateTextsWithDoubao({
      apiKey: creds.apiKey,
      baseUrl: creds.baseUrl,
      visionModel: effectiveVisionModel,
      items,
      targetLanguages,
      customPrompt,
      appContext,
    });

    res.json({
      ...result,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[translate-texts error]', err);
    res.status(500).json({
      error: err.message || '文案批量翻译失败',
      durationMs: Date.now() - startedAt,
    });
  }
});

// Stateless image translation endpoint (in-memory only, zero files written to server disk)
app.post('/api/translate-image', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      apiKey,
      baseUrl,
      imageModel,
      imageDataUri,
      targetLanguage,
      resolution = '2K',
      sourceWidth,
      sourceHeight,
      matchSourceSize = true,
      watermark = false,
      customPrompt = '',
      lockedPlan = null,
    } = req.body || {};

    if (!imageDataUri || typeof imageDataUri !== 'string') {
      return res.status(400).json({ error: '缺少源图片数据 (imageDataUri)' });
    }
    if (!targetLanguage || !targetLanguage.code || !targetLanguage.name) {
      return res.status(400).json({ error: '缺少目标语言配置 (targetLanguage)' });
    }

    const creds = resolveCredentials(apiKey, baseUrl);
    const effectiveImageModel =
      (imageModel && String(imageModel).trim()) || (process.env.ARK_IMAGE_MODEL || '').trim();

    if (!effectiveImageModel) {
      return res
        .status(400)
        .json({ error: '请先在「API 与模型配置」中绑定 API Key 并选择图像翻译模型' });
    }

    const rawResult = await translateImageWithDoubao({
      apiKey: creds.apiKey,
      baseUrl: creds.baseUrl,
      imageModel: effectiveImageModel,
      imageDataUri,
      targetLanguage,
      resolution,
      sourceWidth: Number(sourceWidth) || 0,
      sourceHeight: Number(sourceHeight) || 0,
      matchSourceSize: matchSourceSize !== false,
      watermark,
      customPrompt,
      lockedPlan,
    });

    const outputDataUri = await resolveOutputDataUri({
      remoteUrl: rawResult.remoteUrl,
      b64Json: rawResult.b64Json,
    });

    const id = `tr_${targetLanguage.code}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    res.json({
      id,
      outputUrl: outputDataUri,
      size: rawResult.size,
      requestedSize: rawResult.requestedSize || null,
      sizeMode: rawResult.sizeMode || null,
      prompt: rawResult.prompt,
      model: rawResult.model,
      resolution,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[translate-image error]', err);
    const isRateLimit = Boolean(
      err?.status === 429 ||
        err?.isRateLimit ||
        (typeof err?.message === 'string' && err.message.includes('[429]'))
    );
    res.status(isRateLimit ? 429 : 500).json({
      error: err.message || '图片翻译生成失败',
      isRateLimit,
      retryAfterMs: Number(err?.retryAfterMs) || 0,
      durationMs: Date.now() - startedAt,
    });
  }
});

// AI quality-check endpoint comparing source image, translated output, and locked plan
app.post('/api/inspect-image', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      apiKey,
      baseUrl,
      visionModel,
      sourceImageDataUri = '',
      outputImageDataUri,
      targetLanguage,
      lockedPlan = null,
      customPrompt = '',
    } = req.body || {};

    if (!outputImageDataUri || typeof outputImageDataUri !== 'string') {
      return res.status(400).json({ error: '缺少生成图片数据 (outputImageDataUri)' });
    }
    if (!targetLanguage || !targetLanguage.code || !targetLanguage.name) {
      return res.status(400).json({ error: '缺少目标语言配置 (targetLanguage)' });
    }

    const creds = resolveCredentials(apiKey, baseUrl);
    const effectiveVisionModel =
      (visionModel && String(visionModel).trim()) || (process.env.ARK_VISION_MODEL || '').trim();
    if (!effectiveVisionModel) {
      return res
        .status(400)
        .json({ error: '请先在「API 与模型配置 → 视觉分析」中选择已开通的视觉分析模型' });
    }

    const result = await inspectTranslatedImageWithDoubao({
      apiKey: creds.apiKey,
      baseUrl: creds.baseUrl,
      visionModel: effectiveVisionModel,
      sourceImageDataUri: typeof sourceImageDataUri === 'string' ? sourceImageDataUri : '',
      outputImageDataUri,
      targetLanguage,
      lockedPlan,
      customPrompt,
    });

    res.json({
      ...result,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[inspect-image error]', err);
    res.status(500).json({
      error: err.message || '图片质检失败',
      durationMs: Date.now() - startedAt,
    });
  }
});

// Serve built SPA in production mode
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, HOST, () => {
  console.log(`[ImageTranslate Server] Stateless mode running at http://${HOST}:${PORT}`);
});
