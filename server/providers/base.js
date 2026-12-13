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

export const PROVIDER_CATALOG = [
  {
    id: 'doubao',
    name: '豆包 · 火山方舟',
    status: 'ready',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    imageModels: [],
    visionModels: [],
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
