export type ResolutionTier = '1K' | '1.5K' | '2K' | '3K' | '4K';

export type ExportImageFormat = 'png' | 'jpg' | 'webp';

export type TranslationMode = 'one-to-many' | 'many-to-one';

export type ExtractedTextRole = 'headline' | 'subtitle' | 'callout' | 'ui' | 'other';

/** Horizontal alignment of a text block in the source image. */
export type TextAlign = 'left' | 'center' | 'right';

/** Normalized bounding box [x0, y0, x1, y1], each value in 0..1 relative to the image. */
export type NormalizedBBox = [number, number, number, number];

export type TitleFontWeight = 600 | 700 | 800 | 900;

/**
 * Deterministic title typography shared by every screenshot of the same target language.
 * Sizes are expressed as ratios so the same design survives different output resolutions.
 */
export interface SharedTitleStyle {
  fontId: string;
  fontWeight: number;
  /** Title font size (CSS px) divided by the output image width. */
  fontSizeRatio: number;
  /** Baseline-to-baseline advance divided by the font size. */
  lineHeightRatio: number;
  direction: 'ltr' | 'rtl';
}

export interface ExtractedTextItem {
  id: string;
  role: ExtractedTextRole;
  text: string;
  lines: number;
  keepOriginal: boolean;
  reason?: string;
  /** Headline block geometry returned by the VLM (used by the programmatic title overlay). */
  bbox?: NormalizedBBox;
  /** Main text color reported by the VLM, as #RRGGBB. */
  textColor?: string;
  /** Horizontal alignment reported by the VLM (used by the headline overlay and redraw prompt). */
  textAlign?: TextAlign;
  /** True when the headline uses capsules / strokes / gradients / icons etc. (overlay skips it). */
  decorated?: boolean;
}

export interface ImageTextExtraction {
  appContext: string;
  textItems: ExtractedTextItem[];
  model?: string;
}

export interface LockedTranslationPair {
  source: string;
  target: string;
  role: ExtractedTextRole;
  styleNote?: string;
  bbox?: NormalizedBBox;
  textColor?: string;
  textAlign?: TextAlign;
  decorated?: boolean;
}

export interface LockedTranslationPlan {
  translations: LockedTranslationPair[];
  keepOriginalTerms: string[];
}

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

export interface UploadedImage {
  id: string;
  name: string;
  dataUri: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export type QualityCheckStatus = 'pending' | 'passed' | 'failed' | 'error';

export interface CardEditConfig {
  imageModel: string;
  resolution: ResolutionTier;
  matchSourceSize: boolean;
  sizeFitMode: 'contain-stretch' | 'cover';
  customPrompt: string;
  reviewCopyBeforeRender: boolean;
  autoQcAfterRender: boolean;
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
  prompt?: string;
  model?: string;
  durationMs?: number;
  error?: string;
  customPrompt?: string;
  matchSourceSize?: boolean;
  sizeFitMode?: 'contain-stretch' | 'cover';
  excluded?: boolean;
  /** True only when the user explicitly restores a QC-failed card for export. */
  qcRestoredForExport?: boolean;
  qcStatus?: QualityCheckStatus;
  qcSummary?: string;
  qcIssues?: string[];
  qcModel?: string;
  qcDurationMs?: number;
  createdAt: number;
  /** Shared title style applied when the headline is rendered deterministically (multi-image mode). */
  titleStyle?: SharedTitleStyle;
  titleOverlayApplied?: boolean;
}

export type ModelAvailability = 'available' | 'not_open' | 'unavailable' | 'unknown';

export interface RemoteModelItem {
  id: string;
  name: string;
  domain: string;
  ownedBy: string;
  created: number;
  category: 'image' | 'vision' | 'other';
  supportedResolutions?: ResolutionTier[];
  availability?: ModelAvailability;
  availabilityMessage?: string;
  available?: boolean;
  probe_ttl?: string;
}

export interface RemoteModelsResponse {
  ok: boolean;
  probed?: boolean;
  latencyMs?: number;
  message: string;
  imageModels: RemoteModelItem[];
  visionModels?: RemoteModelItem[];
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
  id: string;
  name: string;
  shortName: string;
  engineHint?: string;
  defaultBaseUrl: string;
  keyPlaceholder?: string;
  keyManagementUrl?: string;
  activationUrl?: string;
}

export interface ServerConfig {
  hasServerApiKey: boolean;
  defaults: {
    baseUrl: string;
    imageModel: string;
    visionModel?: string;
  };
  provider?: Partial<ProviderInfo>;
}

export interface ModelSettings {
  apiKey: string;
  baseUrl: string;
  imageModel: string;
  visionModel: string;
  customImageModel: string;
  useCustomModel: boolean;
  watermark: boolean;
  concurrency: number;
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
  customPrompt?: string;
  matchSourceSize?: boolean;
  sizeFitMode?: 'contain-stretch' | 'cover';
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
    customPrompt?: string;
    matchSourceSize?: boolean;
    sizeFitMode?: 'contain-stretch' | 'cover';
    excluded?: boolean;
    qcRestoredForExport?: boolean;
    qcStatus?: QualityCheckStatus;
    qcSummary?: string;
    qcIssues?: string[];
    qcModel?: string;
    qcDurationMs?: number;
    titleStyle?: SharedTitleStyle;
    titleOverlayApplied?: boolean;
  }>;
}
