import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { X } from 'lucide-react';
import type {
  HistoryTask,
  ModelSettings,
  ProbeModelsResponse,
  ProviderId,
  RemoteModelsResponse,
  ResolutionTier,
  ServerConfig,
  TranslationResultItem,
  UploadedImage,
} from './types';
import {
  PROVIDER_DEFAULTS,
  PROVIDER_ORDER,
  carryOverAvailability,
  getProfileFromSettings,
  hashCredentialFingerprint,
  hasServerKeyForProvider,
  inferSupportedResolutions,
  mergeProbeResultsIntoModels,
  normalizeProviderId,
} from './utils/providers';
import { MAX_SELECTED_LANGUAGES, findLanguageByCode } from './data/languages';
import {
  getAllHistoryTasks,
  saveHistoryTask,
  deleteHistoryTask,
  clearAllHistoryTasks,
} from './utils/historyDb';
import {
  alignImageToExactSize,
  measureImageDataUri,
  type SizeFitMode,
} from './utils/imageResize';
import { TopNav } from './components/TopNav';
import { HistorySidebar } from './components/HistorySidebar';
import { ControlPanel } from './components/ControlPanel';
import { WorkspaceCanvas } from './components/WorkspaceCanvas';
import { MoreLanguagesModal } from './components/MoreLanguagesModal';
import { ModelSettingsModal } from './components/ModelSettingsModal';
import { HistoryDrawer } from './components/HistoryDrawer';

