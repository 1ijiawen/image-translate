import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { X } from 'lucide-react';
import type {
  HistoryTask,
  ModelSettings,
  RemoteModelsResponse,
  ResolutionTier,
  SamplePreset,
  ServerConfig,
  TranslationResultItem,
  UploadedImage,
} from './types';
import { MAX_SELECTED_LANGUAGES, findLanguageByCode } from './data/languages';
import { TopNav } from './components/TopNav';
import { ControlPanel } from './components/ControlPanel';
import { WorkspaceCanvas } from './components/WorkspaceCanvas';
import { MoreLanguagesModal } from './components/MoreLanguagesModal';
import { ModelSettingsModal } from './components/ModelSettingsModal';
import { HistoryDrawer } from './components/HistoryDrawer';

const SETTINGS_STORAGE_KEY = 'image-translate-studio:settings:v1';

const DEFAULT_SETTINGS: ModelSettings = {
  provider: 'doubao',
  apiKey: '',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  imageModel: 'doubao-seedream-5-0-pro-260628',
  customImageModel: '',
  useCustomModel: false,
  visionModel: 'doubao-seed-2-1-pro-260915',
  watermark: false,
  useVisionAssist: false,
  concurrency: 2,
};

function loadSavedSettings(): ModelSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const merged: ModelSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    // Migrate legacy default vision model ID to current preset default
    if (
      merged.visionModel === 'doubao-seed-1-6-250615' ||
      merged.visionModel === 'doubao-seed-2-0-pro-260215'
    ) {
      merged.visionModel = DEFAULT_SETTINGS.visionModel;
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

function inferSupportedResolutions(modelId: string): ResolutionTier[] {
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

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null);
  const [settings, setSettings] = useState<ModelSettings>(loadSavedSettings);
  const [remoteModels, setRemoteModels] = useState<RemoteModelsResponse | null>(null);

  const [sourceImage, setSourceImage] = useState<UploadedImage | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeTaskSourceUrl, setActiveTaskSourceUrl] = useState<string | undefined>(undefined);
  const [selectedLangCodes, setSelectedLangCodes] = useState<string[]>([]);
  const [resolution, setResolution] = useState<ResolutionTier>('2K');
  const [countPerPair, setCountPerPair] = useState<number>(1);
  const [keepWords, setKeepWords] = useState<string>('');
  const [customPrompt, setCustomPrompt] = useState<string>('');

  const [results, setResults] = useState<TranslationResultItem[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [showMoreLangs, setShowMoreLangs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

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
          visionModel: prev.visionModel || cfg.defaults.visionModel,
        }));
      })
      .catch(() => {});

    fetch('/api/history')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.items)) setHistoryItems(data.items);
      })
      .catch(() => {});
  }, []);

  // Auto-fetch available models when API Key is bound
  useEffect(() => {
    const hasKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
    if (!hasKey) return;
    fetch('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: settings.provider,
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
      }),
    })
      .then((r) => r.json())
      .then((data: RemoteModelsResponse) => setRemoteModels(data))
      .catch(() => {});
  }, [settings.apiKey, settings.baseUrl, settings.provider, serverConfig?.hasServerApiKey]);

  const handleSaveSettings = useCallback(
    (next: ModelSettings) => {
      setSettings(next);
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      showToast('模型配置已保存', 'success');
    },
    [showToast]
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
      setActiveTaskSourceUrl(undefined);
      setResults([]);
      setSelectedLangCodes([]);
      showToast(`已加载图片「${loaded.name}」`, 'success');
    },
    [showToast]
  );

  // Global Ctrl+V clipboard paste (single image)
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

  const handleSelectSample = useCallback(
    async (preset: SamplePreset) => {
      try {
        const res = await fetch(preset.src);
        if (!res.ok) throw new Error('样例图片加载失败');
        const blob = await res.blob();
        const file = new File([blob], preset.filename, {
          type: blob.type || 'image/jpeg',
        });
        const loaded = await readImageFile(file);
        setSourceImage(loaded);
        setActiveTaskId(null);
        setActiveTaskSourceUrl(undefined);
        setResults([]);
        setSelectedLangCodes([]);
        showToast(`已加载测试样例「${preset.title}」`, 'success');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '样例加载失败',
          'error'
        );
      }
    },
    [showToast]
  );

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

    return inferSupportedResolutions(effectiveImageModel);
  }, [effectiveImageModel, remoteModels, serverConfig]);

  // Automatically keep selected resolution valid when switching models
  useEffect(() => {
    if (!supportedResolutions.includes(resolution)) {
      const nextRes: ResolutionTier = supportedResolutions.includes('2K')
        ? '2K'
        : supportedResolutions[0] || '2K';
      setResolution(nextRes);
    }
  }, [supportedResolutions, resolution]);

  const translateSingleItem = useCallback(
    async (item: TranslationResultItem): Promise<TranslationResultItem> => {
      setResults((prev) =>
        prev.map((r) => (r.id === item.id ? { ...r, status: 'loading', error: undefined } : r))
      );

      try {
        const res = await fetch('/api/translate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: settings.provider,
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            imageModel: effectiveImageModel,
            visionModel: settings.visionModel,
            imageDataUri: item.sourceDataUri,
            targetLanguage: item.language,
            resolution: item.resolution,
            watermark: settings.watermark,
            keepWords,
            customPrompt,
            useVisionAssist: settings.useVisionAssist,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }

        const updated: TranslationResultItem = {
          ...item,
          status: 'success',
          outputUrl: data.outputUrl,
          remoteUrl: data.remoteUrl,
          prompt: data.prompt,
          textPairs: data.textPairs || [],
          model: data.model || effectiveImageModel,
          durationMs: data.durationMs,
        };
        setResults((prev) => prev.map((r) => (r.id === item.id ? updated : r)));
        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '翻译请求失败';
        const failed: TranslationResultItem = {
          ...item,
          status: 'error',
          error: msg,
        };
        setResults((prev) => prev.map((r) => (r.id === item.id ? failed : r)));
        return failed;
      }
    },
    [settings, effectiveImageModel, keepWords, customPrompt]
  );

  const persistProjectHistory = useCallback(
    async (
      taskId: string,
      allResults: TranslationResultItem[],
      srcImg: UploadedImage,
      existingSourceUrl?: string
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
        sourceUrl: existingSourceUrl,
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
          prompt: s.prompt,
          textPairs: s.textPairs,
          model: s.model,
          durationMs: s.durationMs,
        })),
      };

      try {
        const res = await fetch('/api/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            existingSourceUrl
              ? historyEntry
              : { ...historyEntry, sourceDataUri: srcImg.dataUri }
          ),
        });
        const data = await res.json();
        if (Array.isArray(data?.items)) {
          setHistoryItems(data.items);
          const savedItem = data.items.find((it: HistoryTask) => it.id === taskId);
          if (savedItem?.sourceUrl) {
            setActiveTaskSourceUrl(savedItem.sourceUrl);
          }
        }
      } catch {
        // non-fatal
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

    const hasApiKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
    if (!hasApiKey) {
      showToast('请先绑定火山方舟 API Key', 'error');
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

    const worker = async () => {
      while (nextIndex < queue.length) {
        const currentIdx = nextIndex++;
        const item = queue[currentIdx];
        const done = await translateSingleItem(item);
        finishedItems[currentIdx] = done;
        completedCount++;
        setProgressText(`生成中 ${completedCount}/${queue.length}`);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
    );

    setIsGenerating(false);
    setProgressText('');

    const newlySucceeded = finishedItems.filter((i) => i && i.status === 'success' && i.outputUrl);
    if (newlySucceeded.length > 0) {
      showToast(`完成：新增 ${newlySucceeded.length}/${queue.length} 张已生成`, 'success');
      setSelectedLangCodes([]);
      const mergedResults = [...existingResults, ...finishedItems.filter(Boolean)];
      await persistProjectHistory(taskId, mergedResults, sourceImage, activeTaskSourceUrl);
    } else {
      showToast('全部生成失败，请查看卡片内错误提示', 'error');
    }
  };

  const handleRetryItem = async (item: TranslationResultItem) => {
    const hasApiKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
    if (!hasApiKey) {
      setShowSettings(true);
      return;
    }
    const done = await translateSingleItem(item);
    if (done.status === 'success' && sourceImage) {
      const taskId = activeTaskId || `task_${Date.now()}`;
      if (!activeTaskId) setActiveTaskId(taskId);
      const updatedAll = results.map((r) => (r.id === item.id ? done : r));
      await persistProjectHistory(taskId, updatedAll, sourceImage, activeTaskSourceUrl);
    }
  };

  const handleNewTask = () => {
    if (isGenerating) return;
    setSourceImage(null);
    setActiveTaskId(null);
    setActiveTaskSourceUrl(undefined);
    setResults([]);
    setSelectedLangCodes([]);
    setKeepWords('');
    setCustomPrompt('');
  };

  const handleRestoreHistoryTask = async (task: HistoryTask) => {
    let resolvedSource: UploadedImage | null = null;

    // Load full-resolution source image (or fallback to saved thumbnail) as a valid Base64 Data URI
    if (task.sourceUrl) {
      try {
        const res = await fetch(task.sourceUrl);
        if (res.ok) {
          const blob = await res.blob();
          const file = new File([blob], task.sourceName || 'source.png', {
            type: blob.type || 'image/png',
          });
          resolvedSource = await readImageFile(file);
        }
      } catch {
        // fallback below
      }
    }

    if (!resolvedSource && task.sourceThumb) {
      const dims = await new Promise<{ width: number; height: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve({ width: 0, height: 0 });
        img.src = task.sourceThumb;
      });
      resolvedSource = {
        id: `hist_src_${task.id}`,
        name: task.sourceName || 'source.jpg',
        dataUri: task.sourceThumb,
        width: dims.width,
        height: dims.height,
        sizeBytes: Math.round((task.sourceThumb.length * 3) / 4),
      };
    }

    setActiveTaskId(task.id);
    setActiveTaskSourceUrl(task.sourceUrl);

    if (resolvedSource) {
      setSourceImage(resolvedSource);
    }

    if (typeof task.keepWords === 'string') setKeepWords(task.keepWords);
    if (typeof task.customPrompt === 'string') setCustomPrompt(task.customPrompt);
    if (task.resolution && supportedResolutions.includes(task.resolution)) {
      setResolution(task.resolution);
    }

    const effectiveSourceUri =
      resolvedSource?.dataUri || task.sourceUrl || task.sourceThumb;

    const restoredResults: TranslationResultItem[] = task.results.map((r) => ({
      ...r,
      sourceDataUri: effectiveSourceUri,
      status: 'success',
      createdAt: task.createdAt,
    }));
    setResults(restoredResults);
    setSelectedLangCodes([]);
  };

  const handleDeleteHistory = async (id: string) => {
    const res = await fetch(`/api/history/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (Array.isArray(data?.items)) setHistoryItems(data.items);
  };

  const handleClearHistory = async () => {
    const res = await fetch('/api/history', { method: 'DELETE' });
    const data = await res.json();
    if (Array.isArray(data?.items)) setHistoryItems(data.items);
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#F4F4F2]">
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
        onOpenSettings={() => setShowSettings(true)}
        onNewTask={handleNewTask}
        canReset={!isGenerating && (Boolean(sourceImage) || results.length > 0)}
        historyCount={historyItems.length}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <ControlPanel
          fileInputRef={fileInputRef}
          sourceImage={sourceImage}
          onSelectFiles={handleSelectFiles}
          onRemoveImage={() => {
            setSourceImage(null);
            setActiveTaskId(null);
            setActiveTaskSourceUrl(undefined);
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
          countPerPair={countPerPair}
          onCountPerPairChange={setCountPerPair}
          keepWords={keepWords}
          onKeepWordsChange={setKeepWords}
          customPrompt={customPrompt}
          onCustomPromptChange={setCustomPrompt}
          watermark={settings.watermark}
          onWatermarkChange={(w) =>
            handleSaveSettings({ ...settings, watermark: w })
          }
          useVisionAssist={settings.useVisionAssist}
          onUseVisionAssistChange={(v) =>
            handleSaveSettings({ ...settings, useVisionAssist: v })
          }
          isGenerating={isGenerating}
          progressText={progressText}
          onGenerate={handleGenerate}
          onNewTask={handleNewTask}
        />

        <WorkspaceCanvas
          sourceImage={sourceImage}
          results={results}
          historyItems={historyItems}
          onSelectFiles={handleSelectFiles}
          onRetryItem={handleRetryItem}
          onRemoveSourceImage={() => {
            setSourceImage(null);
            setActiveTaskId(null);
            setActiveTaskSourceUrl(undefined);
            setResults([]);
          }}
          onSelectSample={handleSelectSample}
          onRestoreHistoryTask={handleRestoreHistoryTask}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onOpenSettings={() => setShowSettings(true)}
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
        remoteModels={remoteModels}
        onRemoteModelsLoaded={setRemoteModels}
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
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50">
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
