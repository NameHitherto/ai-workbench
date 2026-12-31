import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  FlaskConical,
  History,
  Loader2,
  Sparkles,
  UserRound,
} from 'lucide-react';
import {
  benchmarkExperimentApi,
  EngineApiError,
} from '../../api/benchmarkExperiment';
import { eegApi } from '../../api/eeg';
import { getErrorMessage } from '../../api/request';
import type {
  CapturedExperimentSession,
  ExperimentManifest,
  ExperimentParadigm,
  ExperimentReviewResult,
  ExperimentTrace,
  PreparedExperiment,
  TriggerBindingConfig,
} from '../../types/benchmarkExperiment';
import type {
  ActiveEegRun,
  EegCalibrationState,
  EegCheckReport,
  EegModelKey,
} from '../../types/eeg';
import {
  DEFAULT_CALIBRATION_SECONDS,
  DEFAULT_EEG_INSTALL_DIR,
  DEFAULT_EEG_MODELS,
  getEegStartBlocker,
  isCalibrationRunning,
  isValidWindowsInstallDir,
} from './eegHelpers';
import EegSystemPanel from './EegSystemPanel';
import {
  formatDurationMs,
  formatRunStatusMeta,
} from './experimentHelpers';
import {
  buildReviewRequestItems,
  DEFAULT_TRIGGER_BINDING,
} from './experimentSessionRecorder';
import ExperimentPlayerOverlay from './ExperimentPlayerOverlay';
import ExperimentPrepareCard, {
  type PrepareFailureState,
} from './ExperimentPrepareCard';
import ExperimentReviewPanel from './ExperimentReviewPanel';
import ExperimentTraceSection from './trajectory/ExperimentTraceSection';

const EEG_INSTALL_DIR_STORAGE_KEY = 'benchmark.eeg.installDir';

function loadSavedInstallDir(): string {
  try {
    return window.localStorage.getItem(EEG_INSTALL_DIR_STORAGE_KEY) || DEFAULT_EEG_INSTALL_DIR;
  } catch {
    return DEFAULT_EEG_INSTALL_DIR;
  }
}

