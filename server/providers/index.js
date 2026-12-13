import { PROVIDER_CATALOG } from './base.js';
import {
  translateImageWithDoubao,
  testDoubaoConnection,
  listDoubaoModels,
  testDoubaoImageModel,
  testDoubaoVisionModel,
} from './doubao.js';

export function getProviderCatalog() {
  return PROVIDER_CATALOG;
}

export async function runImageTranslation(providerId, params) {
  switch (providerId) {
    case 'doubao':
    default:
      return translateImageWithDoubao(params);
  }
}

export async function testProviderConnection(providerId, params) {
  switch (providerId) {
    case 'doubao':
    default:
      return testDoubaoConnection(params);
  }
}

export async function listProviderModels(providerId, params) {
  switch (providerId) {
    case 'doubao':
    default:
      return listDoubaoModels(params);
  }
}

export async function testProviderImageModel(providerId, params) {
  switch (providerId) {
    case 'doubao':
    default:
      return testDoubaoImageModel(params);
  }
}

export async function testProviderVisionModel(providerId, params) {
  switch (providerId) {
    case 'doubao':
    default:
      return testDoubaoVisionModel(params);
  }
}
