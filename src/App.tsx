import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { X } from 'lucide-react';
import type {
  FineTuningPreset,
  HistoryTask,
  LanguagePreset,
  ModelSettings,
  ProbeModelsResponse,
  ProviderId,
  RemoteModelsResponse,
  ResolutionTier,
  ServerConfig,
  TranslationMode,
  TranslationResultItem,
  UploadedImage,
} from './types';
import {
  PROVIDER_DEFAULTS,
  PROVIDER_ORDER,
  applyProviderProfileToSettings,
  carryOverAvailability,
  getProfileFromSettings,
  hashCredentialFingerprint,
  hasServerKeyForProvider,
  inferSupportedResolutions,
  isProviderEnabled,
  mergeProbeResultsIntoModels,
  normalizeProviderId,
  pickPreferredImageModel,
} from './utils/providers';
import { MAX_SELECTED_LANGUAGES, findLanguageByCode } from './data/languages';
import type { SampleImageItem } from './data/sampleImages';
import {
  getAllHistoryTasks,
  getHistoryTaskById,
  saveHistoryTaskMeta,
  saveHistoryResultAndMeta,
  deleteHistoryTask,
  clearAllHistoryTasks,
  type SaveHistoryResult,
} from './utils/historyDb';
import {
  alignImageToExactSize,
  measureImageDataUri,
  type SizeFitMode,
} from './utils/imageResize';
import {
  loadLanguagePresets,
  saveLanguagePresets,
  sanitizeLangCodes,
} from './utils/languagePresets';
import {
  loadFineTuningPresets,
  saveFineTuningPresets,
  sanitizeKeepWords,
  sanitizeCustomPrompt,
} from './utils/fineTuningPresets';
import { TopNav } from './components/TopNav';
import { HistorySidebar } from './components/HistorySidebar';
import { ControlPanel } from './components/ControlPanel';
import { WorkspaceCanvas } from './components/WorkspaceCanvas';
import { MoreLanguagesModal } from './components/MoreLanguagesModal';
import {
  LanguagePresetModal,
  type PresetModalMode,
} from './components/LanguagePresetModal';
import { FineTuningPresetModal } from './components/FineTuningPresetModal';
import { ModelSettingsModal } from './components/ModelSettingsModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SourceImageLightbox } from './components/SourceImageLightbox';

const SETTINGS_STORAGE_KEY = 'image-translate-studio:settings:v1';
const MODELS_CACHE_STORAGE_KEY = 'image-translate-studio:models-cache:v1';

const normalizeKeepWords = sanitizeKeepWords;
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

interface CachedProviderModelsEntry {
  credHash: string;
  updatedAt: number;
  data: RemoteModelsResponse;
}

