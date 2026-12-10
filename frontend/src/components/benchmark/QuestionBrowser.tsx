import { useEffect, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Database,
  Filter,
  Loader2,
  Search,
  Tag,
  X,
} from 'lucide-react';
import type {
  BenchmarkDataset,
  BenchmarkItemPage,
  BenchmarkTagCount,
} from '../../types/benchmark';
import {
  getTrialOutcomeBadge,
  sortDatasetsForDisplay,
  type StatusTone,
} from './benchmarkHelpers';

export type EvaluatedFilter = 'all' | 'evaluated' | 'unevaluated';

interface QuestionBrowserProps {
  datasets: BenchmarkDataset[];
  selectedDatasetId: number | null;
  onSelectDataset: (datasetId: number) => void;
  tags: BenchmarkTagCount[];
  selectedTag: string;
  onSelectTag: (tag: string) => void;
  keyword: string;
  onKeywordChange: (keyword: string) => void;
  evaluatedFilter: EvaluatedFilter;
  onEvaluatedFilterChange: (value: EvaluatedFilter) => void;
  pageData: BenchmarkItemPage | null;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  selectedItemId: number | null;
  onSelectItem: (itemId: number) => void;
  loading: boolean;
  error: string;
  onGoToImportTab: () => void;
}

const BADGE_CLASSES: Record<StatusTone, string> = {
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
};

const EVALUATED_OPTIONS: Array<{ value: EvaluatedFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'evaluated', label: '已作答' },
  { value: 'unevaluated', label: '未作答' },
];

export default function QuestionBrowser({
  datasets,
  selectedDatasetId,
  onSelectDataset,
  tags,
  selectedTag,
  onSelectTag,
  keyword,
  onKeywordChange,
  evaluatedFilter,
  onEvaluatedFilterChange,
  pageData,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  selectedItemId,
  onSelectItem,
  loading,
  error,
  onGoToImportTab,
}: QuestionBrowserProps) {
  const [draftKeyword, setDraftKeyword] = useState(keyword);

  useEffect(() => {
    setDraftKeyword(keyword);
  }, [keyword]);

  const sortedDatasets = sortDatasetsForDisplay(datasets);
  const availableDatasets = sortedDatasets.filter((d) => d.itemCount > 0);
  const items = pageData?.items ?? [];
  const total = pageData?.total ?? 0;
  const totalPages = pageData?.totalPages ?? 0;

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onKeywordChange(draftKeyword.trim());
  };

  const handleClearSearch = () => {
    setDraftKeyword('');
    onKeywordChange('');
  };

  if (availableDatasets.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-8 text-center shadow-sm">
        <Database className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-800 dark:text-white">
          尚未导入任何题库
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 mb-4">
          请先在“数据集”标签页导入 LogiQA 2.0 测试集（推荐 MRC en/zh test）。
        </p>
        <button
          type="button"
          onClick={onGoToImportTab}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium bg-primary-600 hover:bg-primary-700 text-white transition-colors"
        >
          去导入数据集
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden h-[calc(100vh-14.5rem)] min-h-[540px]">
      {/* 筛选区域 */}
      <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
        {/* 数据集选择 */}
        <div>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-400 block mb-1">
            数据集
          </label>
          <select
            value={selectedDatasetId ?? ''}
            onChange={(e) => onSelectDataset(Number(e.target.value))}
            className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
          >
            {availableDatasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>
                {dataset.displayName} ({dataset.itemCount.toLocaleString()} 题)
              </option>
            ))}
          </select>
        </div>

        {/* 关键词搜索 */}
        <form onSubmit={handleSearchSubmit} className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={draftKeyword}
            onChange={(e) => setDraftKeyword(e.target.value)}
            placeholder="搜索题干、上下文或题目 ID（回车）"
            className="w-full pl-9 pr-8 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
          />
          {draftKeyword && (
            <button
              type="button"
              onClick={handleClearSearch}
              aria-label="清空关键词"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>

        {/* 标签与作答状态筛选 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[160px] relative">
            <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={selectedTag}
              onChange={(e) => onSelectTag(e.target.value)}
              disabled={tags.length === 0}
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
            >
              <option value="">
                {tags.length === 0 ? '该数据集无推理类型标签' : '全部推理类型'}
              </option>
              {tags.map((item) => (
                <option key={item.tag} value={item.tag}>
                  {item.tag} ({item.count})
                </option>
              ))}
            </select>
          </div>

          <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
            {EVALUATED_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onEvaluatedFilterChange(opt.value)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  evaluatedFilter === opt.value
                    ? 'bg-white dark:bg-slate-700 text-primary-600 dark:text-primary-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 列表主体 */}
      <div className="flex-1 min-h-0 relative">
        {error ? (
          <div className="p-6 text-center text-sm text-rose-600 dark:text-rose-400 flex flex-col items-center gap-2">
            <AlertCircle className="w-5 h-5" />
            <span>{error}</span>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-6 h-6 text-primary-500 animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full px-6 text-center text-slate-400 dark:text-slate-500">
            <Filter className="w-7 h-7 mb-2 opacity-60" />
            <p className="text-sm">当前筛选条件下没有匹配的题目</p>
          </div>
        ) : (
          <Virtuoso
            style={{ height: '100%' }}
            data={items}
            itemContent={(_index, item) => {
              const selected = item.id === selectedItemId;
              const trialBadge = item.latestTrial
                ? getTrialOutcomeBadge(item.latestTrial)
                : null;

              return (
                <div className="px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all ${
                      selected
                        ? 'bg-primary-50/80 dark:bg-primary-900/25 border-primary-300 dark:border-primary-700 shadow-xs'
                        : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800 hover:border-slate-200 dark:hover:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-primary-600 dark:text-primary-400 font-mono">
                          #{item.seqNo}
                        </span>
                        <span className="text-xs text-slate-400 dark:text-slate-500 font-mono truncate">
                          ID:{item.sourceId}
                        </span>
                      </div>
                      {trialBadge && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${BADGE_CLASSES[trialBadge.tone]}`}
                        >
                          {trialBadge.label}
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                      {item.questionPreview || item.contextPreview}
                    </p>

                    {item.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mt-2">
                        {item.tags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="px-1.5 py-0.5 rounded text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[160px]"
                          >
                            {tag}
                          </span>
                        ))}
                        {item.tags.length > 2 && (
                          <span className="text-[11px] text-slate-400">
                            +{item.tags.length - 2}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                </div>
              );
            }}
          />
        )}

        {loading && items.length > 0 && (
          <div className="absolute inset-0 bg-white/50 dark:bg-slate-900/50 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-5 h-5 text-primary-500 animate-spin" />
          </div>
        )}
      </div>

      {/* 分页脚 */}
      <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-2">
          <span>共 {total.toLocaleString()} 题</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="每页条数"
            className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <option value={20}>20/页</option>
            <option value={50}>50/页</option>
            <option value={100}>100/页</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page <= 0 || loading}
            onClick={() => onPageChange(page - 1)}
            aria-label="上一页"
            className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-1.5 font-mono">
            {totalPages === 0 ? '0 / 0' : `${page + 1} / ${totalPages}`}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages || loading}
            onClick={() => onPageChange(page + 1)}
            aria-label="下一页"
            className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
