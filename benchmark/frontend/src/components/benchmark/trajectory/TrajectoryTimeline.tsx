import { useState } from 'react';
import type { TrajectoryTimelineSpan } from '../experimentHelpers';
import { formatDurationMs } from '../experimentHelpers';

interface TrajectoryTimelineProps {
  spans: TrajectoryTimelineSpan[];
  totalDurationMs: number;
  actualDuration: boolean;
  selectedRecordId: string | null;
  matchedRecordIds: ReadonlySet<string> | null;
  onSelectRecord: (recordId: string) => void;
}

const LANE_LABELS = ['输入', '推理', '展示块'] as const;

export default function TrajectoryTimeline({
  spans,
  totalDurationMs,
  actualDuration,
  selectedRecordId,
  matchedRecordIds,
  onSelectRecord,
}: TrajectoryTimelineProps) {
  const [hoveredSpan, setHoveredSpan] = useState<TrajectoryTimelineSpan | null>(null);

  return (
    <div className="relative border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90 select-none">
      <div className="grid grid-cols-[54px_minmax(0,1fr)] h-[68px] overflow-hidden">
        {/* 左侧三泳道标签栏 */}
        <div className="relative border-r border-slate-200/80 dark:border-slate-800 text-[10px] font-medium text-slate-400 dark:text-slate-500">
          {LANE_LABELS.map((label, idx) => (
            <span
              key={label}
              className="absolute right-1.5 flex items-center justify-end h-2.5 leading-none"
              style={{ top: `${8 + idx * 15}px` }}
            >
              {label}
            </span>
          ))}
        </div>

        {/* 右侧时间轴画布 */}
        <div className="relative overflow-hidden px-2">
          {spans.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
              本题无模型请求时间线
            </div>
          ) : (
            <>
              {/* 泳道基线导轨 */}
              {[0, 1, 2].map((laneIdx) => (
                <div
                  key={laneIdx}
                  className="absolute left-2 right-2 h-px bg-slate-200/60 dark:bg-slate-800/80 pointer-events-none"
                  style={{ top: `${12 + laneIdx * 15}px` }}
                />
              ))}

              {/* 时间线 Span 色块 */}
              <div className="absolute inset-y-0 left-2 right-2">
                {spans.map((span) => {
                  const left = actualDuration ? span.leftPercent : span.equalLeftPercent;
                  const width = actualDuration ? span.widthPercent : span.equalWidthPercent;
                  const isCurrent = selectedRecordId === span.recordId;
                  const isHovered = hoveredSpan?.id === span.id;
                  const isSearchDimmed =
                    matchedRecordIds !== null && !matchedRecordIds.has(span.recordId);

                  const backgroundStyle = (() => {
                    if (span.isError) {
                      return { background: '#e11d48' };
                    }
                    if (span.kind === 'user') {
                      return { background: '#10b981' };
                    }
                    if (span.kind === 'assistant') {
                      if (span.ttftPercent != null) {
                        return {
                          background: `linear-gradient(to right, rgba(168, 85, 247, 0.42) 0%, rgba(168, 85, 247, 0.42) ${span.ttftPercent}%, #9333ea ${span.ttftPercent}%, #db2777 100%)`,
                        };
                      }
                      return { background: 'linear-gradient(to right, #9333ea, #db2777)' };
                    }
                    if (span.kind === 'thinking_block') {
                      return { background: '#6366f1' };
                    }
                    if (span.kind === 'tool') {
                      return { background: '#d97706' };
                    }
                    return { background: '#0d9488' };
                  })();

                  return (
                    <button
                      key={span.id}
                      type="button"
                      aria-label={span.tooltip}
                      onMouseEnter={() => setHoveredSpan(span)}
                      onMouseLeave={() =>
                        setHoveredSpan((curr) => (curr?.id === span.id ? null : curr))
                      }
                      onFocus={() => setHoveredSpan(span)}
                      onBlur={() =>
                        setHoveredSpan((curr) => (curr?.id === span.id ? null : curr))
                      }
                      onClick={() => onSelectRecord(span.recordId)}
                      className={`absolute h-[9px] rounded-[2px] transition-all cursor-pointer focus:outline-none ${
                        isCurrent
                          ? 'z-20 ring-2 ring-primary-500 ring-offset-1 ring-offset-slate-50 dark:ring-offset-slate-900 opacity-100'
                          : isHovered
                            ? 'z-10 ring-1 ring-primary-400 opacity-100'
                            : isSearchDimmed
                              ? 'opacity-15'
                              : 'opacity-85 hover:opacity-100'
                      }`}
                      style={{
                        top: `${8 + span.lane * 15}px`,
                        left: `${left}%`,
                        width: `max(4px, ${width}%)`,
                        ...backgroundStyle,
                      }}
                    />
                  );
                })}
              </div>

              {/* 右下角总跨度刻度 */}
              {actualDuration && totalDurationMs > 0 && (
                <span className="absolute right-2.5 bottom-0.5 text-[10px] font-mono text-slate-400 dark:text-slate-500 pointer-events-none">
                  {formatDurationMs(totalDurationMs)}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* 悬停时钟详情浮条 */}
      {hoveredSpan && (
        <div className="px-3 py-1 border-t border-slate-200/70 dark:border-slate-800 bg-white/95 dark:bg-slate-950/90 text-[11px] font-mono text-slate-600 dark:text-slate-300 flex items-center justify-between gap-3">
          <span className="truncate">{hoveredSpan.tooltip}</span>
          {hoveredSpan.kind === 'assistant' && hoveredSpan.ttftPercent != null && (
            <span className="text-[10px] text-purple-600 dark:text-purple-300 shrink-0">
              浅色段: TTFT · 深色段: 解码生成
            </span>
          )}
        </div>
      )}
    </div>
  );
}
