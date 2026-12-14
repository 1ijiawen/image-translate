import { PROVIDER_CATALOG } from './base.js';
import {
  translateImageWithDoubao,
  testDoubaoConnection,
  listDoubaoModels,
  probeDoubaoModels,
  testDoubaoImageModel,
} from './doubao.js';
import {
  translateImageWithOpenAI,
  listOpenAIModels,
  testOpenAIModel,
} from './openai.js';
import {
  translateImageWithGemini,
  listGeminiModels,
  testGeminiModel,
} from './gemini.js';

export function normalizeProviderId(providerId) {
  const id = String(providerId || 'doubao').toLowerCase().trim();
  if (id === 'chatgpt' || id === 'openai') return 'openai';
  if (id === 'gemini' || id === 'google') return 'gemini';
  return 'doubao';
}

export function getProviderCatalog() {
  return PROVIDER_CATALOG;
}

export function getProviderDefaultBaseUrl(providerId) {
  const id = normalizeProviderId(providerId);
  const found = PROVIDER_CATALOG.find((p) => p.id === id);
  return found?.defaultBaseUrl || 'https://ark.cn-beijing.volces.com/api/v3';
}

export async function runImageTranslation(providerId, params) {
  switch (normalizeProviderId(providerId)) {
    case 'openai':
      return translateImageWithOpenAI(params);
    case 'gemini':
      return translateImageWithGemini(params);
    case 'doubao':
    default:
      return translateImageWithDoubao(params);
  }
}

export async function testProviderConnection(providerId, params) {
  switch (normalizeProviderId(providerId)) {
    case 'openai':
      return listOpenAIModels(params);
    case 'gemini':
      return listGeminiModels(params);
    case 'doubao':
    default:
      return testDoubaoConnection(params);
  }
}

export async function listProviderModels(providerId, params) {
  switch (normalizeProviderId(providerId)) {
    case 'openai':
      return listOpenAIModels(params);
    case 'gemini':
      return listGeminiModels(params);
    case 'doubao':
    default:
      return listDoubaoModels(params);
  }
}

export async function probeProviderModels(providerId, params) {
  switch (normalizeProviderId(providerId)) {
    case 'doubao':
      return probeDoubaoModels(params);
    case 'openai':
    case 'gemini':
    default:
      return { ok: true, latencyMs: 0, results: {} };
  }
}

export async function testProviderImageModel(providerId, params) {
  switch (normalizeProviderId(providerId)) {
    case 'openai':
      return testOpenAIModel({ ...params, modelId: params.imageModel });
    case 'gemini':
      return testGeminiModel({ ...params, modelId: params.imageModel });
    case 'doubao':
    default:
      return testDoubaoImageModel(params);
  }
}
