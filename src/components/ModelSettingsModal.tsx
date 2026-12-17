import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  X,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  PlugZap,
  Server,
  RefreshCw,
  Search,
  ExternalLink,
  SlidersHorizontal,
  Sparkles,
  Check,
  ShieldCheck,
} from 'lucide-react';
import type {
  ModelAvailability,
  ModelSettings,
  ProbeModelsResponse,
  RemoteModelsResponse,
  ServerConfig,
} from '../types';
import {
  carryOverAvailability,
  getModelInsight,
  getVisionModelInsight,
  getProviderMeta,
  hasServerApiKey,
  inferSupportedResolutions,
  mergeProbeResultsIntoModels,
  pickPreferredImageModel,
  pickPreferredVisionModel,
} from '../utils/providers';

interface ModelSettingsModalProps {
  open: boolean;
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
  remoteModels: RemoteModelsResponse | null;
  onRemoteModelsLoaded: (res: RemoteModelsResponse | null) => void;
  onSave: (next: ModelSettings) => void;
  onClose: () => void;
}

interface DraftCredentials {
  apiKey: string;
  baseUrl: string;
  imageModel: string;
  visionModel: string;
}

type AvailabilityFilter = 'all' | 'available';
type ModelCategoryTab = 'image' | 'vision';

/** Crisp monochrome geometric brand mark for Volcengine Ark */
const ArkMark: React.FC = () => (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    className="w-4 h-4 shrink-0 text-[#078463]"
    aria-hidden="true"
  >
    <path
      d="M10 2.5L16.5 6.25V13.75L10 17.5L3.5 13.75V6.25L10 2.5Z"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path d="M10 7L13 12.5H7L10 7Z" fill="currentColor" opacity={0.9} />
  </svg>
);

