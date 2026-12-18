import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { X } from 'lucide-react';
import type {
  CardEditConfig,
  ExtractedTextItem,
  HistoryTask,
  ImageTextExtraction,
  LanguageItem,
  LanguagePreset,
  LockedTranslationPlan,
  ModelSettings,
  ProbeModelsResponse,
  RemoteModelsResponse,
  ResolutionTier,
  ServerConfig,
  SharedTitleStyle,
  TitleFontWeight,
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from './types';
import {
  DEFAULT_ARK_BASE_URL,
  carryOverAvailability,
  hashCredentialFingerprint,
  hasServerApiKey,
  inferSupportedResolutions,
  mergeProbeResultsIntoModels,
  pickPreferredImageModel,
  pickPreferredVisionModel,
} from './utils/providers';
import { MAX_SELECTED_LANGUAGES, findLanguageByCode } from './data/languages';
import {
  getAllHistoryTasks,
  getHistoryTaskById,
  saveHistoryTaskMeta,
  saveHistoryResultAndMeta,
  deleteHistoryTask,
  deleteHistoryTasks,
  clearAllHistoryTasks,
  getBrowserStorageEstimate,
  type BrowserStorageEstimate,
  type SaveHistoryResult,
} from './utils/historyDb';
import {
  alignImageToExactSize,
  convertDataUriFormat,
  createQcInspectionDataUri,
  inferImageFormatFromSource,
  measureImageDataUri,
  type SizeFitMode,
} from './utils/imageResize';
import {
  DEFAULT_TITLE_FONT_WEIGHT,
  normalizeTitleFontWeight,
  planTitleOverlays,
  renderTitleOverlayOnImage,
  type TitleLayoutEntry,
  type TitleOverlayPlan,
} from './utils/titleOverlay';
import {
  loadLanguagePresets,
  saveLanguagePresets,
  sanitizeLangCodes,
} from './utils/languagePresets';
import { TopNav } from './components/TopNav';
import { HistorySidebar } from './components/HistorySidebar';
import { ControlPanel } from './components/ControlPanel';
import { WorkspaceCanvas } from './components/WorkspaceCanvas';
import { MoreLanguagesModal } from './components/MoreLanguagesModal';
import {
  LanguagePresetModal,
  type PresetModalMode,
} from './components/LanguagePresetModal';
import { ModelSettingsModal } from './components/ModelSettingsModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SourceImageLightbox } from './components/SourceImageLightbox';
import {
  CopyReviewModal,
  type CopyReviewDraft,
  type CopyReviewSession,
} from './components/CopyReviewModal';

const SETTINGS_STORAGE_KEY = 'image-translate-studio:settings:v1';
const MODELS_CACHE_STORAGE_KEY = 'image-translate-studio:models-cache:v1';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);
const ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

function isSupportedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase().trim();
  if (mime) {
    return ALLOWED_IMAGE_MIME_TYPES.has(mime);
  }
  return ALLOWED_IMAGE_EXT_RE.test(file.name || '');
}

interface CachedModelsEntry {
  credHash: string;
  updatedAt: number;
  data: RemoteModelsResponse;
}

// Cache payload keeps the `{ doubao: entry }` shape so caches written by earlier versions stay readable
function loadCachedRemoteModels(saved: ModelSettings): RemoteModelsResponse | null {
  try {
    const raw = localStorage.getItem(MODELS_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const entry = (JSON.parse(raw) as { doubao?: CachedModelsEntry })?.doubao;
    if (!entry?.data?.ok) return null;
    const expectedHash = hashCredentialFingerprint(saved.apiKey, saved.baseUrl);
    return entry.credHash === expectedHash ? entry.data : null;
  } catch {
    return null;
  }
}

function saveCachedRemoteModels(
  data: RemoteModelsResponse | null,
  currentSettings: ModelSettings
) {
  try {
    const payload: { doubao?: CachedModelsEntry } = {};
    if (data?.ok) {
      payload.doubao = {
        credHash: hashCredentialFingerprint(currentSettings.apiKey, currentSettings.baseUrl),
        updatedAt: Date.now(),
        data,
      };
    }
    localStorage.setItem(MODELS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }
}

const DEFAULT_SETTINGS: ModelSettings = {
  apiKey: '',
  baseUrl: DEFAULT_ARK_BASE_URL,
  imageModel: '',
  visionModel: '',
  customImageModel: '',
  useCustomModel: false,
  watermark: false,
  concurrency: 4,
};

function loadSavedSettings(): ModelSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) || {};
    // Settings saved by older multi-provider versions: if another provider was active,
    // fall back to the stored Ark profile (or an empty one).
    const legacyProvider = String(parsed.provider || 'doubao').toLowerCase();
    const source =
      legacyProvider === 'doubao' ? parsed : (parsed.profiles?.doubao as Partial<ModelSettings>) || {};
    const merged: ModelSettings = {
      apiKey: String(source.apiKey || ''),
      baseUrl: String(source.baseUrl || '') || DEFAULT_ARK_BASE_URL,
      imageModel: String(source.imageModel || ''),
      visionModel: String(source.visionModel || ''),
      customImageModel: String(source.customImageModel || ''),
      useCustomModel: Boolean(source.useCustomModel),
      watermark: Boolean(parsed.watermark),
      concurrency: Number(parsed.concurrency) || DEFAULT_SETTINGS.concurrency,
    };
    if (!merged.apiKey.trim()) {
      return {
        ...merged,
        apiKey: '',
        imageModel: '',
        visionModel: '',
        customImageModel: '',
        useCustomModel: false,
      };
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

async function readImageFile(file: File): Promise<UploadedImage> {
  const dataUri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片文件失败'));
    reader.readAsDataURL(file);
  });

  const dims = await new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUri;
  });

  return {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || `image_${Date.now()}.png`,
    dataUri,
    width: dims.width,
    height: dims.height,
    sizeBytes: file.size,
  };
}