function loadCachedRemoteModels(
  saved: ModelSettings
): Partial<Record<ProviderId, RemoteModelsResponse>> {
  try {
    const raw = localStorage.getItem(MODELS_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<ProviderId, CachedProviderModelsEntry>>;
    const hydrated: Partial<Record<ProviderId, RemoteModelsResponse>> = {};
    for (const pid of PROVIDER_ORDER) {
      const entry = parsed?.[pid];
      if (!entry?.data?.ok) continue;
      const prof = getProfileFromSettings(saved, pid);
      const expectedHash = hashCredentialFingerprint(pid, prof.apiKey, prof.baseUrl);
      if (entry.credHash === expectedHash) {
        hydrated[pid] = entry.data;
      }
    }
    return hydrated;
  } catch {
    return {};
  }
}

function saveCachedRemoteModels(
  map: Partial<Record<ProviderId, RemoteModelsResponse>>,
  currentSettings: ModelSettings
) {
  try {
    const payload: Partial<Record<ProviderId, CachedProviderModelsEntry>> = {};
    for (const pid of PROVIDER_ORDER) {
      const data = map[pid];
      if (!data?.ok) continue;
      const prof = getProfileFromSettings(currentSettings, pid);
      payload[pid] = {
        credHash: hashCredentialFingerprint(pid, prof.apiKey, prof.baseUrl),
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
  provider: 'doubao',
  apiKey: '',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  imageModel: '',
  customImageModel: '',
  useCustomModel: false,
  watermark: false,
  concurrency: 2,
};

function loadSavedSettings(): ModelSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const provider = normalizeProviderId(parsed?.provider);
    let merged: ModelSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      provider,
      baseUrl: parsed?.baseUrl || PROVIDER_DEFAULTS[provider].defaultBaseUrl,
    };
    // Saved provider is currently hidden -> switch to the Ark (doubao) profile
    if (!isProviderEnabled(provider)) {
      merged = applyProviderProfileToSettings(
        merged,
        'doubao',
        getProfileFromSettings(merged, 'doubao')
      );
    }
    if (!merged.apiKey || !merged.apiKey.trim()) {
      return {
        ...merged,
        apiKey: '',
        imageModel: '',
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
  const [remoteModelsByProvider, setRemoteModelsByProvider] = useState<
    Partial<Record<ProviderId, RemoteModelsResponse>>
  >(() => loadCachedRemoteModels(loadSavedSettings()));
  const remoteModels = remoteModelsByProvider[settings.provider] || null;
  const remoteModelsRef = useRef(remoteModelsByProvider);
  remoteModelsRef.current = remoteModelsByProvider;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const storageNoticedTaskRef = useRef<string | null>(null);
  const rateLimitUntilRef = useRef<number>(0);

  const handleRemoteModelsLoaded = useCallback(
    (providerId: ProviderId, res: RemoteModelsResponse | null) => {
      setRemoteModelsByProvider((prev) => {
        let next: Partial<Record<ProviderId, RemoteModelsResponse>>;
        if (!res) {
          next = { ...prev };
          delete next[providerId];
        } else {
          next = { ...prev, [providerId]: res };
        }
        saveCachedRemoteModels(next, settingsRef.current);
        return next;
      });
    },
    []
  );

  const [mode, setMode] = useState<TranslationMode>('one-to-many');
  const [sourceImages, setSourceImages] = useState<UploadedImage[]>([]);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [selectedLangCodes, setSelectedLangCodes] = useState<string[]>([]);
  const [resolution, setResolution] = useState<ResolutionTier>('1K');
  const [matchSourceSize, setMatchSourceSize] = useState<boolean>(true);
  const [sizeFitMode, setSizeFitMode] = useState<SizeFitMode>('contain-stretch');
  const [countPerPair, setCountPerPair] = useState<number>(1);
  const [keepWords, setKeepWords] = useState<string[]>([]);
  const [customPrompt, setCustomPrompt] = useState<string>('');

  const [results, setResults] = useState<TranslationResultItem[]>([]);
  const resultsRef = useRef<TranslationResultItem[]>(results);
  resultsRef.current = results;
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);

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
  const [fineTuningPresets, setFineTuningPresets] = useState<FineTuningPreset[]>(
    loadFineTuningPresets
  );
  const [fineTuningPresetModal, setFineTuningPresetModal] = useState<{
    open: boolean;
    mode: PresetModalMode;
    editingPreset: FineTuningPreset | null;
    prefill?: { keepWords: string[]; customPrompt: string };
  }>({
    open: false,
    mode: 'manage',
    editingPreset: null,
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historySidebarOpen, setHistorySidebarOpen] = useState(true);

  const [historyItems, setHistoryItems] = useState<HistoryTask[]>([]);
  const [toast, setToast] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(
    null
  );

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
        }));
      })
      .catch(() => {});

    // Load private local browser history from IndexedDB
    getAllHistoryTasks()
      .then((items) => setHistoryItems(items))
      .catch(() => {});
  }, []);

  const activeHasServerKey = hasServerKeyForProvider(settings.provider, serverConfig);

  // Fast auto-fetch available models when active provider has a Key, reusing persisted probed cache
  useEffect(() => {
    const providerId = settings.provider;
    const hasKey = Boolean(settings.apiKey.trim() || activeHasServerKey);
    if (!hasKey) {
      handleRemoteModelsLoaded(providerId, null);
      return;
    }

    let cancelled = false;

    const applyAutoSelection = (data: RemoteModelsResponse) => {
      if (!data?.ok || cancelled) return;
      setSettings((prev) => {
        if (prev.provider !== providerId) return prev;
        let nextImage = prev.imageModel;
        let changed = false;

        if (!prev.useCustomModel) {
          if (data.imageModels.length > 0) {
            const preferredImage = pickPreferredImageModel(
              providerId,
              data.imageModels,
              data.probed
            );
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

        if (!changed) return prev;
        const updated: ModelSettings = {
          ...prev,
          imageModel: nextImage,
          profiles: {
            ...(prev.profiles || {}),
            [providerId]: {
              apiKey: prev.apiKey,
              baseUrl: prev.baseUrl,
              imageModel: nextImage,
              customImageModel: prev.customImageModel,
              useCustomModel: prev.useCustomModel,
            },
          },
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
          provider: providerId,
          apiKey: settings.apiKey,
          baseUrl: settings.baseUrl,
          imageModelIds: baseData.imageModels.map((m) => m.id),
        }),
      });
      const probeData: ProbeModelsResponse = await probeRes.json();
      if (cancelled || !probeData?.ok) return;
      const merged = mergeProbeResultsIntoModels(baseData, probeData.results || {});
      handleRemoteModelsLoaded(providerId, merged);
      applyAutoSelection(merged);
    };

    (async () => {
      try {
        const existing = remoteModelsRef.current[providerId];
        if (existing?.ok) {
          if (existing.probed) {
            // Already fetched & probed for these credentials — preserve persisted statuses
            return;
          }
          // Saved while probing was still in flight: resume probing directly
          if (existing.imageModels.length > 0) {
            await runBackgroundProbe(existing);
          }
          return;
        }

        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: providerId,
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            probe: false,
          }),
        });
        const rawData: RemoteModelsResponse = await res.json();
        if (cancelled) return;
        const data = carryOverAvailability(rawData, existing);
        handleRemoteModelsLoaded(providerId, data);
        applyAutoSelection(data);

        if (data.ok && !data.probed && data.imageModels.length > 0) {
          await runBackgroundProbe(data);
        }
      } catch {
        // ignore startup network error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settings.apiKey, settings.baseUrl, settings.provider, activeHasServerKey, handleRemoteModelsLoaded]);

  const handleSaveSettings = useCallback(
    (next: ModelSettings) => {
      const providerId = normalizeProviderId(next.provider);
      const hasKey = Boolean(
        next.apiKey.trim() || hasServerKeyForProvider(providerId, serverConfig)
      );
      const sanitized: ModelSettings = hasKey
        ? { ...next, provider: providerId }
        : {
            ...next,
            provider: providerId,
            apiKey: '',
            imageModel: '',
            customImageModel: '',
            useCustomModel: false,
          };
      settingsRef.current = sanitized;
      setSettings(sanitized);
      if (!hasKey) {
        handleRemoteModelsLoaded(providerId, null);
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
        setResults([]);
        setSelectedLangCodes([]);
      } else if (nextMode === 'one-to-many' && sourceImages.length > 1) {
        setSourceImages((prev) => (prev[0] ? [prev[0]] : []));
        setActivePreviewId(sourceImages[0]?.id || null);
      }
      setMode(nextMode);
    },
    [isGenerating, mode, results.length, activeTaskId, sourceImages]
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
        setResults([]);
        setSelectedLangCodes([]);
        showToast(`已加载图片「${loadedImages[0].name}」${extraNote}`, 'success');
      } else {
        setMode('many-to-one');
        setSourceImages(loadedImages);
        setActivePreviewId(loadedImages[0].id);
        setActiveTaskId(null);
        setResults([]);
        showToast(
          `已导入 ${loadedImages.length} 张图片，自动切换至「多图模式」${extraNote}`,
          'success'
        );
      }
    },
    [isGenerating, showToast]
  );

  const handleLoadSampleImage = useCallback(
    async (sample: SampleImageItem) => {
      if (isGenerating || loadingSampleId) return;
      setLoadingSampleId(sample.id);
      try {
        const res = await fetch(sample.url);
        if (!res.ok) throw new Error('示例图片加载失败');
        const blob = await res.blob();
        const file = new File([blob], sample.fileName, {
          type: blob.type || 'image/jpeg',
        });
        await handleSelectFiles([file], 'auto');
      } catch {
        showToast('示例图片加载失败，请稍后重试', 'error');
      } finally {
        setLoadingSampleId(null);
      }
    },
    [isGenerating, loadingSampleId, handleSelectFiles, showToast]
  );

  const handleRemoveSourceImage = useCallback(
    (id?: string) => {
      if (isGenerating) return;
      if (!id || mode === 'one-to-many') {
        setSourceImages([]);
        setActivePreviewId(null);
        setActiveTaskId(null);
        setResults([]);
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
      setResults((prev) => prev.filter((r) => r.sourceImageId !== id));
    },
    [isGenerating, mode]
  );

  const handleClearSourceImages = useCallback(() => {
    if (isGenerating) return;
    setSourceImages([]);
    setActivePreviewId(null);
    setActiveTaskId(null);
    setResults([]);
  }, [isGenerating]);

  // Global clipboard paste (single image)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            handleSelectFiles([f], mode === 'many-to-one' && sourceImages.length > 0 && results.length === 0 ? 'append' : 'auto');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleSelectFiles, mode, sourceImages.length, results.length]);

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

  const handleApplyFineTuningPreset = useCallback(
    (preset: FineTuningPreset) => {
      setKeepWords(sanitizeKeepWords(preset.keepWords));
      setCustomPrompt(sanitizeCustomPrompt(preset.customPrompt));
      showToast(`已应用微调预设「${preset.name}」`, 'success');
    },
    [showToast]
  );

  const handleSaveFineTuningPreset = useCallback(
    (input: { id?: string; name: string; keepWords: string[]; customPrompt: string }) => {
      const now = Date.now();
      const cleanName = input.name.trim();
      const cleanWords = sanitizeKeepWords(input.keepWords);
      const cleanPrompt = sanitizeCustomPrompt(input.customPrompt);
      if (!cleanName || (cleanWords.length === 0 && !cleanPrompt)) return;

      setFineTuningPresets((prev) => {
        let next: FineTuningPreset[];
        if (input.id) {
          next = prev.map((p) =>
            p.id === input.id
              ? {
                  ...p,
                  name: cleanName,
                  keepWords: cleanWords,
                  customPrompt: cleanPrompt,
                  updatedAt: now,
                }
              : p
          );
        } else {
          const created: FineTuningPreset = {
            id: `ft_preset_${now}_${Math.random().toString(36).slice(2, 7)}`,
            name: cleanName,
            keepWords: cleanWords,
            customPrompt: cleanPrompt,
            createdAt: now,
            updatedAt: now,
          };
          next = [...prev, created];
        }
        saveFineTuningPresets(next);
        return next;
      });
      showToast(
        input.id ? `已更新微调预设「${cleanName}」` : `已保存微调预设「${cleanName}」`,
        'success'
      );
    },
    [showToast]
  );

  const handleDeleteFineTuningPreset = useCallback(
    (id: string) => {
      setFineTuningPresets((prev) => {
        const next = prev.filter((p) => p.id !== id);
        saveFineTuningPresets(next);
        return next;
      });
      showToast('已删除微调预设', 'info');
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

  const switchableModels = useMemo(() => {
    if (!remoteModels?.ok) return [];
    return remoteModels.imageModels.filter(
      (m) => m.availability !== 'not_open' && m.availability !== 'unavailable'
    );
  }, [remoteModels]);

  // Dynamically determine supported resolutions for the currently selected model
  const supportedResolutions = useMemo<ResolutionTier[]>(() => {
    const remoteMatch = remoteModels?.ok
      ? remoteModels.allModels.find((m) => m.id === effectiveImageModel)
      : undefined;
    if (remoteMatch?.supportedResolutions && remoteMatch.supportedResolutions.length > 0) {
      return remoteMatch.supportedResolutions;
    }

    const presetMatch = serverConfig?.providers
      .flatMap((p) => p.imageModels)
      .find((m) => m.id === effectiveImageModel);
    if (presetMatch?.supportedResolutions && presetMatch.supportedResolutions.length > 0) {
      return presetMatch.supportedResolutions;
    }

    return inferSupportedResolutions(settings.provider, effectiveImageModel);
  }, [effectiveImageModel, remoteModels, serverConfig, settings.provider]);

  // Automatically keep selected resolution valid when switching models
  useEffect(() => {
    if (!supportedResolutions.includes(resolution)) {
      const nextRes: ResolutionTier = supportedResolutions.includes('1K')
        ? '1K'
        : supportedResolutions[0] || '1K';
      setResolution(nextRes);
    }
  }, [supportedResolutions, resolution]);

  const translateSingleItem = useCallback(
    async (item: TranslationResultItem, modelOverride?: string): Promise<TranslationResultItem> => {
      const modelToUse = (modelOverride && modelOverride.trim()) || effectiveImageModel;
      const remoteMatch = remoteModels?.ok
        ? remoteModels.allModels.find((m) => m.id === modelToUse)
        : undefined;
      const tiers =
        remoteMatch?.supportedResolutions && remoteMatch.supportedResolutions.length > 0
          ? remoteMatch.supportedResolutions
          : inferSupportedResolutions(settings.provider, modelToUse);
      const resolvedTier: ResolutionTier = tiers.includes(item.resolution)
        ? item.resolution
        : tiers.includes('1K')
          ? '1K'
          : tiers[0] || item.resolution;

      setResults((prev) =>
        prev.map((r) =>
          r.id === item.id
            ? { ...r, status: 'loading', error: undefined, resolution: resolvedTier }
            : r
        )
      );

      const targetWidth = item.sourceWidth || activeSourceImage?.width || 0;
      const targetHeight = item.sourceHeight || activeSourceImage?.height || 0;

      try {
        const MAX_RATE_LIMIT_RETRIES = 2;
        const BACKOFF_DELAYS_MS = [2500, 6500];
        let data: {
          outputUrl: string;
          remoteUrl?: string;
          prompt?: string;
          model?: string;
          durationMs?: number;
          error?: string;
          isRateLimit?: boolean;
          retryAfterMs?: number;
        } | null = null;

        for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt++) {
          const cooldownWait = rateLimitUntilRef.current - Date.now();
          if (cooldownWait > 0) {
            await new Promise((resolve) => setTimeout(resolve, cooldownWait));
          }

          const res = await fetch('/api/translate-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: settings.provider,
              apiKey: settings.apiKey,
              baseUrl: settings.baseUrl,
              imageModel: modelToUse,
              imageDataUri: item.sourceDataUri,
              targetLanguage: item.language,
              resolution: resolvedTier,
              sourceWidth: targetWidth,
              sourceHeight: targetHeight,
              matchSourceSize,
              watermark: false,
              keepWords,
              customPrompt,
            }),
          });

          const parsed = await res.json().catch(() => ({}));
          if (res.ok) {
            data = parsed;
            break;
          }

          const errMsg = String(parsed?.error || `HTTP ${res.status}`);
          const isRateLimit =
            res.status === 429 ||
            Boolean(parsed?.isRateLimit) ||
            errMsg.includes('[429]') ||
            errMsg.toLowerCase().includes('ratelimit');

          if (isRateLimit && attempt < MAX_RATE_LIMIT_RETRIES) {
            const serverWait = Number(parsed?.retryAfterMs) || 0;
            const baseDelay =
              serverWait > 0 ? Math.min(serverWait, 20000) : BACKOFF_DELAYS_MS[attempt] || 6500;
            const waitMs = baseDelay + Math.floor(Math.random() * 600);
            rateLimitUntilRef.current = Math.max(rateLimitUntilRef.current, Date.now() + waitMs);
            setResults((prev) =>
              prev.map((r) =>
                r.id === item.id
                  ? {
                      ...r,
                      status: 'loading',
                      error: `触发 429 限流，${Math.ceil(waitMs / 1000)}s 后自动重试 (${attempt + 1}/${MAX_RATE_LIMIT_RETRIES})...`,
                    }
                  : r
              )
            );
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            setResults((prev) =>
              prev.map((r) =>
                r.id === item.id ? { ...r, status: 'loading', error: undefined } : r
              )
            );
            continue;
          }

          if (isRateLimit) {
            throw new Error(
              `自动退避重试 ${MAX_RATE_LIMIT_RETRIES} 次后仍触发频率限制 [429]，建议调低并发或换用 5-0-flash：${errMsg}`
            );
          }
          throw new Error(errMsg);
        }

        if (!data) {
          throw new Error('翻译请求未返回有效结果');
        }

        let finalOutputUrl: string = data.outputUrl;
        let outputWidth: number | undefined;
        let outputHeight: number | undefined;
        let rawOutputWidth: number | undefined;
        let rawOutputHeight: number | undefined;

        if (matchSourceSize && targetWidth > 0 && targetHeight > 0) {
          const aligned = await alignImageToExactSize(
            data.outputUrl,
            targetWidth,
            targetHeight,
            sizeFitMode
          );
          finalOutputUrl = aligned.dataUri;
          outputWidth = aligned.width;
          outputHeight = aligned.height;
          rawOutputWidth = aligned.rawWidth;
          rawOutputHeight = aligned.rawHeight;
        } else {
          const measured = await measureImageDataUri(data.outputUrl);
          if (measured.width > 0 && measured.height > 0) {
            outputWidth = measured.width;
            outputHeight = measured.height;
            rawOutputWidth = measured.width;
            rawOutputHeight = measured.height;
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
          remoteUrl: data.remoteUrl,
          prompt: data.prompt,
          model: data.model || modelToUse,
          durationMs: data.durationMs,
        };
        setResults((prev) => {
          const next = prev.map((r) => (r.id === item.id ? updated : r));
          resultsRef.current = next;
          return next;
        });
        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '翻译请求失败';
        const isNotOpen =
          msg.includes('ModelNotOpen') || msg.includes('has not activated the model');
        if (isNotOpen) {
          setRemoteModelsByProvider((prevMap) => {
            const prev = prevMap[settings.provider];
            if (!prev || !prev.ok) return prevMap;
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
            return {
              ...prevMap,
              [settings.provider]: {
                ...prev,
                imageModels: markNotOpen(prev.imageModels),
                allModels: markNotOpen(prev.allModels),
              },
            };
          });
        }
        const failed: TranslationResultItem = {
          ...item,
          resolution: resolvedTier,
          status: 'error',
          error: msg,
        };
        setResults((prev) => {
          const next = prev.map((r) => (r.id === item.id ? failed : r));
          resultsRef.current = next;
          return next;
        });
        return failed;
      }
    },
    [
      settings,
      effectiveImageModel,
      remoteModels,
      keepWords,
      customPrompt,
      activeSourceImage,
      matchSourceSize,
      sizeFitMode,
    ]
  );

  const handleHistorySaveResult = useCallback(
    (taskId: string, saveRes: SaveHistoryResult) => {
      setHistoryItems(saveRes.items);
      if (storageNoticedTaskRef.current !== taskId) {
        if (saveRes.prunedForQuotaCount > 0) {
          storageNoticedTaskRef.current = taskId;
          showToast(
            `浏览器本地存储空间不足，已自动清理 ${saveRes.prunedForQuotaCount} 条最早的历史记录，建议生成后及时打包下载`,
            'info'
          );
        } else if (saveRes.prunedForLimitCount > 0) {
          storageNoticedTaskRef.current = taskId;
          showToast(
            `本地历史已达上限（30 条），已自动清理 ${saveRes.prunedForLimitCount} 条最早记录`,
            'info'
          );
        }
      }
    },
    [showToast]
  );

  const buildHistoryMeta = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImages: UploadedImage[],
      taskMode: TranslationMode,
      createdAtOverride?: number,
      cachedThumbs?: Map<string, string>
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
        model: effectiveImageModel,
        resolution,
        sourceThumb: primary.thumb,
        sourceName:
          persistedSources.length > 1
            ? `${primary.name} 等 ${persistedSources.length} 张`
            : primary.name,
        sourceImages: persistedSources,
        keepWords,
        customPrompt,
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
        })),
      };
    },
    [effectiveImageModel, resolution, keepWords, customPrompt]
  );

  const persistTaskSnapshot = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImages: UploadedImage[],
      taskMode: TranslationMode,
      createdAtOverride?: number,
      cachedThumbs?: Map<string, string>,
      includeSourceBlobs = false
    ) => {
      const meta = await buildHistoryMeta(
        taskId,
        allResults,
        srcImages,
        taskMode,
        createdAtOverride,
        cachedThumbs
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
      cachedThumbs?: Map<string, string>
    ) => {
      const meta = await buildHistoryMeta(
        taskId,
        allResults,
        srcImages,
        taskMode,
        createdAtOverride,
        cachedThumbs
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
      progressVerb = '生成中',
      saveSourceBlobs = false,
    }: {
      itemsToRun: TranslationResultItem[];
      taskId: string;
      taskCreatedAt: number;
      targetSources: UploadedImage[];
      effectiveMode: TranslationMode;
      progressVerb?: string;
      saveSourceBlobs?: boolean;
    }) => {
      setIsGenerating(true);
      let completedCount = 0;
      setProgressText(`${progressVerb} 0/${itemsToRun.length}`);

      const thumbCache = new Map<string, string>();
      await Promise.all(
        targetSources.map(async (img) => {
          thumbCache.set(img.id, await createThumbDataUri(img.dataUri));
        })
      );

      // Persist initial queued project snapshot (and source blobs once) before workers start,
      // so any crash/refresh mid-batch still preserves all pending/failed/completed items.
      await persistTaskSnapshot(
        taskId,
        resultsRef.current,
        targetSources,
        effectiveMode,
        taskCreatedAt,
        thumbCache,
        saveSourceBlobs
      );

      const concurrency = Math.max(1, Math.min(4, settings.concurrency || 2));
      let nextIndex = 0;
      const finishedItems: TranslationResultItem[] = new Array(itemsToRun.length);
      let persistChain = Promise.resolve();

      const worker = async () => {
        while (nextIndex < itemsToRun.length) {
          const currentIdx = nextIndex++;
          const item = itemsToRun[currentIdx];
          const done = await translateSingleItem(item);
          finishedItems[currentIdx] = done;
          completedCount++;
          setProgressText(`${progressVerb} ${completedCount}/${itemsToRun.length}`);

          persistChain = persistChain.then(() =>
            persistSingleResult(
              taskId,
              done,
              resultsRef.current,
              targetSources,
              effectiveMode,
              taskCreatedAt,
              thumbCache
            )
          );
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, itemsToRun.length) }, () => worker())
      );
      await persistChain;

      setIsGenerating(false);
      setProgressText('');
      return finishedItems;
    },
    [settings.concurrency, translateSingleItem, persistTaskSnapshot, persistSingleResult]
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

    const hasApiKey = Boolean(
      settings.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
    );
    if (!hasApiKey) {
      showToast('请先绑定 API Key 并拉取模型', 'error');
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

        for (let v = 1; v <= countPerPair; v++) {
          queue.push({
            id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            sourceImageId: srcImg.id,
            sourceImageName: srcImg.name,
            sourceDataUri: srcImg.dataUri,
            sourceWidth: srcImg.width,
            sourceHeight: srcImg.height,
            language: lang,
            variantIndex: existingMaxVariant + v,
            resolution,
            status: 'queued',
            createdAt: Date.now(),
          });
        }
      }
    }

    const nextAll = [...resultsRef.current, ...queue];
    resultsRef.current = nextAll;
    setResults(nextAll);
    const finishedItems = await runBatchQueue({
      itemsToRun: queue,
      taskId,
      taskCreatedAt,
      targetSources,
      effectiveMode,
      progressVerb: '生成中',
      saveSourceBlobs: true,
    });

    const newlySucceeded = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl);
    if (newlySucceeded.length > 0) {
      showToast(`完成：新增 ${newlySucceeded.length}/${queue.length} 张已生成`, 'success');
      setSelectedLangCodes([]);
    } else {
      showToast('全部生成失败，请查看卡片内错误提示', 'error');
    }
  };

  const handleRetryFailed = async () => {
    if (isGenerating) return;
    const failedItems = results.filter((r) => r.status === 'error');
    if (failedItems.length === 0) return;

    const hasApiKey = Boolean(
      settings.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
    );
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
    const nextQueued = resultsRef.current.map((r) =>
      failedIds.has(r.id) ? { ...r, status: 'queued' as const, error: undefined } : r
    );
    resultsRef.current = nextQueued;
    setResults(nextQueued);

    const finishedItems = await runBatchQueue({
      itemsToRun: failedItems,
      taskId,
      taskCreatedAt,
      targetSources,
      effectiveMode,
      progressVerb: '重试中',
    });

    const recovered = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl).length;
    if (recovered === failedItems.length) {
      showToast(`失败项已全部重试成功 (${recovered}/${failedItems.length})`, 'success');
    } else if (recovered > 0) {
      showToast(`重试完成：${recovered}/${failedItems.length} 张成功`, 'info');
    } else {
      showToast('失败项重试均未成功，请检查错误提示或模型配置', 'error');
    }
  };

  const handleRetryItem = async (item: TranslationResultItem, modelOverride?: string) => {
    const hasApiKey = Boolean(
      settings.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
    );
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }
    const done = await translateSingleItem(item, modelOverride);
    if (sourceImages.length > 0) {
      const taskId = activeTaskId || `task_${Date.now()}`;
      if (!activeTaskId) setActiveTaskId(taskId);
      const updatedAll = resultsRef.current.map((r) => (r.id === item.id ? done : r));
      resultsRef.current = updatedAll;
      const existingHistoryItem = historyItems.find((h) => h.id === taskId);
      const effectiveMode: TranslationMode =
        mode === 'many-to-one' && sourceImages.length === 1 ? 'one-to-many' : mode;
      if (effectiveMode !== mode) {
        setMode(effectiveMode);
      }
      await persistSingleResult(
        taskId,
        done,
        updatedAll,
        sourceImages,
        effectiveMode,
        existingHistoryItem?.createdAt
      );
      if (done.status === 'success' && modelOverride && modelOverride !== effectiveImageModel) {
        showToast(`已使用 ${modelOverride} 重绘完成`, 'success');
      }
    }
  };

  const resetWorkspace = useCallback(() => {
    setMode('one-to-many');
    setSourceImages([]);
    setActivePreviewId(null);
    setActiveTaskId(null);
    setResults([]);
    setSelectedLangCodes([]);
    setKeepWords([]);
    setCustomPrompt('');
    setInspectedSourceImage(null);
  }, []);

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

    setMode(restoredMode);
    setActiveTaskId(task.id);
    setSourceImages(restoredSources);
    setActivePreviewId(restoredSources[0]?.id || null);

    setKeepWords(normalizeKeepWords(task.keepWords));
    setCustomPrompt(typeof task.customPrompt === 'string' ? task.customPrompt : '');
    if (task.resolution && supportedResolutions.includes(task.resolution)) {
      setResolution(task.resolution);
    }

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
      return {
        ...r,
        sourceImageId: matched?.id || r.sourceImageId,
        sourceDataUri: matched?.dataUri || '',
        sourceWidth: matched?.width,
        sourceHeight: matched?.height,
        status,
        error,
        createdAt: task.createdAt,
      };
    });
    resultsRef.current = restoredResults;
    setResults(restoredResults);
    setSelectedLangCodes([]);
  };

  const handleDeleteHistory = async (id: string) => {
    if (isGenerating && activeTaskId === id) return;
    const items = await deleteHistoryTask(id);
    setHistoryItems(items);
    if (activeTaskId === id) {
      resetWorkspace();
    }
  };

  const handleClearHistory = async () => {
    if (isGenerating) return;
    const items = await clearAllHistoryTasks();
    setHistoryItems(items);
    if (activeTaskId !== null) {
      resetWorkspace();
    }
  };

  return (
    <div className="min-h-screen lg:h-screen w-full lg:w-screen overflow-x-hidden lg:overflow-hidden flex flex-col bg-[#F4F4F2]">
      <TopNav
        settings={settings}
        serverConfig={serverConfig}
        remoteModels={remoteModels}
        onSelectQuickModel={(modelId) =>
          handleSaveSettings({
            ...settings,
            useCustomModel: false,
            imageModel: modelId,
          })
        }
        onOpenHistory={() => setShowHistory(true)}
        historySidebarOpen={historySidebarOpen}
        onToggleHistorySidebar={() => setHistorySidebarOpen((v) => !v)}
        onOpenSettings={() => setShowSettings(true)}
        onNewTask={handleNewTask}
        canReset={!isGenerating && (sourceImages.length > 0 || results.length > 0)}
        historyCount={historyItems.length}
      />

      {/* 3-Column Workbench: Left Project History | Center Workspace | Right Config Panel */}
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        {historySidebarOpen && (
          <HistorySidebar
            items={historyItems}
            activeTaskId={activeTaskId}
            mode={mode}
            sourceImages={sourceImages}
            isGenerating={isGenerating}
            progressText={progressText}
            onSelectTask={handleRestoreHistoryTask}
            onDeleteTask={handleDeleteHistory}
            onClearAll={handleClearHistory}
          />
        )}

        <WorkspaceCanvas
          mode={mode}
          sourceImages={sourceImages}
          activeSourceImage={activeSourceImage}
          results={results}
          providerId={settings.provider}
          activeImageModel={effectiveImageModel}
          availableModels={switchableModels}
          isGenerating={isGenerating}
          onSelectPreviewImage={setActivePreviewId}
          onSelectFiles={handleSelectFiles}
          onLoadSampleImage={handleLoadSampleImage}
          loadingSampleId={loadingSampleId}
          onRetryItem={handleRetryItem}
          onRetryFailed={handleRetryFailed}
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
          providerId={settings.provider}
          activeImageModel={effectiveImageModel}
          concurrency={settings.concurrency || 2}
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
          matchSourceSize={matchSourceSize}
          onMatchSourceSizeChange={setMatchSourceSize}
          sizeFitMode={sizeFitMode}
          onSizeFitModeChange={setSizeFitMode}
          countPerPair={countPerPair}
          onCountPerPairChange={setCountPerPair}
          keepWords={keepWords}
          onKeepWordsChange={setKeepWords}
          customPrompt={customPrompt}
          onCustomPromptChange={setCustomPrompt}
          fineTuningPresets={fineTuningPresets}
          onApplyFineTuningPreset={handleApplyFineTuningPreset}
          onOpenCreateFineTuningPreset={(prefillCurrent) =>
            setFineTuningPresetModal({
              open: true,
              mode: 'create',
              editingPreset: null,
              prefill: prefillCurrent ? { keepWords, customPrompt } : undefined,
            })
          }
          onOpenEditFineTuningPreset={(preset) =>
            setFineTuningPresetModal({
              open: true,
              mode: 'edit',
              editingPreset: preset,
            })
          }
          onOpenManageFineTuningPresets={() =>
            setFineTuningPresetModal({
              open: true,
              mode: 'manage',
              editingPreset: null,
            })
          }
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

      <FineTuningPresetModal
        open={fineTuningPresetModal.open}
        initialMode={fineTuningPresetModal.mode}
        editingPreset={fineTuningPresetModal.editingPreset}
        prefill={fineTuningPresetModal.prefill}
        currentKeepWords={keepWords}
        currentCustomPrompt={customPrompt}
        presets={fineTuningPresets}
        onSavePreset={handleSaveFineTuningPreset}
        onDeletePreset={handleDeleteFineTuningPreset}
        onApplyPreset={handleApplyFineTuningPreset}
        onClose={() => setFineTuningPresetModal((prev) => ({ ...prev, open: false }))}
      />

      <ModelSettingsModal
        open={showSettings}
        settings={settings}
        serverConfig={serverConfig}
        remoteModelsByProvider={remoteModelsByProvider}
        onRemoteModelsLoaded={handleRemoteModelsLoaded}
        onSave={handleSaveSettings}
        onClose={() => setShowSettings(false)}
      />

      <HistoryDrawer
        open={showHistory}
        items={historyItems}
        onClose={() => setShowHistory(false)}
        onRestoreTask={handleRestoreHistoryTask}
        onDeleteTask={handleDeleteHistory}
        onClearAll={handleClearHistory}
      />

      <SourceImageLightbox
        image={inspectedSourceImage}
        images={sourceImages}
        onSelectImage={setInspectedSourceImage}
        onClose={() => setInspectedSourceImage(null)}
      />

      {/* Minimal Toast */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)]">
          <div
            className={`px-4 py-2 rounded-lg shadow-lg text-[12.5px] font-medium flex items-center gap-2.5 ${
              toast.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-[#18181B] text-white'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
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