export const ModelSettingsModal: React.FC<ModelSettingsModalProps> = ({
  open,
  settings,
  serverConfig,
  remoteModels,
  onRemoteModelsLoaded,
  onSave,
  onClose,
}) => {
  const providerMeta = getProviderMeta(serverConfig);
  const defaultBaseUrl = providerMeta.defaultBaseUrl;

  const [draft, setDraft] = useState<DraftCredentials>(() => ({
    apiKey: settings.apiKey ?? '',
    baseUrl: settings.baseUrl || defaultBaseUrl,
    imageModel: settings.imageModel ?? '',
    visionModel: settings.visionModel ?? '',
  }));
  const [concurrency, setConcurrency] = useState<number>(settings.concurrency || 4);

  // Local UI state
  const [showKey, setShowKey] = useState(false);
  const [modelTab, setModelTab] = useState<ModelCategoryTab>('image');
  const [modelSearch, setModelSearch] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('all');

  // Async discovery & probe states (isolated as modal draft until Save)
  const [draftModels, setDraftModels] = useState<RemoteModelsResponse | null>(null);
  const [verifiedCredFp, setVerifiedCredFp] = useState<string>('');
  const [isFetching, setIsFetching] = useState(false);
  const [isProbing, setIsProbing] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  // Single-model on-demand probe results
  const [singleImageProbe, setSingleImageProbe] = useState<
    Record<
      string,
      { loading?: boolean; availability?: ModelAvailability; message?: string; latencyMs?: number }
    >
  >({});

  const wasOpenRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const keyInputRef = useRef<HTMLInputElement | null>(null);

  const getCredFingerprint = useCallback(
    (creds: Pick<DraftCredentials, 'apiKey' | 'baseUrl'>) => {
      const base = creds.baseUrl.trim() || defaultBaseUrl;
      return `${creds.apiKey.trim()}|${base}`;
    },
    [defaultBaseUrl]
  );

  const hasServerKey = hasServerApiKey(serverConfig);
  const hasAnyKey = Boolean(draft.apiKey.trim() || hasServerKey);
  const activeCredFp = getCredFingerprint(draft);
  const activeRemoteModels =
    hasAnyKey && draftModels && verifiedCredFp === activeCredFp ? draftModels : null;

  // Two-phase progressive discovery: fast GET /models -> immediate UI render -> async batch probe
  const connectAndFetchModels = useCallback(
    async (targetCreds: DraftCredentials, showFeedback = true) => {
      const seq = ++fetchSeqRef.current;
      setIsFetching(true);
      if (showFeedback) {
        setFeedback(null);
      }

      try {
        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: targetCreds.apiKey.trim(),
            baseUrl: targetCreds.baseUrl.trim(),
            probe: false,
            forceRefresh: Boolean(showFeedback),
          }),
        });
        const rawData: RemoteModelsResponse = await res.json();
        if (seq !== fetchSeqRef.current) return;

        const credFp = getCredFingerprint(targetCreds);
        let data = rawData;
        setDraftModels((prev) => {
          const prevModels = verifiedCredFp === credFp ? prev : null;
          data = carryOverAvailability(rawData, prevModels);
          return data;
        });
        setVerifiedCredFp(credFp);
        if (showFeedback || !data.ok) {
          setFeedback({
            ok: Boolean(data.ok),
            message: data.message || (data.ok ? '已连接' : '连接失败'),
            latencyMs: data.latencyMs,
          });
        }

        const autoPickModels = (modelData: RemoteModelsResponse) => {
          if (!modelData.ok) return;
          setDraft((curr) => {
            let nextImage = curr.imageModel;
            let nextVision = curr.visionModel;

            const preferredImage = pickPreferredImageModel(
              modelData.imageModels,
              modelData.probed
            );
            const currentInList = modelData.imageModels.find((m) => m.id === curr.imageModel);
            const currentBlocked =
              currentInList?.availability === 'not_open' ||
              currentInList?.availability === 'unavailable';
            if (
              !curr.imageModel ||
              !currentInList ||
              (modelData.probed && currentBlocked && preferredImage)
            ) {
              nextImage = preferredImage ? preferredImage.id : '';
            }

            const visionList = modelData.visionModels || [];
            const preferredVision = pickPreferredVisionModel(visionList, modelData.probed);
            const currVisionInList = visionList.find((m) => m.id === curr.visionModel);
            const currVisionBlocked =
              currVisionInList?.availability === 'not_open' ||
              currVisionInList?.availability === 'unavailable';
            if (
              !curr.visionModel ||
              !currVisionInList ||
              (modelData.probed && currVisionBlocked && preferredVision)
            ) {
              nextVision = preferredVision ? preferredVision.id : '';
            }

            if (nextImage === curr.imageModel && nextVision === curr.visionModel) return curr;
            return { ...curr, imageModel: nextImage, visionModel: nextVision };
          });
        };

        autoPickModels(data);
        setIsFetching(false);

        // Phase 2: background zero-cost activation probing for Volcengine Ark
        if (
          data.ok &&
          !data.probed &&
          (data.imageModels.length > 0 || (data.visionModels || []).length > 0)
        ) {
          setIsProbing(true);
          try {
            const probeRes = await fetch('/api/models/probe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                apiKey: targetCreds.apiKey.trim(),
                baseUrl: targetCreds.baseUrl.trim(),
                imageModelIds: data.imageModels.map((m) => m.id),
                visionModelIds: (data.visionModels || []).map((m) => m.id),
                forceRefresh: Boolean(showFeedback),
              }),
            });
            const probeData: ProbeModelsResponse = await probeRes.json();
            if (seq !== fetchSeqRef.current) return;
            if (probeData?.ok && probeData.results) {
              const merged = mergeProbeResultsIntoModels(data, probeData.results);
              setDraftModels(merged);
              autoPickModels(merged);
            }
          } catch {
            // non-fatal probe error
          } finally {
            if (seq === fetchSeqRef.current) {
              setIsProbing(false);
            }
          }
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setIsFetching(false);
        setFeedback({
          ok: false,
          message: err instanceof Error ? err.message : '网络请求异常',
        });
      }
    },
    [getCredFingerprint, verifiedCredFp]
  );

  // Batch zero-cost activation probing (used for auto-resume and one-click recheck)
  const runBatchProbe = useCallback(
    async (
      targetCreds: DraftCredentials,
      baseData: RemoteModelsResponse,
      forceRefresh = false
    ) => {
      const seq = ++fetchSeqRef.current;
      setIsProbing(true);
      if (forceRefresh) {
        setSingleImageProbe({});
      }
      try {
        const probeRes = await fetch('/api/models/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apiKey: targetCreds.apiKey.trim(),
            baseUrl: targetCreds.baseUrl.trim(),
            imageModelIds: baseData.imageModels.map((m) => m.id),
            visionModelIds: (baseData.visionModels || []).map((m) => m.id),
            forceRefresh,
          }),
        });
        const probeData: ProbeModelsResponse = await probeRes.json();
        if (seq !== fetchSeqRef.current) return;
        if (probeData?.ok && probeData.results) {
          const merged = mergeProbeResultsIntoModels(baseData, probeData.results);
          setDraftModels(merged);
          setDraft((curr) => {
            let nextImage = curr.imageModel;
            let nextVision = curr.visionModel;

            const preferredImage = pickPreferredImageModel(merged.imageModels, true);
            const currentInList = merged.imageModels.find((m) => m.id === curr.imageModel);
            const currentBlocked =
              currentInList?.availability === 'not_open' ||
              currentInList?.availability === 'unavailable';
            if ((!curr.imageModel || !currentInList || currentBlocked) && preferredImage) {
              nextImage = preferredImage.id;
            }

            const visionList = merged.visionModels || [];
            const preferredVision = pickPreferredVisionModel(visionList, true);
            const currVisionInList = visionList.find((m) => m.id === curr.visionModel);
            const currVisionBlocked =
              currVisionInList?.availability === 'not_open' ||
              currVisionInList?.availability === 'unavailable';
            if ((!curr.visionModel || !currVisionInList || currVisionBlocked) && preferredVision) {
              nextVision = preferredVision.id;
            }

            if (nextImage === curr.imageModel && nextVision === curr.visionModel) return curr;
            return { ...curr, imageModel: nextImage, visionModel: nextVision };
          });
        }
      } catch {
        // ignore transient probe error
      } finally {
        if (seq === fetchSeqRef.current) {
          setIsProbing(false);
        }
      }
    },
    []
  );

  // Single model zero-cost probe (image or vision)
  const probeSingleModel = useCallback(
    async (modelId: string, kind: ModelCategoryTab = 'image') => {
      const target = modelId.trim();
      if (!target) return;
      setSingleImageProbe((prev) => ({
        ...prev,
        [target]: { loading: true },
      }));
      try {
        const endpoint = kind === 'vision' ? '/api/test-vision-model' : '/api/test-image-model';
        const body =
          kind === 'vision'
            ? {
                apiKey: draft.apiKey.trim(),
                baseUrl: draft.baseUrl.trim(),
                visionModel: target,
              }
            : {
                apiKey: draft.apiKey.trim(),
                baseUrl: draft.baseUrl.trim(),
                imageModel: target,
              };
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        const resolvedAv: ModelAvailability =
          data?.availability || (data?.ok ? 'available' : 'unknown');
        setSingleImageProbe((prev) => ({
          ...prev,
          [target]: {
            loading: false,
            availability: resolvedAv,
            message: data?.message,
            latencyMs: data?.latencyMs,
          },
        }));
        if (resolvedAv !== 'unknown') {
          setDraftModels((existing) => {
            if (!existing?.ok) return existing;
            return mergeProbeResultsIntoModels(existing, {
              [target]: { availability: resolvedAv, message: data?.message },
            });
          });
        }
      } catch (err) {
        setSingleImageProbe((prev) => ({
          ...prev,
          [target]: {
            loading: false,
            availability: 'unknown',
            message: err instanceof Error ? err.message : '检测失败',
          },
        }));
      }
    },
    [draft.apiKey, draft.baseUrl]
  );

  // Initialize draft state on modal open
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const initialDraft: DraftCredentials = {
      apiKey: settings.apiKey ?? '',
      baseUrl: settings.baseUrl || defaultBaseUrl,
      imageModel: settings.imageModel ?? '',
      visionModel: settings.visionModel ?? '',
    };
    setDraft(initialDraft);
    setConcurrency(settings.concurrency || 4);
    setShowKey(false);
    setModelTab('image');
    setModelSearch('');
    setAvailabilityFilter('all');
    setFeedback(null);
    setSingleImageProbe({});

    const hasSavedKey = Boolean(initialDraft.apiKey.trim() || hasServerApiKey(serverConfig));
    const seeded = hasSavedKey && remoteModels?.ok ? remoteModels : null;
    setDraftModels(seeded);
    setVerifiedCredFp(seeded ? getCredFingerprint(initialDraft) : '');

    if (hasSavedKey && !seeded?.ok) {
      connectAndFetchModels(initialDraft, false);
    } else if (hasSavedKey && seeded?.ok && !seeded.probed && seeded.imageModels.length > 0) {
      runBatchProbe(initialDraft, seeded, false);
    } else if (!hasSavedKey) {
      setTimeout(() => keyInputRef.current?.focus(), 60);
    }
  }, [
    open,
    settings,
    serverConfig,
    remoteModels,
    defaultBaseUrl,
    connectAndFetchModels,
    runBatchProbe,
    getCredFingerprint,
  ]);

  // Escape key to close modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const liveImageModels = useMemo(
    () => (activeRemoteModels?.ok ? activeRemoteModels.imageModels : []),
    [activeRemoteModels]
  );
  const liveVisionModels = useMemo(
    () => (activeRemoteModels?.ok ? activeRemoteModels.visionModels || [] : []),
    [activeRemoteModels]
  );
  const activeTabModels = modelTab === 'vision' ? liveVisionModels : liveImageModels;

  const getEffectiveModelAvailability = useCallback(
    (modelId: string): { availability?: ModelAvailability; message?: string } => {
      const probedSingle = singleImageProbe[modelId];
      if (probedSingle?.availability && probedSingle.availability !== 'unknown') {
        return {
          availability: probedSingle.availability,
          message: probedSingle.message,
        };
      }
      const fromLive =
        liveImageModels.find((m) => m.id === modelId) ||
        liveVisionModels.find((m) => m.id === modelId);
      if (fromLive?.availability) {
        return {
          availability: fromLive.availability,
          message: fromLive.availabilityMessage,
        };
      }
      return {};
    },
    [liveImageModels, liveVisionModels, singleImageProbe]
  );

  const availableTabCount = useMemo(
    () =>
      activeTabModels.filter(
        (m) => getEffectiveModelAvailability(m.id).availability === 'available'
      ).length,
    [activeTabModels, getEffectiveModelAvailability]
  );

  const filteredTabModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return activeTabModels.filter((m) => {
      if (availabilityFilter === 'available') {
        const av = getEffectiveModelAvailability(m.id).availability;
        if (av !== 'available') return false;
      }
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.domain.toLowerCase().includes(q)
      );
    });
  }, [activeTabModels, modelSearch, availabilityFilter, getEffectiveModelAvailability]);

  const effectiveImageModel = draft.imageModel.trim();
  const effectiveVisionModel = draft.visionModel.trim();

  const effectiveResolutions = useMemo(() => {
    if (!effectiveImageModel) return [];
    const match = liveImageModels.find((m) => m.id === effectiveImageModel);
    if (match?.supportedResolutions?.length) return match.supportedResolutions;
    return inferSupportedResolutions(effectiveImageModel);
  }, [effectiveImageModel, liveImageModels]);

  if (!open) return null;

  const resolvedBaseUrl = (draft.baseUrl || defaultBaseUrl).trim() || defaultBaseUrl;
  const displayBaseUrl = resolvedBaseUrl.replace(/^https?:\/\//i, '');
  const isConnected = Boolean(activeRemoteModels?.ok);

  const effectiveImageStatus = effectiveImageModel
    ? getEffectiveModelAvailability(effectiveImageModel)
    : {};
  const isSelectedBlocked =
    effectiveImageStatus.availability === 'not_open' ||
    effectiveImageStatus.availability === 'unavailable';
  const effectiveImageInsight = effectiveImageModel
    ? getModelInsight(effectiveImageModel)
    : null;

  const handleSaveAndClose = () => {
    const nextSettings: ModelSettings = {
      ...settings,
      apiKey: draft.apiKey.trim(),
      baseUrl: draft.baseUrl.trim() || defaultBaseUrl,
      imageModel: draft.imageModel.trim(),
      visionModel: draft.visionModel.trim(),
      customImageModel: '',
      useCustomModel: false,
      concurrency,
    };
    const nextFp = getCredFingerprint(nextSettings);
    const hasNextKey = Boolean(nextSettings.apiKey || hasServerKey);
    const validModels =
      hasNextKey && draftModels?.ok && verifiedCredFp === nextFp ? draftModels : null;
    onRemoteModelsLoaded(validModels);
    onSave(nextSettings);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#142B2B]/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-settings-title"
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl w-full max-w-[840px] max-h-[92vh] md:h-[min(648px,88vh)] flex flex-col md:flex-row overflow-hidden border border-[#DCEBE7]"
        style={{
          boxShadow:
            '0 0 0 1px rgba(24,24,27,0.04), 0 18px 48px -12px rgba(24,24,27,0.22), 0 4px 14px -4px rgba(24,24,27,0.08)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Studio Rail: Engine Info + Concurrency Controls */}
        <aside className="w-full md:w-[224px] bg-[#F0FBF6] border-b md:border-b-0 md:border-r border-[#E6F0EE] flex flex-col shrink-0">
          <div className="px-4 pt-4 pb-3 flex items-center justify-between md:block">
            <h2
              id="model-settings-title"
              className="text-[14.5px] font-semibold tracking-tight text-[#142B2B]"
            >
              API 与模型配置
            </h2>
            <p className="hidden md:block text-[11.5px] text-[#657E7C] mt-0.5 leading-snug">
              豆包 · 火山方舟图像重绘
            </p>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭弹窗"
              className="md:hidden w-8 h-8 rounded-lg hover:bg-[#E9F3F1] flex items-center justify-center text-[#657E7C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-2.5 pb-3 md:pb-2">
            <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-white text-[#142B2B] shadow-[0_1px_2px_rgba(24,24,27,0.06),0_0_0_1px_rgba(24,24,27,0.07)]">
              <ArkMark />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-semibold truncate">
                    {providerMeta.shortName}
                  </span>
                </div>
                <div className="hidden md:block text-[11px] text-[#657E7C] truncate mt-0.5">
                  {providerMeta.engineHint}
                </div>
              </div>
              <span
                title={isConnected ? '已连接' : hasAnyKey ? '已填 Key，待验证' : '未配置'}
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isConnected ? 'bg-[#078463]' : hasAnyKey ? 'bg-amber-500' : 'bg-[#C4DBD5]'
                }`}
              />
            </div>
          </div>

          {/* Bottom Global Concurrency Control */}
          <div className="hidden md:flex flex-col gap-3 mt-auto px-4 py-4 border-t border-[#E6F0EE]">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12px] font-medium text-[#3F605C] flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#657E7C]" />
                  并发请求数
                </span>
                <span className="text-[11px] font-mono text-[#657E7C] tabular-nums">
                  {concurrency} 路
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#E8F1EF]">
                {[1, 2, 3, 4].map((n) => {
                  const active = concurrency === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConcurrency(n)}
                      className={`py-1 rounded-md text-[12px] font-mono font-semibold tabular-nums transition-all cursor-pointer ${
                        active
                          ? 'bg-white text-[#142B2B] shadow-[0_1px_2px_rgba(24,24,27,0.08)]'
                          : 'text-[#657E7C] hover:text-[#142B2B]'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Right Main Configuration Workspace */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
          {/* Header Bar */}
          <header className="px-5 sm:px-6 h-[56px] border-b border-[#E8F2F0] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <h3 className="text-[15px] font-semibold text-[#142B2B] truncate">
                {providerMeta.name}
              </h3>

              {/* Live Connection Status Pill */}
              {isFetching ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F1F6F5] text-[#3F605C] shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin text-[#078463]" />
                  连接中
                </span>
              ) : isProbing ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-[#078463] shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  探测开通状态
                </span>
              ) : isConnected ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-[#078463] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#078463]" />
                  已连接
                </span>
              ) : hasServerKey ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-[#078463] shrink-0">
                  <Server className="w-3 h-3" />
                  .env 默认密钥
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {providerMeta.keyManagementUrl && (
                <a
                  href={providerMeta.keyManagementUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium text-[#3F605C] hover:text-[#078463] hover:bg-[#F1F6F5] transition-colors"
                >
                  获取 Key
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {providerMeta.activationUrl && (
                <a
                  href={providerMeta.activationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium text-[#3F605C] hover:text-[#078463] hover:bg-[#F1F6F5] transition-colors"
                >
                  开通管理
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭弹窗"
                className="hidden md:flex w-8 h-8 rounded-lg hover:bg-[#F1F6F5] items-center justify-center text-[#657E7C] hover:text-[#142B2B] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Single Unified Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
            {/* Zone 1: Credentials & Gateway */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <label
                    htmlFor="ark-api-key"
                    className="text-[12.5px] font-semibold text-[#1E4340] shrink-0"
                  >
                    API Key
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#657E7C] truncate">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#078463] shrink-0" />
                    <span>仅存于本地浏览器</span>
                  </span>
                </div>
                {hasServerKey && !draft.apiKey.trim() && (
                  <span className="text-[11.5px] text-[#078463] font-medium shrink-0">
                    使用服务端 .env 密钥
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 group">
                  <input
                    id="ark-api-key"
                    ref={keyInputRef}
                    type={showKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      const willHaveKey = Boolean(nextKey.trim() || hasServerKey);
                      if (!willHaveKey) {
                        setDraft((prev) => ({
                          ...prev,
                          apiKey: nextKey,
                          imageModel: '',
                          visionModel: '',
                        }));
                        setDraftModels(null);
                        setVerifiedCredFp('');
                      } else {
                        setDraft((prev) => ({ ...prev, apiKey: nextKey }));
                      }
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text');
                      if (pasted && pasted !== pasted.trim()) {
                        e.preventDefault();
                        setDraft((prev) => ({ ...prev, apiKey: pasted.trim() }));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && hasAnyKey && !isFetching && !isProbing) {
                        e.preventDefault();
                        connectAndFetchModels(draft, true);
                      }
                    }}
                    placeholder={
                      hasServerKey
                        ? '已配置服务端 .env 密钥（可留空，或输入覆盖）'
                        : providerMeta.keyPlaceholder || '请输入火山方舟 ARK API Key'
                    }
                    className={`w-full h-10 pl-3.5 ${
                      draft.apiKey ? 'pr-16' : 'pr-10'
                    } text-[13px] bg-[#F0FBF6] border border-[#DFECEA] rounded-xl text-[#142B2B] placeholder:text-[#8DA7A4] focus:outline-none focus:bg-white focus:border-[#078463] focus:ring-2 focus:ring-[#078463]/10 font-mono transition-colors`}
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                    {draft.apiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({
                            ...prev,
                            apiKey: '',
                            imageModel: '',
                            visionModel: '',
                          }));
                          setDraftModels(null);
                          setVerifiedCredFp('');
                          setFeedback(null);
                          keyInputRef.current?.focus();
                        }}
                        title="清除 Key"
                        aria-label="清除 Key"
                        className="w-6 h-6 rounded-md flex items-center justify-center text-[#8DA7A4] hover:text-rose-600 hover:bg-rose-50/80 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-all cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-[#657E7C] hover:text-[#142B2B] hover:bg-[#E9F3F1] transition-colors cursor-pointer"
                    >
                      {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isFetching || isProbing || !hasAnyKey}
                  onClick={() => connectAndFetchModels(draft, true)}
                  className="h-10 px-4 rounded-xl bg-[#078463] hover:bg-[#056F53] active:scale-[0.98] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shrink-0 transition-all cursor-pointer disabled:bg-[#E6F0EE] disabled:text-[#657E7C] disabled:cursor-not-allowed"
                >
                  {isFetching || isProbing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isConnected ? (
                    <RefreshCw className="w-3.5 h-3.5" />
                  ) : (
                    <PlugZap className="w-4 h-4" />
                  )}
                  <span>
                    {isFetching
                      ? '连接中...'
                      : isProbing
                        ? '探测中...'
                        : isConnected
                          ? '重新同步'
                          : '连接并拉取'}
                  </span>
                </button>
              </div>

              {/* Compact Read-Only Endpoint Tag */}
              <div
                title={resolvedBaseUrl}
                className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-md bg-[#F0FBF6] border border-[#E2EFEC] text-[11.5px] text-[#657E7C]"
              >
                <span className="shrink-0">接入点：</span>
                <span className="font-mono text-[#3F605C] truncate">{displayBaseUrl}</span>
              </div>

              {/* Connection Error / Feedback Banner */}
              {feedback && !feedback.ok && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50/90 border border-rose-200/80 text-[12px] text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span className="min-w-0 flex-1 leading-relaxed break-words">
                    {feedback.message}
                  </span>
                </div>
              )}
            </section>

            {/* Zone 2: Image & Vision Models */}
            <section className="space-y-3.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8F2F0] pb-2.5">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F6F5]">
                  <button
                    type="button"
                    onClick={() => {
                      setModelTab('image');
                      setModelSearch('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-semibold transition-all cursor-pointer ${
                      modelTab === 'image'
                        ? 'bg-white text-[#142B2B] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                        : 'text-[#657E7C] hover:text-[#142B2B]'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#078463]" />
                    <span>图像重绘</span>
                    {liveImageModels.length > 0 && (
                      <span className="text-[10.5px] font-mono font-medium px-1.5 py-0.2 rounded bg-[#F1F6F5] text-[#657E7C] tabular-nums">
                        {liveImageModels.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModelTab('vision');
                      setModelSearch('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] font-semibold transition-all cursor-pointer ${
                      modelTab === 'vision'
                        ? 'bg-white text-[#142B2B] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                        : 'text-[#657E7C] hover:text-[#142B2B]'
                    }`}
                  >
                    <span>视觉分析模型</span>
                    {liveVisionModels.length > 0 && (
                      <span className="text-[10.5px] font-mono font-medium px-1.5 py-0.2 rounded bg-[#F1F6F5] text-[#657E7C] tabular-nums">
                        {liveVisionModels.length}
                      </span>
                    )}
                  </button>
                </div>

                {activeRemoteModels?.ok &&
                  (liveImageModels.length > 0 || liveVisionModels.length > 0) && (
                  <button
                    type="button"
                    disabled={isFetching || isProbing}
                    onClick={() => runBatchProbe(draft, activeRemoteModels, true)}
                    className="h-7 px-2.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F0FBF6] hover:border-[#B7D2CC] text-[11.5px] font-medium text-[#355551] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    {isProbing && (
                      <Loader2 className="w-3 h-3 animate-spin text-[#078463]" />
                    )}
                    <span>{isProbing ? '检测中...' : '一键检测'}</span>
                  </button>
                )}
              </div>

              <div className="space-y-3">
                {/* Blocked / Not-Open warning with direct recovery */}
                {hasAnyKey && isSelectedBlocked && effectiveImageModel && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-50/90 border border-rose-200/80 flex items-start justify-between gap-3 text-[12px] text-rose-800">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <div className="min-w-0">
                        <div className="font-semibold text-rose-900">
                          所选模型 <code className="font-mono">{effectiveImageModel}</code>{' '}
                          {effectiveImageStatus.availability === 'not_open'
                            ? '尚未在账号开通'
                            : '当前不可用'}
                        </div>
                        <div className="text-[11.5px] text-rose-700 mt-0.5 break-words">
                          {effectiveImageStatus.message ||
                            '请切换为已开通模型，或前往控制台开通后再翻译。'}
                        </div>
                      </div>
                    </div>
                    {providerMeta.activationUrl && (
                      <a
                        href={providerMeta.activationUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-100/60 font-medium text-[11.5px] shrink-0 inline-flex items-center gap-1"
                      >
                        去开通
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}

                {/* Low-IPM concurrency advisory for 5.5 (50 IPM) */}
                {hasAnyKey &&
                  !isSelectedBlocked &&
                  effectiveImageInsight?.ipmLimit &&
                  effectiveImageInsight.ipmLimit <= 50 &&
                  concurrency >= 3 && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/80 flex items-center justify-between gap-3 text-[12px] text-amber-900">
                      <div className="min-w-0">
                        <span className="font-semibold">
                          当前模型默认限流 {effectiveImageInsight.ipmLimit} IPM
                        </span>
                        <span className="text-amber-800">
                          （每分钟最多 50 张），{concurrency} 路并发大批量跑图易触发
                          429；建议调低并发至 1~2 路或换用 5-0-flash。
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setConcurrency(2)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 hover:bg-amber-100/70 font-medium text-[11.5px] shrink-0 cursor-pointer"
                      >
                        调为 2 路
                      </button>
                    </div>
                  )}

                {isFetching ? (
                  <div className="py-10 rounded-xl bg-[#F8FBFA] border border-[#E8F2F0] flex flex-col items-center justify-center gap-2 text-[#657E7C]">
                    <Loader2 className="w-5 h-5 animate-spin text-[#078463]" />
                    <span className="text-[12.5px]">正在验证密钥并获取模型目录...</span>
                  </div>
                ) : !hasAnyKey || !activeRemoteModels ? (
                  <div className="p-5 rounded-xl bg-[#F8FBFA] border border-[#E6F0EE]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                      <div className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#E6F0EE] text-[#3F605C] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                          1
                        </span>
                        <div>
                          <div className="font-semibold text-[#142B2B]">填入 API Key</div>
                          <div className="text-[#657E7C] text-[11.5px] mt-0.5">
                            火山方舟按量平台密钥
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#E6F0EE] text-[#3F605C] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                          2
                        </span>
                        <div>
                          <div className="font-semibold text-[#142B2B]">实时拉取模型</div>
                          <div className="text-[#657E7C] text-[11.5px] mt-0.5">
                            后台零成本探测开通状态
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#E6F0EE] text-[#3F605C] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                          3
                        </span>
                        <div>
                          <div className="font-semibold text-[#142B2B]">保存即用</div>
                          <div className="text-[#657E7C] text-[11.5px] mt-0.5">
                            自动适配分辨率档位
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : !activeRemoteModels.ok ? (
                  <div className="p-4 rounded-xl bg-[#F8FBFA] border border-[#DFECEA] text-[12.5px] text-[#3F605C]">
                    拉取失败，请检查上方 API Key 与网关地址后重试。
                  </div>
                ) : activeTabModels.length === 0 ? (
                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2 text-[12px] text-amber-900">
                    <div className="font-semibold">
                      {modelTab === 'vision'
                        ? '未在账号目录中检测到视觉分析模型（VLM）'
                        : '未在账号目录中检测到图像重绘模型'}
                    </div>
                    <p className="text-amber-800 leading-relaxed">
                      {modelTab === 'vision'
                        ? '请开通一个支持图像输入的豆包视觉模型（如 doubao-seed-1-6 / 2-0 系列），用于识别图片文案并意译。'
                        : '若使用的是 Coding Plan 套餐 Key，请更换为方舟按量平台 Key，或前往控制台确认模型权限。'}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Search & Availability Filter Bar */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="w-3.5 h-3.5 text-[#8DA7A4] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder="筛选模型 ID..."
                          className="w-full h-8.5 pl-8 pr-3 text-[12.5px] bg-[#F0FBF6] border border-[#DFECEA] rounded-lg focus:outline-none focus:bg-white focus:border-[#078463]"
                        />
                      </div>

                      <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F6F5] text-[11.5px] font-medium">
                        <button
                          type="button"
                          onClick={() => setAvailabilityFilter('all')}
                          className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer tabular-nums ${
                            availabilityFilter === 'all'
                              ? 'bg-white text-[#142B2B] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                              : 'text-[#657E7C] hover:text-[#142B2B]'
                          }`}
                        >
                          全部 {activeTabModels.length}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAvailabilityFilter('available')}
                          className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer tabular-nums ${
                            availabilityFilter === 'available'
                              ? 'bg-white text-[#078463] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                              : 'text-[#657E7C] hover:text-[#142B2B]'
                          }`}
                        >
                          已开通 {isProbing ? '…' : availableTabCount}
                        </button>
                      </div>
                    </div>

                    {/* Scannable Model Rows */}
                    {filteredTabModels.length === 0 ? (
                      <div className="py-8 text-center text-[12.5px] text-[#657E7C] rounded-xl bg-[#F8FBFA] border border-[#E8F2F0]">
                        {availabilityFilter === 'available' && availableTabCount === 0
                          ? isProbing
                            ? '正在探测各模型开通状态...'
                            : modelTab === 'vision'
                              ? '当前账号暂无已开通的视觉分析模型，请前往控制台开通'
                              : '当前账号暂无已开通的图像模型，请前往控制台开通'
                          : '没有匹配的模型'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {filteredTabModels.map((m) => {
                          const selected =
                            modelTab === 'vision'
                              ? draft.visionModel === m.id
                              : draft.imageModel === m.id;
                          const avInfo = getEffectiveModelAvailability(m.id);
                          const av = avInfo.availability;
                          const isBlocked = av === 'not_open' || av === 'unavailable';
                          const probeState = singleImageProbe[m.id];
                          const isRowProbing = Boolean(probeState?.loading) || isProbing;
                          const imageInsight = modelTab === 'image' ? getModelInsight(m.id) : null;
                          const visionInsight =
                            modelTab === 'vision' ? getVisionModelInsight(m.id) : null;
                          const activeBadge = imageInsight?.badge || visionInsight?.badge;
                          const activeTone = imageInsight?.badgeTone || visionInsight?.badgeTone;
                          const activeSummary = imageInsight?.summary || visionInsight?.summary;
                          const badgeToneClass =
                            activeTone === 'teal'
                              ? 'bg-emerald-50 text-[#078463] border-[#A9E7D0]'
                              : activeTone === 'indigo'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : activeTone === 'amber'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-[#F1F6F5] text-[#3F605C] border-[#DFECEA]';

                          const selectThisModel = () => {
                            if (modelTab === 'vision') {
                              setDraft((prev) => ({ ...prev, visionModel: m.id }));
                            } else {
                              setDraft((prev) => ({ ...prev, imageModel: m.id }));
                            }
                          };

                          return (
                            <div
                              key={m.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                selectThisModel();
                                if (hasAnyKey && (!av || av === 'unknown') && !isProbing) {
                                  probeSingleModel(m.id, modelTab);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  selectThisModel();
                                }
                              }}
                              title={
                                activeSummary
                                  ? `${activeSummary}${avInfo.message ? ` · ${avInfo.message}` : ''}`
                                  : avInfo.message || m.id
                              }
                              className={`group w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                                selected
                                  ? isBlocked
                                    ? 'border-rose-300 bg-rose-50/40'
                                    : 'border-[#078463] bg-emerald-50/45 shadow-[0_0_0_1px_rgba(15,118,110,0.2)]'
                                  : isBlocked
                                    ? 'border-dashed border-[#DCEBE7] bg-[#F8FBFA] opacity-70 hover:opacity-100 hover:border-[#B7D2CC]'
                                    : 'border-[#E6F0EE] bg-white hover:border-[#9BB7B0]'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                {/* Selection Indicator */}
                                <span
                                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                    selected
                                      ? isBlocked
                                        ? 'border-rose-500 bg-rose-500 text-white'
                                        : 'border-[#078463] bg-[#078463] text-white'
                                      : 'border-[#B7D2CC] group-hover:border-[#657E7C]'
                                  }`}
                                >
                                  {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                </span>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                    <span
                                      className={`text-[12.5px] font-mono font-semibold truncate ${
                                        isBlocked ? 'text-[#3F605C]' : 'text-[#142B2B]'
                                      }`}
                                    >
                                      {m.id}
                                    </span>
                                    {activeBadge && (
                                      <span
                                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded border shrink-0 ${badgeToneClass}`}
                                      >
                                        {activeBadge}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                    {modelTab === 'image' ? (
                                      <>
                                        {m.supportedResolutions &&
                                          m.supportedResolutions.map((tier) => (
                                            <span
                                              key={tier}
                                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F1F6F5] text-[#3F605C]"
                                            >
                                              {tier}
                                            </span>
                                          ))}
                                        {imageInsight && (
                                          <span className="text-[10.5px] font-mono text-[#657E7C]">
                                            · {imageInsight.priceLabel}
                                            {imageInsight.ipmLabel
                                              ? ` · ${imageInsight.ipmLabel}`
                                              : ''}
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      visionInsight && (
                                        <>
                                          {visionInsight.contextLabel && (
                                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F1F6F5] text-[#3F605C]">
                                              {visionInsight.contextLabel}
                                            </span>
                                          )}
                                          <span className="text-[10.5px] font-mono text-[#657E7C]">
                                            {visionInsight.contextLabel ? '· ' : ''}
                                            {visionInsight.priceLabel}
                                          </span>
                                        </>
                                      )
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Right Live Status */}
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isRowProbing ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-[#657E7C] px-2 py-0.5 rounded-md bg-[#F1F6F5]">
                                    <Loader2 className="w-3 h-3 animate-spin text-[#078463]" />
                                    探测中
                                  </span>
                                ) : av === 'available' ? (
                                  <span className="text-[11px] px-2 py-0.5 rounded-md bg-emerald-50 text-[#078463] font-medium">
                                    已开通
                                  </span>
                                ) : av === 'not_open' ? (
                                  <span className="text-[11px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 font-medium">
                                    未开通
                                  </span>
                                ) : av === 'unavailable' ? (
                                  <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-medium">
                                    不可用
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      probeSingleModel(m.id, modelTab);
                                    }}
                                    className="text-[11px] px-2 py-0.5 rounded-md border border-[#DFECEA] bg-white text-[#3F605C] hover:text-[#142B2B] hover:border-[#8DA7A4] cursor-pointer"
                                  >
                                    检测
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Mobile-only Concurrency Bar */}
              <div className="md:hidden pt-3 border-t border-[#E8F2F0] flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#3F605C]">并发请求数</span>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#F1F6F5]">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConcurrency(n)}
                      className={`px-2.5 py-1 rounded-md text-[12px] font-mono font-semibold tabular-nums cursor-pointer ${
                        concurrency === n
                          ? 'bg-white text-[#142B2B] shadow-2xs'
                          : 'text-[#657E7C]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* Sticky Bottom Pipeline Readiness Bar & Actions */}
          <footer className="px-5 sm:px-6 py-3.5 border-t border-[#E8F2F0] bg-[#F8FBFA] flex flex-wrap items-center justify-between gap-3 shrink-0">
            {/* Live Pipeline Summary */}
            <div className="flex items-center gap-2 min-w-0 flex-1 text-[12px]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !hasAnyKey || !effectiveImageModel
                    ? 'bg-amber-500'
                    : isSelectedBlocked
                      ? 'bg-rose-500'
                      : 'bg-[#078463]'
                }`}
              />
              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                <span
                  title={hasAnyKey && effectiveImageModel ? effectiveImageModel : undefined}
                  className="font-mono font-semibold text-[#142B2B] truncate max-w-[260px]"
                >
                  {hasAnyKey && effectiveImageModel ? effectiveImageModel : '未选择图像模型'}
                </span>
                {hasAnyKey && effectiveImageModel && effectiveResolutions.length > 0 && (
                  <span className="hidden sm:inline text-[11px] font-mono text-[#657E7C]">
                    ({effectiveResolutions.join('/')})
                  </span>
                )}
                {hasAnyKey && effectiveVisionModel && (
                  <span
                    title={`视觉分析模型：${effectiveVisionModel}`}
                    className="hidden sm:inline-flex items-center gap-1 text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[#E8F2F0] text-[#3F605C] truncate max-w-[260px]"
                  >
                    VLM: {effectiveVisionModel}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-lg border border-[#DFECEA] bg-white hover:bg-[#F1F6F5] text-[#355551] text-[13px] font-medium transition-colors cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAndClose}
                className="h-9 px-4 rounded-lg btn-studio-primary text-[13px] font-medium cursor-pointer"
              >
                保存配置
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
};
