import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  X,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Loader2,
  PlugZap,
  Server,
  RefreshCw,
  Search,
  ExternalLink,
  Wand2,
  ChevronDown,
} from 'lucide-react';
import type {
  ModelAvailability,
  ModelSettings,
  RemoteModelItem,
  RemoteModelsResponse,
  ServerConfig,
} from '../types';

interface ModelSettingsModalProps {
  open: boolean;
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
  remoteModels: RemoteModelsResponse | null;
  onRemoteModelsLoaded: (res: RemoteModelsResponse) => void;
  onSave: (next: ModelSettings) => void;
  onClose: () => void;
}

const CATEGORY_META: Record<
  RemoteModelItem['category'],
  { label: string; badgeClass: string }
> = {
  image: { label: '图像', badgeClass: 'bg-teal-50 text-[#0F766E]' },
  vision: { label: '视觉', badgeClass: 'bg-sky-50 text-sky-700' },
  llm: { label: '文本', badgeClass: 'bg-[#F4F4F2] text-[#52524E]' },
  video: { label: '视频', badgeClass: 'bg-amber-50 text-amber-700' },
  other: { label: '其他', badgeClass: 'bg-[#F4F4F2] text-[#71717A]' },
};

const AVAILABILITY_META: Record<
  Exclude<ModelAvailability, 'unknown'>,
  { label: string; badgeClass: string }
> = {
  available: {
    label: '已开通',
    badgeClass: 'bg-teal-50 text-[#0F766E] border border-teal-200/80',
  },
  not_open: {
    label: '未开通',
    badgeClass: 'bg-rose-50/75 text-rose-600/90 border border-rose-200/50',
  },
  unavailable: {
    label: '不可用',
    badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200/80',
  },
};

