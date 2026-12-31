import type {
  EegCalibrationStatus,
  EegCheckReport,
  EegCalibrationState,
  EegModelKey,
  EegModelScore,
  EegRecordingState,
} from '../../types/eeg';

export interface EegModelOption {
  key: EegModelKey;
  label: string;
  description: string;
}

export const EEG_MODEL_OPTIONS: ReadonlyArray<EegModelOption> = [
  {
    key: 'classic',
    label: 'Classic',
    description: '传统频谱特征基线模型',
  },
  {
    key: 'labram',
    label: 'LaBraM',
    description: '大规模脑电基础模型',
  },
  {
    key: 'cbramod',
    label: 'CBraMod',
    description: '脑电基础表示模型',
  },
];

export const DEFAULT_EEG_MODELS: EegModelKey[] = ['classic', 'labram', 'cbramod'];
export const DEFAULT_EEG_INSTALL_DIR = 'C:\\Program Files (x86)\\Neuracle\\Neusen W';
export const DEFAULT_CALIBRATION_SECONDS = 60;

export function isValidWindowsInstallDir(raw: string): boolean {
  const value = raw.trim();
  if (value.length < 3 || value.length > 512) {
    return false;
  }
  if (!/^[A-Za-z]:[\\/]/.test(value)) {
    return false;
  }
  const parts = value.split(/[\\/]+/);
  return !parts.includes('..');
}

export function isCalibrationRunning(status?: EegCalibrationStatus | null): boolean {
  return (
    status === 'starting' ||
    status === 'calibrating' ||
    status === 'fitting' ||
    status === 'gap'
  );
}

export function isCalibrationReadyForParticipant(
  calibration: EegCalibrationState | null,
  participantId: string,
): boolean {
  return Boolean(
    calibration &&
      calibration.status === 'ready' &&
      calibration.participantId === participantId &&
      calibration.calibrationId,
  );
}

export function formatCalibrationStatusMeta(status?: EegCalibrationStatus | null): {
  label: string;
  tone: 'slate' | 'blue' | 'amber' | 'emerald' | 'rose';
} {
  switch (status) {
    case 'starting':
      return { label: '启动中', tone: 'blue' };
    case 'calibrating':
      return { label: '采集校准数据', tone: 'blue' };
    case 'fitting':
      return { label: '拟合 ICA 矩阵', tone: 'blue' };
    case 'gap':
      return { label: '信号波动等待恢复', tone: 'amber' };
    case 'ready':
      return { label: '校准完成', tone: 'emerald' };
    case 'invalid':
      return { label: '校准已失效，请重新校准', tone: 'amber' };
    case 'stopped':
      return { label: '已停止', tone: 'slate' };
    case 'error':
      return { label: '校准失败', tone: 'rose' };
    default:
      return { label: '未校准', tone: 'slate' };
  }
}

export function formatEegQualityReason(reason?: string | null): string {
  switch (reason) {
    case 'warmup':
      return '滤波器预热中';
    case 'flatline':
      return '检测到导联平线';
    case 'non_finite':
      return '信号含非有限值';
    case 'saturated':
      return '放大器信号饱和';
    case 'extreme_amplitude':
      return '原始幅值过大';
    case 'residual_artifact':
      return '去伪迹后残留幅值超阈值';
    default:
      return reason ? `信号质量过滤（${reason}）` : '信号质量过滤';
  }
}

export function formatEegGapReason(reason?: string | null): string {
  switch (reason) {
    case 'disconnected':
      return 'DataService TCP 连接中断，正在重试';
    case 'backlog':
      return '实时处理积压，已跳过旧窗口';
    case 'sample_timing':
      return '采样帧到达节拍异常，正在重新预热';
    case 'lost':
      return '信号源连续断开，任务已终止';
    default:
      return reason ? `信号中断（${reason}）` : '信号中断';
  }
}

export function formatModelLabel(key: string): string {
  return EEG_MODEL_OPTIONS.find((item) => item.key === key)?.label ?? key;
}

export function isModelScoreMap(
  models: unknown,
): models is Record<string, EegModelScore> {
  if (!models || typeof models !== 'object' || Array.isArray(models)) {
    return false;
  }
  return Object.values(models).every(
    (entry) =>
      entry !== null &&
      typeof entry === 'object' &&
      typeof (entry as EegModelScore).score === 'number' &&
      typeof (entry as EegModelScore).mw === 'boolean',
  );
}

export interface EegStartValidationInput {
  eegChecked: boolean;
  checkReport: EegCheckReport | null;
  participantId: string;
  recordEeg: boolean;
  enableAnalysis: boolean;
  calibration: EegCalibrationState | null;
  analysisModels: ReadonlyArray<EegModelKey>;
}

export function getEegStartBlocker(input: EegStartValidationInput): string | null {
  if (!input.eegChecked || !input.checkReport) {
    return null;
  }
  if (isCalibrationRunning(input.calibration?.status)) {
    return 'ICA 校准正在进行中，请等待校准完成后再开始实验';
  }
  if (input.recordEeg && !input.checkReport.recordingReady) {
    return (
      input.checkReport.controlError ||
      'Neusen 录制尚未就绪，请打开 Recorder 预览窗口并重新校验连通性'
    );
  }
  if (input.enableAnalysis) {
    if (!input.checkReport.signalReady) {
      return (
        input.checkReport.signalError ||
        'EEG 实时信号流尚未就绪，请确认 DataService 全导转发并重新校验'
      );
    }
    if (!input.checkReport.modelPackage) {
      return '服务端未检测到 ROAMM 模型包（configs/eeg/local/roamm_eeg_models.zip）';
    }
    if (!isCalibrationReadyForParticipant(input.calibration, input.participantId)) {
      return '启用实时走神分析前，请先完成当前被试的 ICA 校准';
    }
    if (input.analysisModels.length === 0) {
      return '请至少选择一个走神分析推理模型';
    }
  }
  return null;
}

export function extractRecordingFromErrorData(
  rawData?: Record<string, unknown> | null,
): Partial<EegRecordingState> | null {
  if (!rawData || typeof rawData !== 'object') {
    return null;
  }
  const rec = rawData.recording;
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return null;
  }
  return rec as Partial<EegRecordingState>;
}
