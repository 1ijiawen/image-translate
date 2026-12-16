import type {
  ModelAvailability,
  ModelSettings,
  ProviderId,
  ProviderInfo,
  ProviderProfile,
  RemoteModelItem,
  RemoteModelsResponse,
  ResolutionTier,
  ServerConfig,
} from '../types';

export const PROVIDER_DEFAULTS: Record<ProviderId, ProviderInfo> = {
  doubao: {
    id: 'doubao',
    name: '豆包 · 火山方舟',
    shortName: '火山方舟',
    engineHint: 'Seedream 图像重绘',
    status: 'ready',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: '输入火山方舟 ARK API Key',
    keyManagementUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    activationUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement',
    supportsProbe: true,
    imageModels: [],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    engineHint: 'GPT Image 编辑',
    status: 'ready',
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: '输入 OpenAI API Key',
    keyManagementUrl: 'https://platform.openai.com/api-keys',
    supportsProbe: false,
    imageModels: [],
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    engineHint: 'Nano Banana 原生重绘',
    status: 'ready',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPlaceholder: '输入 Google AI Studio API Key',
    keyManagementUrl: 'https://aistudio.google.com/apikey',
    supportsProbe: false,
    imageModels: [],
  },
};

export const PROVIDER_ORDER: ProviderId[] = ['doubao', 'openai', 'gemini'];

/**
 * Providers exposed in the UI. OpenAI / Gemini integrations are kept in code but hidden for now;
 * add them back here to re-enable.
 */
export const ENABLED_PROVIDERS: ProviderId[] = ['doubao'];

export function isProviderEnabled(id: ProviderId): boolean {
  return ENABLED_PROVIDERS.includes(id);
}

export function normalizeProviderId(id?: string): ProviderId {
  const lower = String(id || 'doubao').toLowerCase().trim();
  if (lower === 'openai' || lower === 'chatgpt') return 'openai';
  if (lower === 'gemini' || lower === 'google') return 'gemini';
  return 'doubao';
}

export function getProviderMeta(
  providerId: ProviderId,
  serverConfig?: ServerConfig | null
): ProviderInfo {
  const fromServer = serverConfig?.providers?.find((p) => p.id === providerId);
  return fromServer ? { ...PROVIDER_DEFAULTS[providerId], ...fromServer } : PROVIDER_DEFAULTS[providerId];
}

export function hasServerKeyForProvider(
  providerId: ProviderId,
  serverConfig?: ServerConfig | null
): boolean {
  if (!serverConfig) return false;
  if (serverConfig.serverKeys && typeof serverConfig.serverKeys[providerId] === 'boolean') {
    return Boolean(serverConfig.serverKeys[providerId]);
  }
  return providerId === 'doubao' && Boolean(serverConfig.hasServerApiKey);
}

export function getEmptyProviderProfile(providerId: ProviderId): ProviderProfile {
  return {
    apiKey: '',
    baseUrl: PROVIDER_DEFAULTS[providerId].defaultBaseUrl,
    imageModel: '',
    customImageModel: '',
    useCustomModel: false,
  };
}

export function getProfileFromSettings(
  settings: ModelSettings,
  providerId: ProviderId
): ProviderProfile {
  const fallback = getEmptyProviderProfile(providerId);
  if (settings.provider === providerId) {
    return {
      apiKey: settings.apiKey ?? '',
      baseUrl: settings.baseUrl || fallback.baseUrl,
      imageModel: settings.imageModel ?? '',
      customImageModel: settings.customImageModel ?? '',
      useCustomModel: Boolean(settings.useCustomModel),
    };
  }
  const stored = settings.profiles?.[providerId];
  if (stored) {
    return {
      ...fallback,
      ...stored,
      baseUrl: stored.baseUrl || fallback.baseUrl,
    };
  }
  return fallback;
}

export function applyProviderProfileToSettings(
  settings: ModelSettings,
  providerId: ProviderId,
  profile: ProviderProfile
): ModelSettings {
  const nextProfiles: Partial<Record<ProviderId, ProviderProfile>> = {
    ...(settings.profiles || {}),
    [settings.provider]: getProfileFromSettings(settings, settings.provider),
    [providerId]: profile,
  };
  return {
    ...settings,
    provider: providerId,
    apiKey: profile.apiKey,
    baseUrl: profile.baseUrl || PROVIDER_DEFAULTS[providerId].defaultBaseUrl,
    imageModel: profile.imageModel,
    customImageModel: profile.customImageModel,
    useCustomModel: profile.useCustomModel,
    profiles: nextProfiles,
  };
}

