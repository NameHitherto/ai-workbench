import {
  Activity,
  AlertCircle,
  Brain,
  CheckCircle2,
  Loader2,
  PackageCheck,
  Radio,
  RefreshCw,
  Sliders,
} from 'lucide-react';
import type {
  EegCalibrationState,
  EegCheckReport,
  EegModelKey,
} from '../../types/eeg';
import {
  EEG_MODEL_OPTIONS,
  formatCalibrationStatusMeta,
  isCalibrationReadyForParticipant,
  isCalibrationRunning,
} from './eegHelpers';

interface EegPrepareSectionProps {
  participantId: string;
  checkReport: EegCheckReport;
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
  disabled: boolean;
}

export default function EegPrepareSection({
  participantId,
  checkReport,
  rechecking,
  recheckError,
  onRecheck,
  recordEeg,
  onToggleRecordEeg,
  calibration,
  calibrationSeconds,
  onChangeCalibrationSeconds,
  calibratingRequest,
  calibrationError,
  onStartCalibration,
  enableAnalysis,
  onToggleEnableAnalysis,
  analysisModels,
  onChangeAnalysisModels,
  disabled,
}: EegPrepareSectionProps) {
  const sameParticipantCalibration =
    calibration && calibration.participantId === participantId ? calibration : null;
  const calRunning = isCalibrationRunning(sameParticipantCalibration?.status);
  const calReady = isCalibrationReadyForParticipant(sameParticipantCalibration, participantId);
  const calMeta = formatCalibrationStatusMeta(sameParticipantCalibration?.status);

  const validSeconds =
    typeof sameParticipantCalibration?.lastEvent?.validSeconds === 'number'
      ? sameParticipantCalibration.lastEvent.validSeconds
      : 0;
  const requiredSeconds =
    typeof sameParticipantCalibration?.lastEvent?.requiredSeconds === 'number'
      ? sameParticipantCalibration.lastEvent.requiredSeconds
      : calibrationSeconds;
  const calRatio =
    sameParticipantCalibration?.status === 'fitting' || calReady
      ? 1
      : requiredSeconds > 0
        ? Math.min(1, Math.max(0, validSeconds / requiredSeconds))
        : 0;

  const validDurationInput =
    Number.isInteger(calibrationSeconds) &&
    calibrationSeconds >= 10 &&
    calibrationSeconds <= 300 &&
    calibrationSeconds % 2 === 0;

  const handleToggleModel = (key: EegModelKey) => {
    if (analysisModels.includes(key)) {
      onChangeAnalysisModels(analysisModels.filter((item) => item !== key));
    } else {
      onChangeAnalysisModels([...analysisModels, key]);
    }
  };

  return (
    <div
      data-testid="eeg-prepare-section"
      className="rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/35 dark:bg-indigo-950/15 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Brain className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            EEG 采集系统模块
          </h4>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-indigo-800/60 text-indigo-700 dark:text-indigo-300">
            被试：{participantId}
          </span>
        </div>

        <button
          type="button"
          disabled={disabled || rechecking || calRunning}
          onClick={onRecheck}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {rechecking ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-500" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-primary-500" />
          )}
          <span>{rechecking ? '正在刷新状态…' : '重新校验状态'}</span>
        </button>
      </div>

      {recheckError && (
        <div
          role="alert"
          className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{recheckError}</span>
        </div>
      )}

      {/* 1. 录制 EEG 信号勾选框 */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-4 py-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              aria-label="录制 EEG 信号"
              disabled={disabled}
              checked={recordEeg}
              onChange={(event) => onToggleRecordEeg(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
            />
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
              <Radio className="w-4 h-4 text-rose-500" />
              录制 EEG 信号
            </span>
          </label>

          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
              checkReport.recordingReady
                ? 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
            }`}
          >
            {checkReport.recordingReady ? 'Neusen 录制就绪' : 'Neusen 录制未就绪'}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          勾选后将在点击“开始实验”时调用 Neusen 自动开始录制，实验结束或中断时自动停止录制并将原始 BDF 文件保存位置记录到实验日志。
        </p>

        {checkReport.directory && (
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 break-all">
            保存目录：{checkReport.directory}
          </p>
        )}

        {recordEeg && !checkReport.recordingReady && (
          <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
            {checkReport.controlError ||
              '请确保 Neusen W 已启动、打开单个 Recorder 预览窗口且被试 ID 一致，然后点击右上角“重新校验状态”。'}
          </p>
        )}
      </div>

      {/* 2. ICA 校准功能 */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-4 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-indigo-500" />
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              ICA 校准
            </span>
            <span
              data-testid="eeg-calibration-status"
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                calMeta.tone === 'emerald'
                  ? 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                  : calMeta.tone === 'blue'
                    ? 'bg-sky-50 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300'
                    : calMeta.tone === 'amber'
                      ? 'bg-amber-50 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                      : calMeta.tone === 'rose'
                        ? 'bg-rose-50 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {calMeta.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <span>采集时长（秒）</span>
              <input
                type="number"
                aria-label="ICA 校准时长（秒）"
                min={10}
                max={300}
                step={2}
                disabled={disabled || calibratingRequest || calRunning}
                value={calibrationSeconds}
                onChange={(event) => onChangeCalibrationSeconds(Number(event.target.value))}
                className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono outline-none focus:border-primary-500 disabled:opacity-60"
              />
            </label>

            <button
              type="button"
              disabled={
                disabled ||
                calibratingRequest ||
                calRunning ||
                !checkReport.signalReady ||
                !validDurationInput
              }
              onClick={onStartCalibration}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {calibratingRequest || calRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Activity className="w-3.5 h-3.5" />
              )}
              <span>
                {calRunning ? '校准进行中…' : calReady ? '重新 ICA 校准' : '开始 ICA 校准'}
              </span>
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          每位被试在启用实时走神分析前需完成本次采集会话的 ICA 眼电/心电伪迹校准（10–300 秒偶数，默认 60 秒）。
        </p>

        {!validDurationInput && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            ICA 校准时长必须为 10 到 300 之间的偶数秒。
          </p>
        )}

        {!checkReport.signalReady && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {checkReport.signalError || '实时信号流尚未就绪，开启 DataService 转发并重新校验后可执行 ICA 校准。'}
          </p>
        )}

        {calRunning && (
          <div data-testid="eeg-calibration-progress" className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono text-slate-600 dark:text-slate-300">
              <span>
                {sameParticipantCalibration?.status === 'fitting'
                  ? '已采集足够有效数据，正在拟合 ICA 投影矩阵…'
                  : sameParticipantCalibration?.status === 'gap'
                    ? '信号中断，等待恢复后继续采集…'
                    : `有效信号采集进度：${validSeconds} / ${requiredSeconds} 秒`}
              </span>
              <span>{Math.round(calRatio * 100)}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-[width] duration-300"
                style={{ width: `${Math.max(4, calRatio * 100)}%` }}
              />
            </div>
          </div>
        )}

        {calReady && sameParticipantCalibration && (
          <div
            data-testid="eeg-calibration-ready"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-800/50 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              被试 <strong className="font-mono">{participantId}</strong> ICA 校准已就绪
            </span>
            <span className="font-mono text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
              calibrationId: {sameParticipantCalibration.calibrationId.slice(0, 12)}…
            </span>
          </div>
        )}

        {(calibrationError || sameParticipantCalibration?.status === 'error') && (
          <div
            role="alert"
            className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-900/25 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              {calibrationError ||
                sameParticipantCalibration?.lastEvent?.reason ||
                'ICA 校准失败，请检查电极接触与信号流后重试'}
            </span>
          </div>
        )}
      </div>

      {/* 3. 实时走神分析勾选框 + 模型多选 */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-900 px-4 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              aria-label="走神分析"
              disabled={disabled}
              checked={enableAnalysis}
              onChange={(event) => onToggleEnableAnalysis(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
            />
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
              <Brain className="w-4 h-4 text-purple-500" />
              走神分析
            </span>
          </label>

          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
              checkReport.modelPackage
                ? 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            <PackageCheck className="w-3 h-3" />
            {checkReport.modelPackage ? 'ROAMM 模型包已就绪' : '缺少 ROAMM 模型包'}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          勾选后将在实验运行期间基于服务端受信任模型包（<code className="font-mono">configs/eeg/local/roamm_eeg_models.zip</code>）每 2 秒推送一次实时走神分析结果至界面下方。
        </p>

        {enableAnalysis && (
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                选择推理模型（至少选择 1 个）
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {EEG_MODEL_OPTIONS.map((option) => {
                  const selected = analysisModels.includes(option.key);
                  return (
                    <label
                      key={option.key}
                      className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                        selected
                          ? 'bg-indigo-50/60 dark:bg-indigo-950/30 border-indigo-400 dark:border-indigo-700'
                          : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-700/70 hover:border-indigo-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={`模型 ${option.label}`}
                        disabled={disabled}
                        checked={selected}
                        onChange={() => handleToggleModel(option.key)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                      <div className="min-w-0">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block">
                          {option.label}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                          {option.description}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {!calReady && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                当前被试尚未完成 ICA 校准，请先在上方完成 ICA 校准后再开始实验。
              </p>
            )}
            {analysisModels.length === 0 && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                请至少选择一个走神推理模型。
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