async function createThumbDataUri(sourceDataUri: string, maxSide = 220): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(maxSide / img.width, maxSide / img.height, 1);
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve('');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => resolve('');
    img.src = sourceDataUri;
  });
}

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null);
  const [settings, setSettings] = useState<ModelSettings>(loadSavedSettings);
  const [remoteModels, setRemoteModels] = useState<RemoteModelsResponse | null>(() =>
    loadCachedRemoteModels(loadSavedSettings())
  );
  const remoteModelsRef = useRef(remoteModels);
  remoteModelsRef.current = remoteModels;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const storageNoticedTaskRef = useRef<string | null>(null);

  const handleRemoteModelsLoaded = useCallback((res: RemoteModelsResponse | null) => {
    remoteModelsRef.current = res;
    setRemoteModels(res);
    saveCachedRemoteModels(res, settingsRef.current);
  }, []);

  const [mode, setMode] = useState<TranslationMode>('one-to-many');
  const [sourceImages, setSourceImages] = useState<UploadedImage[]>([]);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [selectedLangCodes, setSelectedLangCodes] = useState<string[]>([]);
  const [resolution, setResolution] = useState<ResolutionTier>('1K');
  const [matchSourceSize, setMatchSourceSize] = useState<boolean>(true);
  const [sizeFitMode, setSizeFitMode] = useState<SizeFitMode>('contain-stretch');
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [reviewCopyBeforeRender, setReviewCopyBeforeRender] = useState<boolean>(true);
  const [autoQcAfterRender, setAutoQcAfterRender] = useState<boolean>(true);
  // Multi-image mode: render the translated headline with a deterministic, shared typography
  // overlay so every image of the same target language uses the same font / size / layout.
  const [programmaticTitle, setProgrammaticTitle] = useState<boolean>(false);
  const [titleFontWeight, setTitleFontWeight] = useState<TitleFontWeight>(
    DEFAULT_TITLE_FONT_WEIGHT
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [cardEditConfig, setCardEditConfig] = useState<CardEditConfig | null>(null);
  const [copyReviewDialog, setCopyReviewDialog] = useState<{
    session: CopyReviewSession;
    resolve: (result: {
      plans: Map<string, LockedTranslationPlan> | null;
      draft: CopyReviewDraft;
    }) => void;
    onRetranslateItem: (
      lang: LanguageItem,
      itemKey: string,
      currentTranslation?: string
    ) => Promise<Record<string, string> | null>;
  } | null>(null);
  const extractionCacheRef = useRef<Map<string, ImageTextExtraction>>(new Map());
  /** Cached translations per `${visionModel}::${keepKey}::${customPrompt}::${langCode}` */
  const translationCacheRef = useRef<Map<string, Record<string, string>>>(new Map());
  /** Incremented whenever workspace resets or switches history task so background QC never leaks across views */
  const workspaceEpochRef = useRef<number>(0);
  /** In-memory server sourceRef cache so multi-language batches only upload each source image once */
  const sourceRefCacheRef = useRef<Map<string, string>>(new Map());
  const sourceRefInflightRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const getSourceCacheKey = useCallback(
    (sourceId: string, dataUri: string) =>
      `${sourceId}::${dataUri.length}::${dataUri.slice(0, 64)}`,
    []
  );

  const ensureSourceRef = useCallback(
    async (sourceId: string, dataUri: string): Promise<string | null> => {
      if (!dataUri) return null;
      const cacheKey = getSourceCacheKey(sourceId, dataUri);
      const cached = sourceRefCacheRef.current.get(cacheKey);
      if (cached) return cached;
      const inflight = sourceRefInflightRef.current.get(cacheKey);
      if (inflight) return inflight;

      const reqPromise = (async () => {
        try {
          const res = await fetch('/api/source-cache', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageDataUri: dataUri }),
          });
          if (!res.ok) return null;
          const parsed = await res.json().catch(() => ({}));
          const ref = typeof parsed?.sourceRef === 'string' ? parsed.sourceRef : '';
          if (ref) {
            sourceRefCacheRef.current.set(cacheKey, ref);
            return ref;
          }
          return null;
        } catch {
          return null;
        } finally {
          sourceRefInflightRef.current.delete(cacheKey);
        }
      })();

      sourceRefInflightRef.current.set(cacheKey, reqPromise);
      return reqPromise;
    },
    [getSourceCacheKey]
  );

  const [results, setResults] = useState<TranslationResultItem[]>([]);
  const resultsRef = useRef<TranslationResultItem[]>(results);
  const commitResults = useCallback(
    (
      updater:
        | TranslationResultItem[]
        | ((prev: TranslationResultItem[]) => TranslationResultItem[])
    ): TranslationResultItem[] => {
      const next = typeof updater === 'function' ? updater(resultsRef.current) : updater;
      resultsRef.current = next;
      setResults(next);
      return next;
    },
    []
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [showMoreLangs, setShowMoreLangs] = useState(false);
  const [inspectedSourceImage, setInspectedSourceImage] = useState<UploadedImage | null>(null);
  const [languagePresets, setLanguagePresets] = useState<LanguagePreset[]>(loadLanguagePresets);
  const [presetModal, setPresetModal] = useState<{
    open: boolean;
    mode: PresetModalMode;
    editingPreset: LanguagePreset | null;
    prefillCodes?: string[];
  }>({
    open: false,
    mode: 'manage',
    editingPreset: null,
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historySidebarOpen, setHistorySidebarOpen] = useState(true);

  const [historyItems, setHistoryItems] = useState<HistoryTask[]>([]);
  const [storageEstimate, setStorageEstimate] = useState<BrowserStorageEstimate | null>(null);
  const [toast, setToast] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(
    null
  );

  const refreshStorageEstimate = useCallback(() => {
    getBrowserStorageEstimate()
      .then((est) => setStorageEstimate(est))
      .catch(() => {});
  }, []);

  const showToast = useCallback((text: string, type: 'info' | 'error' | 'success' = 'info') => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  // Warn user before closing/refreshing the tab while translations are actively running
  useEffect(() => {
    if (!isGenerating) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isGenerating]);

  // Load server defaults and history
  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((cfg: ServerConfig) => {
        setServerConfig(cfg);
        setSettings((prev) => ({
          ...prev,
          baseUrl: prev.baseUrl || cfg.defaults.baseUrl,
          imageModel: prev.imageModel || cfg.defaults.imageModel,
          visionModel: prev.visionModel || cfg.defaults.visionModel || '',
        }));
      })
      .catch(() => {});

    // Load private local browser history from IndexedDB & measure real storage quota
    getAllHistoryTasks()
      .then((items) => setHistoryItems(items))
      .catch(() => {});
    refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const activeHasServerKey = hasServerApiKey(serverConfig);

  // Fast auto-fetch available models when an API Key is configured, reusing persisted probed cache
  useEffect(() => {
    const hasKey = Boolean(settings.apiKey.trim() || activeHasServerKey);
    if (!hasKey) {
      handleRemoteModelsLoaded(null);
      return;
    }

    let cancelled = false;

    const applyAutoSelection = (data: RemoteModelsResponse) => {
      if (!data?.ok || cancelled) return;
      setSettings((prev) => {
        let nextImage = prev.imageModel;
        let nextVision = prev.visionModel;
        let changed = false;

        if (!prev.useCustomModel) {
          if (data.imageModels.length > 0) {
            const preferredImage = pickPreferredImageModel(data.imageModels, data.probed);
            const currentInAll = data.imageModels.find((m) => m.id === prev.imageModel);
            const currentBlocked =
              currentInAll?.availability === 'not_open' ||
              currentInAll?.availability === 'unavailable';
            if (!prev.imageModel || !currentInAll || (data.probed && currentBlocked && preferredImage)) {
              nextImage = preferredImage ? preferredImage.id : '';
              if (nextImage !== prev.imageModel) changed = true;
            }
          } else if (prev.imageModel) {
            nextImage = '';
            changed = true;
          }
        }

        const visionList = data.visionModels || [];
        if (visionList.length > 0) {
          const preferredVision = pickPreferredVisionModel(visionList, data.probed);
          const currVisionInList = visionList.find((m) => m.id === prev.visionModel);
          const currVisionBlocked =
            currVisionInList?.availability === 'not_open' ||
            currVisionInList?.availability === 'unavailable';
          if (
            !prev.visionModel ||
            !currVisionInList ||
            (data.probed && currVisionBlocked && preferredVision)
          ) {
            nextVision = preferredVision ? preferredVision.id : '';
            if (nextVision !== prev.visionModel) changed = true;
          }
        }

        if (!changed) return prev;
        const updated: ModelSettings = {
          ...prev,
          imageModel: nextImage,
          visionModel: nextVision,
        };
        try {
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        return updated;
      });
    };

    const runBackgroundProbe = async (baseData: RemoteModelsResponse) => {
      const probeRes = await fetch('/api/models/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: settings.apiKey,
          baseUrl: settings.baseUrl,
          imageModelIds: baseData.imageModels.map((m) => m.id),
          visionModelIds: (baseData.visionModels || []).map((m) => m.id),
        }),
      });
      const probeData: ProbeModelsResponse = await probeRes.json();
      if (cancelled || !probeData?.ok) return;
      const merged = mergeProbeResultsIntoModels(baseData, probeData.results || {});
      handleRemoteModelsLoaded(merged);
      applyAutoSelection(merged);
    };

    (async () => {
      try {
        const existing = remoteModelsRef.current;
        if (existing?.ok && Array.isArray(existing.visionModels)) {
          if (existing.probed) {
            applyAutoSelection(existing);
            return;
          }
          if (existing.imageModels.length > 0 || existing.visionModels.length > 0) {
            await runBackgroundProbe(existing);
          }
          return;
        }

        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            probe: false,
          }),
        });
        const rawData: RemoteModelsResponse = await res.json();
        if (cancelled) return;
        const data = carryOverAvailability(rawData, existing);
        handleRemoteModelsLoaded(data);
        applyAutoSelection(data);

        if (
          data.ok &&
          !data.probed &&
          (data.imageModels.length > 0 || (data.visionModels || []).length > 0)
        ) {
          await runBackgroundProbe(data);
        }
      } catch {
        // ignore startup network error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settings.apiKey, settings.baseUrl, activeHasServerKey, handleRemoteModelsLoaded]);

  const handleSaveSettings = useCallback(
    (next: ModelSettings) => {
      const hasKey = Boolean(next.apiKey.trim() || hasServerApiKey(serverConfig));
      const sanitized: ModelSettings = hasKey
        ? next
        : {
            ...next,
            apiKey: '',
            imageModel: '',
            visionModel: '',
            customImageModel: '',
            useCustomModel: false,
          };
      settingsRef.current = sanitized;
      setSettings(sanitized);
      if (!hasKey) {
        handleRemoteModelsLoaded(null);
      } else {
        saveCachedRemoteModels(remoteModelsRef.current, sanitized);
      }
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
      } catch {
        // ignore storage quota
      }
      showToast('模型配置已保存', 'success');
    },
    [showToast, serverConfig, handleRemoteModelsLoaded]
  );

  const activeSourceImage = useMemo(
    () => sourceImages.find((img) => img.id === activePreviewId) || sourceImages[0] || null,
    [sourceImages, activePreviewId]
  );

  const handleModeChange = useCallback(
    (nextMode: TranslationMode) => {
      if (isGenerating || nextMode === mode) return;
      if (results.length > 0 || activeTaskId) {
        setSourceImages([]);
        setActivePreviewId(null);
        setActiveTaskId(null);
        commitResults([]);
        setSelectedLangCodes([]);
      } else if (nextMode === 'one-to-many' && sourceImages.length > 1) {
        setSourceImages((prev) => (prev[0] ? [prev[0]] : []));
        setActivePreviewId(sourceImages[0]?.id || null);
      }
      setMode(nextMode);
    },
    [isGenerating, mode, results.length, activeTaskId, sourceImages, commitResults]
  );

  const handleSelectFiles = useCallback(
    async (files: FileList | File[], behavior: 'auto' | 'append' = 'auto') => {
      if (isGenerating) {
        showToast('生成进行中，请等待完成后再添加或更换图片', 'error');
        return;
      }
      const fileList = Array.from(files);
      if (fileList.length === 0) return;
      const validFiles = fileList.filter(isSupportedImageFile);
      if (validFiles.length === 0) {
        showToast('仅支持上传 PNG / JPG / WEBP 格式图片', 'error');
        return;
      }

      const loadedImages: UploadedImage[] = [];
      let failedCount = 0;
      for (const file of validFiles) {
        try {
          const loaded = await readImageFile(file);
          if (loaded.width > 0 && loaded.height > 0) {
            loadedImages.push(loaded);
          } else {
            failedCount++;
          }
        } catch {
          failedCount++;
        }
      }

      if (loadedImages.length === 0) {
        showToast('图片无法解析，请确认文件为有效的 PNG / JPG / WEBP 图片', 'error');
        return;
      }

      const skippedCount = fileList.length - validFiles.length + failedCount;
      const extraNote = skippedCount > 0 ? `（已跳过 ${skippedCount} 个非支持或无效文件）` : '';

      if (behavior === 'append') {
        setMode('many-to-one');
        setSourceImages((prev) => [...prev, ...loadedImages]);
        setActivePreviewId(loadedImages[0].id);
        if (loadedImages.length === 1 && skippedCount === 0) {
          showToast(`已追加图片「${loadedImages[0].name}」到多图队列`, 'success');
        } else {
          showToast(`已追加 ${loadedImages.length} 张源图${extraNote}`, 'success');
        }
        return;
      }

      // Auto mode: 1 image -> 单图模式, >=2 images -> 多图模式
      if (loadedImages.length === 1) {
        setMode('one-to-many');
        setSourceImages([loadedImages[0]]);
        setActivePreviewId(loadedImages[0].id);
        setActiveTaskId(null);
        commitResults([]);
        setSelectedLangCodes([]);
        showToast(`已加载图片「${loadedImages[0].name}」${extraNote}`, 'success');
      } else {
        setMode('many-to-one');
        setSourceImages(loadedImages);
        setActivePreviewId(loadedImages[0].id);
        setActiveTaskId(null);
        commitResults([]);
        showToast(
          `已导入 ${loadedImages.length} 张图片，自动切换至「多图模式」${extraNote}`,
          'success'
        );
      }
    },
    [isGenerating, showToast, commitResults]
  );

  const handleRemoveSourceImage = useCallback(
    (id?: string) => {
      if (isGenerating) return;
      if (!id || mode === 'one-to-many') {
        setSourceImages([]);
        setActivePreviewId(null);
        setActiveTaskId(null);
        commitResults([]);
        return;
      }
      setSourceImages((prev) => {
        const next = prev.filter((img) => img.id !== id);
        setActivePreviewId((curr) => (curr === id ? next[0]?.id || null : curr));
        if (next.length === 0) {
          setActiveTaskId(null);
        }
        return next;
      });
      commitResults((prev) => prev.filter((r) => r.sourceImageId !== id));
    },
    [isGenerating, mode, commitResults]
  );

  const handleClearSourceImages = useCallback(() => {
    if (isGenerating) return;
    setSourceImages([]);
    setActivePreviewId(null);
    setActiveTaskId(null);
    commitResults([]);
  }, [isGenerating, commitResults]);

  // Global clipboard paste: load one image or a whole batch of images from the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;
      const items = e.clipboardData?.items;
      const pastedFiles: File[] = [];
      if (items) {
        for (const item of items) {
          if (item.kind !== 'file') continue;
          if (!item.type.startsWith('image/')) continue;
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      // Some browsers only expose clipboard images through clipboardData.files.
      if (pastedFiles.length === 0 && e.clipboardData?.files?.length) {
        for (const f of Array.from(e.clipboardData.files)) {
          if (f.type.startsWith('image/') || isSupportedImageFile(f)) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length === 0) return;
      e.preventDefault();
      // 已有源图且尚未开始生成时，把新粘贴的图片追加到多图队列（单张/多张均适用）。
      // 已有生成结果或空工作区时按常规策略处理：1 张进单图模式，≥2 张进多图模式。
      const canAppend = sourceImages.length > 0 && results.length === 0;
      handleSelectFiles(pastedFiles, canAppend ? 'append' : 'auto');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleSelectFiles, sourceImages.length, results.length]);

  const handleToggleLanguage = useCallback((code: string) => {
    setSelectedLangCodes((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.length >= MAX_SELECTED_LANGUAGES) return prev;
      return [...prev, code];
    });
  }, []);

  const handleApplyLanguagePreset = useCallback(
    (preset: LanguagePreset) => {
      const validCodes = sanitizeLangCodes(preset.langCodes);
      if (validCodes.length === 0) {
        showToast('该预设中没有可用语种', 'error');
        return;
      }
      setSelectedLangCodes(validCodes);
    },
    [showToast]
  );

  const handleSaveLanguagePreset = useCallback(
    (input: { id?: string; name: string; langCodes: string[] }) => {
      const now = Date.now();
      const cleanCodes = sanitizeLangCodes(input.langCodes);
      if (!input.name.trim() || cleanCodes.length === 0) return;

      setLanguagePresets((prev) => {
        let next: LanguagePreset[];
        if (input.id) {
          next = prev.map((p) =>
            p.id === input.id
              ? { ...p, name: input.name.trim(), langCodes: cleanCodes, updatedAt: now }
              : p
          );
        } else {
          const created: LanguagePreset = {
            id: `preset_${now}_${Math.random().toString(36).slice(2, 7)}`,
            name: input.name.trim(),
            langCodes: cleanCodes,
            createdAt: now,
            updatedAt: now,
          };
          next = [...prev, created];
        }
        saveLanguagePresets(next);
        return next;
      });
      showToast(
        input.id ? `已更新预设「${input.name.trim()}」` : `已保存预设「${input.name.trim()}」`,
        'success'
      );
    },
    [showToast]
  );

  const handleDeleteLanguagePreset = useCallback(
    (id: string) => {
      setLanguagePresets((prev) => {
        const next = prev.filter((p) => p.id !== id);
        saveLanguagePresets(next);
        return next;
      });
      showToast('已删除语言预设', 'info');
    },
    [showToast]
  );

  // Languages already generated in the current project
  const generatedLangCodes = useMemo(() => {
    const set = new Set<string>();
    for (const r of results) {
      if (r.status === 'success') set.add(r.language.code);
    }
    return Array.from(set);
  }, [results]);

  const effectiveImageModel = settings.useCustomModel
    ? settings.customImageModel.trim() || settings.imageModel
    : settings.imageModel;

  const effectiveVisionModel = useMemo(() => {
    const chosen = (settings.visionModel || '').trim();
    if (chosen) return chosen;
    const fromServer = (serverConfig?.defaults?.visionModel || '').trim();
    if (fromServer) return fromServer;
    const visionList = remoteModels?.ok ? remoteModels.visionModels || [] : [];
    return pickPreferredVisionModel(visionList, remoteModels?.probed)?.id || '';
  }, [settings.visionModel, serverConfig, remoteModels]);

  // The deterministic headline overlay is conditionally shown and defaults to off.
  // Reset back to off whenever its conditions stop holding so it never silently re-enables.
  const overlayConditionsVisible =
    (cardEditConfig?.reviewCopyBeforeRender ?? reviewCopyBeforeRender) &&
    mode === 'many-to-one' &&
    sourceImages.length > 1;
  useEffect(() => {
    if (!overlayConditionsVisible) setProgrammaticTitle(false);
  }, [overlayConditionsVisible]);

  // Dynamically determine supported resolutions for the currently selected model
  const supportedResolutions = useMemo<ResolutionTier[]>(() => {
    const remoteMatch = remoteModels?.ok
      ? remoteModels.allModels.find((m) => m.id === effectiveImageModel)
      : undefined;
    if (remoteMatch?.supportedResolutions && remoteMatch.supportedResolutions.length > 0) {
      return remoteMatch.supportedResolutions;
    }

    return inferSupportedResolutions(effectiveImageModel);
  }, [effectiveImageModel, remoteModels]);

  // Automatically keep selected resolution valid when switching models
  useEffect(() => {
    if (!supportedResolutions.includes(resolution)) {
      const nextRes: ResolutionTier = supportedResolutions.includes('1K')
        ? '1K'
        : supportedResolutions[0] || '1K';
      setResolution(nextRes);
    }
  }, [supportedResolutions, resolution]);

  const selectedCard = useMemo(
    () => (selectedCardId ? results.find((r) => r.id === selectedCardId) || null : null),
    [selectedCardId, results]
  );

  // Clear selection if the selected card no longer exists in results
  useEffect(() => {
    if (selectedCardId && !selectedCard) {
      setSelectedCardId(null);
      setCardEditConfig(null);
    }
  }, [selectedCardId, selectedCard]);

  const cardEditModel = cardEditConfig?.imageModel || effectiveImageModel;
  const cardSupportedResolutions = useMemo<ResolutionTier[]>(() => {
    const remoteMatch = remoteModels?.ok
      ? remoteModels.allModels.find((m) => m.id === cardEditModel)
      : undefined;
    if (remoteMatch?.supportedResolutions && remoteMatch.supportedResolutions.length > 0) {
      return remoteMatch.supportedResolutions;
    }
    return inferSupportedResolutions(cardEditModel);
  }, [cardEditModel, remoteModels]);

  useEffect(() => {
    if (!cardEditConfig) return;
    if (!cardSupportedResolutions.includes(cardEditConfig.resolution)) {
      const nextRes: ResolutionTier = cardSupportedResolutions.includes('1K')
        ? '1K'
        : cardSupportedResolutions[0] || '1K';
      setCardEditConfig((prev) => (prev ? { ...prev, resolution: nextRes } : prev));
    }
  }, [cardSupportedResolutions, cardEditConfig]);

  const handleSelectCard = useCallback(
    (item: TranslationResultItem | null) => {
      if (!item) {
        setSelectedCardId(null);
        setCardEditConfig(null);
        return;
      }
      if (item.status === 'loading' || item.status === 'queued') return;
      if (item.id === selectedCardId) {
        setSelectedCardId(null);
        setCardEditConfig(null);
        return;
      }
      setSelectedCardId(item.id);
      setCardEditConfig({
        imageModel: item.model || effectiveImageModel,
        resolution: item.resolution,
        matchSourceSize: item.matchSourceSize ?? true,
        sizeFitMode: item.sizeFitMode ?? 'contain-stretch',
        customPrompt: item.customPrompt ?? '',
        reviewCopyBeforeRender,
        autoQcAfterRender,
      });
    },
    [selectedCardId, effectiveImageModel, reviewCopyBeforeRender, autoQcAfterRender]
  );

  const handleClearSelectedCard = useCallback(() => {
    setSelectedCardId(null);
    setCardEditConfig(null);
  }, []);

  const handleUpdateCardEditConfig = useCallback((patch: Partial<CardEditConfig>) => {
    setCardEditConfig((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const prepareSmartLockedPlans = useCallback(
    async (
      itemsToRun: TranslationResultItem[],
      allowInteractiveReview = false,
      customPromptOverride?: string,
      forceInteractiveReview = false,
      failedSourcesOut?: Map<string, string>
    ): Promise<Map<string, LockedTranslationPlan> | null> => {
      const plans = new Map<string, LockedTranslationPlan>();
      if (!effectiveVisionModel || itemsToRun.length === 0) return plans;
      const effectiveCustomPrompt =
        customPromptOverride !== undefined ? customPromptOverride : customPrompt;

      const uniqueSources = new Map<string, UploadedImage>();
      const uniqueLanguages = new Map<string, LanguageItem>();
      for (const item of itemsToRun) {
        if (!uniqueSources.has(item.sourceImageId)) {
          const fromState = sourceImages.find((s) => s.id === item.sourceImageId);
          uniqueSources.set(
            item.sourceImageId,
            fromState || {
              id: item.sourceImageId,
              name: item.sourceImageName,
              dataUri: item.sourceDataUri,
              width: item.sourceWidth || activeSourceImage?.width || 0,
              height: item.sourceHeight || activeSourceImage?.height || 0,
              sizeBytes: 0,
            }
          );
        }
        if (!uniqueLanguages.has(item.language.code)) {
          uniqueLanguages.set(item.language.code, item.language);
        }
      }

      const sourceList = Array.from(uniqueSources.values());
      const languageList = Array.from(uniqueLanguages.values());
      const extractionsBySource: Record<string, ImageTextExtraction> = {};

      // Phase 1: Parallel layout-agnostic VLM text & scene extraction (cached per source image, 1280px compressed for speed)
      const EXTRACT_CONCURRENCY = 4;
      let nextExtractIdx = 0;
      let extractedDoneCount = 0;
      const sourceErrors = new Map<string, string>();
      setProgressText(`正在识别图文案 0/${sourceList.length}`);

      const extractWorker = async () => {
        while (nextExtractIdx < sourceList.length) {
          const idx = nextExtractIdx++;
          const src = sourceList[idx];
          const cacheKey = `${effectiveVisionModel}::${src.id}`;
          try {
            let extraction = extractionCacheRef.current.get(cacheKey);
            if (!extraction) {
              const compressedForExtract = await createQcInspectionDataUri(src.dataUri, 1280);
              const res = await fetch('/api/extract-texts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  apiKey: settings.apiKey,
                  baseUrl: settings.baseUrl,
                  visionModel: effectiveVisionModel,
                  imageDataUri: compressedForExtract,
                }),
              });
              const parsed = await res.json().catch(() => ({}));
              if (!res.ok) {
                throw new Error(parsed?.error || `图片文案提取失败 (${res.status})`);
              }
              extraction = {
                appContext: String(parsed?.appContext || ''),
                textItems: Array.isArray(parsed?.textItems) ? parsed.textItems : [],
                model: parsed?.model,
              };
              extractionCacheRef.current.set(cacheKey, extraction);
            }
            extractionsBySource[src.id] = extraction;
          } catch (err) {
            if (sourceList.length === 1) throw err;
            sourceErrors.set(
              src.id,
              err instanceof Error ? err.message : '图片文案提取失败'
            );
          }
          extractedDoneCount++;
          setProgressText(`正在识别图文案 ${extractedDoneCount}/${sourceList.length}`);
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(EXTRACT_CONCURRENCY, sourceList.length) },
          () => extractWorker()
        )
      );

      if (sourceErrors.size === sourceList.length) {
        throw new Error(sourceErrors.values().next().value || '图片文案提取失败');
      }

      const activeSourceList = sourceList.filter((src) => !sourceErrors.has(src.id));
      if (sourceErrors.size > 0) {
        if (failedSourcesOut) {
          for (const [srcId, errMsg] of sourceErrors.entries()) {
            failedSourcesOut.set(srcId, errMsg);
          }
        }
        showToast(
          `有 ${sourceErrors.size} 张原图识图失败，其余 ${activeSourceList.length} 张继续处理`,
          'error'
        );
      }

      // Phase 2: Context-aware, batch-balanced idiomatic translation across all target languages
      const textItemsToTranslate: Array<{
        id: string;
        role: string;
        text: string;
        lines?: number;
        hint?: string;
      }> = [];

      for (const src of activeSourceList) {
        const ext = extractionsBySource[src.id];
        for (const item of ext?.textItems || []) {
          if (!item.keepOriginal) {
            textItemsToTranslate.push({
              id: `${src.id}::${item.id}`,
              role: item.role,
              text: item.text,
              lines: item.lines,
              hint: item.reason,
            });
          }
        }
      }

      const trContextKey = `${effectiveVisionModel}::${effectiveCustomPrompt.trim()}`;
      const mergedAppContext = Array.from(
        new Set(
          activeSourceList
            .map((src) => extractionsBySource[src.id]?.appContext || '')
            .filter(Boolean)
        )
      ).join('；');

      const fetchTranslationsForLanguages = async (
        langsToFetch: LanguageItem[],
        itemsToFetch = textItemsToTranslate,
        options?: {
          retranslate?: boolean;
          previousTranslations?: Record<string, string>;
        }
      ): Promise<Record<string, Record<string, string>>> => {
        const trRes = await fetch('/api/translate-texts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            visionModel: effectiveVisionModel,
            items: itemsToFetch,
            targetLanguages: langsToFetch,
            customPrompt: effectiveCustomPrompt,
            appContext: mergedAppContext,
            multiImageMode: sourceList.length > 1,
            ...(options?.retranslate ? { retranslate: true } : {}),
            ...(options?.previousTranslations
              ? { previousTranslations: options.previousTranslations }
              : {}),
          }),
        });
        const trJson = await trRes.json().catch(() => ({}));
        if (!trRes.ok) {
          throw new Error(trJson?.error || `文案批量翻译失败 (${trRes.status})`);
        }
        return (trJson?.translations || {}) as Record<string, Record<string, string>>;
      };

      const translationsByLang: Record<string, Record<string, string>> = {};
      if (textItemsToTranslate.length > 0) {
        const langsMissingCache: LanguageItem[] = [];
        for (const lang of languageList) {
          const langCacheKey = `${trContextKey}::${lang.code}`;
          const cachedMap = translationCacheRef.current.get(langCacheKey);
          const allCovered =
            Boolean(cachedMap) &&
            textItemsToTranslate.every((item) => item.id in (cachedMap || {}));
          if (allCovered && cachedMap) {
            translationsByLang[lang.code] = { ...cachedMap };
          } else {
            langsMissingCache.push(lang);
          }
        }

        if (langsMissingCache.length > 0) {
          setProgressText(`正在意译 ${langsMissingCache.length} 种语言文案`);
          const fetched = await fetchTranslationsForLanguages(langsMissingCache);
          for (const lang of langsMissingCache) {
            const langCacheKey = `${trContextKey}::${lang.code}`;
            const prevCached = translationCacheRef.current.get(langCacheKey) || {};
            const freshMap = fetched[lang.code] || {};
            // Keep any previously cached/edited items while filling newly missing items
            const mergedMap: Record<string, string> = { ...freshMap, ...prevCached };
            translationCacheRef.current.set(langCacheKey, mergedMap);
            translationsByLang[lang.code] = { ...mergedMap };
          }
        }
      }

      const saveReviewDraftToCache = (draft: CopyReviewDraft) => {
        for (const lang of languageList) {
          const editedMap = draft.translationsByLang[lang.code];
          if (editedMap) {
            const langCacheKey = `${trContextKey}::${lang.code}`;
            const prevCached = translationCacheRef.current.get(langCacheKey) || {};
            translationCacheRef.current.set(langCacheKey, { ...prevCached, ...editedMap });
          }
        }
      };

      // Optional interactive pre-render copy review (OFF by default: direct fast image-to-image localization)
      if (
        allowInteractiveReview &&
        (forceInteractiveReview || reviewCopyBeforeRender) &&
        textItemsToTranslate.length > 0
      ) {
        setProgressText('正在等待核对译文');
        const reviewResult = await new Promise<{
          plans: Map<string, LockedTranslationPlan> | null;
          draft: CopyReviewDraft;
        }>((resolve) => {
          setCopyReviewDialog({
            session: {
              sources: activeSourceList,
              languages: languageList,
              extractionsBySource,
              translationsByLang,
            },
            resolve,
            onRetranslateItem: async (
              lang: LanguageItem,
              itemKey: string,
              currentTranslation?: string
            ) => {
              try {
                // 只挑出当前这一行文案重译：包括 VLM 原本标为保留原文的行（用户可能想改写它）。
                let sourceItem: ExtractedTextItem | undefined;
                for (const src of activeSourceList) {
                  const found = (extractionsBySource[src.id]?.textItems || []).find(
                    (it) => `${src.id}::${it.id}` === itemKey
                  );
                  if (found) {
                    sourceItem = found;
                    break;
                  }
                }
                if (!sourceItem) throw new Error('未找到要重译的这一行文案');
                const trimmedCurrent = String(currentTranslation || '').trim();
                const fresh = await fetchTranslationsForLanguages(
                  [lang],
                  [
                    {
                      id: itemKey,
                      role: sourceItem.role,
                      text: sourceItem.text,
                      lines: sourceItem.lines,
                      hint: sourceItem.keepOriginal ? '' : sourceItem.reason,
                    },
                  ],
                  {
                    retranslate: true,
                    ...(trimmedCurrent
                      ? { previousTranslations: { [itemKey]: trimmedCurrent } }
                      : {}),
                  }
                );
                const freshMap = fresh[lang.code] || {};
                const translated = String(freshMap[itemKey] || '').trim();
                if (!translated) throw new Error('模型未返回这一行的译文');
                if (trimmedCurrent && translated === trimmedCurrent) {
                  showToast('模型返回了与当前相同的译文，可再试一次或手动修改', 'info');
                }
                const langCacheKey = `${trContextKey}::${lang.code}`;
                const prevCached = translationCacheRef.current.get(langCacheKey) || {};
                const updatedMap = { ...prevCached, [itemKey]: translated };
                translationCacheRef.current.set(langCacheKey, updatedMap);
                return { [itemKey]: translated };
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : `重新翻译这一行（${lang.name}）失败`,
                  'error'
                );
                return null;
              }
            },
          });
        });
        setCopyReviewDialog(null);
        saveReviewDraftToCache(reviewResult.draft);
        return reviewResult.plans;
      }

      for (const src of activeSourceList) {
        const ext = extractionsBySource[src.id];
        const items = ext?.textItems || [];
        for (const lang of languageList) {
          const langMap = translationsByLang[lang.code] || {};
          const translations: LockedTranslationPlan['translations'] = [];
          const keepOriginalTerms: string[] = [];

          for (const item of items) {
            const itemKey = `${src.id}::${item.id}`;
            const target = String(langMap[itemKey] || '').trim();
            if (target && target !== item.text) {
              translations.push({
                source: item.text,
                target,
                role: item.role,
                ...(item.reason && (item.role === 'headline' || item.role === 'subtitle')
                  ? { styleNote: item.reason }
                  : {}),
                ...(item.bbox ? { bbox: item.bbox } : {}),
                ...(item.textColor ? { textColor: item.textColor } : {}),
                ...(item.textAlign ? { textAlign: item.textAlign } : {}),
                ...(typeof item.decorated === 'boolean' ? { decorated: item.decorated } : {}),
              });
            } else {
              keepOriginalTerms.push(item.text);
            }
          }

          plans.set(`${src.id}::${lang.code}`, {
            translations,
            keepOriginalTerms,
          });
        }
      }

      return plans;
    },
    [
      effectiveVisionModel,
      sourceImages,
      activeSourceImage,
      settings.apiKey,
      settings.baseUrl,
      customPrompt,
      reviewCopyBeforeRender,
      showToast,
      ensureSourceRef,
    ]
  );

  /** Topmost translatable `headline` pair that carries a VLM bounding box. */
  const pickPrimaryHeadlinePair = useCallback((plan?: LockedTranslationPlan | null) => {
    const candidates = (plan?.translations || []).filter(
      (p) => p.role === 'headline' && p.bbox && p.source && p.target
    );
    candidates.sort(
      (a, b) => (a.bbox![1] - b.bbox![1]) || (a.bbox![0] - b.bbox![0])
    );
    return candidates[0];
  }, []);

  const buildTitleLayoutEntry = useCallback(
    (item: TranslationResultItem, plan?: LockedTranslationPlan | null): TitleLayoutEntry | null => {
      const pair = pickPrimaryHeadlinePair(plan);
      if (!pair || !pair.bbox) return null;
      // 彩色胶囊、描边、渐变、阴影、内嵌图标等复杂标题样式暂不支持用纯文字 Canvas 复刻；
      // 遇到这类标题直接回退 Seedream 重绘，避免把原设计风格抹平。
      if (pair.decorated === true) return null;
      if (
        pair.decorated === undefined &&
        /(胶囊|底色块|描边|渐变|阴影|内嵌图标)/.test(pair.styleNote || '')
      ) {
        return null;
      }
      const uploaded = sourceImages.find((s) => s.id === item.sourceImageId);
      const width = item.sourceWidth || uploaded?.width || 0;
      const height = item.sourceHeight || uploaded?.height || 0;
      if (width <= 0 || height <= 0) return null;
      return {
        key: item.id,
        languageCode: item.language.code,
        width,
        height,
        bbox: pair.bbox,
        sourceText: pair.source,
        targetText: pair.target,
        ...(pair.textColor ? { textColor: pair.textColor } : {}),
        ...(pair.textAlign ? { textAlign: pair.textAlign } : {}),
        ...(item.sourceDataUri ? { sourceDataUri: item.sourceDataUri } : {}),
      };
    },
    [pickPrimaryHeadlinePair, sourceImages]
  );

  /**
   * Build the deterministic overlay plans for a batch. All images of one target language
   * share a single computed typography token; existing cards reuse their stored token so retries
   * and single-card edits never drift from the rest of the set.
   */
  const planTitleOverlaysForItems = useCallback(
    async (
      items: TranslationResultItem[],
      getPlan: (item: TranslationResultItem) => LockedTranslationPlan | undefined,
      fontWeightOverride?: TitleFontWeight
    ): Promise<Map<string, TitleOverlayPlan>> => {
      const entries: TitleLayoutEntry[] = [];
      for (const it of items) {
        const entry = buildTitleLayoutEntry(it, getPlan(it));
        if (entry) entries.push(entry);
      }
      if (entries.length === 0) return new Map<string, TitleOverlayPlan>();
      const preferredStyles: Record<string, SharedTitleStyle> = {};
      for (const it of items) {
        if (it.titleStyle && !preferredStyles[it.language.code]) {
          preferredStyles[it.language.code] = it.titleStyle;
        }
      }
      // Reuse a style from existing same-language cards too, so adding another batch or retrying
      // a single image does not introduce a second font size for the same language.
      for (const r of resultsRef.current) {
        if (r.titleStyle && !preferredStyles[r.language.code]) {
          preferredStyles[r.language.code] = r.titleStyle;
        }
      }
      return planTitleOverlays(entries, {
        preferredStyles,
        fontWeight: fontWeightOverride ?? titleFontWeight,
      });
    },
    [buildTitleLayoutEntry, titleFontWeight]
  );

  const translateSingleItem = useCallback(
    async (
      item: TranslationResultItem,
      modelOverride?: string,
      lockedPlan?: LockedTranslationPlan,
      options?: {
        customPromptOverride?: string;
        matchSourceSizeOverride?: boolean;
        sizeFitModeOverride?: SizeFitMode;
        markQcPending?: boolean;
        /** Deterministic headline overlay to draw after Seedream returns the cleaned image. */
        titleOverlayPlan?: TitleOverlayPlan;
      }
    ): Promise<TranslationResultItem> => {
      const startedAt = Date.now();
      const modelToUse = (modelOverride && modelOverride.trim()) || effectiveImageModel;
      const effectiveCustomPrompt =
        options?.customPromptOverride !== undefined ? options.customPromptOverride : customPrompt;
      const effectiveMatchSourceSize =
        options?.matchSourceSizeOverride !== undefined
          ? options.matchSourceSizeOverride
          : matchSourceSize;
      const effectiveSizeFitMode =
        options?.sizeFitModeOverride !== undefined ? options.sizeFitModeOverride : sizeFitMode;
      const remoteMatch = remoteModels?.ok
        ? remoteModels.allModels.find((m) => m.id === modelToUse)
        : undefined;
      const tiers =
        remoteMatch?.supportedResolutions && remoteMatch.supportedResolutions.length > 0
          ? remoteMatch.supportedResolutions
          : inferSupportedResolutions(modelToUse);
      const resolvedTier: ResolutionTier = tiers.includes(item.resolution)
        ? item.resolution
        : tiers.includes('1K')
          ? '1K'
          : tiers[0] || item.resolution;

      commitResults((prev) =>
        prev.map((r) =>
          r.id === item.id
            ? {
                ...r,
                status: 'loading',
                error: undefined,
                resolution: resolvedTier,
                excluded: false,
                qcRestoredForExport: false,
                qcStatus: undefined,
                qcSummary: undefined,
                qcIssues: undefined,
                qcModel: undefined,
                qcDurationMs: undefined,
              }
            : r
        )
      );

      const targetWidth = item.sourceWidth || activeSourceImage?.width || 0;
      const targetHeight = item.sourceHeight || activeSourceImage?.height || 0;
      const hasLockedPlan = Boolean(lockedPlan && lockedPlan.translations.length > 0);
      const multiImageMode = mode === 'many-to-one' && sourceImages.length > 1;
      const titleOverlayPlan = options?.titleOverlayPlan;
      const programmaticHeadlineSources = titleOverlayPlan ? [titleOverlayPlan.sourceText] : [];

      try {
        const sourceCacheKey = getSourceCacheKey(item.sourceImageId, item.sourceDataUri);
        const cachedSourceRef = sourceRefCacheRef.current.get(sourceCacheKey);
        const postTranslateImage = async (sourceRef?: string) => {
          const r = await fetch('/api/translate-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              apiKey: settings.apiKey,
              baseUrl: settings.baseUrl,
              imageModel: modelToUse,
              ...(sourceRef ? { sourceRef } : { imageDataUri: item.sourceDataUri }),
              targetLanguage: item.language,
              resolution: resolvedTier,
              sourceWidth: targetWidth,
              sourceHeight: targetHeight,
              matchSourceSize: effectiveMatchSourceSize,
              watermark: false,
              customPrompt: effectiveCustomPrompt,
              lockedPlan: hasLockedPlan ? lockedPlan : null,
              multiImageMode,
              ...(programmaticHeadlineSources.length > 0
                ? { programmaticHeadlineSources }
                : {}),
            }),
          });
          const p = await r.json().catch(() => ({}));
          return { res: r, parsed: p };
        };

        let { res, parsed } = await postTranslateImage(cachedSourceRef);
        if (
          cachedSourceRef &&
          !res.ok &&
          (res.status === 410 || parsed?.code === 'SOURCE_REF_EXPIRED')
        ) {
          sourceRefCacheRef.current.delete(sourceCacheKey);
          ({ res, parsed } = await postTranslateImage(undefined));
        }
        if (!res.ok) {
          const errMsg = String(parsed?.error || `HTTP ${res.status}`);
          const isRateLimit =
            res.status === 429 ||
            Boolean(parsed?.isRateLimit) ||
            errMsg.includes('[429]') ||
            errMsg.toLowerCase().includes('ratelimit');
          if (isRateLimit) {
            throw new Error(
              `触发接口频率限制 [429]，可稍后点击「重试」或「重试全部失败」：${errMsg}`
            );
          }
          throw new Error(errMsg);
        }

        const data: {
          outputUrl: string;
          prompt?: string;
          model?: string;
          durationMs?: number;
        } = parsed;

        let finalOutputUrl: string = data.outputUrl;
        let outputWidth: number | undefined;
        let outputHeight: number | undefined;
        let rawOutputWidth: number | undefined;
        let rawOutputHeight: number | undefined;

        const targetFormat = inferImageFormatFromSource(item.sourceDataUri, item.sourceImageName);

        if (effectiveMatchSourceSize && targetWidth > 0 && targetHeight > 0) {
          const aligned = await alignImageToExactSize(
            data.outputUrl,
            targetWidth,
            targetHeight,
            effectiveSizeFitMode,
            targetFormat
          );
          finalOutputUrl = aligned.dataUri;
          outputWidth = aligned.width;
          outputHeight = aligned.height;
          rawOutputWidth = aligned.rawWidth;
          rawOutputHeight = aligned.rawHeight;
        } else {
          const converted = await convertDataUriFormat(data.outputUrl, targetFormat);
          finalOutputUrl = converted.dataUri;
          const measured = await measureImageDataUri(finalOutputUrl);
          if (measured.width > 0 && measured.height > 0) {
            outputWidth = measured.width;
            outputHeight = measured.height;
            rawOutputWidth = measured.width;
            rawOutputHeight = measured.height;
          }
        }

        // Deterministic headline overlay: the same font file / size / layout token is shared by
        // every image of this language, regardless of how Seedream rendered the rest.
        let titleOverlayApplied = false;
        if (titleOverlayPlan) {
          try {
            finalOutputUrl = await renderTitleOverlayOnImage(
              finalOutputUrl,
              titleOverlayPlan,
              targetFormat
            );
            titleOverlayApplied = true;
          } catch (overlayErr) {
            const overlayMsg =
              overlayErr instanceof Error ? overlayErr.message : '未知错误';
            throw new Error(`统一标题叠加失败：${overlayMsg}`);
          }
        }

        const updated: TranslationResultItem = {
          ...item,
          resolution: resolvedTier,
          status: 'success',
          error: undefined,
          outputUrl: finalOutputUrl,
          outputWidth,
          outputHeight,
          rawOutputWidth,
          rawOutputHeight,
          prompt: data.prompt,
          model: data.model || modelToUse,
          durationMs: data.durationMs || Date.now() - startedAt,
          excluded: false,
          qcRestoredForExport: false,
          qcStatus: options?.markQcPending ? 'pending' : undefined,
          qcSummary: undefined,
          qcIssues: undefined,
          qcModel: undefined,
          qcDurationMs: undefined,
          titleStyle: titleOverlayApplied ? titleOverlayPlan?.style : undefined,
          titleOverlayApplied,
        };
        commitResults((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '翻译请求失败';
        const isNotOpen =
          msg.includes('ModelNotOpen') || msg.includes('has not activated the model');
        if (isNotOpen) {
          setRemoteModels((prev) => {
            if (!prev || !prev.ok) return prev;
            const markNotOpen = (list: typeof prev.imageModels) =>
              list.map((m) =>
                m.id === modelToUse
                  ? {
                      ...m,
                      availability: 'not_open' as const,
                      availabilityMessage: `当前账号尚未开通该模型（${modelToUse}），请前往方舟开通管理开启`,
                    }
                  : m
              );
            const next = {
              ...prev,
              imageModels: markNotOpen(prev.imageModels),
              allModels: markNotOpen(prev.allModels),
            };
            remoteModelsRef.current = next;
            saveCachedRemoteModels(next, settingsRef.current);
            return next;
          });
        }
        const failed: TranslationResultItem = {
          ...item,
          resolution: resolvedTier,
          status: 'error',
          error: msg,
          titleStyle: options?.titleOverlayPlan?.style ?? item.titleStyle,
        };
        commitResults((prev) => prev.map((r) => (r.id === item.id ? failed : r)));
        return failed;
      }
    },
    [
      settings,
      effectiveImageModel,
      remoteModels,
      customPrompt,
      activeSourceImage,
      mode,
      sourceImages.length,
      matchSourceSize,
      sizeFitMode,
      getSourceCacheKey,
      commitResults,
    ]
  );

  const inspectSingleItem = useCallback(
    async (
      item: TranslationResultItem,
      lockedPlan?: LockedTranslationPlan,
      customPromptOverride?: string,
      expectedEpoch?: number
    ): Promise<TranslationResultItem> => {
      if (!effectiveVisionModel || item.status !== 'success' || !item.outputUrl) {
        return item;
      }
      const startedAt = Date.now();
      const effectiveCustomPrompt =
        customPromptOverride !== undefined ? customPromptOverride : customPrompt;
      try {
        const [srcForQc, outForQc] = await Promise.all([
          item.sourceDataUri
            ? createQcInspectionDataUri(item.sourceDataUri, 1280)
            : Promise.resolve(''),
          createQcInspectionDataUri(item.outputUrl, 1536),
        ]);
        const res = await fetch('/api/inspect-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            visionModel: effectiveVisionModel,
            sourceImageDataUri: srcForQc,
            outputImageDataUri: outForQc,
            targetLanguage: item.language,
            lockedPlan:
              lockedPlan && lockedPlan.translations.length > 0 ? lockedPlan : null,
            customPrompt: effectiveCustomPrompt,
          }),
        });
        const parsed = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(parsed?.error || `HTTP ${res.status}`);
        }
        const passed = Boolean(parsed?.passed);
        const summary = String(parsed?.summary || '').trim();
        const issues = Array.isArray(parsed?.issues)
          ? parsed.issues.map((s: unknown) => String(s || '').trim()).filter(Boolean)
          : [];
        // Background QC may finish after the user has already manually toggled
        // this card, so base the effective exclusion on the latest in-memory row.
        const latestItem = resultsRef.current.find((r) => r.id === item.id) || item;
        const inspected: TranslationResultItem = {
          ...item,
          qcStatus: passed ? 'passed' : 'failed',
          qcSummary:
            summary ||
            (passed ? '译文完整清晰，画面与版式符合要求' : issues[0] || 'AI 质检未通过'),
          qcIssues: passed ? [] : issues,
          qcModel: String(parsed?.model || effectiveVisionModel),
          qcDurationMs: Number(parsed?.durationMs) || Date.now() - startedAt,
          // A failed QC result is excluded from downloads by default.
          // Regeneration clears this flag before the next inspection.
          excluded: passed ? Boolean(latestItem.excluded) : true,
          qcRestoredForExport: false,
        };
        if (expectedEpoch === undefined || workspaceEpochRef.current === expectedEpoch) {
          commitResults((prev) => prev.map((r) => (r.id === item.id ? inspected : r)));
        }
        return inspected;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI 质检请求失败';
        const errored: TranslationResultItem = {
          ...item,
          qcStatus: 'error',
          qcSummary: msg,
          qcDurationMs: Date.now() - startedAt,
        };
        if (expectedEpoch === undefined || workspaceEpochRef.current === expectedEpoch) {
          commitResults((prev) => prev.map((r) => (r.id === item.id ? errored : r)));
        }
        return errored;
      }
    },
    [effectiveVisionModel, customPrompt, settings.apiKey, settings.baseUrl, commitResults]
  );

  const handleHistorySaveResult = useCallback(
    (taskId: string, saveRes: SaveHistoryResult) => {
      setHistoryItems(saveRes.items);
      refreshStorageEstimate();
      if (storageNoticedTaskRef.current !== taskId && saveRes.prunedForQuotaCount > 0) {
        storageNoticedTaskRef.current = taskId;
        showToast(
          `浏览器本地存储空间不足，已自动清理 ${saveRes.prunedForQuotaCount} 条最早的历史记录，建议生成后及时打包下载`,
          'info'
        );
      }
    },
    [showToast, refreshStorageEstimate]
  );

  const buildHistoryMeta = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImages: UploadedImage[],
      taskMode: TranslationMode,
      createdAtOverride?: number,
      cachedThumbs?: Map<string, string>,
      metaOverrides?: {
        model?: string;
        resolution?: ResolutionTier;
        customPrompt?: string;
      }
    ): Promise<HistoryTask | null> => {
      if (allResults.length === 0 || srcImages.length === 0) return null;

      const langMap = new Map<string, TranslationResultItem['language']>();
      for (const r of allResults) {
        if (r?.language && !langMap.has(r.language.code)) {
          langMap.set(r.language.code, r.language);
        }
      }

      const persistedSources = await Promise.all(
        srcImages.map(async (img) => ({
          id: img.id,
          name: img.name,
          thumb: cachedThumbs?.get(img.id) || (await createThumbDataUri(img.dataUri)),
          width: img.width,
          height: img.height,
        }))
      );
      const primary = persistedSources[0];
      return {
        id: taskId,
        createdAt: createdAtOverride || Date.now(),
        mode: taskMode,
        model: metaOverrides?.model || effectiveImageModel,
        resolution: metaOverrides?.resolution || resolution,
        sourceThumb: primary.thumb,
        sourceName:
          persistedSources.length > 1
            ? `${primary.name} 等 ${persistedSources.length} 张`
            : primary.name,
        sourceImages: persistedSources,
        customPrompt:
          metaOverrides?.customPrompt !== undefined ? metaOverrides.customPrompt : customPrompt,
        matchSourceSize,
        sizeFitMode,
        languages: Array.from(langMap.values()),
        results: allResults.map((s) => ({
          id: s.id,
          sourceImageId: s.sourceImageId,
          sourceImageName: s.sourceImageName,
          language: s.language,
          variantIndex: s.variantIndex,
          resolution: s.resolution,
          status: s.status,
          error: s.error,
          outputWidth: s.outputWidth,
          outputHeight: s.outputHeight,
          rawOutputWidth: s.rawOutputWidth,
          rawOutputHeight: s.rawOutputHeight,
          model: s.model,
          durationMs: s.durationMs,
          customPrompt: s.customPrompt,
          matchSourceSize: s.matchSourceSize,
          sizeFitMode: s.sizeFitMode,
          excluded: s.excluded,
          qcRestoredForExport: s.qcRestoredForExport,
          qcStatus: s.qcStatus,
          qcSummary: s.qcSummary,
          qcIssues: s.qcIssues,
          qcModel: s.qcModel,
          qcDurationMs: s.qcDurationMs,
          titleStyle: s.titleStyle,
          titleOverlayApplied: s.titleOverlayApplied,
        })),
      };
    },
    [effectiveImageModel, resolution, customPrompt, matchSourceSize, sizeFitMode]
  );

  const persistTaskSnapshot = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImages: UploadedImage[],
      taskMode: TranslationMode,
      createdAtOverride?: number,
      cachedThumbs?: Map<string, string>,
      includeSourceBlobs = false,
      metaOverrides?: {
        model?: string;
        resolution?: ResolutionTier;
        customPrompt?: string;
      }
    ) => {
      const meta = await buildHistoryMeta(
        taskId,
        allResults,
        srcImages,
        taskMode,
        createdAtOverride,
        cachedThumbs,
        metaOverrides
      );
      if (!meta) return;
      try {
        const res = await saveHistoryTaskMeta(
          meta,
          includeSourceBlobs
            ? srcImages.map((img) => ({ id: img.id, dataUri: img.dataUri }))
            : undefined
        );
        handleHistorySaveResult(taskId, res);
      } catch {
        if (storageNoticedTaskRef.current !== taskId) {
          storageNoticedTaskRef.current = taskId;
          showToast(
            '当前批次超出浏览器本地存储上限，无法写入历史记录，请生成后直接点击「打包下载」保存',
            'error'
          );
        }
      }
    },
    [buildHistoryMeta, handleHistorySaveResult, showToast]
  );

  const persistSingleResult = useCallback(
    async (
      taskId: string,
      doneItem: TranslationResultItem,
      allResults: TranslationResultItem[],
      srcImages: UploadedImage[],
      taskMode: TranslationMode,
      createdAtOverride?: number,
      cachedThumbs?: Map<string, string>,
      metaOverrides?: {
        model?: string;
        resolution?: ResolutionTier;
        customPrompt?: string;
      }
    ) => {
      const syncedResults = allResults.map((r) => (r.id === doneItem.id ? doneItem : r));
      const meta = await buildHistoryMeta(
        taskId,
        syncedResults,
        srcImages,
        taskMode,
        createdAtOverride,
        cachedThumbs,
        metaOverrides
      );
      if (!meta) return;
      try {
        const res = await saveHistoryResultAndMeta(
          meta,
          doneItem.status === 'success' && doneItem.outputUrl
            ? {
                resultId: doneItem.id,
                outputUrl: doneItem.outputUrl,
                prompt: doneItem.prompt,
              }
            : undefined
        );
        handleHistorySaveResult(taskId, res);
      } catch {
        if (storageNoticedTaskRef.current !== taskId) {
          storageNoticedTaskRef.current = taskId;
          showToast(
            '当前批次超出浏览器本地存储上限，无法写入历史记录，请生成后直接点击「打包下载」保存',
            'error'
          );
        }
      }
    },
    [buildHistoryMeta, handleHistorySaveResult, showToast]
  );

  const runBatchQueue = useCallback(
    async ({
      itemsToRun,
      taskId,
      taskCreatedAt,
      targetSources,
      effectiveMode,
      progressVerb = '正在生成',
      saveSourceBlobs = false,
      useItemSnapshot = false,
    }: {
      itemsToRun: TranslationResultItem[];
      taskId: string;
      taskCreatedAt: number;
      targetSources: UploadedImage[];
      effectiveMode: TranslationMode;
      progressVerb?: string;
      saveSourceBlobs?: boolean;
      useItemSnapshot?: boolean;
    }) => {
      const batchEpoch = workspaceEpochRef.current;
      setIsGenerating(true);
      let completedCount = 0;
      setProgressText(`${progressVerb} 0/${itemsToRun.length}`);
      const shouldUseProgrammaticTitles =
        programmaticTitle &&
        reviewCopyBeforeRender &&
        effectiveMode === 'many-to-one' &&
        targetSources.length > 1 &&
        Boolean(effectiveVisionModel);

      // Pre-upload source images once in parallel when reused across >= 2 items
      const sourceUsageCount = new Map<string, number>();
      for (const it of itemsToRun) {
        sourceUsageCount.set(it.sourceImageId, (sourceUsageCount.get(it.sourceImageId) || 0) + 1);
      }
      const prewarmSourceRefsPromise = Promise.all(
        targetSources
          .filter((img) => (sourceUsageCount.get(img.id) || 0) >= 2 && Boolean(img.dataUri))
          .map((img) => ensureSourceRef(img.id, img.dataUri))
      );

      const thumbCache = new Map<string, string>();
      await Promise.all(
        targetSources.map(async (img) => {
          thumbCache.set(img.id, await createThumbDataUri(img.dataUri));
        })
      );

      let lockedPlans: Map<string, LockedTranslationPlan> | null = null;
      const lockedPlansByItemId = new Map<string, LockedTranslationPlan>();
      const preFailedByItemId = new Map<string, string>();
      const resolveLockedPlanForItem = (it: TranslationResultItem) =>
        useItemSnapshot
          ? lockedPlansByItemId.get(it.id)
          : lockedPlans?.get(`${it.sourceImageId}::${it.language.code}`);
      try {
        if (reviewCopyBeforeRender) {
          if (useItemSnapshot) {
            // Group retry items by their own frozen customPrompt snapshot so right panel edits never leak in
            const groups = new Map<string, TranslationResultItem[]>();
            for (const it of itemsToRun) {
              const promptSnap = it.customPrompt ?? '';
              const arr = groups.get(promptSnap) || [];
              arr.push(it);
              groups.set(promptSnap, arr);
            }
            lockedPlans = new Map<string, LockedTranslationPlan>();
            for (const [promptSnap, groupItems] of groups.entries()) {
              const groupFailedSources = new Map<string, string>();
              try {
                const groupPlans = await prepareSmartLockedPlans(
                  groupItems,
                  false,
                  promptSnap,
                  false,
                  groupFailedSources
                );
                if (groupPlans) {
                  for (const it of groupItems) {
                    const srcErr = groupFailedSources.get(it.sourceImageId);
                    if (srcErr) {
                      preFailedByItemId.set(it.id, srcErr);
                      continue;
                    }
                    const plan = groupPlans.get(`${it.sourceImageId}::${it.language.code}`);
                    if (plan) {
                      lockedPlansByItemId.set(it.id, plan);
                      lockedPlans.set(`${it.sourceImageId}::${it.language.code}`, plan);
                    }
                  }
                }
              } catch (groupErr) {
                if (groups.size <= 1) throw groupErr;
                const msg =
                  groupErr instanceof Error ? groupErr.message : 'VLM 文案分析失败';
                for (const it of groupItems) {
                  preFailedByItemId.set(it.id, msg);
                }
              }
            }
            if (preFailedByItemId.size === itemsToRun.length) {
              throw new Error(
                preFailedByItemId.values().next().value || 'VLM 文案分析失败'
              );
            }
          } else {
            const failedSources = new Map<string, string>();
            lockedPlans = await prepareSmartLockedPlans(
              itemsToRun,
              progressVerb === '正在生成',
              undefined,
              false,
              failedSources
            );
            if (lockedPlans === null) {
              // User cancelled in CopyReviewModal before rendering: remove newly queued items cleanly
              const queuedIdSet = new Set(itemsToRun.map((it) => it.id));
              commitResults((prev) => prev.filter((r) => !queuedIdSet.has(r.id)));
              setIsGenerating(false);
              setProgressText('');
              return [];
            }
            for (const it of itemsToRun) {
              const srcErr = failedSources.get(it.sourceImageId);
              if (srcErr) {
                preFailedByItemId.set(it.id, srcErr);
              }
            }
          }
        }
        await prewarmSourceRefsPromise;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'VLM 文案分析失败';
        const failedBatch = itemsToRun.map((it) => ({
          ...it,
          status: 'error' as const,
          error: errMsg,
        }));
        const failedMap = new Map(failedBatch.map((f) => [f.id, f]));
        commitResults((prev) => prev.map((r) => failedMap.get(r.id) || r));
        setIsGenerating(false);
        setProgressText('');
        showToast(errMsg, 'error');
        return failedBatch;
      }

      const preFailedItems: TranslationResultItem[] = [];
      const runnableEntries: Array<{ item: TranslationResultItem; idx: number }> = [];
      const finishedItems: TranslationResultItem[] = new Array(itemsToRun.length);
      itemsToRun.forEach((it, idx) => {
        const preErr = preFailedByItemId.get(it.id);
        if (preErr) {
          const failedItem: TranslationResultItem = {
            ...it,
            status: 'error',
            error: preErr,
          };
          preFailedItems.push(failedItem);
          finishedItems[idx] = failedItem;
        } else {
          runnableEntries.push({ item: it, idx });
        }
      });
      const runnableItems = runnableEntries.map((entry) => entry.item);

      if (preFailedItems.length > 0) {
        const preFailedMap = new Map(preFailedItems.map((f) => [f.id, f]));
        commitResults((prev) => prev.map((r) => preFailedMap.get(r.id) || r));
      }

      // Compute the deterministic, per-language shared title typography before rendering.
      // If fonts / geometry are unavailable the affected cards silently stay on the normal
      // Seedream title path (no regression).
      const titleOverlayByItemId = new Map<string, TitleOverlayPlan>();
      if (shouldUseProgrammaticTitles && runnableItems.length > 0) {
        try {
          setProgressText(`正在排布统一标题 0/${runnableItems.length}`);
          const planned = await planTitleOverlaysForItems(runnableItems, resolveLockedPlanForItem);
          for (const [key, plan] of planned) titleOverlayByItemId.set(key, plan);
        } catch (overlayErr) {
          console.warn(
            '[titleOverlay] 标题统一排版预计算失败，回退到提示词驱动标题',
            overlayErr
          );
        }
      }

      // Persist initial queued project snapshot (and source blobs once) only after copy review is confirmed,
      // so cancelling in CopyReviewModal never leaves an empty history entry behind.
      await persistTaskSnapshot(
        taskId,
        resultsRef.current,
        targetSources,
        effectiveMode,
        taskCreatedAt,
        thumbCache,
        saveSourceBlobs
      );

      setProgressText(`${progressVerb} 0/${runnableItems.length}`);
      const concurrency = Math.max(1, Math.min(4, settings.concurrency || 4));
      const shouldRunQc = autoQcAfterRender && Boolean(effectiveVisionModel);
      let nextIndex = 0;
      let persistChain = Promise.resolve();
      let taskSnapshotForBgQc: TranslationResultItem[] = resultsRef.current.slice();

      // Bounded async QC pool (5 concurrent lightweight checks) that continues in the background without blocking completion
      const qcTasks: Array<{ idx: number; done: TranslationResultItem; plan?: LockedTranslationPlan; promptOverride?: string }> = [];
      let qcScheduled = 0;
      let qcFailedInPool = 0;
      let activeQcCount = 0;
      const MAX_QC_CONCURRENCY = 5;
      let generationAllDone = false;

      const kickQcPool = () => {
        while (activeQcCount < MAX_QC_CONCURRENCY && qcScheduled < qcTasks.length) {
          const task = qcTasks[qcScheduled++];
          activeQcCount++;
          void (async () => {
            try {
              const inspected = await inspectSingleItem(
                task.done,
                task.plan,
                task.promptOverride,
                batchEpoch
              );
              finishedItems[task.idx] = inspected;
              if (inspected.qcStatus === 'failed') {
                qcFailedInPool++;
              }
              taskSnapshotForBgQc = taskSnapshotForBgQc.map((r) =>
                r.id === inspected.id ? inspected : r
              );
              const snapshotToPersist =
                workspaceEpochRef.current === batchEpoch
                  ? resultsRef.current
                  : taskSnapshotForBgQc;
              persistChain = persistChain.then(() =>
                persistTaskSnapshot(
                  taskId,
                  snapshotToPersist,
                  targetSources,
                  effectiveMode,
                  taskCreatedAt,
                  thumbCache
                )
              );
            } finally {
              activeQcCount--;
              kickQcPool();
              if (
                generationAllDone &&
                activeQcCount === 0 &&
                qcScheduled >= qcTasks.length &&
                qcFailedInPool > 0 &&
                workspaceEpochRef.current === batchEpoch
              ) {
                showToast(
                  `后台 AI 质检完成：${qcFailedInPool} 张存在质检提示，请留意卡片标注`,
                  'info'
                );
              }
            }
          })();
        }
      };

      const worker = async () => {
        while (nextIndex < runnableEntries.length) {
          const entry = runnableEntries[nextIndex++];
          const currentIdx = entry.idx;
          const item = entry.item;
          const plan = resolveLockedPlanForItem(item);
          const promptOverride = useItemSnapshot ? (item.customPrompt ?? '') : undefined;
          const titleOverlayPlan = titleOverlayByItemId.get(item.id);
          const done = await translateSingleItem(
            item,
            undefined,
            plan,
            {
              ...(useItemSnapshot
                ? {
                    customPromptOverride: promptOverride,
                    matchSourceSizeOverride: item.matchSourceSize ?? true,
                    sizeFitModeOverride: item.sizeFitMode ?? 'contain-stretch',
                    markQcPending: shouldRunQc,
                  }
                : shouldRunQc
                  ? { markQcPending: true }
                  : {}),
              ...(titleOverlayPlan ? { titleOverlayPlan } : {}),
            }
          );
          finishedItems[currentIdx] = done;
          taskSnapshotForBgQc = taskSnapshotForBgQc.map((r) => (r.id === done.id ? done : r));
          completedCount++;
          setProgressText(`${progressVerb} ${completedCount}/${runnableEntries.length}`);

          persistChain = persistChain.then(() =>
            persistSingleResult(
              taskId,
              done,
              workspaceEpochRef.current === batchEpoch ? resultsRef.current : taskSnapshotForBgQc,
              targetSources,
              effectiveMode,
              taskCreatedAt,
              thumbCache
            )
          );

          if (shouldRunQc && done.status === 'success' && done.outputUrl) {
            qcTasks.push({ idx: currentIdx, done, plan, promptOverride });
            kickQcPool();
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, runnableEntries.length) }, () => worker())
      );
      await persistChain;
      generationAllDone = true;

      // Immediately release UI controls once all images are generated; remaining QC tasks finish silently in background
      setIsGenerating(false);
      setProgressText('');
      return finishedItems;
    },
    [
      settings.concurrency,
      autoQcAfterRender,
      reviewCopyBeforeRender,
      programmaticTitle,
      effectiveVisionModel,
      prepareSmartLockedPlans,
      planTitleOverlaysForItems,
      translateSingleItem,
      inspectSingleItem,
      persistTaskSnapshot,
      persistSingleResult,
      showToast,
      commitResults,
    ]
  );

  const handleGenerate = async () => {
    if (sourceImages.length === 0) {
      showToast('请先上传或粘贴图片', 'error');
      return;
    }
    if (selectedLangCodes.length === 0) {
      showToast('请至少选择 1 种目标语言', 'error');
      return;
    }

    const hasApiKey = Boolean(settings.apiKey.trim() || hasServerApiKey(serverConfig));
    if (!hasApiKey) {
      showToast('请先绑定 API Key 并拉取模型', 'error');
      setShowSettings(true);
      return;
    }

    if (reviewCopyBeforeRender && !effectiveVisionModel) {
      showToast('已开启「生成前 VLM 锁词与核对」，请先在「设置 → 视觉分析模型」中选择模型', 'error');
      setShowSettings(true);
      return;
    }

    if (!effectiveImageModel) {
      showToast('请先在设置中验证 API Key 并选择图像模型', 'error');
      setShowSettings(true);
      return;
    }

    const activeModelMeta = remoteModels?.ok
      ? remoteModels.imageModels.find((m) => m.id === effectiveImageModel)
      : undefined;
    if (
      activeModelMeta?.availability === 'not_open' ||
      activeModelMeta?.availability === 'unavailable'
    ) {
      showToast(
        `当前图像模型「${effectiveImageModel}」尚未开通或不可用，请先切换已开通的模型`,
        'error'
      );
      setShowSettings(true);
      return;
    }

    const languages = selectedLangCodes
      .map(findLanguageByCode)
      .filter((l): l is NonNullable<typeof l> => Boolean(l));

    // Preserve existing results in the current project and append newly generated ones
    const existingResults = results;
    const taskId = activeTaskId || `task_${Date.now()}`;
    if (!activeTaskId) {
      setActiveTaskId(taskId);
    }
    const existingHistoryItem = activeTaskId
      ? historyItems.find((h) => h.id === activeTaskId)
      : undefined;
    const taskCreatedAt = existingHistoryItem?.createdAt || Date.now();

    const effectiveMode: TranslationMode =
      mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
    if (effectiveMode !== mode) {
      setMode(effectiveMode);
      setActivePreviewId(sourceImages[0]?.id || null);
    }

    const targetSources =
      effectiveMode === 'many-to-one' ? sourceImages : sourceImages.slice(0, 1);
    const queue: TranslationResultItem[] = [];
    for (const srcImg of targetSources) {
      for (const lang of languages) {
        const existingMaxVariant = existingResults
          .filter((r) => r.sourceImageId === srcImg.id && r.language.code === lang.code)
          .reduce((max, r) => Math.max(max, r.variantIndex || 1), 0);

        queue.push({
          id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          sourceImageId: srcImg.id,
          sourceImageName: srcImg.name,
          sourceDataUri: srcImg.dataUri,
          sourceWidth: srcImg.width,
          sourceHeight: srcImg.height,
          language: lang,
          variantIndex: existingMaxVariant + 1,
          resolution,
          status: 'queued',
          customPrompt,
          matchSourceSize,
          sizeFitMode,
          createdAt: Date.now(),
        });
      }
    }

    commitResults((prev) => [...prev, ...queue]);
    const finishedItems = await runBatchQueue({
      itemsToRun: queue,
      taskId,
      taskCreatedAt,
      targetSources,
      effectiveMode,
      progressVerb: '正在生成',
      saveSourceBlobs: true,
    });

    if (finishedItems.length === 0) {
      return;
    }
    const newlySucceeded = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl);
    const qcFailedCount = newlySucceeded.filter((i) => i.qcStatus === 'failed').length;
    const qcPendingCount = newlySucceeded.filter((i) => i.qcStatus === 'pending').length;
    if (newlySucceeded.length > 0) {
      if (qcFailedCount > 0) {
        showToast(
          `完成：新增 ${newlySucceeded.length}/${queue.length} 张，其中 ${qcFailedCount} 张存在 AI 质检提示`,
          'info'
        );
      } else if (qcPendingCount > 0) {
        showToast(
          `完成：新增 ${newlySucceeded.length}/${queue.length} 张已生成（${qcPendingCount} 张后台 AI 质检中）`,
          'success'
        );
      } else {
        showToast(`完成：新增 ${newlySucceeded.length}/${queue.length} 张已生成`, 'success');
      }
      setSelectedLangCodes([]);
    } else {
      showToast('全部生成失败，请查看卡片内错误提示', 'error');
    }
  };

  const handleRetryFailed = async () => {
    if (isGenerating) return;
    const failedItems = results.filter((r) => r.status === 'error');
    if (failedItems.length === 0) return;

    const hasApiKey = Boolean(settings.apiKey.trim() || hasServerApiKey(serverConfig));
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }

    const taskId = activeTaskId || `task_${Date.now()}`;
    if (!activeTaskId) setActiveTaskId(taskId);
    const existingHistoryItem = historyItems.find((h) => h.id === taskId);
    const taskCreatedAt = existingHistoryItem?.createdAt || Date.now();
    const effectiveMode: TranslationMode =
      mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
    const targetSources =
      effectiveMode === 'many-to-one' ? sourceImages : sourceImages.slice(0, 1);

    const failedIds = new Set(failedItems.map((f) => f.id));
    commitResults((prev) =>
      prev.map((r) =>
        failedIds.has(r.id) ? { ...r, status: 'queued' as const, error: undefined } : r
      )
    );

    const finishedItems = await runBatchQueue({
      itemsToRun: failedItems,
      taskId,
      taskCreatedAt,
      targetSources,
      effectiveMode,
      progressVerb: '正在重试',
      useItemSnapshot: true,
    });

    const recoveredItems = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl);
    const recovered = recoveredItems.length;
    const qcFailedCount = recoveredItems.filter((i) => i.qcStatus === 'failed').length;
    const qcPendingCount = recoveredItems.filter((i) => i.qcStatus === 'pending').length;
    if (recovered === failedItems.length) {
      if (qcFailedCount > 0) {
        showToast(
          `失败项已全部重试 (${recovered}/${failedItems.length})，其中 ${qcFailedCount} 张存在 AI 质检提示`,
          'info'
        );
      } else if (qcPendingCount > 0) {
        showToast(
          `失败项已全部重试成功 (${recovered}/${failedItems.length})，${qcPendingCount} 张后台 AI 质检中`,
          'success'
        );
      } else {
        showToast(`失败项已全部重试成功 (${recovered}/${failedItems.length})`, 'success');
      }
    } else if (recovered > 0) {
      showToast(
        qcFailedCount > 0
          ? `重试完成：${recovered}/${failedItems.length} 张成功（${qcFailedCount} 张存在 AI 质检提示）`
          : `重试完成：${recovered}/${failedItems.length} 张成功`,
        'info'
      );
    } else {
      showToast('失败项重试均未成功，请检查错误提示或模型配置', 'error');
    }
  };

  const handleRetryItem = async (item: TranslationResultItem) => {
    if (isGenerating) return;
    const hasApiKey = Boolean(settings.apiKey.trim() || hasServerApiKey(serverConfig));
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }

    const wasError = item.status === 'error';
    const targetModel = wasError ? effectiveImageModel : item.model || effectiveImageModel;
    if (!targetModel) {
      showToast('请先在设置中绑定 API Key 并选择图像模型', 'error');
      setShowSettings(true);
      return;
    }

    // Strictly reuse this card's frozen generation parameters; never read transient right-panel edits
    const itemCustomPrompt = item.customPrompt ?? '';
    const itemMatchSourceSize = item.matchSourceSize ?? true;
    const itemSizeFitMode = item.sizeFitMode ?? 'contain-stretch';

    // Immediately switch this card into loading state for instant UI feedback
    setIsGenerating(true);
    setProgressText(wasError ? '正在重试 0/1' : '正在重绘 0/1');
    commitResults((prev) =>
      prev.map((r) =>
        r.id === item.id ? { ...r, status: 'loading' as const, error: undefined } : r
      )
    );

    try {
      let plan: LockedTranslationPlan | undefined;
      if (reviewCopyBeforeRender && effectiveVisionModel) {
        try {
          const planMap = await prepareSmartLockedPlans([item], false, itemCustomPrompt);
          plan = planMap?.get(`${item.sourceImageId}::${item.language.code}`);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'VLM 文案分析失败';
          const failed: TranslationResultItem = {
            ...item,
            status: 'error',
            error: errMsg,
          };
          commitResults((prev) => prev.map((r) => (r.id === item.id ? failed : r)));
          showToast(errMsg, 'error');
          return;
        }
      }
      const overlayEnabledForRetry =
        programmaticTitle &&
        reviewCopyBeforeRender &&
        mode === 'many-to-one' &&
        sourceImages.length > 1 &&
        Boolean(effectiveVisionModel);
      let titleOverlayPlan: TitleOverlayPlan | undefined;
      if (overlayEnabledForRetry && plan) {
        try {
          const retryWeight = item.titleStyle?.fontWeight
            ? normalizeTitleFontWeight(item.titleStyle.fontWeight)
            : titleFontWeight;
          const overlayMap = await planTitleOverlaysForItems([item], () => plan, retryWeight);
          titleOverlayPlan = overlayMap.get(item.id);
        } catch (overlayErr) {
          console.warn('[titleOverlay] 重试时标题排版预计算失败，回退到提示词驱动标题', overlayErr);
        }
      }
      setProgressText(wasError ? '正在重试 0/1' : '正在重绘 0/1');
      const shouldRunQc = autoQcAfterRender && Boolean(effectiveVisionModel);
      const done = await translateSingleItem(item, targetModel, plan, {
        customPromptOverride: itemCustomPrompt,
        matchSourceSizeOverride: itemMatchSourceSize,
        sizeFitModeOverride: itemSizeFitMode,
        markQcPending: shouldRunQc,
        ...(titleOverlayPlan ? { titleOverlayPlan } : {}),
      });
      if (sourceImages.length > 0) {
        const taskId = activeTaskId || `task_${Date.now()}`;
        if (!activeTaskId) setActiveTaskId(taskId);
        const existingHistoryItem = historyItems.find((h) => h.id === taskId);
        const effectiveMode: TranslationMode =
          mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
        if (effectiveMode !== mode) {
          setMode(effectiveMode);
        }
        const updatedAfterGen = commitResults((prev) =>
          prev.map((r) => (r.id === item.id ? done : r))
        );
        await persistSingleResult(
          taskId,
          done,
          updatedAfterGen,
          sourceImages,
          effectiveMode,
          existingHistoryItem?.createdAt
        );
        if (done.status === 'success') {
          if (shouldRunQc && done.outputUrl) {
            setProgressText('正在 AI 质检 0/1');
            const inspected = await inspectSingleItem(done, plan, itemCustomPrompt);
            const updatedAfterQc = commitResults((prev) =>
              prev.map((r) => (r.id === item.id ? inspected : r))
            );
            await persistTaskSnapshot(
              taskId,
              updatedAfterQc,
              sourceImages,
              effectiveMode,
              existingHistoryItem?.createdAt
            );
            if (inspected.qcStatus === 'failed') {
              showToast(
                `「${item.language.name}」已重绘，AI 质检提示：${inspected.qcSummary || '请查看原因'}`,
                'info'
              );
            } else {
              showToast(`「${item.language.name}」已重新生成`, 'success');
            }
          } else {
            showToast(`「${item.language.name}」已重新生成`, 'success');
          }
        }
      }
    } finally {
      setIsGenerating(false);
      setProgressText('');
    }
  };

  const handleRegenerateSelectedCard = async () => {
    if (isGenerating || !selectedCard || !cardEditConfig) return;
    const hasApiKey = Boolean(settings.apiKey.trim() || hasServerApiKey(serverConfig));
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }

    const targetModel = cardEditConfig.imageModel.trim() || effectiveImageModel;
    if (!targetModel) {
      showToast('请先在设置中绑定 API Key 并选择图像模型', 'error');
      setShowSettings(true);
      return;
    }
    if (cardEditConfig.reviewCopyBeforeRender && !effectiveVisionModel) {
      showToast('已开启「生成前 VLM 锁词与核对」，请先在「设置 → 视觉分析模型」中选择模型', 'error');
      setShowSettings(true);
      return;
    }
    const item = selectedCard;
    const itemToRun: TranslationResultItem = {
      ...item,
      resolution: cardEditConfig.resolution,
      customPrompt: cardEditConfig.customPrompt,
      matchSourceSize: cardEditConfig.matchSourceSize,
      sizeFitMode: cardEditConfig.sizeFitMode,
    };

    setIsGenerating(true);
    setProgressText('正在重绘 0/1');
    commitResults((prev) =>
      prev.map((r) =>
        r.id === item.id ? { ...r, status: 'loading' as const, error: undefined } : r
      )
    );

    try {
      let plan: LockedTranslationPlan | undefined;
      if (cardEditConfig.reviewCopyBeforeRender && effectiveVisionModel) {
        try {
          const planMap = await prepareSmartLockedPlans(
            [itemToRun],
            true,
            cardEditConfig.customPrompt,
            true
          );
          if (planMap === null) {
            commitResults((prev) => prev.map((r) => (r.id === item.id ? item : r)));
            return;
          }
          plan = planMap?.get(`${itemToRun.sourceImageId}::${itemToRun.language.code}`);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'VLM 文案分析失败';
          const failed: TranslationResultItem = {
            ...itemToRun,
            status: 'error',
            error: errMsg,
          };
          commitResults((prev) => prev.map((r) => (r.id === item.id ? failed : r)));
          showToast(errMsg, 'error');
          return;
        }
      }
      const overlayEnabledForRegen =
        programmaticTitle &&
        cardEditConfig.reviewCopyBeforeRender &&
        mode === 'many-to-one' &&
        sourceImages.length > 1 &&
        Boolean(effectiveVisionModel);
      let titleOverlayPlan: TitleOverlayPlan | undefined;
      if (overlayEnabledForRegen && plan) {
        try {
          const overlayMap = await planTitleOverlaysForItems(
            [itemToRun],
            () => plan,
            titleFontWeight
          );
          titleOverlayPlan = overlayMap.get(itemToRun.id);
        } catch (overlayErr) {
          console.warn('[titleOverlay] 重绘时标题排版预计算失败，回退到提示词驱动标题', overlayErr);
        }
      }
      setProgressText('正在重绘 0/1');
      const shouldRunQc = cardEditConfig.autoQcAfterRender && Boolean(effectiveVisionModel);
      const done = await translateSingleItem(itemToRun, targetModel, plan, {
        customPromptOverride: cardEditConfig.customPrompt,
        matchSourceSizeOverride: cardEditConfig.matchSourceSize,
        sizeFitModeOverride: cardEditConfig.sizeFitMode,
        markQcPending: shouldRunQc,
        ...(titleOverlayPlan ? { titleOverlayPlan } : {}),
      });

      if (sourceImages.length > 0) {
        const taskId = activeTaskId || `task_${Date.now()}`;
        if (!activeTaskId) setActiveTaskId(taskId);
        const existingHistoryItem = historyItems.find((h) => h.id === taskId);
        const effectiveMode: TranslationMode =
          mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
        if (effectiveMode !== mode) {
          setMode(effectiveMode);
        }
        const updatedAfterGen = commitResults((prev) =>
          prev.map((r) => (r.id === item.id ? done : r))
        );
        await persistSingleResult(
          taskId,
          done,
          updatedAfterGen,
          sourceImages,
          effectiveMode,
          existingHistoryItem?.createdAt
        );
        if (done.status === 'success') {
          setCardEditConfig((prev) =>
            prev
              ? {
                  ...prev,
                  imageModel: done.model || targetModel,
                  resolution: done.resolution,
                }
              : prev
          );
          if (shouldRunQc && done.outputUrl) {
            setProgressText('正在 AI 质检 0/1');
            const inspected = await inspectSingleItem(done, plan, cardEditConfig.customPrompt);
            const updatedAfterQc = commitResults((prev) =>
              prev.map((r) => (r.id === item.id ? inspected : r))
            );
            await persistTaskSnapshot(
              taskId,
              updatedAfterQc,
              sourceImages,
              effectiveMode,
              existingHistoryItem?.createdAt
            );
            if (inspected.qcStatus === 'failed') {
              showToast(
                `「${item.language.name}」已按新配置重绘覆盖，AI 质检提示：${inspected.qcSummary || '请查看原因'}`,
                'info'
              );
            } else {
              showToast(`「${item.language.name}」已按新配置重绘并覆盖`, 'success');
            }
          } else {
            showToast(`「${item.language.name}」已按新配置重绘并覆盖`, 'success');
          }
        }
      }
    } finally {
      setIsGenerating(false);
      setProgressText('');
    }
  };

  const resetWorkspace = useCallback(() => {
    workspaceEpochRef.current += 1;
    setSelectedCardId(null);
    setCardEditConfig(null);
    setMode('one-to-many');
    setSourceImages([]);
    setActivePreviewId(null);
    setActiveTaskId(null);
    commitResults([]);
    setSelectedLangCodes([]);
    setCustomPrompt('');
    setInspectedSourceImage(null);
    setCopyReviewDialog(null);
  }, [commitResults]);

  const handleNewTask = () => {
    if (isGenerating) return;
    resetWorkspace();
  };

  const handleRestoreHistoryTask = async (summaryTask: HistoryTask) => {
    if (isGenerating) return;

    const task = (await getHistoryTaskById(summaryTask.id).catch(() => null)) || summaryTask;

    const restoredSources: UploadedImage[] = [];
    if (Array.isArray(task.sourceImages) && task.sourceImages.length > 0) {
      for (const s of task.sourceImages) {
        const rawUri = s.dataUri || s.thumb;
        let width = s.width || 0;
        let height = s.height || 0;
        if ((!width || !height) && rawUri) {
          const dims = await new Promise<{ width: number; height: number }>((resolve) => {
            const img = new Image();
            img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = () => resolve({ width: 0, height: 0 });
            img.src = rawUri;
          });
          width = dims.width;
          height = dims.height;
        }
        restoredSources.push({
          id: s.id,
          name: s.name || 'source.png',
          dataUri: rawUri,
          width,
          height,
          sizeBytes: Math.round((rawUri.length * 3) / 4),
        });
      }
    } else {
      const rawSourceUri = task.sourceDataUri || task.sourceThumb;
      if (rawSourceUri) {
        const dims = await new Promise<{ width: number; height: number }>((resolve) => {
          const img = new Image();
          img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => resolve({ width: 0, height: 0 });
          img.src = rawSourceUri;
        });
        restoredSources.push({
          id: `hist_src_${task.id}`,
          name: task.sourceName || 'source.png',
          dataUri: rawSourceUri,
          width: dims.width,
          height: dims.height,
          sizeBytes: Math.round((rawSourceUri.length * 3) / 4),
        });
      }
    }

    const restoredMode: TranslationMode =
      restoredSources.length > 1 ? 'many-to-one' : 'one-to-many';

    workspaceEpochRef.current += 1;
    setSelectedCardId(null);
    setCardEditConfig(null);
    setMode(restoredMode);
    setActiveTaskId(task.id);
    setSourceImages(restoredSources);
    setActivePreviewId(restoredSources[0]?.id || null);

    setCustomPrompt(typeof task.customPrompt === 'string' ? task.customPrompt : '');
    if (typeof task.matchSourceSize === 'boolean') {
      setMatchSourceSize(task.matchSourceSize);
    }
    if (task.sizeFitMode === 'contain-stretch' || task.sizeFitMode === 'cover') {
      setSizeFitMode(task.sizeFitMode);
    }
    if (task.resolution && supportedResolutions.includes(task.resolution)) {
      setResolution(task.resolution);
    }

    const taskDefaultCustomPrompt = typeof task.customPrompt === 'string' ? task.customPrompt : '';
    const taskDefaultMatchSize =
      typeof task.matchSourceSize === 'boolean' ? task.matchSourceSize : true;
    const taskDefaultFitMode: SizeFitMode =
      task.sizeFitMode === 'cover' ? 'cover' : 'contain-stretch';

    const sourceMap = new Map(restoredSources.map((s) => [s.id, s]));
    const fallbackSrc = restoredSources[0];
    const restoredResults: TranslationResultItem[] = task.results.map((r) => {
      const matched = sourceMap.get(r.sourceImageId) || fallbackSrc;
      const rawStatus = r.status;
      let status: TranslationResultItem['status'];
      let error = r.error;
      if (rawStatus === 'success') {
        status = r.outputUrl ? 'success' : 'error';
        if (!r.outputUrl && !error) error = '本地缓存图片缺失，可点击重试';
      } else if (rawStatus === 'error') {
        status = 'error';
        error = error || '生成失败';
      } else if (rawStatus === 'queued' || rawStatus === 'loading') {
        status = 'error';
        error = '页面刷新或中断，未完成生成，可点击重试';
      } else {
        status = r.outputUrl ? 'success' : 'error';
      }
      const restoredQcStatus = r.qcStatus === 'pending' ? 'error' : r.qcStatus;
      // Legacy history entries (saved before automatic QC exclusion) have no
      // qcRestoredForExport flag, so their failed results default to excluded.
      const restoredExcluded =
        restoredQcStatus === 'failed' ? !r.qcRestoredForExport : Boolean(r.excluded);
      const restoredQcOverride =
        restoredQcStatus === 'failed' && Boolean(r.qcRestoredForExport);
      return {
        ...r,
        sourceImageId: matched?.id || r.sourceImageId,
        sourceDataUri: matched?.dataUri || '',
        sourceWidth: matched?.width,
        sourceHeight: matched?.height,
        status,
        error,
        excluded: restoredExcluded,
        qcRestoredForExport: restoredQcOverride,
        qcStatus: restoredQcStatus,
        qcSummary:
          r.qcStatus === 'pending' ? '页面刷新或中断，质检未完成' : r.qcSummary,
        customPrompt: r.customPrompt !== undefined ? r.customPrompt : taskDefaultCustomPrompt,
        matchSourceSize:
          r.matchSourceSize !== undefined ? r.matchSourceSize : taskDefaultMatchSize,
        sizeFitMode: r.sizeFitMode || taskDefaultFitMode,
        createdAt: task.createdAt,
      };
    });
    commitResults(restoredResults);
    setSelectedLangCodes([]);
  };

  const handleDeleteHistory = async (id: string) => {
    if (isGenerating && activeTaskId === id) return;
    const items = await deleteHistoryTask(id);
    setHistoryItems(items);
    refreshStorageEstimate();
    if (activeTaskId === id) {
      resetWorkspace();
    }
  };

  const handleDeleteHistoryBatch = async (ids: string[]) => {
    if (isGenerating || ids.length === 0) return;
    const uniqueIds = Array.from(new Set(ids));
    const items = await deleteHistoryTasks(uniqueIds);
    setHistoryItems(items);
    refreshStorageEstimate();
    if (activeTaskId && uniqueIds.includes(activeTaskId)) {
      resetWorkspace();
    }
  };

  const handleClearHistory = async () => {
    if (isGenerating) return;
    const items = await clearAllHistoryTasks();
    setHistoryItems(items);
    refreshStorageEstimate();
    if (activeTaskId !== null) {
      resetWorkspace();
    }
  };

  /** Only used for「恢复导出」: put an excluded card back into downloads. Manual re-exclusion is not supported. */
  const handleRestoreExcludedItem = useCallback(
    async (item: TranslationResultItem) => {
      if (isGenerating || item.status !== 'success' || !item.excluded) return;
      const updatedAll = commitResults((prev) =>
        prev.map((r) =>
          r.id === item.id
            ? {
                ...r,
                excluded: false,
                qcRestoredForExport: r.qcStatus === 'failed',
              }
            : r
        )
      );
      if (activeTaskId && sourceImages.length > 0) {
        const existingHistoryItem = historyItems.find((h) => h.id === activeTaskId);
        const effectiveMode: TranslationMode =
          mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
        await persistTaskSnapshot(
          activeTaskId,
          updatedAll,
          sourceImages,
          effectiveMode,
          existingHistoryItem?.createdAt
        );
      }
    },
    [
      isGenerating,
      commitResults,
      activeTaskId,
      sourceImages,
      historyItems,
      mode,
      persistTaskSnapshot,
    ]
  );

  return (
    <div className="app-backdrop min-h-screen lg:h-screen w-full lg:w-screen overflow-x-hidden lg:overflow-hidden flex flex-col text-[#142B2B]">
      <TopNav
        settings={settings}
        serverConfig={serverConfig}
        onOpenHistory={() => setShowHistory(true)}
        historySidebarOpen={historySidebarOpen}
        onToggleHistorySidebar={() => setHistorySidebarOpen((v) => !v)}
        onOpenSettings={() => setShowSettings(true)}
        onNewTask={handleNewTask}
        canReset={!isGenerating && (sourceImages.length > 0 || results.length > 0)}
        historyCount={historyItems.length}
      />

      {/* Floating workbench: project history | airy workspace | translation settings */}
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden lg:gap-3 lg:p-3">
        {historySidebarOpen && (
          <HistorySidebar
            items={historyItems}
            activeTaskId={activeTaskId}
            mode={mode}
            sourceImages={sourceImages}
            storageEstimate={storageEstimate}
            isGenerating={isGenerating}
            progressText={progressText}
  onSelectTask={handleRestoreHistoryTask}
  onDeleteTask={handleDeleteHistory}
  onDeleteTasks={handleDeleteHistoryBatch}
  onClearAll={handleClearHistory}
          />
        )}

        <WorkspaceCanvas
          mode={mode}
          sourceImages={sourceImages}
          activeSourceImage={activeSourceImage}
          results={results}
          isGenerating={isGenerating}
          onSelectPreviewImage={setActivePreviewId}
          onSelectFiles={handleSelectFiles}
          selectedCardId={selectedCardId}
          onSelectCard={handleSelectCard}
          onRetryItem={handleRetryItem}
          onRetryFailed={handleRetryFailed}
          onRestoreExcludedItem={handleRestoreExcludedItem}
          onRemoveSourceImage={handleRemoveSourceImage}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onOpenSettings={() => setShowSettings(true)}
        />

        <ControlPanel
          fileInputRef={fileInputRef}
          mode={mode}
          onModeChange={handleModeChange}
          sourceImages={sourceImages}
          activeSourceImage={activeSourceImage}
          hasResults={results.length > 0}
          hasApiKey={Boolean(settings.apiKey.trim() || activeHasServerKey)}
          activeImageModel={effectiveImageModel}
          availableImageModels={remoteModels?.ok ? remoteModels.imageModels : []}
          onSelectImageModel={(modelId) => {
            handleSaveSettings({
              ...settings,
              useCustomModel: false,
              imageModel: modelId,
            });
          }}
          onOpenSettings={() => setShowSettings(true)}
          selectedCard={selectedCard}
          cardEditConfig={cardEditConfig}
          cardSupportedResolutions={cardSupportedResolutions}
          onUpdateCardEditConfig={handleUpdateCardEditConfig}
          onClearSelectedCard={handleClearSelectedCard}
          onRegenerateSelectedCard={handleRegenerateSelectedCard}
          storageEstimate={storageEstimate}
          onSelectPreviewImage={setActivePreviewId}
          onInspectSourceImage={setInspectedSourceImage}
          onSelectFiles={handleSelectFiles}
          onRemoveImage={handleRemoveSourceImage}
          onClearImages={handleClearSourceImages}
          selectedLangCodes={selectedLangCodes}
          generatedLangCodes={generatedLangCodes}
          onToggleLanguage={handleToggleLanguage}
          onClearLanguages={() => setSelectedLangCodes([])}
          onOpenMoreLanguages={() => setShowMoreLangs(true)}
          languagePresets={languagePresets}
          onApplyLanguagePreset={handleApplyLanguagePreset}
          onOpenCreateLanguagePreset={(prefillCurrent) =>
            setPresetModal({
              open: true,
              mode: 'create',
              editingPreset: null,
              prefillCodes: prefillCurrent ? selectedLangCodes : [],
            })
          }
          onOpenEditLanguagePreset={(preset) =>
            setPresetModal({
              open: true,
              mode: 'edit',
              editingPreset: preset,
            })
          }
          onOpenManageLanguagePresets={() =>
            setPresetModal({
              open: true,
              mode: 'manage',
              editingPreset: null,
            })
          }
          resolution={resolution}
          supportedResolutions={supportedResolutions}
          onResolutionChange={setResolution}
          reviewCopyBeforeRender={reviewCopyBeforeRender}
          onReviewCopyBeforeRenderChange={setReviewCopyBeforeRender}
          autoQcAfterRender={autoQcAfterRender}
          onAutoQcAfterRenderChange={setAutoQcAfterRender}
          programmaticTitle={programmaticTitle}
          onProgrammaticTitleChange={setProgrammaticTitle}
          titleFontWeight={titleFontWeight}
          onTitleFontWeightChange={setTitleFontWeight}
          matchSourceSize={matchSourceSize}
          onMatchSourceSizeChange={setMatchSourceSize}
          sizeFitMode={sizeFitMode}
          onSizeFitModeChange={setSizeFitMode}
          customPrompt={customPrompt}
          onCustomPromptChange={setCustomPrompt}
          isGenerating={isGenerating}
          progressText={progressText}
          onGenerate={handleGenerate}
          onNewTask={handleNewTask}
        />
      </div>

      {/* Modals & Drawers */}
      <MoreLanguagesModal
        open={showMoreLangs}
        selectedCodes={selectedLangCodes}
        generatedCodes={generatedLangCodes}
        onToggleLanguage={handleToggleLanguage}
        onClose={() => setShowMoreLangs(false)}
      />

      <LanguagePresetModal
        open={presetModal.open}
        initialMode={presetModal.mode}
        editingPreset={presetModal.editingPreset}
        prefillCodes={presetModal.prefillCodes}
        currentSelectedCodes={selectedLangCodes}
        presets={languagePresets}
        onSavePreset={handleSaveLanguagePreset}
        onDeletePreset={handleDeleteLanguagePreset}
        onApplyPreset={handleApplyLanguagePreset}
        onClose={() => setPresetModal((prev) => ({ ...prev, open: false }))}
      />

      <ModelSettingsModal
        open={showSettings}
        settings={settings}
        serverConfig={serverConfig}
        remoteModels={remoteModels}
        onRemoteModelsLoaded={handleRemoteModelsLoaded}
        onSave={handleSaveSettings}
        onClose={() => setShowSettings(false)}
      />

      <HistoryDrawer
        open={showHistory}
        items={historyItems}
        isGenerating={isGenerating}
        onClose={() => setShowHistory(false)}
  onRestoreTask={handleRestoreHistoryTask}
  onDeleteTask={handleDeleteHistory}
  onDeleteTasks={handleDeleteHistoryBatch}
  onClearAll={handleClearHistory}
      />

      <SourceImageLightbox
        image={inspectedSourceImage}
        images={sourceImages}
        onSelectImage={setInspectedSourceImage}
        onClose={() => setInspectedSourceImage(null)}
      />

      <CopyReviewModal
        session={copyReviewDialog?.session || null}
        emphasizeHeadline={
          programmaticTitle &&
          mode === 'many-to-one' &&
          sourceImages.length > 1 &&
          Boolean(effectiveVisionModel)
        }
        onConfirm={(plans, draft) => copyReviewDialog?.resolve({ plans, draft })}
        onCancel={(draft) => copyReviewDialog?.resolve({ plans: null, draft })}
        onRetranslateItem={copyReviewDialog?.onRetranslateItem}
      />

      {/* Minimal Toast */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-max max-w-[min(520px,calc(100vw-2rem))]">
          <div
            className={`px-4 py-2 rounded-lg shadow-lg text-[12.5px] font-medium flex items-start gap-2.5 ${
              toast.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-[#142B2B] text-white'
            }`}
          >
            <span title={toast.text} className="min-w-0 break-words line-clamp-3 leading-snug">
              {toast.text}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-70 hover:opacity-100 mt-0.5 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
