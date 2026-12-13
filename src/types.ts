export type ResolutionTier = '1K' | '1.5K' | '2K' | '3K' | '4K';

export interface LanguageItem {
  code: string;
  name: string;
  nativeName: string;
  enName: string;
  region?: string;
}

export interface UploadedImage {
  id: string;
  name: string;
  dataUri: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface TextPair {
  original: string;
  translated: string;
  area?: string;
}

export interface TranslationResultItem {
  id: string;
  sourceImageId: string;
  sourceImageName: string;
  sourceDataUri: string;
  language: LanguageItem;
  variantIndex: number;
  resolution: ResolutionTier;
  status: 'queued' | 'loading' | 'success' | 'error';
  outputUrl?: string;
  remoteUrl?: string;
  prompt?: string;
  textPairs?: TextPair[];
  model?: string;
  durationMs?: number;
  error?: string;
  createdAt: number;
}

export interface ModelOption {
  id: string;
  name: string;
  tag?: string;
  description: string;
  supportedResolutions?: ResolutionTier[];
}

export type ModelAvailability = 'available' | 'not_open' | 'unavailable' | 'unknown';

export interface RemoteModelItem {
  id: string;
  name: string;
  domain: string;
  ownedBy: string;
  created: number;
  category: 'image' | 'vision' | 'video' | 'llm' | 'other';
  supportedResolutions?: ResolutionTier[];
  availability?: ModelAvailability;
  availabilityMessage?: string;
}

export interface RemoteModelsResponse {
  ok: boolean;
  message: string;
  imageModels: RemoteModelItem[];
  visionModels: RemoteModelItem[];
  allModels: RemoteModelItem[];
}

export interface ProviderInfo {
  id: string;
  name: string;
  status: 'ready' | 'planned';
  defaultBaseUrl: string;
  imageModels: ModelOption[];
  visionModels: ModelOption[];
}

export interface ServerConfig {
  hasServerApiKey: boolean;
  defaultProvider: string;
  defaults: {
    baseUrl: string;
    imageModel: string;
    visionModel: string;
  };
  providers: ProviderInfo[];
}

export interface ModelSettings {
  provider: string;
  apiKey: string;
  baseUrl: string;
  imageModel: string;
  customImageModel: string;
  useCustomModel: boolean;
  visionModel: string;
  watermark: boolean;
  useVisionAssist: boolean;
  concurrency: number;
}

export interface HistoryTask {
  id: string;
  createdAt: number;
  model: string;
  resolution: ResolutionTier;
  sourceThumb: string;
  sourceDataUri?: string;
  sourceName: string;
  keepWords?: string;
  customPrompt?: string;
  languages: LanguageItem[];
  results: Array<{
    id: string;
    sourceImageId: string;
    sourceImageName: string;
    language: LanguageItem;
    variantIndex: number;
    resolution: ResolutionTier;
    outputUrl: string;
    prompt?: string;
    textPairs?: TextPair[];
    model?: string;
    durationMs?: number;
  }>;
}

export interface SamplePreset {
  id: string;
  title: string;
  langTag: string;
  subtitle: string;
  src: string;
  filename: string;
}