export const ModelSettingsModal: React.FC<ModelSettingsModalProps> = ({
  open,
  settings,
  serverConfig,
  remoteModels,
  onRemoteModelsLoaded,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<ModelSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testingVision, setTestingVision] = useState(false);
  const [visionTestResult, setVisionTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const visionTestSeqRef = useRef(0);
  const [probedImageMap, setProbedImageMap] = useState<
    Record<string, { availability: ModelAvailability; message?: string }>
  >({});
  const [probingImageId, setProbingImageId] = useState<string | null>(null);

  const probeImageModel = useCallback(
    async (
      targetModel: string,
      targetProvider: string,
      targetKey: string,
      targetBaseUrl: string
    ) => {
      if (!targetModel.trim()) return;
      setProbingImageId(targetModel);
      try {
        const res = await fetch('/api/test-image-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: targetProvider,
            apiKey: targetKey,
            baseUrl: targetBaseUrl,
            imageModel: targetModel,
          }),
        });
        const data = await res.json();
        const availability: ModelAvailability = data?.availability || (data?.ok ? 'available' : 'unknown');
        setProbedImageMap((prev) => ({
          ...prev,
          [targetModel]: {
            availability,
            message: data?.message,
          },
        }));
      } catch {
        // ignore transient probe errors
      } finally {
        setProbingImageId((curr) => (curr === targetModel ? null : curr));
      }
    },
    []
  );

  const runTestVisionModel = useCallback(
    async (
      targetModel: string,
      targetProvider: string,
      targetKey: string,
      targetBaseUrl: string
    ) => {
      const seq = ++visionTestSeqRef.current;
      setTestingVision(true);
      setVisionTestResult(null);
      try {
        const res = await fetch('/api/test-vision-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: targetProvider,
            apiKey: targetKey,
            baseUrl: targetBaseUrl,
            visionModel: targetModel,
          }),
        });
        const data = await res.json();
        if (seq !== visionTestSeqRef.current) return;
        setVisionTestResult({
          ok: Boolean(data.ok),
          message: data.message || (data.ok ? '支持且已开通' : '检测失败'),
        });
      } catch (err) {
        if (seq !== visionTestSeqRef.current) return;
        setVisionTestResult({
          ok: false,
          message: err instanceof Error ? err.message : '网络异常',
        });
      } finally {
        if (seq === visionTestSeqRef.current) {
          setTestingVision(false);
        }
      }
    },
    []
  );

  const fetchAvailableModels = useCallback(
    async (
      targetProvider: string,
      targetKey: string,
      targetBaseUrl: string,
      showBanner = true
    ) => {
      setLoadingModels(true);
      if (showBanner) setStatusBanner(null);
      try {
        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: targetProvider,
            apiKey: targetKey,
            baseUrl: targetBaseUrl,
          }),
        });
        const data: RemoteModelsResponse = await res.json();
        onRemoteModelsLoaded(data);
        if (showBanner) {
          setStatusBanner({
            ok: Boolean(data.ok),
            message: data.message || (data.ok ? '获取可用模型成功' : '获取失败'),
          });
        }
        if (data.ok) {
          setDraft((prev) => {
            let nextImage = prev.imageModel;
            let nextVision = prev.visionModel;

            const firstAvailableImage = data.imageModels.find(
              (m) => m.availability === 'available'
            );
            const currentImageInAll = data.allModels.find((m) => m.id === prev.imageModel);
            if (!prev.imageModel || !currentImageInAll) {
              nextImage = firstAvailableImage ? firstAvailableImage.id : '';
            }

            const firstAvailableVision = data.visionModels.find(
              (m) => m.availability === 'available'
            );
            const visionExists = data.allModels.some((m) => m.id === prev.visionModel);
            if (!prev.visionModel || !visionExists) {
              nextVision = firstAvailableVision ? firstAvailableVision.id : '';
            }

            if (nextVision) {
              runTestVisionModel(nextVision, targetProvider, targetKey, targetBaseUrl);
            } else {
              setVisionTestResult(null);
            }

            if (nextImage === prev.imageModel && nextVision === prev.visionModel) {
              return prev;
            }
            return { ...prev, imageModel: nextImage, visionModel: nextVision };
          });
        }
      } catch (err) {
        if (showBanner) {
          setStatusBanner({
            ok: false,
            message: err instanceof Error ? err.message : '网络异常',
          });
        }
      } finally {
        setLoadingModels(false);
      }
    },
    [onRemoteModelsLoaded, runTestVisionModel]
  );

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    // Only initialize draft when the modal transitions from closed -> open
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const hasKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
    setDraft(
      hasKey
        ? settings
        : { ...settings, imageModel: '', customImageModel: '', visionModel: '' }
    );
    setStatusBanner(null);
    setVisionTestResult(null);
    setProbedImageMap({});
    setModelSearch('');
    setShowAdvanced(false);

    if (!remoteModels?.ok && hasKey) {
      fetchAvailableModels(settings.provider, settings.apiKey, settings.baseUrl, false);
    } else if (hasKey && settings.visionModel) {
      runTestVisionModel(
        settings.visionModel,
        settings.provider,
        settings.apiKey,
        settings.baseUrl
      );
    }
  }, [open, settings, serverConfig, remoteModels, fetchAvailableModels, runTestVisionModel]);

  const liveImageModels = useMemo(
    () => (remoteModels?.ok ? remoteModels.imageModels : []),
    [remoteModels]
  );
  const liveVisionModels = useMemo(
    () => (remoteModels?.ok ? remoteModels.visionModels : []),
    [remoteModels]
  );
  const liveAllModels = useMemo(
    () => (remoteModels?.ok ? remoteModels.allModels : []),
    [remoteModels]
  );

  const filteredLiveList = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return liveImageModels;
    return liveImageModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.domain.toLowerCase().includes(q)
    );
  }, [liveImageModels, modelSearch]);

  const currentModelInLiveImages =
    !draft.imageModel ||
    liveImageModels.length === 0 ||
    liveImageModels.some((m) => m.id === draft.imageModel);

  const getModelAvailability = useCallback(
    (modelId: string): { availability?: ModelAvailability; message?: string } => {
      const fromLive = liveAllModels.find((m) => m.id === modelId);
      if (fromLive?.availability && fromLive.availability !== 'unknown') {
        return {
          availability: fromLive.availability,
          message: fromLive.availabilityMessage,
        };
      }
      const fromProbe = probedImageMap[modelId];
      if (fromProbe) {
        return {
          availability: fromProbe.availability,
          message: fromProbe.message,
        };
      }
      if (fromLive?.availability) {
        return {
          availability: fromLive.availability,
          message: fromLive.availabilityMessage,
        };
      }
      return {};
    },
    [liveAllModels, probedImageMap]
  );

  const availableImageModels = useMemo(
    () =>
      liveImageModels.filter(
        (m) => getModelAvailability(m.id).availability === 'available'
      ),
    [liveImageModels, getModelAvailability]
  );

  const selectedImageStatus = useMemo(
    () => getModelAvailability(draft.imageModel),
    [getModelAvailability, draft.imageModel]
  );

  const firstAvailableImageModel = availableImageModels[0] || null;

  const handleSelectImageModel = (modelId: string) => {
    setDraft((prev) => ({ ...prev, imageModel: modelId }));
    const existing = getModelAvailability(modelId);
    if (
      hasAnyKey &&
      (!existing.availability || existing.availability === 'unknown')
    ) {
      probeImageModel(modelId, draft.provider, draft.apiKey, draft.baseUrl);
    }
  };

  const visionModelInAccount = useMemo(() => {
    if (!remoteModels?.ok || !draft.visionModel) return null;
    return remoteModels.allModels.some((m) => m.id === draft.visionModel);
  }, [remoteModels, draft.visionModel]);

  if (!open) return null;

  const hasAnyKey = Boolean(draft.apiKey.trim() || serverConfig?.hasServerApiKey);
  const defaultBaseUrl =
    serverConfig?.defaults?.baseUrl || 'https://ark.cn-beijing.volces.com/api/v3';
  const isBaseUrlModified = Boolean(
    draft.baseUrl.trim() && draft.baseUrl.trim() !== defaultBaseUrl
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden border border-[#E5E5E0]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#F0F0F0] bg-white flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-[15.5px] font-semibold text-[#18181B]">
              API 与模型配置
            </h3>
            <p className="text-[12px] text-[#71717A] mt-0.5">
              目前仅接入豆包（火山方舟 Ark），后续可能接入 ChatGPT、Gemini 等模型
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#F4F4F2] flex items-center justify-center text-[#71717A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Provider Roadmap Strip */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F766E] bg-teal-50/70 text-[12.5px] font-semibold text-[#0F766E]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
              豆包 · 火山方舟
              <span className="text-[10.5px] font-medium px-1.5 py-0.2 rounded bg-white/80 text-[#0F766E]">
                已接入
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-[12.5px] text-[#A1A1AA] select-none">
              ChatGPT
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#EFEFEC] text-[#71717A]">
                后续支持
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E0] bg-[#FAFAF8] text-[12.5px] text-[#A1A1AA] select-none">
              Gemini
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#EFEFEC] text-[#71717A]">
                后续支持
              </span>
            </div>
          </div>

          {/* API Key */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <label className="text-[12.5px] font-semibold text-[#27272A]">
                  火山方舟 API Key
                </label>
                <a
                  href="https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-[11.5px] text-[#0F766E] hover:underline font-medium"
                >
                  API Key 管理
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              {serverConfig?.hasServerApiKey && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-[#0F766E] font-medium">
                  <Server className="w-3.5 h-3.5" />
                  服务端 .env 已配置默认 Key
                </span>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    const willHaveKey = Boolean(nextKey.trim() || serverConfig?.hasServerApiKey);
                    if (!willHaveKey) {
                      setDraft({
                        ...draft,
                        apiKey: nextKey,
                        imageModel: '',
                        customImageModel: '',
                        visionModel: '',
                      });
                      setStatusBanner(null);
                      setVisionTestResult(null);
                      setProbedImageMap({});
                    } else {
                      setDraft({ ...draft, apiKey: nextKey });
                    }
                  }}
                  placeholder={
                    serverConfig?.hasServerApiKey
                      ? '留空使用 .env 配置，或在此覆盖'
                      : '请输入火山方舟 ARK API Key'
                  }
                  className="w-full pl-3 pr-9 py-2 text-[13px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:bg-white focus:border-[#0F766E] font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-[#52524E] cursor-pointer"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                disabled={loadingModels || !hasAnyKey}
                onClick={() =>
                  fetchAvailableModels(draft.provider, draft.apiKey, draft.baseUrl, true)
                }
                className="px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-[12.5px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-45"
              >
                {loadingModels ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" />
                )}
                验证并拉取模型
              </button>
            </div>

            {statusBanner && (
              <div
                className={`mt-2.5 px-3 py-2 rounded-lg text-[12px] flex items-start gap-2 overflow-hidden ${
                  statusBanner.ok
                    ? 'bg-teal-50 text-[#0F766E] border border-teal-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {statusBanner.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="min-w-0 flex-1 break-all">{statusBanner.message}</span>
              </div>
            )}
          </div>

          {/* Model Picker */}
          <div className="pt-5 border-t border-[#F0F0F0]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <label className="text-[12.5px] font-semibold text-[#27272A]">
                  图像模型
                </label>
                <a
                  href="https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-[11.5px] text-[#0F766E] hover:underline font-medium"
                >
                  方舟开通管理
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              {hasAnyKey && (
                <button
                  type="button"
                  disabled={loadingModels}
                  onClick={() =>
                    fetchAvailableModels(draft.provider, draft.apiKey, draft.baseUrl, true)
                  }
                  className="inline-flex items-center gap-1 text-[12px] text-[#71717A] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`}
                  />
                  刷新列表
                </button>
              )}
            </div>

            {(selectedImageStatus.availability === 'not_open' ||
                  selectedImageStatus.availability === 'unavailable') && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-2 text-[12px] text-rose-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-rose-900 break-words">
                        {selectedImageStatus.availability === 'not_open'
                          ? `当前模型 ${draft.imageModel} 尚未开通`
                          : `当前模型 ${draft.imageModel} 不可用`}
                      </div>
                      <div className="text-[11.5px] text-rose-700 mt-0.5 leading-relaxed break-all">
                        {selectedImageStatus.message ||
                          '当前账号未在方舟控制台开通该模型服务，直接翻译将报错 [ModelNotOpen]。'}
                      </div>
                    </div>
                  </div>
                )}

                {!currentModelInLiveImages &&
                  liveImageModels.length > 0 &&
                  selectedImageStatus.availability !== 'not_open' &&
                  selectedImageStatus.availability !== 'unavailable' && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                    <span>
                      当前选中 <code className="font-mono font-semibold">{draft.imageModel}</code> 不在账号图像模型列表中
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          imageModel: (firstAvailableImageModel || liveImageModels[0]).id,
                        })
                      }
                      className="px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      切换为 {(firstAvailableImageModel || liveImageModels[0]).id}
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                    {loadingModels ? (
                      <div className="py-7 rounded-xl border border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-center gap-2 text-[#71717A] text-[12.5px]">
                        <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                        <span>拉取可用模型中...</span>
                      </div>
                    ) : !hasAnyKey || !remoteModels ? (
                      <div className="py-7 px-4 rounded-xl border border-dashed border-[#D8D8D2] bg-[#FAFAF8] text-center text-[12.5px] text-[#71717A]">
                        {hasAnyKey
                          ? '点击上方「验证并拉取模型」获取该账号下的可用模型，并自动选中最新版本'
                          : '请先输入 API Key'}
                      </div>
                    ) : !remoteModels.ok ? (
                      <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-[12px] text-rose-700">
                        {remoteModels.message}
                      </div>
                    ) : liveImageModels.length === 0 ? (
                      <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 space-y-2 text-[12px] text-amber-900">
                        <div className="font-semibold">
                          未检测到图像生成（Seedream）模型
                        </div>
                        <p className="text-amber-800 leading-relaxed">
                          如绑定的是 Coding Plan 套餐 Key，请改用平台按量 API Key，或前往方舟控制台开通 Seedream 模型。
                        </p>
                      </div>
                    ) : (
                      <>
                        {liveImageModels.length > 4 && (
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-[#A1A1AA] absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={modelSearch}
                              onChange={(e) => setModelSearch(e.target.value)}
                              placeholder="筛选模型 ID..."
                              className="w-full pl-8 pr-3 py-1.5 text-[12.5px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:bg-white focus:border-[#0F766E]"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[210px] overflow-y-auto pr-0.5">
                          {filteredLiveList.map((m) => {
                            const selected = draft.imageModel === m.id;
                            const meta = CATEGORY_META[m.category] || CATEGORY_META.other;
                            const avInfo = getModelAvailability(m.id);
                            const av = avInfo.availability;
                            const avMeta =
                              av && av !== 'unknown' ? AVAILABILITY_META[av] : null;
                            const isBlocked = av === 'not_open' || av === 'unavailable';
                            const isProbing = probingImageId === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => handleSelectImageModel(m.id)}
                                title={avInfo.message || m.id}
                                className={`px-3 py-3 rounded-lg border text-left transition-all cursor-pointer ${
                                  isBlocked
                                    ? selected
                                      ? 'border-dashed border-[#A1A1AA] ring-1 ring-[#D4D4CE] bg-[#F4F4F2] opacity-80'
                                      : 'border-dashed border-[#D4D4CE] bg-[#F7F7F5] opacity-65 hover:opacity-85 hover:border-[#A1A1AA]'
                                    : selected
                                      ? 'border-[#0F766E] ring-1 ring-[#0F766E] bg-teal-50/60'
                                      : 'border-[#E5E5E0] hover:border-[#18181B] bg-white'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`text-[12px] font-semibold font-mono truncate ${
                                      isBlocked ? 'text-[#52524E]' : 'text-[#18181B]'
                                    }`}
                                  >
                                    {m.id}
                                  </span>
                                  <div className="flex items-center shrink-0">
                                    {isProbing ? (
                                      <Loader2 className="w-3 h-3 animate-spin text-[#71717A]" />
                                    ) : avMeta ? (
                                      <span
                                        className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${avMeta.badgeClass}`}
                                      >
                                        {avMeta.label}
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                                <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px]">
                                  <span
                                    className={`px-1.5 py-0.2 rounded font-medium ${meta.badgeClass}`}
                                  >
                                    {meta.label}
                                  </span>
                                  {m.supportedResolutions && m.supportedResolutions.length > 0 ? (
                                    <span className="text-[#71717A] font-mono truncate">
                                      {m.supportedResolutions.join(' / ')}
                                    </span>
                                  ) : (
                                    <span className="text-[#71717A] truncate">
                                      {m.domain}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
          </div>

          {/* Advanced Settings (Collapsible) */}
          <div className="pt-5 border-t border-[#F0F0F0]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full py-0.5 flex items-center justify-between text-[12.5px] font-semibold text-[#52524E] hover:text-[#18181B] cursor-pointer"
            >
              <span>高级设置</span>
              <ChevronDown
                className={`w-4 h-4 text-[#71717A] transition-transform ${
                  showAdvanced ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-4 bg-[#FAFAF8] border border-[#E5E5E0] rounded-xl p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label className="text-[12px] font-semibold text-[#27272A]">
                      双阶段辅助识图翻译模型
                    </label>
                    {visionModelInAccount === true ? (
                      <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-teal-50 text-[#0F766E] font-medium shrink-0">
                        账号列表可见
                      </span>
                    ) : visionModelInAccount === false ? (
                      <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 font-medium shrink-0">
                        未在账号列表检测到
                      </span>
                    ) : null}
                  </div>

                  <div className="flex gap-1.5">
                    <select
                      value={hasAnyKey ? draft.visionModel : ''}
                      disabled={!hasAnyKey || (liveVisionModels.length === 0 && !draft.visionModel)}
                      onChange={(e) => {
                        const nextModel = e.target.value;
                        setDraft({ ...draft, visionModel: nextModel });
                        if (hasAnyKey && nextModel) {
                          runTestVisionModel(nextModel, draft.provider, draft.apiKey, draft.baseUrl);
                        } else {
                          setVisionTestResult(null);
                        }
                      }}
                      className="flex-1 min-w-0 px-2.5 py-2 text-[12px] bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {!hasAnyKey || (liveVisionModels.length === 0 && !draft.visionModel) ? (
                        <option value="">请先输入 API Key</option>
                      ) : (
                        <>
                          {!draft.visionModel && (
                            <option value="">暂无已开通模型，请手动选择</option>
                          )}
                          {liveVisionModels.map((vm) => {
                            const statusSuffix =
                              vm.availability === 'available'
                                ? '（已开通）'
                                : vm.availability === 'not_open'
                                  ? '（未开通）'
                                  : '';
                            return (
                              <option key={`live_${vm.id}`} value={vm.id}>
                                {vm.id}
                                {statusSuffix}
                              </option>
                            );
                          })}
                          {draft.visionModel &&
                            !liveVisionModels.some((vm) => vm.id === draft.visionModel) && (
                              <option value={draft.visionModel}>{draft.visionModel}</option>
                            )}
                        </>
                      )}
                    </select>
                  </div>

                  {testingVision ? (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[#71717A]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E] shrink-0" />
                      <span>正在检测模型可用性...</span>
                    </div>
                  ) : visionTestResult ? (
                    <div
                      title={visionTestResult.message}
                      className={`mt-1.5 flex items-center gap-1.5 text-[11.5px] ${
                        visionTestResult.ok ? 'text-[#0F766E]' : 'text-rose-600'
                      }`}
                    >
                      {visionTestResult.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {visionTestResult.ok
                          ? '已开通，可用于双阶段识图校对'
                          : visionTestResult.message}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <label className="text-[12px] font-semibold text-[#27272A]">
                    并发请求数
                  </label>
                  <div className="bg-[#EFEFEC] p-1 rounded-lg inline-flex items-center gap-1 self-start sm:self-auto">
                    {[1, 2, 3, 4].map((n) => {
                      const active = draft.concurrency === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setDraft({ ...draft, concurrency: n })}
                          className={`px-3 py-1 rounded-md text-[12px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-white text-[#18181B] shadow-2xs font-semibold'
                              : 'text-[#71717A] hover:text-[#18181B]'
                          }`}
                        >
                          {n === 2 ? '2 (推荐)' : n}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label className="text-[12px] font-semibold text-[#27272A]">
                      Base URL
                    </label>
                    {isBaseUrlModified && (
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, baseUrl: defaultBaseUrl })}
                        className="text-[11.5px] text-[#0F766E] hover:underline font-medium cursor-pointer"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={draft.baseUrl}
                    onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                    placeholder={defaultBaseUrl}
                    className="w-full px-3 py-1.5 text-[12.5px] bg-white border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] font-mono"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-[#F0F0F0] bg-[#FAFAFA] flex items-center justify-between gap-2 shrink-0">
          <div className="text-[12px] text-[#71717A] flex items-center gap-1.5 min-w-0">
            <span className="shrink-0">当前模型：</span>
            <span className="font-mono font-semibold text-[#18181B] truncate">
              {hasAnyKey && draft.imageModel ? draft.imageModel : '未选择'}
            </span>
            {hasAnyKey &&
              draft.imageModel &&
              selectedImageStatus.availability &&
              selectedImageStatus.availability !== 'unknown' && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded font-medium shrink-0 ${
                    AVAILABILITY_META[selectedImageStatus.availability].badgeClass
                  }`}
                >
                  {AVAILABILITY_META[selectedImageStatus.availability].label}
                </span>
              )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#3F3F46] text-[13px] font-medium cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                onSave({ ...draft, useCustomModel: false });
                onClose();
              }}
              className="px-4 py-1.5 rounded-lg btn-studio-primary text-[13px] font-medium cursor-pointer"
            >
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