function saveInstallDir(value: string): void {
  try {
    window.localStorage.setItem(EEG_INSTALL_DIR_STORAGE_KEY, value);
  } catch {
    // 忽略浏览器隐私模式存储异常
  }
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `eeg-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export default function ExperimentEntryPanel() {
  const [eegInstallDir, setEegInstallDir] = useState<string>(loadSavedInstallDir);
  const [eegCheckedDir, setEegCheckedDir] = useState<string>('');
  const [eegCheckReport, setEegCheckReport] = useState<EegCheckReport | null>(null);
  const [eegChecking, setEegChecking] = useState(false);
  const [eegCheckError, setEegCheckError] = useState('');
  const [eegLaunching, setEegLaunching] = useState(false);
  const [eegLaunchMessage, setEegLaunchMessage] = useState('');
  const [eegLaunchError, setEegLaunchError] = useState('');
  const [recordEeg, setRecordEeg] = useState(false);
  const [enableAnalysis, setEnableAnalysis] = useState(false);
  const [analysisModels, setAnalysisModels] = useState<EegModelKey[]>(DEFAULT_EEG_MODELS);
  const [eegCalibration, setEegCalibration] = useState<EegCalibrationState | null>(null);
  const [calibrationSeconds, setCalibrationSeconds] = useState<number>(DEFAULT_CALIBRATION_SECONDS);
  const [calibratingRequest, setCalibratingRequest] = useState(false);
  const [calibrationError, setCalibrationError] = useState('');

  const [preparing, setPreparing] = useState(false);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [cancellingPrepared, setCancellingPrepared] = useState(false);
  const [prepared, setPrepared] = useState<PreparedExperiment | null>(null);
  const [prepareError, setPrepareError] = useState<PrepareFailureState | null>(null);
  const [selectedParadigm, setSelectedParadigm] = useState<ExperimentParadigm>('block_hold');
  const [showBlockWaitProgress, setShowBlockWaitProgress] = useState(false);
  const [triggerBinding, setTriggerBinding] =
    useState<TriggerBindingConfig>(DEFAULT_TRIGGER_BINDING);
  const [participantId, setParticipantId] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');

  const [activeRun, setActiveRun] = useState<{
    experiment: PreparedExperiment;
    paradigm: ExperimentParadigm;
    showBlockWaitProgress: boolean;
    triggerBinding: TriggerBindingConfig;
    participantId: string;
    eegRun: ActiveEegRun | null;
  } | null>(null);
  const [lastManifest, setLastManifest] = useState<ExperimentManifest | null>(null);
  const [lastSession, setLastSession] = useState<CapturedExperimentSession | null>(null);
  const [finishError, setFinishError] = useState('');

  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewResult, setReviewResult] = useState<ExperimentReviewResult | null>(null);
  const [reviewError, setReviewError] = useState('');
  const [reviewOverlayOpen, setReviewOverlayOpen] = useState(false);
  const reviewRequestSeqRef = useRef(0);

  const [loadingTrace, setLoadingTrace] = useState(false);
  const [latestTrace, setLatestTrace] = useState<ExperimentTrace | null>(null);
  const [traceError, setTraceError] = useState('');

  const id = participantId.trim();
  const validId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id);
  const preparationLocked = preparing || resolvingConflict || Boolean(prepared) || Boolean(activeRun);
  const eegChecked = Boolean(
    eegCheckReport?.controllerOnline && eegCheckedDir === eegInstallDir.trim(),
  );
  const eegStartBlocker = prepared
    ? getEegStartBlocker({
        eegChecked,
        checkReport: eegCheckReport,
        participantId: prepared.participantId,
        recordEeg,
        enableAnalysis,
        calibration: eegCalibration,
        analysisModels,
      })
    : null;

  const handleChangeEegInstallDir = (value: string) => {
    setEegInstallDir(value);
    if (value.trim() !== eegCheckedDir) {
      setEegCheckReport(null);
      setEegCheckError('');
      setEegLaunchMessage('');
      setEegLaunchError('');
      setEegCalibration(null);
    }
  };

  const handleCheckEeg = useCallback(async (confirmCapFor?: string) => {
    const targetDir = eegInstallDir.trim();
    if (!isValidWindowsInstallDir(targetDir)) {
      return;
    }
    setEegChecking(true);
    setEegCheckError('');
    setEegLaunchError('');
    try {
      const report = await eegApi.checkEeg(targetDir, 'inspect', confirmCapFor);
      setEegCheckReport(report);
      if (report.controllerOnline) {
        setEegCheckedDir(targetDir);
        saveInstallDir(targetDir);
        const status = await eegApi.getEegStatus().catch(() => null);
        if (status) {
          setEegCalibration(status.calibration);
        }
      } else {
        setEegCheckedDir('');
      }
    } catch (err) {
      setEegCheckReport(null);
      setEegCheckedDir('');
      setEegCheckError(getErrorMessage(err));
    } finally {
      setEegChecking(false);
    }
  }, [eegInstallDir]);

  const handleLaunchEeg = useCallback(async () => {
    const targetDir = eegInstallDir.trim();
    if (!eegChecked || !isValidWindowsInstallDir(targetDir)) {
      return;
    }
    setEegLaunching(true);
    setEegLaunchError('');
    setEegLaunchMessage('');
    try {
      const res = await eegApi.launchEeg(targetDir);
      const pidText = res.pid ? `（PID: ${res.pid}）` : '';
      if (res.alreadyRunning) {
        setEegLaunchMessage(
          `Neusen W 采集系统已在运行中${pidText}。请在 Recorder 窗口选择当前被试并开启 DataService 后点击“检验连通性”。`,
        );
      } else {
        setEegLaunchMessage(
          `已启动 Neusen W 采集系统${pidText}。请在软件中打开 Recorder 预览窗口、核对被试并开启 DataService 全导转发后重新点击“检验连通性”。`,
        );
      }
    } catch (err) {
      setEegLaunchError(getErrorMessage(err));
    } finally {
      setEegLaunching(false);
    }
  }, [eegChecked, eegInstallDir]);

  const handleStartCalibration = useCallback(async () => {
    if (!prepared) {
      return;
    }
    setCalibratingRequest(true);
    setCalibrationError('');
    try {
      const cal = await eegApi.startEegCalibration(prepared.participantId, calibrationSeconds);
      setEegCalibration(cal);
    } catch (err) {
      setCalibrationError(getErrorMessage(err));
    } finally {
      setCalibratingRequest(false);
    }
  }, [prepared, calibrationSeconds]);

  // ICA 校准进行中时轮询 /eeg/status 实时更新进度
  const calibrationActive = isCalibrationRunning(eegCalibration?.status);
  useEffect(() => {
    if (!calibrationActive) {
      return;
    }
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async () => {
      try {
        const status = await eegApi.getEegStatus();
        if (cancelled) {
          return;
        }
        setEegCalibration(status.calibration);
        if (isCalibrationRunning(status.calibration?.status)) {
          timerId = window.setTimeout(() => void poll(), 1500);
        }
      } catch (err) {
        if (!cancelled) {
          setCalibrationError(getErrorMessage(err));
          timerId = window.setTimeout(() => void poll(), 2500);
        }
      }
    };

    timerId = window.setTimeout(() => void poll(), 1200);
    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [calibrationActive, eegCalibration?.calibrationId]);

  const handlePrepare = async () => {
    if (!validId) return;
    setPreparing(true);
    setPrepareError(null);
    setFinishError('');
    try {
      const result = await benchmarkExperimentApi.prepareLogiQa2Experiment(id);
      if (result.participantId !== id) {
        throw new Error('引擎返回的被试 ID 与输入不一致');
      }
      setParticipantId(result.participantId);
      setStartError('');
      setPrepared(result);
    } catch (err) {
      setPrepared(null);
      if (err instanceof EngineApiError) {
        setPrepareError({
          code: err.code,
          message: err.message,
          stage: err.stage,
          health: err.health,
          activeRunId: err.activeRunId,
        });
      } else {
        setPrepareError({
          message: `${getErrorMessage(err)}。引擎可能已完成准备，请先确认是否有其他页面在使用实验。`,
        });
      }
    } finally {
      setPreparing(false);
    }
  };

  const handleResolveConflictAndRetry = async (activeRunId: string) => {
    setResolvingConflict(true);
    setFinishError('');
    try {
      await benchmarkExperimentApi.finishLogiQa2Experiment(activeRunId);
      setPrepareError(null);
      await handlePrepare();
    } catch (err) {
      setPrepareError({
        code: err instanceof EngineApiError ? err.code : undefined,
        message: getErrorMessage(err),
      });
    } finally {
      setResolvingConflict(false);
    }
  };

  const handleCancelPrepared = async (runId: string) => {
    setCancellingPrepared(true);
    try {
      await benchmarkExperimentApi.finishLogiQa2Experiment(runId);
      setPrepared(null);
    } catch (err) {
      setFinishError(getErrorMessage(err));
    } finally {
      setCancellingPrepared(false);
    }
  };

  const runExperimentReview = async (session: CapturedExperimentSession) => {
    const ratings = buildReviewRequestItems(session);
    if (ratings.length === 0) {
      setReviewLoading(false);
      setReviewResult(null);
      setReviewError('');
      return;
    }

    const seq = ++reviewRequestSeqRef.current;
    setReviewLoading(true);
    setReviewError('');
    try {
      const result = await benchmarkExperimentApi.reviewLogiQa2Experiment(session.runId, {
        items: ratings,
      });
      if (reviewRequestSeqRef.current === seq) {
        setReviewResult(result);
      }
    } catch (err) {
      if (reviewRequestSeqRef.current === seq) {
        setReviewError(getErrorMessage(err));
      }
    } finally {
      if (reviewRequestSeqRef.current === seq) {
        setReviewLoading(false);
      }
    }
  };

  const handleStartExperiment = async () => {
    if (!prepared || starting || cancellingPrepared) {
      return;
    }
    if (eegStartBlocker) {
      setStartError(eegStartBlocker);
      return;
    }
    setStarting(true);
    setStartError('');
    // 在点击事件中申请全屏，浏览器拒绝时仍可使用播放器遮罩。
    const fullscreen = !document.fullscreenElement
      ? document.documentElement.requestFullscreen?.().catch(() => undefined)
      : undefined;

    let startedRecordingId: string | null = null;
    let startedAnalysisId: string | null = null;
    let eegRun: ActiveEegRun | null = null;

    try {
      if (eegChecked && (recordEeg || enableAnalysis)) {
        if (recordEeg) {
          const recording = await eegApi.startEegRecording(
            prepared.participantId,
            createRequestId(),
          );
          startedRecordingId = recording.recordingId;
        }
        if (enableAnalysis) {
          const calId = eegCalibration?.calibrationId;
          if (!calId) {
            throw new Error('缺少当前被试的 ICA 校准标识，请先完成校准');
          }
          const analysis = await eegApi.startEegAnalysis(
            prepared.participantId,
            calId,
            analysisModels,
          );
          startedAnalysisId = analysis.analysisId;
        }
        eegRun = {
          installDir: eegInstallDir.trim(),
          recordingEnabled: recordEeg,
          recordingId: startedRecordingId,
          calibrationId: enableAnalysis ? (eegCalibration?.calibrationId ?? null) : null,
          analysisEnabled: enableAnalysis,
          analysisId: startedAnalysisId,
          analysisModels: enableAnalysis ? [...analysisModels] : [],
        };
      }

      const started = await benchmarkExperimentApi.startLogiQa2Experiment(prepared.runId, prepared.participantId);
      if (started.runId !== prepared.runId || started.participantId !== prepared.participantId) {
        throw new Error('引擎返回的实验或被试 ID 不一致，请核对后重试');
      }
      reviewRequestSeqRef.current += 1;
      setLastManifest(null);
      setLastSession(null);
      setReviewLoading(false);
      setReviewResult(null);
      setReviewError('');
      setReviewOverlayOpen(false);
      setFinishError('');
      setActiveRun({
        experiment: prepared,
        paradigm: selectedParadigm,
        showBlockWaitProgress,
        triggerBinding,
        participantId: started.participantId,
        eegRun,
      });
      setPrepared(null);
    } catch (err) {
      if (startedAnalysisId) {
        await eegApi.stopEegAnalysis(startedAnalysisId).catch(() => undefined);
      }
      if (startedRecordingId) {
        await eegApi.stopEegRecording(startedRecordingId).catch(() => undefined);
      }
      setStartError(getErrorMessage(err));
      if (fullscreen) {
        await fullscreen;
        if (document.fullscreenElement === document.documentElement) {
          await document.exitFullscreen().catch(() => undefined);
        }
      }
    } finally {
      setStarting(false);
    }
  };

  const handleExperimentFinished = (
    manifest: ExperimentManifest | null,
    session: CapturedExperimentSession,
    errorMessage?: string,
  ) => {
    setActiveRun(null);
    setParticipantId('');
    setLastManifest(manifest);
    setLastSession(session);
    if (errorMessage) {
      setReviewOverlayOpen(false);
      setFinishError(errorMessage);
      return;
    }
    const hasReviewableItems = buildReviewRequestItems(session).length > 0;
    if (manifest && hasReviewableItems) {
      setReviewOverlayOpen(true);
      void runExperimentReview(session);
    } else {
      setReviewOverlayOpen(false);
    }
  };

  const handleReenterReviewFullscreen = () => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
    setReviewOverlayOpen(true);
  };

  const handleLoadLatestTrace = async () => {
    setLoadingTrace(true);
    setTraceError('');
    try {
      const trace = await benchmarkExperimentApi.getLatestLogiQa2Trace();
      setLatestTrace(trace);
    } catch (err) {
      setTraceError(getErrorMessage(err));
    } finally {
      setLoadingTrace(false);
    }
  };

  const manifestStatusMeta = lastManifest ? formatRunStatusMeta(lastManifest.status) : null;

  return (
    <div className="space-y-6">
      {/* EEG 采集系统控制台卡片（位于 LogiQA 2.0 控制台上方） */}
      <EegSystemPanel
        installDir={eegInstallDir}
        onChangeInstallDir={handleChangeEegInstallDir}
        checkReport={eegCheckReport}
        checking={eegChecking}
        checkError={eegCheckError}
        launching={eegLaunching}
        launchMessage={eegLaunchMessage}
        launchError={eegLaunchError}
        locked={Boolean(activeRun)}
        onCheck={(session) => void handleCheckEeg(session)}
        onLaunch={() => void handleLaunchEeg()}
      />

      {/* 顶部主操作卡片：实验准备 & 查询上次运行轨迹 */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              LogiQA 2.0 基准实验控制台
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <UserRound className="w-4 h-4 text-primary-500" />
            被试 ID
            <input
              type="text"
              required
              autoComplete="off"
              aria-label="被试 ID"
              aria-invalid={Boolean(id) && !validId}
              aria-describedby={id && !validId ? 'participant-id-error' : undefined}
              disabled={preparationLocked}
              value={participantId}
              onChange={(event) => setParticipantId(event.target.value)}
              placeholder="例如 sub-01"
              className="w-40 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 font-normal font-mono outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-70"
            />
          </label>
          <button
            type="button"
            disabled={preparationLocked || !validId}
            onClick={() => void handlePrepare()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white shadow-sm shadow-primary-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {preparing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FlaskConical className="w-4 h-4" />
            )}
            <span>{preparing ? '正在准备实验…' : prepared ? '实验已准备就绪' : '实验准备'}</span>
          </button>

          <button
            type="button"
            disabled={loadingTrace || Boolean(activeRun)}
            onClick={() => void handleLoadLatestTrace()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {loadingTrace ? (
              <Loader2 className="w-4 h-4 animate-spin text-primary-500" />
            ) : (
              <History className="w-4 h-4 text-indigo-500" />
            )}
            <span>{loadingTrace ? '正在加载轨迹…' : '查询上次运行轨迹'}</span>
          </button>
        </div>
        {id && !validId && (
          <p id="participant-id-error" role="alert" className="w-full text-sm text-rose-600 dark:text-rose-400">
            被试 ID 限 1–64 位英文字母、数字、短横线或下划线，以字母或数字开头，不能使用系统保留名。
          </p>
        )}
      </div>

      {/* 实验准备状态 / 结果可视化 */}
      <ExperimentPrepareCard
        prepared={prepared}
        prepareError={prepareError}
        preparing={preparing}
        resolvingConflict={resolvingConflict}
        cancellingPrepared={cancellingPrepared}
        starting={starting}
        startError={startError}
        selectedParadigm={selectedParadigm}
        onSelectParadigm={setSelectedParadigm}
        showBlockWaitProgress={showBlockWaitProgress}
        onToggleBlockWaitProgress={setShowBlockWaitProgress}
        triggerBinding={triggerBinding}
        onChangeTriggerBinding={setTriggerBinding}
        canRetry={validId}
        eeg={{
          checked: eegChecked,
          checkReport: eegCheckReport,
          rechecking: eegChecking,
          recheckError: eegCheckError,
          onRecheck: () => void handleCheckEeg(),
          recordEeg,
          onToggleRecordEeg: setRecordEeg,
          calibration: eegCalibration,
          calibrationSeconds,
          onChangeCalibrationSeconds: setCalibrationSeconds,
          calibratingRequest,
          calibrationError,
          onStartCalibration: () => void handleStartCalibration(),
          enableAnalysis,
          onToggleEnableAnalysis: setEnableAnalysis,
          analysisModels,
          onChangeAnalysisModels: setAnalysisModels,
          startBlocker: eegStartBlocker,
        }}
        onStartExperiment={handleStartExperiment}
        onResolveConflictAndRetry={(runId) => void handleResolveConflictAndRetry(runId)}
        onCancelPrepared={(runId) => void handleCancelPrepared(runId)}
      />

      {/* 实验结束 / 中断反馈提示 */}
      {finishError && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{finishError}</span>
        </div>
      )}

      {lastManifest && manifestStatusMeta && (
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/60">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  实验已结束（{manifestStatusMeta.label}）
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  runId: {lastManifest.runId} · 耗时{' '}
                  {formatDurationMs(lastManifest.elapsedMs)}
                </span>
              </div>
              {lastManifest.summary && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  共 {lastManifest.summary.total} 题：成功 {lastManifest.summary.succeeded} · 失败{' '}
                  {lastManifest.summary.failed} · 跳过 {lastManifest.summary.skipped}
                </p>
              )}
              {lastManifest.eeg?.recordingEnabled && (
                <div
                  data-testid="finished-eeg-path"
                  className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200 pt-1"
                >
                  <Brain className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="font-semibold">脑电原始信号保存位置：</span>
                  <span className="font-mono break-all">
                    {lastManifest.eeg.filePath ||
                      lastManifest.eeg.directory ||
                      '未获取到核验文件路径'}
                  </span>
                  {lastManifest.eeg.fileVerified === true && (
                    <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                      BDF 已核验
                    </span>
                  )}
                  {lastManifest.eeg.recordingError && (
                    <span className="text-amber-700 dark:text-amber-300">
                      （{lastManifest.eeg.recordingError}）
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={loadingTrace}
            onClick={() => void handleLoadLatestTrace()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>查看本次运行轨迹</span>
          </button>
        </div>
      )}

      {/* 实验后线性全屏复核流程（结束后返回控制台仍保留研究数据保存面板） */}
      {lastSession && (
        <ExperimentReviewPanel
          session={lastSession}
          reviewLoading={reviewLoading}
          reviewResult={reviewResult}
          reviewError={reviewError}
          fullscreenOpen={reviewOverlayOpen}
          onExitFullscreen={() => setReviewOverlayOpen(false)}
          onReenterFullscreen={handleReenterReviewFullscreen}
          onRetryReview={() => void runExperimentReview(lastSession)}
        />
      )}

      {/* 轨迹查询错误提示 */}
      {traceError && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{traceError}</span>
        </div>
      )}

      {/* 上次运行轨迹：任务预览卡片网格 + DeepSeek-Harness 风格轨迹视图 */}
      {latestTrace && <ExperimentTraceSection trace={latestTrace} />}

      {/* 全屏实验运行态浮层 */}
      {activeRun && (
        <ExperimentPlayerOverlay
          experiment={activeRun.experiment}
          paradigm={activeRun.paradigm}
          showBlockWaitProgress={activeRun.showBlockWaitProgress}
          triggerBinding={activeRun.triggerBinding}
          participantId={activeRun.participantId}
          eegRun={activeRun.eegRun}
          onFinished={handleExperimentFinished}
        />
      )}
    </div>
  );
}
