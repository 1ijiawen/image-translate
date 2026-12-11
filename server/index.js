import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  getProviderCatalog,
  runImageTranslation,
  testProviderConnection,
  listProviderModels,
  testProviderVisionModel,
} from './providers/index.js';
import {
  OUTPUTS_DIR,
  ensureStorageDirs,
  saveGeneratedImage,
  saveDataUriImage,
  readHistory,
  appendHistoryEntry,
  deleteHistoryEntry,
  clearHistory,
} from './storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

await ensureStorageDirs();

// Serve locally persisted generated images
app.use('/outputs', express.static(OUTPUTS_DIR, { maxAge: '7d' }));

// Health check endpoint for PaaS platforms (Zeabur / Render / Railway)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Health & server default config (never expose raw server API key)
app.get('/api/config', (_req, res) => {
  res.json({
    hasServerApiKey: Boolean(process.env.ARK_API_KEY && process.env.ARK_API_KEY.trim()),
    defaultProvider: 'doubao',
    defaults: {
      baseUrl: process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3',
      imageModel: process.env.ARK_IMAGE_MODEL || 'doubao-seedream-5-0-pro-260628',
      visionModel: process.env.ARK_VISION_MODEL || 'doubao-seed-2-1-pro-260915',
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

// Main image translation endpoint (1 image x 1 target language x 1 variant)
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

    // If a local /outputs/ path is passed, convert it back to a Data URI for Ark API
    let resolvedImageDataUri = imageDataUri;
    if (imageDataUri.startsWith('/outputs/')) {
      const safeName = path.basename(imageDataUri);
      const localPath = path.join(OUTPUTS_DIR, safeName);
      if (fs.existsSync(localPath)) {
        const buf = fs.readFileSync(localPath);
        const ext = path.extname(safeName).toLowerCase();
        const mime =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
            ? 'image/webp'
            : 'image/png';
        resolvedImageDataUri = `data:${mime};base64,${buf.toString('base64')}`;
      }
    }

    const effectiveKey = (apiKey && apiKey.trim()) || process.env.ARK_API_KEY || '';
    const effectiveBaseUrl =
      (baseUrl && baseUrl.trim()) ||
      process.env.ARK_BASE_URL ||
      'https://ark.cn-beijing.volces.com/api/v3';
    const effectiveImageModel =
      (imageModel && imageModel.trim()) ||
      process.env.ARK_IMAGE_MODEL ||
      'doubao-seedream-5-0-pro-260628';
    const effectiveVisionModel =
      (visionModel && visionModel.trim()) ||
      process.env.ARK_VISION_MODEL ||
      'doubao-seed-2-1-pro-260915';

    const rawResult = await runImageTranslation(provider, {
      apiKey: effectiveKey,
      baseUrl: effectiveBaseUrl,
      imageModel: effectiveImageModel,
      visionModel: effectiveVisionModel,
      imageDataUri: resolvedImageDataUri,
      targetLanguage,
      resolution,
      watermark,
      keepWords,
      customPrompt,
      useVisionAssist,
    });

    const saved = await saveGeneratedImage({
      remoteUrl: rawResult.remoteUrl,
      b64Json: rawResult.b64Json,
      prefix: `tr_${targetLanguage.code}`,
    });

    res.json({
      id: saved.id,
      outputUrl: saved.outputUrl,
      remoteUrl: rawResult.remoteUrl,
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

// History API
app.get('/api/history', async (_req, res) => {
  try {
    const list = await readHistory();
    res.json({ items: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/history', async (req, res) => {
  try {
    const entry = { ...(req.body || {}) };
    if (!entry || !entry.id) {
      return res.status(400).json({ error: '无效的历史记录数据' });
    }
    // Persist full-resolution source image to outputs/ so history zoom compare stays sharp
    if (typeof entry.sourceDataUri === 'string' && entry.sourceDataUri.startsWith('data:image/')) {
      const savedSource = await saveDataUriImage(entry.sourceDataUri, 'src');
      if (savedSource) {
        entry.sourceUrl = savedSource.outputUrl;
      }
      delete entry.sourceDataUri;
    }
    const items = await appendHistoryEntry(entry);
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/history/:id', async (req, res) => {
  try {
    const items = await deleteHistoryEntry(req.params.id);
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/history', async (_req, res) => {
  try {
    const items = await clearHistory();
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve built SPA in production mode
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/outputs/')) {
      return next();
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, HOST, () => {
  console.log(`[ImageTranslate Server] Running at http://${HOST}:${PORT}`);
});
