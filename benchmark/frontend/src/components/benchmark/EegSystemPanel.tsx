import {
  Activity,
  AlertCircle,
  Brain,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Loader2,
  PackageCheck,
  PlayCircle,
  Radio,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { EegCheckReport } from '../../types/eeg';
import { isValidWindowsInstallDir } from './eegHelpers';

interface EegSystemPanelProps {
  installDir: string;
  onChangeInstallDir: (value: string) => void;
  checkReport: EegCheckReport | null;
  checking: boolean;
  checkError: string;
  launching: boolean;
  launchMessage: string;
  launchError: string;
  locked: boolean;
  onCheck: (confirmCapFor?: string) => void;
  onLaunch: () => void;
}

export default function EegSystemPanel({
  installDir,
  onChangeInstallDir,
  checkReport,
  checking,
  checkError,
  launching,
  launchMessage,
  launchError,
  locked,
  onCheck,
  onLaunch,
}: EegSystemPanelProps) {
  const trimmedDir = installDir.trim();
  const validDir = isValidWindowsInstallDir(trimmedDir);
  const checkPassed = Boolean(checkReport?.controllerOnline);
  const fullyReady = Boolean(
    checkReport?.controllerOnline &&
      checkReport.recordingReady &&
      checkReport.signalReady,
  );
  const busy = checking || launching;

  const statusBadge = (() => {
    if (!checkReport) {
      return {
        label: '未校验',
        className:
          'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
      };
    }
    if (!checkReport.controllerOnline) {
      return {
        label: '控制工具离线',
        className:
          'bg-amber-50 dark:bg-amber-900/35 text-amber-700 dark:text-amber-300',
      };
    }
    if (fullyReady) {
      return {
        label: '已校验 · 采集与信号就绪',
        className:
          'bg-emerald-50 dark:bg-emerald-900/35 text-emerald-700 dark:text-emerald-300',
      };
    }
    return {
      label: '已校验 · 请核对采集状态',
      className:
        'bg-sky-50 dark:bg-sky-900/35 text-sky-700 dark:text-sky-300',
    };
  })();

  return (
    <section
      aria-label="EEG 采集系统"
      data-testid="eeg-system-panel"
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Brain className="w-4 h-4 text-primary-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              EEG 采集系统
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusBadge.className}`}
            >
              {statusBadge.label}
            </span>
          </div>
        </div>
      </div>

      {/* 安装目录输入 + 检验连通性 + 启动采集系统 */}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex-1 min-w-[18rem] flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          <FolderOpen className="w-4 h-4 text-primary-500 shrink-0" />
          <span className="shrink-0">系统根目录</span>
          <input
            type="text"
            autoComplete="off"
            aria-label="EEG 采集系统根目录"
            aria-invalid={Boolean(trimmedDir) && !validDir}
            disabled={locked || busy}
            value={installDir}
            onChange={(event) => onChangeInstallDir(event.target.value)}
            placeholder="例如 C:\Program Files (x86)\Neuracle\Neusen W"
            className="flex-1 min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-normal font-mono outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-70"
          />
        </label>

        <button
          type="button"
          disabled={locked || busy || !validDir}
          onClick={() => onCheck()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white shadow-sm shadow-primary-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {checking ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          <span>{checking ? '正在校验…' : '检验连通性'}</span>
        </button>

        <button
          type="button"
          disabled={locked || busy || !checkPassed}
          onClick={onLaunch}
          title={
            checkPassed
              ? '通过本地控制工具打开 Neusen W 采集系统'
              : '请先完成连通性校验'
          }
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {launching ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <PlayCircle className="w-4 h-4" />
          )}
          <span>{launching ? '正在启动…' : '启动采集系统'}</span>
        </button>
      </div>

      {trimmedDir && !validDir && (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          请输入有效的 Windows 绝对路径（例如 C:\Program Files (x86)\Neuracle\Neusen W），路径中不能包含 ..。
        </p>
      )}

      {checkError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{checkError}</span>
        </div>
      )}

      {launchError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{launchError}</span>
        </div>
      )}

      {launchMessage && (
        <div
          data-testid="eeg-launch-feedback"
          className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-200"
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{launchMessage}</span>
        </div>
      )}

      {/* 校验结果展示 */}
      {checkReport && !checkReport.controllerOnline && (
        <div
          data-testid="eeg-offline-notice"
          className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200"
        >
          <WifiOff className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">
              {checkReport.reason || 'Neusen 本地控制工具离线'}
            </p>
            <p className="text-amber-700 dark:text-amber-300 font-mono break-all">
              请在采集机交互会话中运行：uv run --script benchmark/tools/neusen_control.py &quot;
              {trimmedDir || 'C:\\Program Files (x86)\\Neuracle\\Neusen W'}&quot; --unit uV
            </p>
          </div>
        </div>
      )}

      {checkReport && checkReport.controllerOnline && (
        <div
          data-testid="eeg-status-grid"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
        >
          {/* 1. 控制工具与采集设备 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 px-3.5 py-3 space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                本地控制工具
              </span>
              <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                在线
              </span>
            </div>
            <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
              {checkReport.device || '未知设备'} · {checkReport.cap || '未知电极帽'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {checkReport.rate ? `${checkReport.rate} Hz` : '—'} · 端口{' '}
              {checkReport.port ?? '—'} · 单位 {checkReport.unit || '—'}
            </p>
          </div>

          {/* 2. 录制控制就绪状态 */}
          <div
            className={`rounded-xl border px-3.5 py-3 space-y-1 ${
              checkReport.recordingReady
                ? 'border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-amber-200/80 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Radio className="w-3.5 h-3.5 text-primary-500" />
                录制控制状态
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                  checkReport.recordingReady
                    ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                }`}
              >
                {checkReport.recordingReady ? '录制就绪' : '待启动 / 未就绪'}
              </span>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              {checkReport.recordingReady
                ? 'Recorder 窗口已连接且可响应录制指令'
                : checkReport.controlError || '请先启动 Neusen W 并打开单个 Recorder 预览窗口'}
            </p>
          </div>

          {/* 3. 实时信号流 */}
          <div
            className={`rounded-xl border px-3.5 py-3 space-y-1 ${
              checkReport.signalReady
                ? 'border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-amber-200/80 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Activity className="w-3.5 h-3.5 text-indigo-500" />
                实时信号流
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                  checkReport.signalReady
                    ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                }`}
              >
                {checkReport.signalReady
                  ? '信号正常'
                  : checkReport.streamValid
                    ? '已收到数据 · 待核对'
                    : checkReport.streamValid === false
                      ? '全导检测未通过'
                      : '未确认信号'}
              </span>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              {checkReport.signalReady
                ? `64 导原始信号连续（导联：${checkReport.montage || 'EEGCap64-V3.0'}）`
                : checkReport.signalError || '请在 Recorder 的 DataService 中开启全导转发'}
            </p>
            {checkReport.streamValid && checkReport.savedMontage && (checkReport.canConfirmCap || checkReport.capConfirmed) && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                磁盘配置为 {checkReport.savedMontage}，{checkReport.capConfirmed
                  ? '本次会话已按核对结果使用全导。'
                  : '可能与当前转发设置不同。'}
              </p>
            )}
            {checkReport.canConfirmCap && checkReport.session && (
              <button
                type="button"
                disabled={locked || busy}
                onClick={() => onCheck(checkReport.session)}
                className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-900 dark:text-amber-100"
              >
                已核对全导与原始参考，重新检测
              </button>
            )}
            {!checkReport.streamValid && checkReport.missingChannels && checkReport.missingChannels.length > 0 && (
              <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 truncate">
                磁盘配置缺少：{checkReport.missingChannels.slice(0, 6).join(', ')}
                {checkReport.missingChannels.length > 6
                  ? ` 等 ${checkReport.missingChannels.length} 导`
                  : ''}
              </p>
            )}
          </div>

          {/* 4. 脑电保存目录 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 px-3.5 py-3 space-y-1 sm:col-span-2">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <HardDrive className="w-3.5 h-3.5 text-slate-500" />
                原始脑电数据保存目录
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                  checkReport.writable
                    ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300'
                }`}
              >
                {checkReport.writable ? '目录可写' : '目录不可写'}
              </span>
            </div>
            <p
              className="text-xs font-mono text-slate-700 dark:text-slate-200 break-all"
              title={checkReport.directory}
            >
              {checkReport.directory || '—'}
            </p>
          </div>

          {/* 5. ROAMM 模型包 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 px-3.5 py-3 space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <PackageCheck className="w-3.5 h-3.5 text-purple-500" />
                走神推理模型包
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                  checkReport.modelPackage
                    ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {checkReport.modelPackage ? '已就绪' : '未放置'}
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              configs/eeg/local/roamm_eeg_models.zip
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
