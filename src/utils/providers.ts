import type {
  ModelAvailability,
  ProviderInfo,
  RemoteModelItem,
  RemoteModelsResponse,
  ResolutionTier,
  ServerConfig,
} from '../types';

export const DEFAULT_ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

export const ARK_PROVIDER: ProviderInfo = {
  id: 'doubao',
  name: '豆包 · 火山方舟',
  shortName: '火山方舟',
  engineHint: 'Seedream 图像重绘',
  defaultBaseUrl: DEFAULT_ARK_BASE_URL,
  keyPlaceholder: '输入火山方舟 ARK API Key',
  keyManagementUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
  activationUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement',
};

export function getProviderMeta(serverConfig?: ServerConfig | null): ProviderInfo {
  return serverConfig?.provider ? { ...ARK_PROVIDER, ...serverConfig.provider } : ARK_PROVIDER;
}

export function hasServerApiKey(serverConfig?: ServerConfig | null): boolean {
  return Boolean(serverConfig?.hasServerApiKey);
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
  const visionModels = sortByAvailability((current.visionModels || []).map(applyItem));
  return {
    ...current,
    probed: true,
    imageModels,
    visionModels,
    allModels: [...imageModels, ...visionModels],
  };
}

/**
 * Compute a lightweight non-reversible credential hash so cached model statuses
 * stay bound to a specific (apiKey, baseUrl) without storing raw keys in the cache.
 */
export function hashCredentialFingerprint(apiKey: string, baseUrl: string): string {
  const base = (baseUrl || '').trim() || DEFAULT_ARK_BASE_URL;
  // Keep the legacy "doubao|" prefix so fingerprints cached by earlier versions stay valid
  const raw = `doubao|${(apiKey || '').trim()}|${base}`;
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
  const visionModels = hydrate(fresh.visionModels || []);
  return {
    ...fresh,
    imageModels,
    visionModels,
    allModels: [...imageModels, ...visionModels],
  };
}

