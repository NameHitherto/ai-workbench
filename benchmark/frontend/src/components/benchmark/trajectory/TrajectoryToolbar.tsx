import { Clock, Search, X } from 'lucide-react';

interface TrajectoryToolbarProps {
  actualDuration: boolean;
  onActualDurationChange: (next: boolean) => void;
  allTurnsCollapsed: boolean;
  onToggleAllTurns: () => void;
  allBlocksCollapsed: boolean;
  onToggleAllBlocks: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  matchCount: number | null;
}

export default function TrajectoryToolbar({
  actualDuration,
  onActualDurationChange,
  allTurnsCollapsed,
  onToggleAllTurns,
  allBlocksCollapsed,
  onToggleAllBlocks,
  searchQuery,
  onSearchQueryChange,
  matchCount,
}: TrajectoryToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label="轨迹工具栏"
      className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={actualDuration}
          title={actualDuration ? '切换为等宽操作块视图' : '切换为实际耗时比例视图'}
          onClick={() => onActualDurationChange(!actualDuration)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            actualDuration
              ? 'bg-primary-50 dark:bg-primary-900/35 border-primary-200 dark:border-primary-800 text-primary-700 dark:text-primary-300'
              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>{actualDuration ? '实际时长' : '等宽视图'}</span>
        </button>

        <button
          type="button"
          aria-pressed={allTurnsCollapsed}
          title={allTurnsCollapsed ? '展开所有轮次' : '收起所有轮次'}
          onClick={onToggleAllTurns}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
        >
          <span className="font-mono text-[11px] leading-none" aria-hidden="true">
            {allTurnsCollapsed ? '⊞' : '⊟'}
          </span>
          <span>轮次</span>
        </button>

        <button
          type="button"
          aria-pressed={allBlocksCollapsed}
          title={allBlocksCollapsed ? '展开助手下的分段展示块与工具调用' : '收起分段展示块与工具调用'}
          onClick={onToggleAllBlocks}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
        >
          <span className="font-mono text-[11px] leading-none" aria-hidden="true">
            {allBlocksCollapsed ? '⊞' : '⊟'}
          </span>
          <span>展示块</span>
        </button>
      </div>

      {/* 实时搜索框 */}
      <div className="relative flex items-center min-w-[190px] sm:w-60">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        <input
          type="search"
          aria-label="搜索轨迹"
          placeholder="搜索提示词、思考、输出…"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          className="w-full pl-8 pr-14 py-1 rounded-md text-xs bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-primary-500"
        />
        {searchQuery && (
          <div className="absolute right-1.5 flex items-center gap-1">
            {matchCount !== null && (
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                {matchCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              aria-label="清空搜索"
              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