const SETTINGS_STORAGE_KEY = 'image-translate-studio:settings:v1';
const MODELS_CACHE_STORAGE_KEY = 'image-translate-studio:models-cache:v1';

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
    const merged: ModelSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      provider,
      baseUrl: parsed?.baseUrl || PROVIDER_DEFAULTS[provider].defaultBaseUrl,
    };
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

  const [sourceImage, setSourceImage] = useState<UploadedImage | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [selectedLangCodes, setSelectedLangCodes] = useState<string[]>([]);
  const [resolution, setResolution] = useState<ResolutionTier>('1K');
  const [matchSourceSize, setMatchSourceSize] = useState<boolean>(true);
  const [sizeFitMode, setSizeFitMode] = useState<SizeFitMode>('contain-stretch');
  const [countPerPair, setCountPerPair] = useState<number>(1);
  const [keepWords, setKeepWords] = useState<string>('');
  const [customPrompt, setCustomPrompt] = useState<string>('');

  const [results, setResults] = useState<TranslationResultItem[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [showMoreLangs, setShowMoreLangs] = useState(false);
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
            const preferredImage =
              data.imageModels.find((m) => m.availability === 'available') ||
              (data.probed ? undefined : data.imageModels[0]);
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

  const handleSelectFiles = useCallback(
    async (files: FileList | File[]) => {
      const firstImage = Array.from(files).find((f) => f.type.startsWith('image/'));
      if (!firstImage) {
        showToast('请上传 PNG / JPG / WEBP 图片文件', 'error');
        return;
      }
      const loaded = await readImageFile(firstImage);
      setSourceImage(loaded);
      setActiveTaskId(null);
      setResults([]);
      setSelectedLangCodes([]);
      showToast(`已加载图片「${loaded.name}」`, 'success');
    },
    [showToast]
  );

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
            handleSelectFiles([f]);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleSelectFiles]);

  const handleToggleLanguage = useCallback((code: string) => {
    setSelectedLangCodes((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.length >= MAX_SELECTED_LANGUAGES) return prev;
      return [...prev, code];
    });
  }, []);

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
    async (item: TranslationResultItem): Promise<TranslationResultItem> => {
      setResults((prev) =>
        prev.map((r) => (r.id === item.id ? { ...r, status: 'loading', error: undefined } : r))
      );

      const targetWidth = item.sourceWidth || sourceImage?.width || 0;
      const targetHeight = item.sourceHeight || sourceImage?.height || 0;

      try {
        const res = await fetch('/api/translate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: settings.provider,
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            imageModel: effectiveImageModel,
            imageDataUri: item.sourceDataUri,
            targetLanguage: item.language,
            resolution: item.resolution,
            sourceWidth: targetWidth,
            sourceHeight: targetHeight,
            watermark: false,
            keepWords,
            customPrompt,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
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
          status: 'success',
          outputUrl: finalOutputUrl,
          outputWidth,
          outputHeight,
          rawOutputWidth,
          rawOutputHeight,
          remoteUrl: data.remoteUrl,
          prompt: data.prompt,
          model: data.model || effectiveImageModel,
          durationMs: data.durationMs,
        };
        setResults((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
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
                m.id === effectiveImageModel
                  ? {
                      ...m,
                      availability: 'not_open' as const,
                      availabilityMessage: `当前账号尚未开通该模型（${effectiveImageModel}），请前往方舟开通管理开启`,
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
          status: 'error',
          error: msg,
        };
        setResults((prev) => prev.map((r) => (r.id === item.id ? failed : r)));
        return failed;
      }
    },
    [settings, effectiveImageModel, keepWords, customPrompt, sourceImage, matchSourceSize, sizeFitMode]
  );

  const persistProjectHistory = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImg: UploadedImage
    ) => {
      const succeeded = allResults.filter((i) => i && i.status === 'success' && i.outputUrl);
      if (succeeded.length === 0) return;

      const langMap = new Map<string, TranslationResultItem['language']>();
      for (const s of succeeded) {
        if (!langMap.has(s.language.code)) {
          langMap.set(s.language.code, s.language);
        }
      }

      const thumb = await createThumbDataUri(srcImg.dataUri);
      const historyEntry: HistoryTask = {
        id: taskId,
        createdAt: Date.now(),
        model: effectiveImageModel,
        resolution,
        sourceThumb: thumb,
        sourceDataUri: srcImg.dataUri,
        sourceName: srcImg.name,
        keepWords,
        customPrompt,
        languages: Array.from(langMap.values()),
        results: succeeded.map((s) => ({
          id: s.id,
          sourceImageId: s.sourceImageId,
          sourceImageName: s.sourceImageName,
          language: s.language,
          variantIndex: s.variantIndex,
          resolution: s.resolution,
          outputUrl: s.outputUrl!,
          outputWidth: s.outputWidth,
          outputHeight: s.outputHeight,
          rawOutputWidth: s.rawOutputWidth,
          rawOutputHeight: s.rawOutputHeight,
          prompt: s.prompt,
          model: s.model,
          durationMs: s.durationMs,
        })),
      };

      try {
        const items = await saveHistoryTask(historyEntry);
        setHistoryItems(items);
      } catch {
        // IndexedDB quota or disabled in private mode; non-fatal
      }
    },
    [effectiveImageModel, resolution, keepWords, customPrompt]
  );

  const handleGenerate = async () => {
    if (!sourceImage) {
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

    const queue: TranslationResultItem[] = [];
    for (const lang of languages) {
      const existingMaxVariant = existingResults
        .filter((r) => r.language.code === lang.code)
        .reduce((max, r) => Math.max(max, r.variantIndex || 1), 0);

      for (let v = 1; v <= countPerPair; v++) {
        queue.push({
          id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          sourceImageId: sourceImage.id,
          sourceImageName: sourceImage.name,
          sourceDataUri: sourceImage.dataUri,
          sourceWidth: sourceImage.width,
          sourceHeight: sourceImage.height,
          language: lang,
          variantIndex: existingMaxVariant + v,
          resolution,
          status: 'queued',
          createdAt: Date.now(),
        });
      }
    }

    setResults((prev) => [...prev, ...queue]);
    setIsGenerating(true);
    let completedCount = 0;
    setProgressText(`生成中 0/${queue.length}`);

    const concurrency = Math.max(1, Math.min(4, settings.concurrency || 2));
    let nextIndex = 0;
    const finishedItems: TranslationResultItem[] = new Array(queue.length);
    let persistChain = Promise.resolve();

    const worker = async () => {
      while (nextIndex < queue.length) {
        const currentIdx = nextIndex++;
        const item = queue[currentIdx];
        const done = await translateSingleItem(item);
        finishedItems[currentIdx] = done;
        completedCount++;
        setProgressText(`生成中 ${completedCount}/${queue.length}`);

        // Persist immediately after each successful image so partial results survive crashes/closes
        if (done.status === 'success' && done.outputUrl) {
          const snapshot = [...existingResults, ...finishedItems.filter(Boolean)];
          persistChain = persistChain.then(() =>
            persistProjectHistory(taskId, snapshot, sourceImage)
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
    );
    await persistChain;

    setIsGenerating(false);
    setProgressText('');

    const newlySucceeded = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl);
    if (newlySucceeded.length > 0) {
      showToast(`完成：新增 ${newlySucceeded.length}/${queue.length} 张已生成`, 'success');
      setSelectedLangCodes([]);
    } else {
      showToast('全部生成失败，请查看卡片内错误提示', 'error');
    }
  };

  const handleRetryItem = async (item: TranslationResultItem) => {
    const hasApiKey = Boolean(
      settings.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
    );
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }
    const done = await translateSingleItem(item);
    if (done.status === 'success' && sourceImage) {
      const taskId = activeTaskId || `task_${Date.now()}`;
      if (!activeTaskId) setActiveTaskId(taskId);
      const updatedAll = results.map((r) => (r.id === item.id ? done : r));
      await persistProjectHistory(taskId, updatedAll, sourceImage);
    }
  };

  const handleNewTask = () => {
    if (isGenerating) return;
    setSourceImage(null);
    setActiveTaskId(null);
    setResults([]);
    setSelectedLangCodes([]);
    setKeepWords('');
    setCustomPrompt('');
  };

  const handleRestoreHistoryTask = async (task: HistoryTask) => {
    if (isGenerating) return;
    const rawSourceUri = task.sourceDataUri || task.sourceThumb;
    let resolvedSource: UploadedImage | null = null;

    if (rawSourceUri) {
      const dims = await new Promise<{ width: number; height: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve({ width: 0, height: 0 });
        img.src = rawSourceUri;
      });
      resolvedSource = {
        id: `hist_src_${task.id}`,
        name: task.sourceName || 'source.png',
        dataUri: rawSourceUri,
        width: dims.width,
        height: dims.height,
        sizeBytes: Math.round((rawSourceUri.length * 3) / 4),
      };
    }

    setActiveTaskId(task.id);
    if (resolvedSource) {
      setSourceImage(resolvedSource);
    }

    if (typeof task.keepWords === 'string') setKeepWords(task.keepWords);
    if (typeof task.customPrompt === 'string') setCustomPrompt(task.customPrompt);
    if (task.resolution && supportedResolutions.includes(task.resolution)) {
      setResolution(task.resolution);
    }

    const restoredResults: TranslationResultItem[] = task.results.map((r) => ({
      ...r,
      sourceDataUri: rawSourceUri,
      sourceWidth: resolvedSource?.width,
      sourceHeight: resolvedSource?.height,
      status: 'success',
      createdAt: task.createdAt,
    }));
    setResults(restoredResults);
    setSelectedLangCodes([]);
  };

  const handleDeleteHistory = async (id: string) => {
    const items = await deleteHistoryTask(id);
    setHistoryItems(items);
    if (activeTaskId === id) {
      setActiveTaskId(null);
    }
  };

  const handleClearHistory = async () => {
    const items = await clearAllHistoryTasks();
    setHistoryItems(items);
    setActiveTaskId(null);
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
        canReset={!isGenerating && (Boolean(sourceImage) || results.length > 0)}
        historyCount={historyItems.length}
      />

      {/* 3-Column Workbench: Left Project History | Center Workspace | Right Config Panel */}
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        {historySidebarOpen && (
          <HistorySidebar
            items={historyItems}
            activeTaskId={activeTaskId}
            sourceImage={sourceImage}
            isGenerating={isGenerating}
            progressText={progressText}
            onSelectTask={handleRestoreHistoryTask}
            onDeleteTask={handleDeleteHistory}
            onClearAll={handleClearHistory}
          />
        )}

        <WorkspaceCanvas
          sourceImage={sourceImage}
          results={results}
          onSelectFiles={handleSelectFiles}
          onRetryItem={handleRetryItem}
          onRemoveSourceImage={() => {
            setSourceImage(null);
            setActiveTaskId(null);
            setResults([]);
          }}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onOpenSettings={() => setShowSettings(true)}
        />

        <ControlPanel
          fileInputRef={fileInputRef}
          sourceImage={sourceImage}
          onSelectFiles={handleSelectFiles}
          onRemoveImage={() => {
            setSourceImage(null);
            setActiveTaskId(null);
            setResults([]);
          }}
          selectedLangCodes={selectedLangCodes}
          generatedLangCodes={generatedLangCodes}
          onToggleLanguage={handleToggleLanguage}
          onClearLanguages={() => setSelectedLangCodes([])}
          onOpenMoreLanguages={() => setShowMoreLangs(true)}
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
