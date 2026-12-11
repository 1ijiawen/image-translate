/**
 * Base provider interface for extensible image translation backends.
 * New providers (e.g., Gemini, OpenAI, Qwen) can implement this contract
 * and register themselves in server/providers/index.js.
 */

export const RESOLUTION_ORDER = ['1K', '1.5K', '2K', '3K', '4K'];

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

export const DOUBAO_IMAGE_MODELS = [
  {
    id: 'doubao-seedream-5-5-261028',
    name: 'Doubao Seedream 5.5',
    tag: '旗舰',
    description: '最新旗舰版本，精细图层与细节保持能力极强，支持 1K/1.5K/2K',
    supportedResolutions: ['1K', '1.5K', '2K'],
  },
  {
    id: 'doubao-seedream-5-0-pro-260628',
    name: 'Doubao Seedream 5.0 Pro',
    tag: '推荐',
    description: '文字重绘与多语言排版精度最强，支持 1K/1.5K/2K',
    supportedResolutions: ['1K', '1.5K', '2K'],
  },
  {
    id: 'doubao-seedream-5-0-flash-260915',
    name: 'Doubao Seedream 5.0 Flash',
    tag: '极速',
    description: '高性价比快速版本，支持 1K/1.5K/2K',
    supportedResolutions: ['1K', '1.5K', '2K'],
  },
  {
    id: 'doubao-seedream-5-0-260128',
    name: 'Doubao Seedream 5.0 Lite',
    tag: '高清',
    description: '支持 2K/3K/4K 高分辨率输出',
    supportedResolutions: ['2K', '3K', '4K'],
  },
  {
    id: 'doubao-seedream-4-5-251128',
    name: 'Doubao Seedream 4.5',
    tag: '稳定',
    description: '排版美感优秀，支持 2K/4K',
    supportedResolutions: ['2K', '4K'],
  },
  {
    id: 'doubao-seedream-4-0-250828',
    name: 'Doubao Seedream 4.0',
    tag: '经典',
    description: '经典通用图生图编辑版本，支持 1K/2K/4K',
    supportedResolutions: ['1K', '2K', '4K'],
  },
];

export const DOUBAO_VISION_MODELS = [
  {
    id: 'doubao-seed-2-1-pro-260915',
    name: 'Doubao Seed 2.1 Pro (多模态)',
    description: '旗舰多模态视觉理解模型',
  },
  {
    id: 'doubao-seed-2-0-pro-260215',
    name: 'Doubao Seed 2.0 Pro (多模态)',
    description: '新一代多模态视觉理解模型',
  },
  {
    id: 'doubao-seed-2-0-lite-260428',
    name: 'Doubao Seed 2.0 Lite (多模态)',
    description: '轻量高速视觉理解模型',
  },
  {
    id: 'doubao-seed-1-6-251015',
    name: 'Doubao Seed 1.6 (多模态)',
    description: '多模态视觉理解与文案提取',
  },
  {
    id: 'doubao-1-5-vision-pro-32k-250115',
    name: 'Doubao 1.5 Vision Pro',
    description: '经典视觉理解模型',
  },
];

export const PROVIDER_CATALOG = [
  {
    id: 'doubao',
    name: '豆包 · 火山方舟',
    status: 'ready',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    imageModels: DOUBAO_IMAGE_MODELS,
    visionModels: DOUBAO_VISION_MODELS,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    status: 'planned',
    defaultBaseUrl: 'https://api.openai.com/v1',
    imageModels: [],
    visionModels: [],
  },
  {
    id: 'gemini',
    name: 'Gemini',
    status: 'planned',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    imageModels: [],
    visionModels: [],
  },
];
