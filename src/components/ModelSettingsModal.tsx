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
  ProviderId,
  ProviderProfile,
  RemoteModelsResponse,
  ServerConfig,
} from '../types';
import {
  ENABLED_PROVIDERS,
  PROVIDER_ORDER,
  applyProviderProfileToSettings,
  carryOverAvailability,
  getEmptyProviderProfile,
  getModelInsight,
  getProfileFromSettings,
  getProviderMeta,
  hasServerKeyForProvider,
  inferSupportedResolutions,
  mergeProbeResultsIntoModels,
  pickPreferredImageModel,
} from '../utils/providers';

interface ModelSettingsModalProps {
  open: boolean;
  settings: ModelSettings;
  serverConfig: ServerConfig | null;
  remoteModelsByProvider: Partial<Record<ProviderId, RemoteModelsResponse>>;
  onRemoteModelsLoaded: (providerId: ProviderId, res: RemoteModelsResponse | null) => void;
  onSave: (next: ModelSettings) => void;
  onClose: () => void;
}

type AvailabilityFilter = 'all' | 'available';

/** Crisp, custom monochrome geometric brand marks for each provider */
const ProviderMark: React.FC<{ providerId: ProviderId; active: boolean }> = ({
  providerId,
  active,
}) => {
  const strokeClass = active ? 'text-[#0F766E]' : 'text-[#52524E]';
  if (providerId === 'doubao') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        className={`w-4 h-4 shrink-0 ${strokeClass}`}
        aria-hidden="true"
      >
        <path
          d="M10 2.5L16.5 6.25V13.75L10 17.5L3.5 13.75V6.25L10 2.5Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M10 7L13 12.5H7L10 7Z"
          fill="currentColor"
          opacity={active ? 0.9 : 0.7}
        />
      </svg>
    );
  }
  if (providerId === 'openai') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        className={`w-4 h-4 shrink-0 ${strokeClass}`}
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="6.75" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M10 5.5V14.5M5.8 7.8L14.2 12.2M14.2 7.8L5.8 12.2"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className={`w-4 h-4 shrink-0 ${strokeClass}`}
      aria-hidden="true"
    >
      <path
        d="M10 2.5C10.8 6.4 13.6 9.2 17.5 10C13.6 10.8 10.8 13.6 10 17.5C9.2 13.6 6.4 10.8 2.5 10C6.4 9.2 9.2 6.4 10 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const ModelSettingsModal: React.FC<ModelSettingsModalProps> = ({
  open,
  settings,
  serverConfig,
  remoteModelsByProvider,
  onRemoteModelsLoaded,
  onSave,
  onClose,
}) => {
  // Per-provider draft profiles so switching providers inside the modal never loses edits
  const [activeProvider, setActiveProvider] = useState<ProviderId>(settings.provider);
  const [profiles, setProfiles] = useState<Record<ProviderId, ProviderProfile>>(() => ({
    doubao: getProfileFromSettings(settings, 'doubao'),
    openai: getProfileFromSettings(settings, 'openai'),
    gemini: getProfileFromSettings(settings, 'gemini'),
  }));
  const [concurrency, setConcurrency] = useState<number>(settings.concurrency || 2);

  // Local UI state
  const [showKey, setShowKey] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('all');

  // Async discovery & probe states (isolated as modal draft until Save)
  const [draftModelsByProvider, setDraftModelsByProvider] = useState<
    Partial<Record<ProviderId, RemoteModelsResponse>>
  >({});
  const [verifiedCredsByProvider, setVerifiedCredsByProvider] = useState<
    Partial<Record<ProviderId, string>>
  >({});
  const [loadingProvider, setLoadingProvider] = useState<ProviderId | null>(null);
  const [probingProvider, setProbingProvider] = useState<ProviderId | null>(null);
  const [connectFeedback, setConnectFeedback] = useState<
    Partial<Record<ProviderId, { ok: boolean; message: string; latencyMs?: number }>>
  >({});

  // Single-model on-demand probe results
  const [singleImageProbe, setSingleImageProbe] = useState<
    Record<string, { loading?: boolean; availability?: ModelAvailability; message?: string; latencyMs?: number }>
  >({});

  const wasOpenRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const keyInputRef = useRef<HTMLInputElement | null>(null);

  const getCredFingerprint = useCallback(
    (pid: ProviderId, profile: ProviderProfile) => {
      const base = profile.baseUrl.trim() || getProviderMeta(pid, serverConfig).defaultBaseUrl;
      return `${profile.apiKey.trim()}|${base}`;
    },
    [serverConfig]
  );

  const activeProfile = profiles[activeProvider];
  const providerMeta = getProviderMeta(activeProvider, serverConfig);
  const hasServerKey = hasServerKeyForProvider(activeProvider, serverConfig);
  const hasAnyKey = Boolean(activeProfile.apiKey.trim() || hasServerKey);
  const activeCredFp = getCredFingerprint(activeProvider, activeProfile);
  const rawActiveModels = draftModelsByProvider[activeProvider] || null;
  const activeRemoteModels =
    hasAnyKey && rawActiveModels && verifiedCredsByProvider[activeProvider] === activeCredFp
      ? rawActiveModels
      : null;

  const updateActiveProfile = useCallback(
    (updater: Partial<ProviderProfile> | ((prev: ProviderProfile) => ProviderProfile)) => {
      setProfiles((prev) => {
        const curr = prev[activeProvider];
        const next = typeof updater === 'function' ? updater(curr) : { ...curr, ...updater };
        return { ...prev, [activeProvider]: next };
      });
    },
    [activeProvider]
  );

  // Two-phase progressive discovery: fast GET /models -> immediate UI render -> async batch probe
  const connectAndFetchModels = useCallback(
    async (
      targetProvider: ProviderId,
      targetProfile: ProviderProfile,
      showFeedback = true
    ) => {
      const seq = ++fetchSeqRef.current;
      setLoadingProvider(targetProvider);
      if (showFeedback) {
        setConnectFeedback((prev) => {
          const next = { ...prev };
          delete next[targetProvider];
          return next;
        });
      }

      try {
        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: targetProvider,
            apiKey: targetProfile.apiKey.trim(),
            baseUrl: targetProfile.baseUrl.trim(),
            probe: false,
            forceRefresh: Boolean(showFeedback),
          }),
        });
        const rawData: RemoteModelsResponse = await res.json();
        if (seq !== fetchSeqRef.current) return;

        const credFp = getCredFingerprint(targetProvider, targetProfile);
        let data = rawData;
        setDraftModelsByProvider((prev) => {
          const prevModels = verifiedCredsByProvider[targetProvider] === credFp ? prev[targetProvider] : null;
          data = carryOverAvailability(rawData, prevModels);
          return { ...prev, [targetProvider]: data };
        });
        setVerifiedCredsByProvider((prev) => ({ ...prev, [targetProvider]: credFp }));
        if (showFeedback || !data.ok) {
          setConnectFeedback((prev) => ({
            ...prev,
            [targetProvider]: {
              ok: Boolean(data.ok),
              message: data.message || (data.ok ? '已连接' : '连接失败'),
              latencyMs: data.latencyMs,
            },
          }));
        }

        const autoPickModels = (modelData: RemoteModelsResponse) => {
          if (!modelData.ok) return;
          setProfiles((prev) => {
            const curr = prev[targetProvider];
            let nextImage = curr.imageModel;

            if (!curr.useCustomModel) {
              const preferredImage = pickPreferredImageModel(
                targetProvider,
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
            }

            if (nextImage === curr.imageModel) {
              return prev;
            }
            return {
              ...prev,
              [targetProvider]: {
                ...curr,
                imageModel: nextImage,
              },
            };
          });
        };

        autoPickModels(data);
        setLoadingProvider(null);

        // Phase 2: background zero-cost activation probing for providers that need it (Volcengine Ark)
        if (data.ok && !data.probed && data.imageModels.length > 0) {
          setProbingProvider(targetProvider);
          try {
            const probeRes = await fetch('/api/models/probe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                provider: targetProvider,
                apiKey: targetProfile.apiKey.trim(),
                baseUrl: targetProfile.baseUrl.trim(),
                imageModelIds: data.imageModels.map((m) => m.id),
                forceRefresh: Boolean(showFeedback),
              }),
            });
            const probeData: ProbeModelsResponse = await probeRes.json();
            if (seq !== fetchSeqRef.current) return;
            if (probeData?.ok && probeData.results) {
              const merged = mergeProbeResultsIntoModels(data, probeData.results);
              setDraftModelsByProvider((prev) => ({ ...prev, [targetProvider]: merged }));
              autoPickModels(merged);
            }
          } catch {
            // non-fatal probe error
          } finally {
            setProbingProvider((curr) => (curr === targetProvider ? null : curr));
          }
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setLoadingProvider(null);
        setConnectFeedback((prev) => ({
          ...prev,
          [targetProvider]: {
            ok: false,
            message: err instanceof Error ? err.message : '网络请求异常',
          },
        }));
      }
    },
    [getCredFingerprint, verifiedCredsByProvider]
  );

  // Batch zero-cost activation probing for Volcengine Ark (used for auto-resume and one-click recheck)
  const runBatchProbe = useCallback(
    async (
      targetProvider: ProviderId,
      targetProfile: ProviderProfile,
      baseData: RemoteModelsResponse,
      forceRefresh = false
    ) => {
      const seq = ++fetchSeqRef.current;
      setProbingProvider(targetProvider);
      if (forceRefresh) {
        setSingleImageProbe({});
      }
      try {
        const probeRes = await fetch('/api/models/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: targetProvider,
            apiKey: targetProfile.apiKey.trim(),
            baseUrl: targetProfile.baseUrl.trim(),
            imageModelIds: baseData.imageModels.map((m) => m.id),
            forceRefresh,
          }),
        });
        const probeData: ProbeModelsResponse = await probeRes.json();
        if (seq !== fetchSeqRef.current) return;
        if (probeData?.ok && probeData.results) {
          const merged = mergeProbeResultsIntoModels(baseData, probeData.results);
          setDraftModelsByProvider((prev) => ({ ...prev, [targetProvider]: merged }));
          setProfiles((prev) => {
            const curr = prev[targetProvider];
            if (curr.useCustomModel) return prev;
            const preferredImage = merged.imageModels.find((m) => m.availability === 'available');
            const currentInList = merged.imageModels.find((m) => m.id === curr.imageModel);
            const currentBlocked =
              currentInList?.availability === 'not_open' ||
              currentInList?.availability === 'unavailable';
            if ((!curr.imageModel || !currentInList || currentBlocked) && preferredImage) {
              return {
                ...prev,
                [targetProvider]: {
                  ...curr,
                  imageModel: preferredImage.id,
                },
              };
            }
            return prev;
          });
        }
      } catch {
        // ignore transient probe error
      } finally {
        setProbingProvider((curr) => (curr === targetProvider ? null : curr));
      }
    },
    []
  );

  // Single image model / custom endpoint zero-cost probe
  const probeSingleImage = useCallback(
    async (modelId: string) => {
      const target = modelId.trim();
      if (!target) return;
      const cacheKey = `${activeProvider}:${target}`;
      setSingleImageProbe((prev) => ({
        ...prev,
        [cacheKey]: { loading: true },
      }));
      try {
        const res = await fetch('/api/test-image-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: activeProvider,
            apiKey: activeProfile.apiKey.trim(),
            baseUrl: activeProfile.baseUrl.trim(),
            imageModel: target,
          }),
        });
        const data = await res.json();
        const resolvedAv: ModelAvailability =
          data?.availability || (data?.ok ? 'available' : 'unknown');
        setSingleImageProbe((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            availability: resolvedAv,
            message: data?.message,
            latencyMs: data?.latencyMs,
          },
        }));
        if (resolvedAv !== 'unknown') {
          setDraftModelsByProvider((prev) => {
            const existing = prev[activeProvider];
            if (!existing?.ok) return prev;
            const updated = mergeProbeResultsIntoModels(existing, {
              [target]: { availability: resolvedAv, message: data?.message },
            });
            return { ...prev, [activeProvider]: updated };
          });
        }
      } catch (err) {
        setSingleImageProbe((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            availability: 'unknown',
            message: err instanceof Error ? err.message : '检测失败',
          },
        }));
      }
    },
    [activeProvider, activeProfile.apiKey, activeProfile.baseUrl]
  );

  // Initialize draft state on modal open
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const initialProfiles: Record<ProviderId, ProviderProfile> = {
      doubao: getProfileFromSettings(settings, 'doubao'),
      openai: getProfileFromSettings(settings, 'openai'),
      gemini: getProfileFromSettings(settings, 'gemini'),
    };
    setActiveProvider(settings.provider);
    setProfiles(initialProfiles);
    setConcurrency(settings.concurrency || 2);
    setShowKey(false);
    setModelSearch('');
    setAvailabilityFilter('all');
    setConnectFeedback({});
    setSingleImageProbe({});

    // Seed draft model cache only for providers that actually have a saved Key
    const seededModels: Partial<Record<ProviderId, RemoteModelsResponse>> = {};
    const seededCreds: Partial<Record<ProviderId, string>> = {};
    for (const pid of PROVIDER_ORDER) {
      const prof = initialProfiles[pid];
      const hasSavedKey = Boolean(
        prof.apiKey.trim() || hasServerKeyForProvider(pid, serverConfig)
      );
      const cachedRes = remoteModelsByProvider[pid];
      if (hasSavedKey && cachedRes?.ok) {
        seededModels[pid] = cachedRes;
        seededCreds[pid] = getCredFingerprint(pid, prof);
      }
    }
    setDraftModelsByProvider(seededModels);
    setVerifiedCredsByProvider(seededCreds);

    const currProfile = initialProfiles[settings.provider];

    const hasCurrKey = Boolean(
      currProfile.apiKey.trim() || hasServerKeyForProvider(settings.provider, serverConfig)
    );
    const currSeeded = seededModels[settings.provider];
    const currMeta = getProviderMeta(settings.provider, serverConfig);
    if (hasCurrKey && !currSeeded?.ok) {
      connectAndFetchModels(settings.provider, currProfile, false);
    } else if (
      hasCurrKey &&
      currSeeded?.ok &&
      currMeta.supportsProbe &&
      !currSeeded.probed &&
      currSeeded.imageModels.length > 0
    ) {
      runBatchProbe(settings.provider, currProfile, currSeeded, false);
    } else if (!hasCurrKey) {
      setTimeout(() => keyInputRef.current?.focus(), 60);
    }
  }, [
    open,
    settings,
    serverConfig,
    remoteModelsByProvider,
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

  const handleSwitchProvider = (nextProvider: ProviderId) => {
    setActiveProvider(nextProvider);
    setModelSearch('');
    setAvailabilityFilter('all');
    setShowKey(false);

    const nextProfile = profiles[nextProvider];

    const hasNextKey = Boolean(
      nextProfile.apiKey.trim() || hasServerKeyForProvider(nextProvider, serverConfig)
    );
    const nextFp = getCredFingerprint(nextProvider, nextProfile);
    const nextCached = draftModelsByProvider[nextProvider];
    const nextMeta = getProviderMeta(nextProvider, serverConfig);
    const isNextConnected = Boolean(
      hasNextKey &&
        nextCached?.ok &&
        verifiedCredsByProvider[nextProvider] === nextFp
    );
    if (hasNextKey && !isNextConnected) {
      connectAndFetchModels(nextProvider, nextProfile, false);
    } else if (
      isNextConnected &&
      nextCached &&
      nextMeta.supportsProbe &&
      !nextCached.probed &&
      nextCached.imageModels.length > 0
    ) {
      runBatchProbe(nextProvider, nextProfile, nextCached, false);
    }
  };

  // Resolved image model list for active provider
  const liveImageModels = useMemo(
    () => (activeRemoteModels?.ok ? activeRemoteModels.imageModels : []),
    [activeRemoteModels]
  );

  const getEffectiveImageAvailability = useCallback(
    (modelId: string): { availability?: ModelAvailability; message?: string } => {
      const probedSingle = singleImageProbe[`${activeProvider}:${modelId}`];
      if (probedSingle?.availability && probedSingle.availability !== 'unknown') {
        return {
          availability: probedSingle.availability,
          message: probedSingle.message,
        };
      }
      const fromLive = liveImageModels.find((m) => m.id === modelId);
      if (fromLive?.availability) {
        return {
          availability: fromLive.availability,
          message: fromLive.availabilityMessage,
        };
      }
      return {};
    },
    [activeProvider, liveImageModels, singleImageProbe]
  );

  const availableImageCount = useMemo(
    () =>
      liveImageModels.filter(
        (m) => getEffectiveImageAvailability(m.id).availability === 'available'
      ).length,
    [liveImageModels, getEffectiveImageAvailability]
  );

  const filteredImageModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return liveImageModels.filter((m) => {
      if (availabilityFilter === 'available') {
        const av = getEffectiveImageAvailability(m.id).availability;
        if (av !== 'available') return false;
      }
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.domain.toLowerCase().includes(q)
      );
    });
  }, [liveImageModels, modelSearch, availabilityFilter, getEffectiveImageAvailability]);

  const effectiveImageModel = activeProfile.imageModel.trim();

  const effectiveResolutions = useMemo(() => {
    if (!effectiveImageModel) return [];
    const match = liveImageModels.find((m) => m.id === effectiveImageModel);
    if (match?.supportedResolutions?.length) return match.supportedResolutions;
    return inferSupportedResolutions(activeProvider, effectiveImageModel);
  }, [activeProvider, effectiveImageModel, liveImageModels]);

  if (!open) return null;

  const isFetching = loadingProvider === activeProvider;
  const isProbing = probingProvider === activeProvider;
  const feedback = connectFeedback[activeProvider] || null;
  const defaultBaseUrl = providerMeta.defaultBaseUrl;
  const resolvedBaseUrl = (activeProfile.baseUrl || defaultBaseUrl).trim() || defaultBaseUrl;
  const displayBaseUrl = resolvedBaseUrl.replace(/^https?:\/\//i, '');

  const effectiveImageStatus = effectiveImageModel
    ? getEffectiveImageAvailability(effectiveImageModel)
    : {};
  const isSelectedBlocked =
    effectiveImageStatus.availability === 'not_open' ||
    effectiveImageStatus.availability === 'unavailable';
  const effectiveImageInsight = effectiveImageModel
    ? getModelInsight(activeProvider, effectiveImageModel)
    : null;

  const handleSaveAndClose = () => {
    let nextSettings: ModelSettings = {
      ...settings,
      concurrency,
      profiles: {
        ...profiles,
      },
    };
    const chosenProfile: ProviderProfile = {
      ...activeProfile,
      apiKey: activeProfile.apiKey.trim(),
      baseUrl: activeProfile.baseUrl.trim() || defaultBaseUrl,
      customImageModel: '',
      useCustomModel: false,
      imageModel: activeProfile.imageModel.trim(),
    };
    nextSettings = applyProviderProfileToSettings(nextSettings, activeProvider, chosenProfile);
    for (const pid of PROVIDER_ORDER) {
      const prof = pid === activeProvider ? chosenProfile : profiles[pid];
      const hasPidKey = Boolean(
        prof.apiKey.trim() || hasServerKeyForProvider(pid, serverConfig)
      );
      const pidFp = getCredFingerprint(pid, prof);
      const validModels =
        hasPidKey &&
        draftModelsByProvider[pid]?.ok &&
        verifiedCredsByProvider[pid] === pidFp
          ? draftModelsByProvider[pid] || null
          : null;
      onRemoteModelsLoaded(pid, validModels);
    }
    onSave(nextSettings);
    onClose();
  };

  const isSwitchingProvider = activeProvider !== settings.provider;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#18181B]/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-settings-title"
    >
      <div
        className="studio-modal-enter bg-white rounded-2xl w-full max-w-[840px] max-h-[92vh] md:h-[min(648px,88vh)] flex flex-col md:flex-row overflow-hidden border border-[#E2E2DC]"
        style={{
          boxShadow:
            '0 0 0 1px rgba(24,24,27,0.04), 0 18px 48px -12px rgba(24,24,27,0.22), 0 4px 14px -4px rgba(24,24,27,0.08)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Studio Rail: Providers + Global Execution Controls */}
        <aside className="w-full md:w-[224px] bg-[#F7F7F4] border-b md:border-b-0 md:border-r border-[#E8E8E3] flex flex-col shrink-0">
          <div className="px-4 pt-4 pb-3 flex items-center justify-between md:block">
            <h2
              id="model-settings-title"
              className="text-[14.5px] font-semibold tracking-tight text-[#18181B]"
            >
              API 与模型配置
            </h2>
            <p className="hidden md:block text-[11.5px] text-[#71717A] mt-0.5 leading-snug">
              各服务商凭据独立保存
            </p>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭弹窗"
              className="md:hidden w-8 h-8 rounded-lg hover:bg-[#ECECE7] flex items-center justify-center text-[#71717A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Provider Switcher List */}
          <nav
            aria-label="模型服务商"
            className="px-2.5 pb-3 md:pb-2 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible"
          >
            {ENABLED_PROVIDERS.map((pid) => {
              const meta = getProviderMeta(pid, serverConfig);
              const prof = profiles[pid];
              const configured = Boolean(
                prof.apiKey.trim() || hasServerKeyForProvider(pid, serverConfig)
              );
              const credFp = getCredFingerprint(pid, prof);
              const isConnected = Boolean(
                configured &&
                  draftModelsByProvider[pid]?.ok &&
                  verifiedCredsByProvider[pid] === credFp
              );
              const isSelected = activeProvider === pid;
              const isCurrentActiveInApp = settings.provider === pid;

              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSwitchProvider(pid)}
                  className={`group relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors shrink-0 md:w-full cursor-pointer ${
                    isSelected
                      ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.06),0_0_0_1px_rgba(24,24,27,0.07)]'
                      : 'text-[#52524E] hover:bg-[#EFEFEA]/80 hover:text-[#18181B]'
                  }`}
                >
                  <ProviderMark providerId={pid} active={isSelected} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-semibold truncate">
                        {meta.shortName || meta.name}
                      </span>
                      {isCurrentActiveInApp && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-50 text-[#0F766E] font-medium shrink-0">
                          当前
                        </span>
                      )}
                    </div>
                    <div className="hidden md:block text-[11px] text-[#71717A] truncate mt-0.5">
                      {meta.engineHint}
                    </div>
                  </div>
                  <span
                    title={
                      isConnected
                        ? '已连接'
                        : configured
                          ? '已填 Key，待验证'
                          : '未配置'
                    }
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isConnected
                        ? 'bg-[#0F766E]'
                        : configured
                          ? 'bg-amber-500'
                          : 'bg-[#D4D4CE]'
                    }`}
                  />
                </button>
              );
            })}
          </nav>

          {/* Bottom Global Concurrency Control (always accessible without accordion) */}
          <div className="hidden md:flex flex-col gap-3 mt-auto px-4 py-4 border-t border-[#E8E8E3]">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12px] font-medium text-[#52524E] flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#71717A]" />
                  并发请求数
                </span>
                <span className="text-[11px] font-mono text-[#71717A] tabular-nums">
                  {concurrency} 路
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#EBEBE6]">
                {[1, 2, 3, 4].map((n) => {
                  const active = concurrency === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConcurrency(n)}
                      className={`py-1 rounded-md text-[12px] font-mono font-semibold tabular-nums transition-all cursor-pointer ${
                        active
                          ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.08)]'
                          : 'text-[#71717A] hover:text-[#18181B]'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-[#71717A] leading-relaxed">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
              <span>Key 仅存于本地浏览器</span>
            </div>
          </div>
        </aside>

        {/* Right Main Configuration Workspace */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
          {/* Provider Header Bar */}
          <header className="px-5 sm:px-6 h-[56px] border-b border-[#EFEFEC] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <h3 className="text-[15px] font-semibold text-[#18181B] truncate">
                {providerMeta.name}
              </h3>

              {/* Live Connection Status Pill */}
              {isFetching ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F4F4F2] text-[#52524E] shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin text-[#0F766E]" />
                  连接中
                </span>
              ) : isProbing ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-[#0F766E] shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  探测开通状态
                </span>
              ) : activeRemoteModels?.ok ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-[#0F766E] shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
                  已连接
                </span>
              ) : hasServerKey ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-[#0F766E] shrink-0">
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
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium text-[#52524E] hover:text-[#0F766E] hover:bg-[#F4F4F2] transition-colors"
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
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium text-[#52524E] hover:text-[#0F766E] hover:bg-[#F4F4F2] transition-colors"
                >
                  开通管理
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭弹窗"
                className="hidden md:flex w-8 h-8 rounded-lg hover:bg-[#F4F4F2] items-center justify-center text-[#71717A] hover:text-[#18181B] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Single Unified Scrollable Body (zero nested scroll traps) */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
            {/* Zone 1: Credentials & Gateway */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="provider-api-key"
                  className="text-[12.5px] font-semibold text-[#27272A]"
                >
                  API Key
                </label>
                {hasServerKey && !activeProfile.apiKey.trim() && (
                  <span className="text-[11.5px] text-[#0F766E] font-medium">
                    使用服务端 .env 密钥
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 group">
                  <input
                    id="provider-api-key"
                    ref={keyInputRef}
                    type={showKey ? 'text' : 'password'}
                    value={activeProfile.apiKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      const willHaveKey = Boolean(nextKey.trim() || hasServerKey);
                      if (!willHaveKey) {
                        updateActiveProfile({
                          apiKey: nextKey,
                          imageModel: '',
                          customImageModel: '',
                          useCustomModel: false,
                        });
                        setDraftModelsByProvider((prev) => {
                          const next = { ...prev };
                          delete next[activeProvider];
                          return next;
                        });
                        setVerifiedCredsByProvider((prev) => {
                          const next = { ...prev };
                          delete next[activeProvider];
                          return next;
                        });
                      } else {
                        updateActiveProfile({ apiKey: nextKey });
                      }
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text');
                      if (pasted && pasted !== pasted.trim()) {
                        e.preventDefault();
                        updateActiveProfile({ apiKey: pasted.trim() });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && hasAnyKey && !isFetching && !isProbing) {
                        e.preventDefault();
                        connectAndFetchModels(activeProvider, activeProfile, true);
                      }
                    }}
                    placeholder={
                      hasServerKey
                        ? '已配置服务端 .env 密钥（可留空，或输入覆盖）'
                        : providerMeta.keyPlaceholder || '请输入 API Key'
                    }
                    className={`w-full h-10 pl-3.5 ${
                      activeProfile.apiKey ? 'pr-16' : 'pr-10'
                    } text-[13px] bg-[#F7F7F4] border border-[#E5E5E0] rounded-xl text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:bg-white focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/10 font-mono transition-colors`}
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                    {activeProfile.apiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          updateActiveProfile({
                            ...getEmptyProviderProfile(activeProvider),
                            baseUrl: activeProfile.baseUrl,
                          });
                          setDraftModelsByProvider((prev) => {
                            const next = { ...prev };
                            delete next[activeProvider];
                            return next;
                          });
                          setVerifiedCredsByProvider((prev) => {
                            const next = { ...prev };
                            delete next[activeProvider];
                            return next;
                          });
                          setConnectFeedback((prev) => {
                            const next = { ...prev };
                            delete next[activeProvider];
                            return next;
                          });
                          keyInputRef.current?.focus();
                        }}
                        title="清除 Key"
                        aria-label="清除 Key"
                        className="w-6 h-6 rounded-md flex items-center justify-center text-[#A1A1AA] hover:text-rose-600 hover:bg-rose-50/80 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-all cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-[#71717A] hover:text-[#18181B] hover:bg-[#ECECE7] transition-colors cursor-pointer"
                    >
                      {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isFetching || isProbing || !hasAnyKey}
                  onClick={() => connectAndFetchModels(activeProvider, activeProfile, true)}
                  className="h-10 px-4 rounded-xl bg-[#0F766E] hover:bg-[#0D655E] active:scale-[0.98] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shrink-0 transition-all cursor-pointer disabled:bg-[#E8E8E3] disabled:text-[#71717A] disabled:cursor-not-allowed"
                >
                  {isFetching || isProbing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : activeRemoteModels?.ok ? (
                    <RefreshCw className="w-3.5 h-3.5" />
                  ) : (
                    <PlugZap className="w-4 h-4" />
                  )}
                  <span>
                    {isFetching
                      ? '连接中...'
                      : isProbing
                        ? '探测中...'
                        : activeRemoteModels?.ok
                          ? '重新同步'
                          : '连接并拉取'}
                  </span>
                </button>
              </div>

              {/* Compact Read-Only Endpoint Tag */}
              <div
                title={resolvedBaseUrl}
                className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-md bg-[#F7F7F4] border border-[#EAEAE5] text-[11.5px] text-[#71717A]"
              >
                <span className="shrink-0">接入点：</span>
                <span className="font-mono text-[#52524E] truncate">{displayBaseUrl}</span>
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

            {/* Zone 2: Image Translation Model */}
            <section className="space-y-3.5 pt-1">
              <div className="flex items-center justify-between gap-2 border-b border-[#EFEFEC] pb-2.5">
                <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#18181B]">
                  <Sparkles className="w-3.5 h-3.5 text-[#0F766E]" />
                  <span>图像重绘模型</span>
                  {liveImageModels.length > 0 && (
                    <span className="text-[11px] font-mono font-medium px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#71717A] tabular-nums">
                      {liveImageModels.length}
                    </span>
                  )}
                </div>

                {providerMeta.supportsProbe && activeRemoteModels?.ok && liveImageModels.length > 0 && (
                  <button
                    type="button"
                    disabled={isFetching || isProbing}
                    onClick={() =>
                      runBatchProbe(activeProvider, activeProfile, activeRemoteModels, true)
                    }
                    className="h-7 px-2.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F7F7F4] hover:border-[#CFCFC8] text-[11.5px] font-medium text-[#3F3F46] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    {isProbing ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#0F766E]" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E]" />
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
                          <span className="font-semibold">当前模型默认限流 {effectiveImageInsight.ipmLimit} IPM</span>
                          <span className="text-amber-800">
                            （每分钟最多 50 张），{concurrency} 路并发大批量跑图易触发 429；建议调低并发至 1~2 路或换用 5-0-flash。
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
                    <div className="py-10 rounded-xl bg-[#FAFAF8] border border-[#EFEFEC] flex flex-col items-center justify-center gap-2 text-[#71717A]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#0F766E]" />
                      <span className="text-[12.5px]">正在验证密钥并获取模型目录...</span>
                    </div>
                  ) : !hasAnyKey || !activeRemoteModels ? (
                    <div className="p-5 rounded-xl bg-[#FAFAF8] border border-[#E8E8E3]">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                        <div className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#E8E8E3] text-[#52524E] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                            1
                          </span>
                          <div>
                            <div className="font-semibold text-[#18181B]">填入 API Key</div>
                            <div className="text-[#71717A] text-[11.5px] mt-0.5">
                              {providerMeta.shortName} 官方或兼容密钥
                            </div>
                          </div>
                        </div>
                        <div className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#E8E8E3] text-[#52524E] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                            2
                          </span>
                          <div>
                            <div className="font-semibold text-[#18181B]">实时拉取模型</div>
                            <div className="text-[#71717A] text-[11.5px] mt-0.5">
                              {providerMeta.supportsProbe
                                ? '后台零成本探测开通状态'
                                : '自动匹配支持图像编辑模型'}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#E8E8E3] text-[#52524E] text-[11px] font-mono flex items-center justify-center shrink-0 mt-0.5">
                            3
                          </span>
                          <div>
                            <div className="font-semibold text-[#18181B]">保存即用</div>
                            <div className="text-[#71717A] text-[11.5px] mt-0.5">
                              自动适配分辨率档位
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : !activeRemoteModels.ok ? (
                    <div className="p-4 rounded-xl bg-[#FAFAF8] border border-[#E5E5E0] text-[12.5px] text-[#52524E]">
                      拉取失败，请检查上方 API Key 与网关地址后重试。
                    </div>
                  ) : liveImageModels.length === 0 ? (
                    <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2 text-[12px] text-amber-900">
                      <div className="font-semibold">
                        未在账号目录中检测到图像重绘模型
                      </div>
                      <p className="text-amber-800 leading-relaxed">
                        {activeProvider === 'doubao'
                          ? '若使用的是 Coding Plan 套餐 Key，请更换为方舟按量平台 Key，或前往控制台确认模型权限。'
                          : '当前 API Key 或网关未返回可用的图像编辑模型，请检查账号权限与网关配置。'}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Search & Availability Filter Bar */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px]">
                          <Search className="w-3.5 h-3.5 text-[#A1A1AA] absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={modelSearch}
                            onChange={(e) => setModelSearch(e.target.value)}
                            placeholder="筛选模型 ID..."
                            className="w-full h-8.5 pl-8 pr-3 text-[12.5px] bg-[#F7F7F4] border border-[#E5E5E0] rounded-lg focus:outline-none focus:bg-white focus:border-[#0F766E]"
                          />
                        </div>

                        {providerMeta.supportsProbe && (
                          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F2] text-[11.5px] font-medium">
                            <button
                              type="button"
                              onClick={() => setAvailabilityFilter('all')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer tabular-nums ${
                                availabilityFilter === 'all'
                                  ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                                  : 'text-[#71717A] hover:text-[#18181B]'
                              }`}
                            >
                              全部 {liveImageModels.length}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAvailabilityFilter('available')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer tabular-nums ${
                                availabilityFilter === 'available'
                                  ? 'bg-white text-[#0F766E] shadow-[0_1px_2px_rgba(24,24,27,0.06)]'
                                  : 'text-[#71717A] hover:text-[#18181B]'
                              }`}
                            >
                              已开通 {isProbing ? '…' : availableImageCount}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Scannable Model Rows */}
                      {filteredImageModels.length === 0 ? (
                        <div className="py-8 text-center text-[12.5px] text-[#71717A] rounded-xl bg-[#FAFAF8] border border-[#EFEFEC]">
                          {availabilityFilter === 'available' && availableImageCount === 0
                            ? isProbing
                              ? '正在探测各模型开通状态...'
                              : '当前账号暂无已开通的图像模型，请前往控制台开通'
                            : '没有匹配的模型'}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {filteredImageModels.map((m) => {
                            const selected =
                              !activeProfile.useCustomModel &&
                              activeProfile.imageModel === m.id;
                            const avInfo = getEffectiveImageAvailability(m.id);
                            const av = avInfo.availability;
                            const isBlocked = av === 'not_open' || av === 'unavailable';
                            const probeState = singleImageProbe[`${activeProvider}:${m.id}`];
                            const isRowProbing = Boolean(probeState?.loading) || isProbing;
                            const insight = getModelInsight(activeProvider, m.id);
                            const badgeToneClass =
                              insight?.badgeTone === 'teal'
                                ? 'bg-teal-50 text-[#0F766E] border-[#CBE3DF]'
                                : insight?.badgeTone === 'indigo'
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                  : insight?.badgeTone === 'amber'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-[#F4F4F2] text-[#52524E] border-[#E5E5E0]';

                            return (
                              <div
                                key={m.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  updateActiveProfile({
                                    imageModel: m.id,
                                    useCustomModel: false,
                                  });
                                  if (
                                    hasAnyKey &&
                                    providerMeta.supportsProbe &&
                                    (!av || av === 'unknown') &&
                                    !isProbing
                                  ) {
                                    probeSingleImage(m.id);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    updateActiveProfile({
                                      imageModel: m.id,
                                      useCustomModel: false,
                                    });
                                  }
                                }}
                                title={insight ? `${insight.summary}${avInfo.message ? ` · ${avInfo.message}` : ''}` : (avInfo.message || m.id)}
                                className={`group w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                                  selected
                                    ? isBlocked
                                      ? 'border-rose-300 bg-rose-50/40'
                                      : 'border-[#0F766E] bg-teal-50/45 shadow-[0_0_0_1px_rgba(15,118,110,0.2)]'
                                    : isBlocked
                                      ? 'border-dashed border-[#E2E2DC] bg-[#FAFAF8] opacity-70 hover:opacity-100 hover:border-[#CFCFC8]'
                                      : 'border-[#E8E8E3] bg-white hover:border-[#B8B8B0]'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  {/* Selection Indicator */}
                                  <span
                                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                      selected
                                        ? isBlocked
                                          ? 'border-rose-500 bg-rose-500 text-white'
                                          : 'border-[#0F766E] bg-[#0F766E] text-white'
                                        : 'border-[#CFCFC8] group-hover:border-[#71717A]'
                                    }`}
                                  >
                                    {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </span>

                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                      <span
                                        className={`text-[12.5px] font-mono font-semibold truncate ${
                                          isBlocked ? 'text-[#52524E]' : 'text-[#18181B]'
                                        }`}
                                      >
                                        {m.id}
                                      </span>
                                      {insight && (
                                        <span
                                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded border shrink-0 ${badgeToneClass}`}
                                        >
                                          {insight.badge}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                      {m.supportedResolutions &&
                                        m.supportedResolutions.map((tier) => (
                                          <span
                                            key={tier}
                                            className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F4F4F2] text-[#52524E]"
                                          >
                                            {tier}
                                          </span>
                                        ))}
                                      {insight && (
                                        <span className="text-[10.5px] font-mono text-[#71717A]">
                                          · {insight.priceLabel}
                                          {insight.ipmLabel ? ` · ${insight.ipmLabel}` : ''}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Right Live Status */}
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isRowProbing ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-[#71717A] px-2 py-0.5 rounded-md bg-[#F4F4F2]">
                                      <Loader2 className="w-3 h-3 animate-spin text-[#0F766E]" />
                                      探测中
                                    </span>
                                  ) : av === 'available' ? (
                                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-teal-50 text-[#0F766E] font-medium">
                                      {providerMeta.supportsProbe ? '已开通' : '可用'}
                                    </span>
                                  ) : av === 'not_open' ? (
                                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 font-medium">
                                      未开通
                                    </span>
                                  ) : av === 'unavailable' ? (
                                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-medium">
                                      不可用
                                    </span>
                                  ) : providerMeta.supportsProbe ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        probeSingleImage(m.id);
                                      }}
                                      className="text-[11px] px-2 py-0.5 rounded-md border border-[#E5E5E0] bg-white text-[#52524E] hover:text-[#18181B] hover:border-[#A1A1AA] cursor-pointer"
                                    >
                                      检测
                                    </button>
                                  ) : null}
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
              <div className="md:hidden pt-3 border-t border-[#EFEFEC] flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#52524E]">并发请求数</span>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#F4F4F2]">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConcurrency(n)}
                      className={`px-2.5 py-1 rounded-md text-[12px] font-mono font-semibold tabular-nums cursor-pointer ${
                        concurrency === n
                          ? 'bg-white text-[#18181B] shadow-2xs'
                          : 'text-[#71717A]'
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
          <footer className="px-5 sm:px-6 py-3.5 border-t border-[#EFEFEC] bg-[#FAFAF8] flex flex-wrap items-center justify-between gap-3 shrink-0">
            {/* Live Pipeline Summary */}
            <div className="flex items-center gap-2 min-w-0 flex-1 text-[12px]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !hasAnyKey || !effectiveImageModel
                    ? 'bg-amber-500'
                    : isSelectedBlocked
                      ? 'bg-rose-500'
                      : 'bg-[#0F766E]'
                }`}
              />
              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                <span className="font-mono font-semibold text-[#18181B] truncate max-w-[230px]">
                  {hasAnyKey && effectiveImageModel ? effectiveImageModel : '未选择图像模型'}
                </span>
                {hasAnyKey && effectiveImageModel && effectiveResolutions.length > 0 && (
                  <span className="hidden sm:inline text-[11px] font-mono text-[#71717A]">
                    ({effectiveResolutions.join('/')})
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-lg border border-[#E5E5E0] bg-white hover:bg-[#F4F4F2] text-[#3F3F46] text-[13px] font-medium transition-colors cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAndClose}
                className="h-9 px-4 rounded-lg btn-studio-primary text-[13px] font-medium cursor-pointer"
              >
                {isSwitchingProvider
                  ? `切换至 ${providerMeta.shortName} 并保存`
                  : '保存配置'}
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
};
