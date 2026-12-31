import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  Clock,
  Cpu,
  Layers,
  ListOrdered,
  Loader2,
  Maximize2,
  Play,
  RotateCcw,
  StopCircle,
  Timer,
  UserRound,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  ExperimentHealthMap,
  ExperimentParadigm,
  PreparedExperiment,
  TriggerBindingConfig,
} from '../../types/benchmarkExperiment';
import type {
  EegCalibrationState,
  EegCheckReport,
  EegModelKey,
} from '../../types/eeg';
import { formatLanguageLabel } from './benchmarkHelpers';
import EegPrepareSection from './EegPrepareSection';
import {
  buildHealthCheckStages,
  formatDurationMs,
  resolvePlaybackConfig,
} from './experimentHelpers';
import TriggerKeyConfigSection from './TriggerKeyConfigSection';

export interface PrepareFailureState {
  code?: number;
  message: string;
  stage?: string;
  health?: ExperimentHealthMap;
  activeRunId?: string;
}

export interface PrepareEegConfigProps {
  checked: boolean;
  checkReport: EegCheckReport | null;
  rechecking: boolean;
  recheckError: string;
  onRecheck: () => void;
  recordEeg: boolean;
  onToggleRecordEeg: (checked: boolean) => void;
  calibration: EegCalibrationState | null;
  calibrationSeconds: number;
  onChangeCalibrationSeconds: (seconds: number) => void;
  calibratingRequest: boolean;
  calibrationError: string;
  onStartCalibration: () => void;
  enableAnalysis: boolean;
  onToggleEnableAnalysis: (checked: boolean) => void;
  analysisModels: EegModelKey[];
  onChangeAnalysisModels: (models: EegModelKey[]) => void;
  startBlocker: string | null;
}

interface ExperimentPrepareCardProps {
  prepared: PreparedExperiment | null;
  prepareError: PrepareFailureState | null;
  preparing: boolean;
  resolvingConflict: boolean;
  cancellingPrepared: boolean;
  starting: boolean;
  startError: string;
  selectedParadigm: ExperimentParadigm;
  onSelectParadigm: (paradigm: ExperimentParadigm) => void;
  showBlockWaitProgress: boolean;
  onToggleBlockWaitProgress: (show: boolean) => void;
  triggerBinding: TriggerBindingConfig;
  onChangeTriggerBinding: (binding: TriggerBindingConfig) => void;
  canRetry: boolean;
  eeg?: PrepareEegConfigProps;
  onStartExperiment: () => void;
  onResolveConflictAndRetry: (activeRunId: string) => void;
  onCancelPrepared: (runId: string) => void;
}

