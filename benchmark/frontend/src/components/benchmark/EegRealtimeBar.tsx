import {
  Activity,
  AlertTriangle,
  Brain,
  Loader2,
  Radio,
} from 'lucide-react';
import type { EegAnalysisEvent, EegModelKey } from '../../types/eeg';
import { formatModelLabel, isModelScoreMap } from './eegHelpers';

export interface EegRealtimeAlert {
  kind: 'quality' | 'gap' | 'error';
  message: string;
}

interface EegRealtimeBarProps {
  recordingEnabled: boolean;
  analysisEnabled: boolean;
  models: EegModelKey[];
  streamStatus: 'connecting' | 'loading' | 'running' | 'error' | 'stopped';
  latestPrediction: EegAnalysisEvent | null;
  latestAlert: EegRealtimeAlert | null;
}

export default function EegRealtimeBar({
  recordingEnabled,
  analysisEnabled,
  models,
  streamStatus,
  latestPrediction,
  latestAlert,
}: EegRealtimeBarProps) {
  if (!recordingEnabled && !analysisEnabled) {
    return null;
  }

  const scores =
    latestPrediction && isModelScoreMap(latestPrediction.models)
      ? latestPrediction.models
      : null;

  const statusMeta = (() => {
    switch (streamStatus) {
      case 'connecting':
        return { label: '连接分析流…', tone: 'blue' as const };
      case 'loading':
        return { label: '模型加载中…', tone: 'blue' as const };
      case 'running':
        return { label: '实时走神分析中', tone: 'emerald' as const };
      case 'error':
        return { label: '分析异常', tone: 'rose' as const };
      case 'stopped':
        return { label: '分析已停止', tone: 'slate' as const };
    }
  })();

  return (
    <aside
      aria-label="实时脑电走神分析状态"
      data-testid="eeg-realtime-bar"
      className="pointer-events-none fixed bottom-3 left-4 right-4 z-[110] flex justify-center"
    >
      <div className="pointer-events-auto w-full max-w-4xl rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/92 dark:bg-slate-900/90 backdrop-blur-md shadow-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* 左侧状态徽标 */}
        <div className="flex flex-wrap items-center gap-2.5">
          {recordingEnabled && (
            <span
              data-testid="eeg-recording-indicator"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/60"
            >
              <Radio className="w-3.5 h-3.5 animate-pulse" />
              EEG 录制中
            </span>
          )}

          {analysisEnabled && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                statusMeta.tone === 'emerald'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : statusMeta.tone === 'rose'
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                    : statusMeta.tone === 'blue'
                      ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {streamStatus === 'connecting' || streamStatus === 'loading' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Brain className="w-3.5 h-3.5" />
              )}
              {statusMeta.label}
            </span>
          )}
        </div>

        {/* 右侧实时预测分数与状态提示 */}
        {analysisEnabled && (
          <div className="flex flex-wrap items-center gap-2.5">
            {scores ? (
              <div className="flex flex-wrap items-center gap-2">
                {models.map((key) => {
                  const item = scores[key];
                  if (!item) {
                    return null;
                  }
                  return (
                    <div
                      key={key}
                      data-testid={`eeg-model-score-${key}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-mono ${
                        item.mw
                          ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300/80 dark:border-amber-700/70 text-amber-800 dark:text-amber-200'
                          : 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                      }`}
                    >
                      <span className="font-sans font-semibold">{formatModelLabel(key)}</span>
                      <span>{(item.score * 100).toFixed(0)}%</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[11px] font-sans font-bold ${
                          item.mw
                            ? 'bg-amber-500 text-white'
                            : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {item.mw ? '走神' : '专注'}
                      </span>
                    </div>
                  );
                })}
                {typeof latestPrediction?.latencyMs === 'number' && (
                  <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 inline-flex items-center gap-1">
                    <Activity className="w-3 h-3" />
                    {latestPrediction.latencyMs}ms
                  </span>
                )}
              </div>
            ) : (
              !latestAlert && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {streamStatus === 'loading' || streamStatus === 'connecting'
                    ? '正在等待模型就绪与首个 2 秒有效脑电窗口…'
                    : '等待首个有效脑电窗口输出…'}
                </span>
              )
            )}

            {latestAlert && (
              <span
                data-testid="eeg-realtime-alert"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium ${
                  latestAlert.kind === 'error'
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{latestAlert.message}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