export function mergeProbeResultsIntoModels(
  current: RemoteModelsResponse,
  results: Record<string, { availability: ModelAvailability; message?: string; probe_ttl?: string }>
): RemoteModelsResponse {
  const rank: Record<ModelAvailability, number> = {
    available: 0,
    unknown: 1,
    not_open: 2,
    unavailable: 3,
  };

  const applyItem = (m: RemoteModelItem): RemoteModelItem => {
    const info = results[m.id];
    if (!info) return m;
    return {
      ...m,
      availability: info.availability,
      availabilityMessage: info.message || m.availabilityMessage,
      available: info.availability === 'available',
      probe_ttl: info.probe_ttl || m.probe_ttl,
    };
  };

  // Preserve all models (including unavailable) ordered by availability tier, then backend release order
  const sortByAvailability = (list: RemoteModelItem[]) =>
    list
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const ra = rank[a.item.availability || 'unknown'] ?? 1;
        const rb = rank[b.item.availability || 'unknown'] ?? 1;
        if (ra !== rb) return ra - rb;
        return a.idx - b.idx;
      })
      .map(({ item }) => item);

  const imageModels = sortByAvailability(current.imageModels.map(applyItem));
  return {
    ...current,
    probed: true,
    imageModels,
    allModels: imageModels,
  };
}

/**
 * Compute a lightweight non-reversible credential hash so cached model statuses
 * stay bound to a specific (provider, apiKey, baseUrl) without storing raw keys in the cache.
 */