export default function ExperimentPrepareCard({
  prepared,
  prepareError,
  preparing,
  resolvingConflict,
  cancellingPrepared,
  starting,
  startError,
  selectedParadigm,
  onSelectParadigm,
  showBlockWaitProgress,
  onToggleBlockWaitProgress,
  triggerBinding,
  onChangeTriggerBinding,
  canRetry,
  eeg,
  onStartExperiment,
  onResolveConflictAndRetry,
  onCancelPrepared,
}: ExperimentPrepareCardProps) {
  if (preparing) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-10 shadow-sm flex flex-col items-center justify-center text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            正在执行实验准备与模型预加载…
          </h3>
        </div>
      </div>
    );
  }

  if (prepareError) {
    const showStages = Boolean(prepareError.stage || prepareError.health);
    const stages = showStages
      ? buildHealthCheckStages(prepareError.health, prepareError.stage)
      : [];

    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200/90 dark:border-rose-800/70 p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 mt-0.5">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  实验准备未通过
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-mono bg-rose-50 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300">
                {prepareError.code == null ? '未收到响应' : `HTTP ${prepareError.code}`}
                  {prepareError.stage ? ` · ${prepareError.stage}` : ''}
                </span>
              </div>
              <p className="text-sm text-rose-600 dark:text-rose-300 mt-1">
                {prepareError.message}
              </p>
            </div>
          </div>

          {prepareError.activeRunId && (
            <button
              type="button"
              disabled={resolvingConflict || !canRetry}
              onClick={() => onResolveConflictAndRetry(prepareError.activeRunId!)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 transition-colors shadow-sm"
            >
              {resolvingConflict ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>
                结束遗留实验（#{prepareError.activeRunId}）并重新准备
              </span>
            </button>
          )}
        </div>

        {showStages && (
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
            {stages.map((stage) => (
              <div
                key={stage.key}
                className={`rounded-xl border px-3.5 py-3 flex items-center justify-between gap-2 ${
                  stage.state === 'ok'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60'
                    : stage.state === 'failed'
                      ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800'
                      : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-700/60 opacity-70'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                    {stage.label}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {stage.rawValue}
                  </p>
                </div>
                {stage.state === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : stage.state === 'failed' ? (
                  <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                ) : (
                  <CircleDashed className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (!prepared) {
    return null;
  }

  const stages = buildHealthCheckStages(prepared.health);
  const playback = resolvePlaybackConfig(prepared.playback);
  const busy = starting || cancellingPrepared;

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-emerald-200/90 dark:border-emerald-800/60 p-6 shadow-sm space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              实验环境就绪（READY）
            </span>
            <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
              runId: {prepared.runId}
            </span>
          </div>
        </div>

        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancelPrepared(prepared.runId)}
            title="释放当前已准备的活动实验锁，不执行题目"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {cancellingPrepared ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <StopCircle className="w-3.5 h-3.5" />
            )}
            <span>取消本次准备</span>
          </button>
        </div>
      </div>

      <div className="space-y-2 pb-5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <UserRound className="w-4 h-4 text-primary-500" />
            被试 ID
            <span className="font-mono break-all">{prepared.participantId}</span>
          </span>
          <button
            type="button"
            disabled={busy || prepared.items.length === 0 || Boolean(eeg?.startBlocker)}
            onClick={onStartExperiment}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-md shadow-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
          >
            {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            <span>{starting ? '正在开始…' : '开始实验'}</span>
            <Maximize2 className="w-3.5 h-3.5 opacity-80" />
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          如需修改被试 ID，请先取消本次准备。
        </p>
        {eeg?.startBlocker && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{eeg.startBlocker}</p>
        )}
        {startError && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{startError}</p>
        )}
      </div>

      {/* EEG 采集系统配置模块（仅在控制台完成连通性校验后显示） */}
      {eeg?.checked && eeg.checkReport && (
        <EegPrepareSection
          participantId={prepared.participantId}
          checkReport={eeg.checkReport}
          rechecking={eeg.rechecking}
          recheckError={eeg.recheckError}
          onRecheck={eeg.onRecheck}
          recordEeg={eeg.recordEeg}
          onToggleRecordEeg={eeg.onToggleRecordEeg}
          calibration={eeg.calibration}
          calibrationSeconds={eeg.calibrationSeconds}
          onChangeCalibrationSeconds={eeg.onChangeCalibrationSeconds}
          calibratingRequest={eeg.calibratingRequest}
          calibrationError={eeg.calibrationError}
          onStartCalibration={eeg.onStartCalibration}
          enableAnalysis={eeg.enableAnalysis}
          onToggleEnableAnalysis={eeg.onToggleEnableAnalysis}
          analysisModels={eeg.analysisModels}
          onChangeAnalysisModels={eeg.onChangeAnalysisModels}
          disabled={busy}
        />
      )}

      {/* 五阶段健康矩阵 */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {stages.map((stage) => (
          <div
            key={stage.key}
            className="rounded-xl border border-emerald-200/70 dark:border-emerald-800/50 bg-emerald-50/50 dark:bg-emerald-950/20 px-3.5 py-2.5 flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                {stage.label}
              </p>
              <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                {stage.rawValue}
              </p>
            </div>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
        ))}
      </div>

      {/* 实验范式选择 */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            选择实验展示范式
          </span>
        </div>
        <div
          role="radiogroup"
          aria-label="选择实验展示范式"
          className="grid grid-cols-1 md:grid-cols-2 gap-3"
        >
          <button
            type="button"
            role="radio"
            aria-checked={selectedParadigm === 'block_hold'}
            disabled={busy}
            onClick={() => onSelectParadigm('block_hold')}
            className={`text-left rounded-xl border p-4 transition-all flex items-start gap-3 disabled:opacity-50 cursor-pointer ${
              selectedParadigm === 'block_hold'
                ? 'bg-primary-50/50 dark:bg-primary-950/25 border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-700/70 hover:border-primary-300 dark:hover:border-primary-700'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                selectedParadigm === 'block_hold'
                  ? 'bg-primary-600 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  整块停留范式
                </span>
                <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                  原有范式
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                响应块整段直接呈现，每块固定停留 {playback.blockSeconds} 秒后切换下一块
              </p>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={selectedParadigm === 'sse_stream'}
            disabled={busy}
            onClick={() => onSelectParadigm('sse_stream')}
            className={`text-left rounded-xl border p-4 transition-all flex items-start gap-3 disabled:opacity-50 cursor-pointer ${
              selectedParadigm === 'sse_stream'
                ? 'bg-primary-50/50 dark:bg-primary-950/25 border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-700/70 hover:border-primary-300 dark:hover:border-primary-700'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                selectedParadigm === 'sse_stream'
                  ? 'bg-primary-600 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Zap className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  流式输出范式
                </span>
                <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                  模拟 SSE
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                按 {playback.tokensPerSecond} tok/s 逐 token 打印响应块文本，打印完成后等待{' '}
                {playback.postStreamWaitSeconds} 秒
              </p>
            </div>
          </button>
        </div>

        {/* 响应块等待进度条显隐开关（默认隐藏） */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
              <Timer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  显示响应块等待进度条
                </span>
                <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                  默认隐藏
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-label="显示响应块等待进度条"
            aria-checked={showBlockWaitProgress}
            disabled={busy}
            onClick={() => onToggleBlockWaitProgress(!showBlockWaitProgress)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 cursor-pointer ${
              showBlockWaitProgress
                ? 'bg-primary-600'
                : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                showBlockWaitProgress ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* 异议触发键（键盘/手柄） */}
        <TriggerKeyConfigSection
          binding={triggerBinding}
          onChange={onChangeTriggerBinding}
          disabled={busy}
        />
      </div>

      {/* 模型指标与冻结播放时序参数 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Cpu className="w-3.5 h-3.5 text-primary-500" />
            <span>本地模型与预加载</span>
          </div>
          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
            {prepared.model.name}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate" title={prepared.model.digest}>
            预加载耗时 {formatDurationMs(prepared.model.preloadMs)} · digest:{' '}
            {prepared.model.digest.slice(0, 12)}
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 p-4 space-y-2 md:col-span-2">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5 text-indigo-500" />
            <span>实验播放时序协议（服务端冻结参数）</span>
          </div>
          {selectedParadigm === 'block_hold' ? (
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  题目中心展示 (N)
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.questionSeconds} 秒
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  单块响应停留 (M)
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.blockSeconds} 秒
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  题前休息准备 (O)
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.intervalSeconds} 秒
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  题目中心展示 (N)
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.questionSeconds} 秒
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  流式输出速率
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.tokensPerSecond} tok/s
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  打印后等待
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.postStreamWaitSeconds} 秒
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                  题前休息准备 (O)
                </span>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {playback.intervalSeconds} 秒
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 队列题目预览列表 */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <ListOrdered className="w-4 h-4 text-primary-500" />
            <span>待执行任务队列（共 {prepared.items.length} 题，按配置顺序入队）</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1 scrollbar-thin">
          {prepared.items.map((item, index) => (
            <div
              key={item.itemId}
              className="flex items-start gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40"
            >
              <span className="w-6 h-6 rounded-lg bg-primary-100 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100">
                    ID: {item.itemId}
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[11px] bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    {item.task} · {formatLanguageLabel(item.language)} · {item.split}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 truncate">
                    {item.sourceId}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                  {item.question}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