export function inferSupportedResolutions(modelId: string): ResolutionTier[] {
  const id = String(modelId || '').toLowerCase();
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

export function getModelInsight(modelId: string): ModelInsight | null {
  const id = String(modelId || '').toLowerCase().trim();
  if (!id) return null;

  if (id.includes('seedream-5-0-flash') || id.includes('seedream-5.0-flash')) {
    return {
      badge: '批量首选',
      badgeTone: 'teal',
      priceLabel: '¥0.12/张',
      ipmLimit: 500,
      ipmLabel: '500 IPM',
      summary: '极速经济版：输入参考图免费，1K~2K 统一 ¥0.12/张（500 IPM），最适合多图多语种批量本地化',
      unitPriceCny: () => 0.12,
      highResPriceWarning: false,
      autoPickPriority: 100,
    };
  }

  if (id.includes('seedream-5-5') || id.includes('seedream-5.5')) {
    return {
      badge: '排版精修',
      badgeTone: 'indigo',
      priceLabel: '¥0.18~0.28/张',
      ipmLimit: 50,
      ipmLabel: '50 IPM 限流',
      summary:
        '最新旗舰：小字与复杂排版更稳；输入图 ¥0.05/张 + 输出图 ¥0.13(≤1.5K)/¥0.23(2K)，合计 ¥0.18~0.28/张，默认 50 IPM',
      unitPriceCny: (tier) => (tier === '2K' || tier === '3K' || tier === '4K' ? 0.28 : 0.18),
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
      summary:
        '专业视觉旗舰：首张参考图免费，输出 1K/1.5K ¥0.30/张、2K ¥0.60/张（500 IPM），成本较高不建议作大批量主力',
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
      summary: '高清大尺寸版本：支持 2K / 3K / 4K 输出（无 1K 档，500 IPM），适合超清竖图或海报',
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
      summary: '上一代高清模型，仅支持 2K / 4K（500 IPM），建议优先使用 5.x 系列',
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
      summary: '上一代模型（支持 1K / 2K / 4K，500 IPM），单价高于 5.0 Flash 且小字排版稳定性偏弱',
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
  let bestScore = getModelInsight(best.id)?.autoPickPriority ?? 50;
  for (let i = 1; i < candidates.length; i++) {
    const score = getModelInsight(candidates[i].id)?.autoPickPriority ?? 50;
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}

export function estimateBatchCostCny(
  modelId: string,
  tier: ResolutionTier,
  count: number
): { unitPrice: number; totalPrice: number } | null {
  if (!count || count <= 0) return null;
  const insight = getModelInsight(modelId);
  if (!insight) return null;
  const unitPrice = insight.unitPriceCny(tier);
  if (!unitPrice || unitPrice <= 0) return null;
  return {
    unitPrice,
    totalPrice: Number((unitPrice * count).toFixed(2)),
  };
}

export interface VisionModelInsight {
  badge: string;
  badgeTone: ModelBadgeTone;
  contextLabel?: string;
  priceLabel: string;
  summary: string;
  /** Preference score for auto-picking default VLM (higher = preferred for OCR + translation) */
  autoPickPriority: number;
}

/**
 * Curated metadata, pricing (per 1M tokens in CNY, [0, 32K] tier), and default auto-pick priority
 * for Volcengine Ark multimodal vision-language models used in screenshot text extraction & translation.
 */
export function getVisionModelInsight(modelId: string): VisionModelInsight {
  const id = String(modelId || '').toLowerCase().trim();

  // --- Doubao Seed 2.2 Series ---
  if (id.includes('doubao-seed-2-2-lite') || id.includes('doubao-seed-2.2-lite')) {
    return {
      badge: '最新轻量',
      badgeTone: 'teal',
      contextLabel: '1M',
      priceLabel: '低价轻量',
      summary: '2.2 代轻量多模态模型，响应快且成本低，适合截图文字提取与批量意译',
      autoPickPriority: 125,
    };
  }
  if (id.includes('doubao-seed-2-2-turbo') || id.includes('doubao-seed-2.2-turbo')) {
    return {
      badge: '最新高速',
      badgeTone: 'indigo',
      contextLabel: '1M',
      priceLabel: '入 ¥3.0 · 出 ¥15.0/百万',
      summary:
        '2.2 代最新全模态高速模型（1M 上下文），识图理解与多语种润色能力强；标准输入 ¥3 / 输出 ¥15 元/百万 tokens',
      autoPickPriority: 102,
    };
  }
  if (id.includes('doubao-seed-2-2-pro') || id.includes('doubao-seed-2.2-pro')) {
    return {
      badge: '最新旗舰',
      badgeTone: 'amber',
      contextLabel: '1M',
      priceLabel: '高阶旗舰',
      summary: '2.2 代顶配旗舰模型，推理与复杂语境理解最强，但用于截图提词成本偏高',
      autoPickPriority: 88,
    };
  }
  if (id.includes('coze-2-2') || id.includes('coze-2.2')) {
    return {
      badge: 'Agent 专项',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥3.0 · 出 ¥15.0/百万',
      summary: '面向 Coding 与 Agent 工作流专项优化的模型，非多语种营销意译首选',
      autoPickPriority: 60,
    };
  }

  // --- Doubao Seed 2.1 Series ---
  if (id.includes('doubao-seed-2-1-lite') || id.includes('doubao-seed-2.1-lite')) {
    return {
      badge: '视觉首选',
      badgeTone: 'teal',
      contextLabel: '1M',
      priceLabel: '入 ¥0.8 · 出 ¥2.7/百万',
      summary:
        '2.1 代轻量三模态主力：识图 OCR 精准、多语种营销意译自然且响应快，入 ¥0.8 / 出 ¥2.7 元/百万 tokens，推荐默认使用',
      autoPickPriority: 120,
    };
  }
  if (id.includes('doubao-seed-2-1-turbo') || id.includes('doubao-seed-2.1-turbo')) {
    return {
      badge: '高质均衡',
      badgeTone: 'indigo',
      contextLabel: '256K',
      priceLabel: '入 ¥3.0 · 出 ¥15.0/百万',
      summary:
        '2.1 代效果与速度平衡版，多模态理解与复杂文案意译更稳，价格仅为 Pro 一半（入 ¥3 / 出 ¥15 元/百万 tokens）',
      autoPickPriority: 98,
    };
  }
  if (id.includes('doubao-seed-2-1-pro') || id.includes('doubao-seed-2.1-pro')) {
    return {
      badge: '旗舰高价',
      badgeTone: 'amber',
      contextLabel: '256K',
      priceLabel: '入 ¥6.0 · 出 ¥30.0/百万',
      summary:
        '2.1 代高阶旗舰，综合与代码推理最强；但单价较高（入 ¥6 / 出 ¥30 元/百万 tokens）且耗时偏长，截图提词优先选 Lite/Turbo',
      autoPickPriority: 86,
    };
  }

  // --- Doubao Seed 2.0 Series ---
  if (id.includes('doubao-seed-2-0-lite') || id.includes('doubao-seed-2.0-lite')) {
    return {
      badge: '均衡推荐',
      badgeTone: 'teal',
      contextLabel: '256K',
      priceLabel: '入 ¥0.6 · 出 ¥3.6/百万',
      summary:
        '2.0 代轻量多模态主力：识图稳定、多语种意译地道且性价比极高（0-32K 区间入 ¥0.6 / 出 ¥3.6 元/百万 tokens）',
      autoPickPriority: 115,
    };
  }
  if (id.includes('doubao-seed-2-0-mini') || id.includes('doubao-seed-2.0-mini')) {
    return {
      badge: '极速省钱',
      badgeTone: 'teal',
      contextLabel: '256K',
      priceLabel: '入 ¥0.2 · 出 ¥2.0/百万',
      summary:
        '2.0 代微型高速模型：延迟极低、价格低至入 ¥0.2 / 出 ¥2.0 元/百万 tokens，适合大批量快速提词与常规语种翻译',
      autoPickPriority: 108,
    };
  }
  if (id.includes('doubao-seed-2-0-pro') || id.includes('doubao-seed-2.0-pro')) {
    return {
      badge: '高阶意译',
      badgeTone: 'indigo',
      contextLabel: '256K',
      priceLabel: '入 ¥3.2 · 出 ¥16.0/百万',
      summary:
        '2.0 代旗舰多模态模型：复杂产品场景理解与小语种营销润色表现优秀（0-32K 区间入 ¥3.2 / 出 ¥16 元/百万 tokens）',
      autoPickPriority: 92,
    };
  }
  if (id.includes('doubao-seed-2-0-code') || id.includes('doubao-seed-2.0-code')) {
    return {
      badge: '编程专项',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥3.2 · 出 ¥16.0/百万',
      summary: '面向代码生成与 UI 稿转代码优化，非多语种本地化翻译首选',
      autoPickPriority: 58,
    };
  }

  // --- Doubao Seed 1.8 & 1.6 Series ---
  if (id.includes('doubao-seed-1-8') || id.includes('doubao-seed-1.8')) {
    return {
      badge: '稳定主力',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.8 · 出 ¥2.0~8.0/百万',
      summary: '上一代成熟多模态模型，OCR 识别与结构化 JSON 输出稳定，性价比不错',
      autoPickPriority: 82,
    };
  }
  if (id.includes('doubao-seed-1-6-flash') || id.includes('doubao-seed-1.6-flash')) {
    return {
      badge: '轻量极速',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.15 · 出 ¥1.5/百万',
      summary: '1.6 代极速低价版（入 ¥0.15 / 出 ¥1.5 元/百万 tokens），响应极快，复杂营销意译略弱于 2.x',
      autoPickPriority: 78,
    };
  }
  if (id.includes('doubao-seed-1-6-lite') || id.includes('doubao-seed-1.6-lite')) {
    return {
      badge: '上一代轻量',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.3 · 出 ¥1.8/百万',
      summary: '1.6 代轻量多模态版（入 ¥0.3 / 出 ¥1.8 元/百万 tokens），适合常规图文提词',
      autoPickPriority: 74,
    };
  }
  if (id.includes('doubao-seed-1-6-vision') || id.includes('doubao-seed-1.6-vision')) {
    return {
      badge: '专项视觉',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.8 · 出 ¥8.0/百万',
      summary: '1.6 代视觉理解专项版，擅长界面与图表 OCR，正逐步由 2.x 系列替代',
      autoPickPriority: 70,
    };
  }
  if (id.includes('doubao-seed-1-6-thinking') || id.includes('doubao-seed-1.6-thinking')) {
    return {
      badge: '深度思考',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.8 · 出 ¥8.0/百万',
      summary: '1.6 代深度思考版，适合复杂逻辑推理，截图提词场景速度偏慢',
      autoPickPriority: 64,
    };
  }
  if (id.includes('doubao-seed-1-6') || id.includes('doubao-seed-1.6')) {
    return {
      badge: '上一代通用',
      badgeTone: 'slate',
      contextLabel: '256K',
      priceLabel: '入 ¥0.8 · 出 ¥8.0/百万',
      summary: '1.6 代通用多模态模型，能力均衡，建议优先升级使用 2.1/2.0 Lite 系列',
      autoPickPriority: 66,
    };
  }

  // --- Doubao 1.5 / Legacy Vision Series ---
  if (id.includes('1-5-thinking-vision') || id.includes('1.5-thinking-vision')) {
    return {
      badge: '早期视觉思考',
      badgeTone: 'slate',
      contextLabel: '128K',
      priceLabel: '入 ¥3.0 · 出 ¥9.0/百万',
      summary: '1.5 代视觉深度思考模型，已属往期世代，建议优先选择 2.x 系列',
      autoPickPriority: 52,
    };
  }
  if (id.includes('1-5-vision-lite') || id.includes('1.5-vision-lite')) {
    return {
      badge: '早期轻量',
      badgeTone: 'slate',
      contextLabel: '32K',
      priceLabel: '入 ¥1.0 · 出 ¥4.0/百万',
      summary: '1.5 代轻量视觉模型，上下文较小，建议升级至 2.x Lite/Mini',
      autoPickPriority: 48,
    };
  }
  if (id.includes('1-5-vision-pro') || id.includes('1.5-vision-pro')) {
    return {
      badge: '早期视觉',
      badgeTone: 'slate',
      contextLabel: '128K',
      priceLabel: '按量计费',
      summary: '1.5 代旗舰视觉理解模型，已属往期世代，建议升级至 2.x 系列',
      autoPickPriority: 50,
    };
  }
  if (id.includes('doubao-vision')) {
    return {
      badge: '早期版本',
      badgeTone: 'slate',
      contextLabel: '32K',
      priceLabel: '按量计费',
      summary: '早期豆包视觉理解模型，建议优先选用 2.x 系列多模态模型',
      autoPickPriority: 44,
    };
  }

  // --- Third-party Multimodal Models on Ark ---
  if (id.includes('qwen') && id.includes('vl')) {
    return {
      badge: '第三方视觉',
      badgeTone: 'slate',
      contextLabel: '128K',
      priceLabel: '按方舟目录计费',
      summary: '通义千问开源视觉理解模型，支持多语种 OCR 与界面文本解析',
      autoPickPriority: 55,
    };
  }
  if (id.includes('glm-') || id.includes('kimi-')) {
    return {
      badge: '第三方多模态',
      badgeTone: 'slate',
      priceLabel: '按方舟目录计费',
      summary: '第三方多模态理解模型，可作为豆包视觉系列的备选',
      autoPickPriority: 54,
    };
  }

  return {
    badge: '多模态视觉',
    badgeTone: 'slate',
    priceLabel: '按方舟目录计费',
    summary: '支持图像输入与文本输出，可用于截图文案提取与多语种意译',
    autoPickPriority: 40,
  };
}

export function pickPreferredVisionModel(
  visionModels: RemoteModelItem[],
  probed?: boolean
): RemoteModelItem | undefined {
  if (!Array.isArray(visionModels) || visionModels.length === 0) return undefined;
  const candidates = probed
    ? visionModels.filter((m) => m.availability === 'available')
    : visionModels.filter(
        (m) => m.availability !== 'not_open' && m.availability !== 'unavailable'
      );
  if (candidates.length === 0) return undefined;

  let best = candidates[0];
  let bestScore = getVisionModelInsight(best.id).autoPickPriority;
  for (let i = 1; i < candidates.length; i++) {
    const score = getVisionModelInsight(candidates[i].id).autoPickPriority;
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}
