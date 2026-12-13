import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  getProviderCatalog,
  runImageTranslation,
  testProviderConnection,
  listProviderModels,
  testProviderImageModel,
  testProviderVisionModel,
} from './providers/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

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
      throw new Error(`拉取豆包生成图片失败 (${res.status})`);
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

// Server default config (never expose raw server API key)
app.get('/api/config', (_req, res) => {
  res.json({
    hasServerApiKey: Boolean(process.env.ARK_API_KEY && process.env.ARK_API_KEY.trim()),
    defaultProvider: 'doubao',
    defaults: {
      baseUrl: process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3',
      imageModel: process.env.ARK_IMAGE_MODEL || '',
      visionModel: process.env.ARK_VISION_MODEL || '',
    },
    providers: getProviderCatalog(),
  });
});

// Test provider connectivity (also returns live models list)
app.post('/api/test-connection', async (req, res) => {
  try {
    const { provider = 'doubao', apiKey, baseUrl } = req.body || {};
    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';

    const result = await testProviderConnection(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message || '连接测试失败' });
  }
});

// List available models dynamically using bound API Key
app.post('/api/models', async (req, res) => {
  try {
    const { provider = 'doubao', apiKey, baseUrl } = req.body || {};
    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';

    const result = await listProviderModels(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err.message || '获取模型列表失败',
      imageModels: [],
      visionModels: [],
      allModels: [],
    });
  }
});

// Zero-cost probe whether a selected image generation model is activated
app.post('/api/test-image-model', async (req, res) => {
  try {
    const { provider = 'doubao', apiKey, baseUrl, imageModel } = req.body || {};
    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';

    const result = await testProviderImageModel(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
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

// Verify whether a selected vision model is activated and supports image input
app.post('/api/test-vision-model', async (req, res) => {
  try {
    const { provider = 'doubao', apiKey, baseUrl, visionModel } = req.body || {};
    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';

    const result = await testProviderVisionModel(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
      visionModel,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message || '视觉模型检测失败' });
  }
});

// Stateless image translation endpoint (in-memory only, zero files written to server disk)
app.post('/api/translate-image', async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      provider = 'doubao',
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
    } = req.body || {};

    if (!imageDataUri || typeof imageDataUri !== 'string') {
      return res.status(400).json({ error: '缺少源图片数据 (imageDataUri)' });
    }
    if (!targetLanguage || !targetLanguage.code || !targetLanguage.name) {
      return res.status(400).json({ error: '缺少目标语言配置 (targetLanguage)' });
    }

    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';
    const effectiveImageModel =
      (imageModel && imageModel.trim()) ||
      process.env.ARK_IMAGE_MODEL ||
      '';
    const effectiveVisionModel =
      (visionModel && visionModel.trim()) ||
      process.env.ARK_VISION_MODEL ||
      '';

    if (!effectiveImageModel) {
      return res.status(400).json({ error: '请先在「API 与模型配置」中绑定 API Key 并拉取选择图像翻译模型' });
    }

    const rawResult = await runImageTranslation(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
      imageModel: effectiveImageModel,
      visionModel: effectiveVisionModel,
      imageDataUri,
      targetLanguage,
      resolution,
      watermark,
      keepWords,
      customPrompt,
      useVisionAssist,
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
      prompt: rawResult.prompt,
      textPairs: rawResult.textPairs || [],
      model: rawResult.model,
      resolution,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[translate-image error]', err);
    res.status(500).json({
      error: err.message || '图片翻译生成失败',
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