export function hashCredentialFingerprint(
  providerId: ProviderId,
  apiKey: string,
  baseUrl: string
): string {
  const base = (baseUrl || '').trim() || PROVIDER_DEFAULTS[providerId].defaultBaseUrl;
  const raw = `${providerId}|${(apiKey || '').trim()}|${base}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Preserve already-known availability statuses from a previous fetch when refreshing /api/models.
 */
export function carryOverAvailability(
  fresh: RemoteModelsResponse,
  previous?: RemoteModelsResponse | null
): RemoteModelsResponse {
  if (!previous?.ok || !fresh.ok) return fresh;
  const prevMap = new Map(previous.allModels.map((m) => [m.id, m]));
  const hydrate = (list: RemoteModelItem[]) =>
    list.map((m) => {
      if (m.availability && m.availability !== 'unknown') return m;
      const old = prevMap.get(m.id);
      if (old?.availability && old.availability !== 'unknown') {
        return {
          ...m,
          availability: old.availability,
          availabilityMessage: old.availabilityMessage,
        };
      }
      return m;
    });
  const imageModels = hydrate(fresh.imageModels);
  return {
    ...fresh,
    imageModels,
    allModels: imageModels,
  };
}

export function inferSupportedResolutions(
  providerId: ProviderId,
  modelId: string
): ResolutionTier[] {
  const id = String(modelId || '').toLowerCase();
  if (providerId === 'openai') {
    return id.includes('gpt-image') ? ['1K', '1.5K'] : ['1K'];
  }
  if (providerId === 'gemini') {
    if (
      id.includes('nano-banana-3') ||
      id.includes('nano-banana-2') ||
      id.includes('gemini-3') ||
      id.includes('pro-image')
    ) {
      return ['1K', '2K', '4K'];
    }
    return ['1K', '2K'];
  }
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
  if (
    id.includes('seedream-5-0-lite') ||
    id.includes('seedream-5.0-lite') ||
    id.includes('seedream-5-0-260128') ||
    id.includes('seedream-5-0')
  ) {
    return ['2K', '3K', '4K'];
  }
  if (id.includes('seedream-4-5') || id.includes('seedream-4.5')) {
    return ['2K', '4K'];
  }
  if (id.includes('seedream-4-0') || id.includes('seedream-4.0')) {
    return ['1K', '2K', '4K'];
  }
  if (id.includes('seedream-3-0') || id.includes('seedream-3.0')) {
    return ['1K', '2K'];
  }
  return ['1K', '2K', '4K'];
}

export type ModelBadgeTone = 'teal' | 'indigo' | 'amber' | 'slate';

export interface ModelInsight {
  badge: string;
  badgeTone: ModelBadgeTone;
  priceLabel: string;
  ipmLimit?: number;
  ipmLabel?: string;
  summary: string;
  /** Reference unit price in CNY for a single 1->1 image translation at the given tier */
  unitPriceCny: (tier: ResolutionTier) => number;
  /** True when >2.61M pixel tiers (e.g. 2K) jump significantly in price */
  highResPriceWarning?: boolean;
  /** Preference score for auto-picking default model (higher = preferred) */
  autoPickPriority: number;
}

export function getModelInsight(
  providerId: ProviderId,
  modelId: string
): ModelInsight | null {
  if (providerId !== 'doubao') return null;
  const id = String(modelId || '').toLowerCase().trim();
  if (!id) return null;

  if (id.includes('seedream-5-0-flash') || id.includes('seedream-5.0-flash')) {
    return {
      badge: '批量首选',
      badgeTone: 'teal',
      priceLabel: '¥0.12/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '速度快、输入图不另收费，适合上百张批量本地化',
      unitPriceCny: () => 0.12,
      highResPriceWarning: false,
      autoPickPriority: 100,
    };
  }

  if (id.includes('seedream-5-5') || id.includes('seedream-5.5')) {
    return {
      badge: '排版精修',
      badgeTone: 'indigo',
      priceLabel: '¥0.18+/张',
      ipmLimit: 50,
      ipmLabel: '50 IPM 限流',
      summary: '小字与复杂排版更稳；输入图 ¥0.05/张，默认 50 IPM 易限流',
      unitPriceCny: (tier) => (tier === '2K' || tier === '3K' || tier === '4K' ? 0.33 : 0.18),
      highResPriceWarning: true,
      autoPickPriority: 80,
    };
  }

  if (id.includes('seedream-5-0-pro') || id.includes('seedream-5.0-pro')) {
    return {
      badge: '高画质高价',
      badgeTone: 'amber',
      priceLabel: '¥0.30~0.60/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '高阶设计模型，2K 档 ¥0.60/张，不建议作百张主力',
      unitPriceCny: (tier) => (tier === '2K' || tier === '3K' || tier === '4K' ? 0.6 : 0.3),
      highResPriceWarning: true,
      autoPickPriority: 40,
    };
  }

  if (
    id.includes('seedream-5-0-lite') ||
    id.includes('seedream-5.0-lite') ||
    id.includes('seedream-5-0-260128') ||
    id.includes('seedream-5-0')
  ) {
    return {
      badge: '2K~4K 高清',
      badgeTone: 'slate',
      priceLabel: '约 ¥0.22/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '支持 2K / 3K / 4K 高清输出（无 1K 档）',
      unitPriceCny: () => 0.22,
      highResPriceWarning: false,
      autoPickPriority: 60,
    };
  }

  if (id.includes('seedream-4-5') || id.includes('seedream-4.5')) {
    return {
      badge: '上一代高清',
      badgeTone: 'slate',
      priceLabel: '约 ¥0.25/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '上一代模型，仅支持 2K / 4K',
      unitPriceCny: () => 0.25,
      highResPriceWarning: false,
      autoPickPriority: 30,
    };
  }

  if (id.includes('seedream-4-0') || id.includes('seedream-4.0')) {
    return {
      badge: '上一代 · 4K',
      badgeTone: 'slate',
      priceLabel: '¥0.20/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '上一代模型（支持 4K），单价高于 5.0 Flash 且文字稳定性较弱',
      unitPriceCny: () => 0.2,
      highResPriceWarning: false,
      autoPickPriority: 20,
    };
  }

  if (id.includes('seedream-3-0') || id.includes('seedream-3.0')) {
    return {
      badge: '早期版本',
      badgeTone: 'slate',
      priceLabel: '—',
      summary: '早期 1K / 2K 版本',
      unitPriceCny: () => 0,
      highResPriceWarning: false,
      autoPickPriority: 10,
    };
  }

  return null;
}

/**
 * Pick the best default image model from a remote model list:
 * Prefer available models; among available (or unprobed) models, prefer bulk-friendly
 * 5.0 Flash over higher-cost / lower-IPM models such as 5.5 or 5.0 Pro.
 */
export function pickPreferredImageModel(
  providerId: ProviderId,
  imageModels: RemoteModelItem[],
  probed?: boolean
): RemoteModelItem | undefined {
  if (!Array.isArray(imageModels) || imageModels.length === 0) return undefined;
  const candidates = probed
    ? imageModels.filter((m) => m.availability === 'available')
    : imageModels.filter(
        (m) => m.availability !== 'not_open' && m.availability !== 'unavailable'
      );
  if (candidates.length === 0) return undefined;

  let best = candidates[0];
  let bestScore = getModelInsight(providerId, best.id)?.autoPickPriority ?? 50;
  for (let i = 1; i < candidates.length; i++) {
    const score = getModelInsight(providerId, candidates[i].id)?.autoPickPriority ?? 50;
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}

export function estimateBatchCostCny(
  providerId: ProviderId,
  modelId: string,
  tier: ResolutionTier,
  count: number
): { unitPrice: number; totalPrice: number } | null {
  if (!count || count <= 0) return null;
  const insight = getModelInsight(providerId, modelId);
  if (!insight) return null;
  const unitPrice = insight.unitPriceCny(tier);
  if (!unitPrice || unitPrice <= 0) return null;
  return {
    unitPrice,
    totalPrice: Number((unitPrice * count).toFixed(2)),
  };
}
