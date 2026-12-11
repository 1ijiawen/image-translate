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
  Check,
  Wand2,
} from 'lucide-react';
import type {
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
  const [modelTab, setModelTab] = useState<'account-image' | 'account-all' | 'presets'>(
    'presets'
  );
  const [modelSearch, setModelSearch] = useState('');
  const [testingVision, setTestingVision] = useState(false);
  const [visionTestResult, setVisionTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const visionTestSeqRef = useRef(0);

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
          if (data.imageModels.length > 0) setModelTab('account-image');
          else if (data.allModels.length > 0) setModelTab('account-all');

          // Auto-select a live vision model if current visionModel isn't in account's returned models
          if (data.visionModels.length > 0) {
            setDraft((prev) => {
              const existsInAccount = data.allModels.some((m) => m.id === prev.visionModel);
              const nextVision = existsInAccount ? prev.visionModel : data.visionModels[0].id;
              runTestVisionModel(nextVision, targetProvider, targetKey, targetBaseUrl);
              if (existsInAccount) return prev;
              return { ...prev, visionModel: nextVision };
            });
          }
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

    setDraft(settings);
    setStatusBanner(null);
    setVisionTestResult(null);
    setModelSearch('');

    const hasKey = Boolean(settings.apiKey.trim() || serverConfig?.hasServerApiKey);
    if (remoteModels?.ok) {
      if (remoteModels.imageModels.length > 0) setModelTab('account-image');
      else if (remoteModels.allModels.length > 0) setModelTab('account-all');
      else setModelTab('presets');
    } else if (hasKey) {
      fetchAvailableModels(settings.provider, settings.apiKey, settings.baseUrl, false);
    } else {
      setModelTab('presets');
    }
  }, [open, settings, serverConfig, remoteModels, fetchAvailableModels]);

  const doubaoProvider = serverConfig?.providers.find((p) => p.id === 'doubao');
  const presetImageModels = useMemo(
    () =>
      doubaoProvider?.imageModels || [
        {
          id: 'doubao-seedream-5-5-261028',
          name: 'Doubao Seedream 5.5',
          tag: '旗舰',
          description: '精细图层与细节保持能力强',
          supportedResolutions: ['1K', '1.5K', '2K'] as const,
        },
        {
          id: 'doubao-seedream-5-0-pro-260628',
          name: 'Doubao Seedream 5.0 Pro',
          tag: '推荐',
          description: '文字重绘与多语言排版精度强',
          supportedResolutions: ['1K', '1.5K', '2K'] as const,
        },
        {
          id: 'doubao-seedream-5-0-flash-260915',
          name: 'Doubao Seedream 5.0 Flash',
          tag: '极速',
          description: '高性价比快速版本',
          supportedResolutions: ['1K', '1.5K', '2K'] as const,
        },
        {
          id: 'doubao-seedream-5-0-260128',
          name: 'Doubao Seedream 5.0 Lite',
          tag: '高清',
          description: '支持 2K/3K/4K 高分辨率输出',
          supportedResolutions: ['2K', '3K', '4K'] as const,
        },
        {
          id: 'doubao-seedream-4-5-251128',
          name: 'Doubao Seedream 4.5',
          tag: '稳定',
          description: '排版美感优秀',
          supportedResolutions: ['2K', '4K'] as const,
        },
        {
          id: 'doubao-seedream-4-0-250828',
          name: 'Doubao Seedream 4.0',
          tag: '经典',
          description: '经典通用图生图编辑',
          supportedResolutions: ['1K', '2K', '4K'] as const,
        },
      ],
    [doubaoProvider]
  );

  const presetVisionModels = useMemo(
    () =>
      doubaoProvider?.visionModels || [
        { id: 'doubao-seed-2-1-pro-260915', name: 'Doubao Seed 2.1 Pro (多模态)', description: '' },
        { id: 'doubao-seed-2-0-pro-260215', name: 'Doubao Seed 2.0 Pro (多模态)', description: '' },
        { id: 'doubao-seed-2-0-lite-260428', name: 'Doubao Seed 2.0 Lite (多模态)', description: '' },
        { id: 'doubao-seed-1-6-251015', name: 'Doubao Seed 1.6 (多模态)', description: '' },
        { id: 'doubao-1-5-vision-pro-32k-250115', name: 'Doubao 1.5 Vision Pro', description: '' },
      ],
    [doubaoProvider]
  );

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
    const base = modelTab === 'account-image' ? liveImageModels : liveAllModels;
    const q = modelSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.domain.toLowerCase().includes(q)
    );
  }, [modelTab, liveImageModels, liveAllModels, modelSearch]);

  const currentModelInLiveImages =
    liveImageModels.length === 0 ||
    liveImageModels.some((m) => m.id === draft.imageModel);

  const visionModelInAccount = useMemo(() => {
    if (!remoteModels?.ok) return null;
    return remoteModels.allModels.some((m) => m.id === draft.visionModel);
  }, [remoteModels, draft.visionModel]);

  const handleTestVisionModel = () => {
    runTestVisionModel(draft.visionModel, draft.provider, draft.apiKey, draft.baseUrl);
  };

  if (!open) return null;

  const hasAnyKey = Boolean(draft.apiKey.trim() || serverConfig?.hasServerApiKey);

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
        <div className="px-6 py-4 border-b border-[#EFEFEC] flex items-center justify-between shrink-0">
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

          {/* API Key + Base URL */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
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
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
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
                className={`px-3 py-2 rounded-lg text-[12px] flex items-start gap-2 overflow-hidden ${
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

            <div>
              <label className="block text-[12px] font-medium text-[#52524E] mb-1">
                Base URL
              </label>
              <input
                type="text"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder="https://ark.cn-beijing.volces.com/api/v3"
                className="w-full px-3 py-1.5 text-[12.5px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:bg-white focus:border-[#0F766E] font-mono"
              />
            </div>
          </div>

          {/* Model Picker */}
          <div className="space-y-3 pt-3 border-t border-[#EFEFEC]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-[12.5px] font-semibold text-[#27272A]">
                  图像翻译模型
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

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F2] text-[12px]">
                <button
                  type="button"
                  onClick={() => setModelTab('account-image')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                    modelTab === 'account-image'
                      ? 'bg-white text-[#18181B] shadow-2xs'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  账号图像模型 ({liveImageModels.length})
                </button>
                <button
                  type="button"
                  onClick={() => setModelTab('account-all')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                    modelTab === 'account-all'
                      ? 'bg-white text-[#18181B] shadow-2xs'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  全部返回 ({liveAllModels.length})
                </button>
                <button
                  type="button"
                  onClick={() => setModelTab('presets')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                    modelTab === 'presets'
                      ? 'bg-white text-[#18181B] shadow-2xs'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  豆包预设
                </button>
              </div>
            </div>

                {!currentModelInLiveImages && liveImageModels.length > 0 && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                    <span>
                      当前选中 <code className="font-mono font-semibold">{draft.imageModel}</code> 不在账号图像模型列表中
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({ ...draft, imageModel: liveImageModels[0].id })
                      }
                      className="px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" />
                      切换为 {liveImageModels[0].id}
                    </button>
                  </div>
                )}

                {(modelTab === 'account-image' || modelTab === 'account-all') && (
                  <div className="space-y-2">
                    {loadingModels ? (
                      <div className="py-7 rounded-xl border border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-center gap-2 text-[#71717A] text-[12.5px]">
                        <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                        <span>拉取可用模型中...</span>
                      </div>
                    ) : !remoteModels ? (
                      <div className="py-6 px-4 rounded-xl border border-dashed border-[#D8D8D2] bg-[#FAFAF8] text-center text-[12.5px] text-[#71717A]">
                        {hasAnyKey
                          ? '点击上方「验证并拉取模型」查看此 Key 下的可用模型'
                          : '请先输入火山方舟 API Key'}
                      </div>
                    ) : !remoteModels.ok ? (
                      <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-[12px] text-rose-700">
                        {remoteModels.message}
                      </div>
                    ) : modelTab === 'account-image' && liveImageModels.length === 0 ? (
                      <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 space-y-2 text-[12px] text-amber-900">
                        <div className="font-semibold">
                          未检测到图像生成（Seedream）模型（接口共返回 {liveAllModels.length} 个模型）
                        </div>
                        <p className="text-amber-800 leading-relaxed">
                          如绑定的是 Coding Plan 套餐 Key，请改用平台按量 API Key，或前往方舟控制台开通 Seedream 模型。
                        </p>
                      </div>
                    ) : (
                      <>
                        {(modelTab === 'account-all' ? liveAllModels : liveImageModels).length >
                          4 && (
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
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setDraft({ ...draft, imageModel: m.id })}
                                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-[#0F766E] bg-teal-50/60'
                                    : 'border-[#E5E5E0] hover:border-[#18181B] bg-white'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="text-[12px] font-semibold text-[#18181B] font-mono truncate">
                                    {m.id}
                                  </span>
                                  {selected && (
                                    <Check className="w-3.5 h-3.5 text-[#0F766E] shrink-0 stroke-[2.5]" />
                                  )}
                                </div>
                                <div className="mt-1 flex items-center gap-1.5 text-[10.5px]">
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
                )}

                {modelTab === 'presets' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {presetImageModels.map((m) => {
                      const selected = draft.imageModel === m.id;
                      const resList = 'supportedResolutions' in m ? m.supportedResolutions : undefined;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDraft({ ...draft, imageModel: m.id })}
                          className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#0F766E] bg-teal-50/60'
                              : 'border-[#E5E5E0] hover:border-[#18181B] bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[12.5px] font-semibold text-[#18181B]">
                              {m.name}
                            </span>
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                            )}
                          </div>
                          <div className="text-[11px] text-[#71717A] font-mono mt-0.5 truncate">
                            {m.id}
                          </div>
                          {resList && resList.length > 0 && (
                            <div className="text-[10.5px] text-[#A1A1AA] font-mono mt-0.5">
                              {resList.join(' / ')}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
          </div>

          {/* Vision Model & Concurrency */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 pt-3 border-t border-[#EFEFEC]">
            <div className="sm:col-span-7 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[12px] font-semibold text-[#27272A]">
                  双阶段辅助视觉模型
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
                  value={draft.visionModel}
                  onChange={(e) => {
                    const nextModel = e.target.value;
                    setDraft({ ...draft, visionModel: nextModel });
                    if (hasAnyKey) {
                      runTestVisionModel(nextModel, draft.provider, draft.apiKey, draft.baseUrl);
                    } else {
                      setVisionTestResult(null);
                    }
                  }}
                  className="flex-1 min-w-0 px-2.5 py-2 text-[12px] bg-[#FAFAF8] border border-[#E5E5E0] rounded-lg focus:outline-none focus:border-[#0F766E] cursor-pointer"
                >
                  {liveVisionModels.length > 0 && (
                    <optgroup label={`当前 API Key 检测到的视觉模型 (${liveVisionModels.length})`}>
                      {liveVisionModels.map((vm) => (
                        <option key={`live_${vm.id}`} value={vm.id}>
                          {vm.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="豆包常用预设（需已在方舟开通）">
                    {presetVisionModels
                      .filter((pm) => !liveVisionModels.some((vm) => vm.id === pm.id))
                      .map((pm) => (
                        <option key={`preset_${pm.id}`} value={pm.id}>
                          {pm.name} ({pm.id})
                        </option>
                      ))}
                  </optgroup>
                  {draft.visionModel &&
                    !liveVisionModels.some((vm) => vm.id === draft.visionModel) &&
                    !presetVisionModels.some((pm) => pm.id === draft.visionModel) && (
                      <option value={draft.visionModel}>{draft.visionModel}</option>
                    )}
                </select>
                <button
                  type="button"
                  disabled={testingVision || !hasAnyKey}
                  onClick={handleTestVisionModel}
                  title="发送极小测试图，验证该视觉模型是否已开通并支持图片输入"
                  className="px-2.5 py-2 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#18181B] text-[12px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-45"
                >
                  {testingVision ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    '检测'
                  )}
                </button>
              </div>

              {visionTestResult && (
                <div
                  className={`px-2.5 py-1.5 rounded-lg text-[11.5px] flex items-start gap-1.5 leading-snug overflow-hidden ${
                    visionTestResult.ok
                      ? 'bg-teal-50 text-[#0F766E] border border-teal-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {visionTestResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span className="min-w-0 flex-1 break-all">
                    {visionTestResult.message}
                  </span>
                </div>
              )}
            </div>

            <div className="sm:col-span-5">
              <label className="block text-[12px] font-semibold text-[#27272A] mb-1.5">
                并发请求数：<span className="font-mono">{draft.concurrency}</span> 路
              </label>
              <input
                type="range"
                min={1}
                max={4}
                step={1}
                value={draft.concurrency}
                onChange={(e) =>
                  setDraft({ ...draft, concurrency: Number(e.target.value) })
                }
                className="w-full accent-[#0F766E] cursor-pointer mt-2"
              />
              <div className="flex justify-between text-[11px] text-[#A1A1AA]">
                <span>1</span>
                <span>2 (推荐)</span>
                <span>3</span>
                <span>4</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-[#EFEFEC] bg-[#FAFAF8] flex items-center justify-between gap-2 shrink-0">
          <div className="text-[12px] text-[#71717A] truncate">
            当前模型：
            <span className="font-mono font-semibold text-[#18181B]">
              {draft.imageModel}
            </span>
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
