import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Clock,
  Cpu,
  Layers,
  Zap,
} from 'lucide-react';
import type { ExperimentTrace } from '../../../types/benchmarkExperiment';
import { formatDateTime } from '../../../utils/date';
import { formatLanguageLabel } from '../benchmarkHelpers';
import {
  formatDurationMs,
  formatRunStatusMeta,
  formatTaskStatusMeta,
  formatThroughput,
} from '../experimentHelpers';
import TaskTrajectoryViewer from './TaskTrajectoryViewer';

interface ExperimentTraceSectionProps {
  trace: ExperimentTrace;
}

export default function ExperimentTraceSection({ trace }: ExperimentTraceSectionProps) {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const viewerAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectedIndex(0);
  }, [trace.runId]);

  const runStatus = formatRunStatusMeta(trace.status);
  const selectedItem = trace.items[selectedIndex] ?? null;

  const handleCardClick = (index: number) => {
    setSelectedIndex(index);
    window.requestAnimationFrame(() => {
      viewerAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  return (
    <div className="space-y-6">
      {/* 实验总体清单横幅 */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                实验运行记录
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  runStatus.tone === 'emerald'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/35 dark:text-emerald-300'
                    : runStatus.tone === 'amber'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/35 dark:text-amber-300'
                      : 'bg-rose-50 text-rose-700 dark:bg-rose-900/35 dark:text-rose-300'
                }`}
              >
                {runStatus.label}（{trace.status}）
              </span>
              <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                runId: {trace.runId}
              </span>
              {trace.participantId && (
                <span className="break-all text-xs font-mono text-slate-600 dark:text-slate-300">
                  被试 ID {trace.participantId}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatDateTime(trace.startedAt)} → {formatDateTime(trace.finishedAt)} · 模型{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {trace.model?.name || trace.config.model?.name || 'unknown'}
              </strong>{' '}
              （预加载 {formatDurationMs(trace.model?.preloadMs)}）
            </p>
          </div>

          {trace.summary && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium">
                总计 {trace.summary.total}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 font-medium">
                成功 {trace.summary.succeeded}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 font-medium">
                失败 {trace.summary.failed}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 font-medium">
                跳过 {trace.summary.skipped}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-mono">
                总耗时 {formatDurationMs(trace.elapsedMs)}
              </span>
            </div>
          )}
        </div>

        {trace.eeg && (trace.eeg.recordingEnabled || trace.eeg.analysisEnabled) && (
          <div
            data-testid="trace-eeg-summary"
            className="rounded-xl border border-indigo-200/70 dark:border-indigo-800/50 bg-indigo-50/40 dark:bg-indigo-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Brain className="w-4 h-4 text-indigo-500 shrink-0" />
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                脑电原始信号：
              </span>
              <span className="font-mono text-slate-700 dark:text-slate-200 break-all">
                {trace.eeg.recordingEnabled
                  ? trace.eeg.filePath || trace.eeg.directory || '未核实文件路径'
                  : '未开启录制'}
              </span>
              {trace.eeg.fileVerified === true && (
                <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                  已核验
                </span>
              )}
            </div>
            {trace.eeg.analysisEnabled && trace.eeg.analysisModels.length > 0 && (
              <span className="font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
                走神分析模型：{trace.eeg.analysisModels.join(', ')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 所有任务的预览卡片网格 */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary-500" />
            <span>任务执行预览卡片（点击卡片切换下方运行轨迹视图）</span>
          </h4>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {trace.items.map((item, idx) => {
            const selected = idx === selectedIndex;
            const statusMeta = formatTaskStatusMeta(item.status);
            const firstRound = item.rounds[0];
            const elapsedMs = firstRound?.timing?.elapsedMs ?? firstRound?.usage?.elapsedMs ?? null;
            const ttftMs =
              firstRound?.timing?.firstChunkMs ?? firstRound?.usage?.firstChunkMs ?? null;
            const blockCount =
              firstRound?.timing?.blockCount ?? firstRound?.blocks?.length ?? 0;
            const tps = firstRound?.timing?.tokensPerSecond ?? null;
            const answerSnippet =
              firstRound?.response?.content?.trim() ||
              item.error ||
              firstRound?.error ||
              (item.status === 'SKIPPED' ? '未执行（已跳过）' : '无正文输出');

            return (
              <button
                key={item.itemId}
                type="button"
                onClick={() => handleCardClick(idx)}
                className={`text-left rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 cursor-pointer ${
                  selected
                    ? 'bg-primary-50/40 dark:bg-primary-950/25 border-primary-500 ring-2 ring-primary-500/25 shadow-sm'
                    : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-700/80 hover:border-primary-300 dark:hover:border-primary-700 shadow-xs'
                }`}
              >
                <div className="space-y-2.5 w-full">
                  {/* 卡片头 */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-primary-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100">
                        ID: {item.itemId}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 truncate">
                        {item.task} · {formatLanguageLabel(item.language)} · {item.split}
                      </span>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                        statusMeta.tone === 'emerald'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : statusMeta.tone === 'rose'
                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      }`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* 题干摘要 */}
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2 leading-relaxed">
                    {item.question}
                  </p>

                  {/* 回答或错误预览 */}
                  <div
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono truncate ${
                      item.status === 'FAILED'
                        ? 'bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {answerSnippet}
                  </div>
                </div>

                {/* 底部四个核心性能指标 */}
                <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400 w-full">
                  <div className="inline-flex items-center gap-1 whitespace-nowrap" title="首 Token 延迟 (TTFT)">
                    <Zap className="w-3 h-3 text-purple-500 shrink-0" />
                    <span>{formatDurationMs(ttftMs)}</span>
                  </div>
                  <div className="inline-flex items-center gap-1 whitespace-nowrap" title="单题总耗时">
                    <Clock className="w-3 h-3 text-blue-500 shrink-0" />
                    <span>{formatDurationMs(elapsedMs)}</span>
                  </div>
                  <div className="inline-flex items-center gap-1 whitespace-nowrap" title="展示块数量">
                    <Activity className="w-3 h-3 text-teal-500 shrink-0" />
                    <span>{blockCount} 块</span>
                  </div>
                  <div className="inline-flex items-center gap-1 whitespace-nowrap" title="解码吞吐量">
                    <Cpu className="w-3 h-3 text-amber-500 shrink-0" />
                    <span>{formatThroughput(tps)}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 选中任务的 DeepSeek-Harness 风格运行轨迹检查器 */}
      {selectedItem && (
        <div ref={viewerAnchorRef}>
          <TaskTrajectoryViewer
            item={selectedItem}
            itemIndex={selectedIndex}
            totalItems={trace.items.length}
            templates={trace.templates}
            config={trace.config}
            modelName={trace.model?.name}
            onPrevItem={selectedIndex > 0 ? () => setSelectedIndex((i) => i - 1) : undefined}
            onNextItem={
              selectedIndex < trace.items.length - 1
                ? () => setSelectedIndex((i) => i + 1)
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
