export type ResolutionTier = '1K' | '1.5K' | '2K' | '3K' | '4K';

export type ProviderId = 'doubao' | 'openai' | 'gemini';

export type TranslationMode = 'one-to-many' | 'many-to-one';

export interface LanguageItem {
  code: string;
  name: string;
  nativeName: string;
  enName: string;
  region?: string;
}

export interface LanguagePreset {
  id: string;
  name: string;
  langCodes: string[];
  createdAt: number;
  updatedAt: number;
}

export interface FineTuningPreset {
  id: string;
  name: string;
  keepWords: string[];
  customPrompt: string;
  createdAt: number;
  updatedAt: number;
}

export interface UploadedImage {
  id: string;
  name: string;
  dataUri: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface TranslationResultItem {
  id: string;
  sourceImageId: string;
  sourceImageName: string;
  sourceDataUri: string;
  sourceWidth?: number;
  sourceHeight?: number;
  language: LanguageItem;
  variantIndex: number;
  resolution: ResolutionTier;
  status: 'queued' | 'loading' | 'success' | 'error';
  outputUrl?: string;
  outputWidth?: number;
  outputHeight?: number;
  rawOutputWidth?: number;
  rawOutputHeight?: number;
  remoteUrl?: string;
  prompt?: string;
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
  category: 'image' | 'other';
  supportedResolutions?: ResolutionTier[];
  availability?: ModelAvailability;
  availabilityMessage?: string;
  available?: boolean;
  probe_ttl?: string;
}

export interface RemoteModelsResponse {
  ok: boolean;
  provider?: ProviderId;
  probed?: boolean;
  latencyMs?: number;
  message: string;
  imageModels: RemoteModelItem[];
  allModels: RemoteModelItem[];
}

export interface ProbeModelsResponse {
  ok: boolean;
  latencyMs?: number;
  results: Record<
    string,
    { availability: ModelAvailability; message?: string; probe_ttl?: string }
  >;
  message?: string;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  shortName?: string;
  engineHint?: string;
  status: 'ready' | 'planned';
  defaultBaseUrl: string;
  keyPlaceholder?: string;
  keyManagementUrl?: string;
  activationUrl?: string;
  supportsProbe?: boolean;
  imageModels: ModelOption[];
}

export interface ServerConfig {
  hasServerApiKey: boolean;
  serverKeys?: Partial<Record<ProviderId, boolean>>;
  defaultProvider: ProviderId;
  defaults: {
    baseUrl: string;
    imageModel: string;
  };
  providers: ProviderInfo[];
}

export interface ProviderProfile {
  apiKey: string;
  baseUrl: string;
  imageModel: string;
  customImageModel: string;
  useCustomModel: boolean;
}

export interface ModelSettings {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  imageModel: string;
  customImageModel: string;
  useCustomModel: boolean;
  watermark: boolean;
  concurrency: number;
  profiles?: Partial<Record<ProviderId, ProviderProfile>>;
}

export interface HistoryTask {
  id: string;
  createdAt: number;
  mode?: TranslationMode;
  model: string;
  resolution: ResolutionTier;
  sourceThumb: string;
  sourceDataUri?: string;
  sourceName: string;
  sourceImages?: Array<{
    id: string;
    name: string;
    thumb: string;
    dataUri?: string;
    width: number;
    height: number;
  }>;
  keepWords?: string | string[];
  customPrompt?: string;
  languages: LanguageItem[];
  results: Array<{
    id: string;
    sourceImageId: string;
    sourceImageName: string;
    language: LanguageItem;
    variantIndex: number;
    resolution: ResolutionTier;
    status?: 'queued' | 'loading' | 'success' | 'error';
    error?: string;
    outputUrl?: string;
    outputWidth?: number;
    outputHeight?: number;
    rawOutputWidth?: number;
    rawOutputHeight?: number;
    prompt?: string;
    model?: string;
    durationMs?: number;
  }>;
}
