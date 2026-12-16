import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { BenchmarkDataset, BenchmarkInfo } from '../../types/benchmark';
import { formatDateTime } from '../../utils/date';
import {
  formatDatasetStatusMeta,
  formatLanguageLabel,
  isDatasetImporting,
  isLargeSplit,
  sortDatasetsForDisplay,
  type StatusTone,
} from './benchmarkHelpers';

interface DatasetImportPanelProps {
  benchmarkInfo: BenchmarkInfo | null;
  datasets: BenchmarkDataset[];
  loading: boolean;
  polling: boolean;
  error: string;
  onRefresh: () => Promise<void>;
  onTriggerImport: (datasetId: number) => Promise<void>;
  onUploadFile: (datasetId: number, file: File) => Promise<void>;
  onBrowseDataset: (datasetId: number) => void;
}

const TONE_CLASSES: Record<StatusTone, string> = {
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
};

export default function DatasetImportPanel({
  benchmarkInfo,
  datasets,
  loading,
  polling,
  error,
  onRefresh,
  onTriggerImport,
  onUploadFile,
  onBrowseDataset,
}: DatasetImportPanelProps) {
  const [busyDatasetIds, setBusyDatasetIds] = useState<Set<number>>(new Set());
  const [confirmingLargeId, setConfirmingLargeId] = useState<number | null>(null);
  const [expandedWarningIds, setExpandedWarningIds] = useState<Set<number>>(new Set());
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const uploadTargetIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const toggleWarnings = (datasetId: number) => {
    setExpandedWarningIds((prev) => {
      const next = new Set(prev);
      if (next.has(datasetId)) {
        next.delete(datasetId);
      } else {
        next.add(datasetId);
      }
      return next;
    });
  };

  const sortedDatasets = sortDatasetsForDisplay(datasets);
  const readyCount = datasets.filter((d) => d.status === 'READY').length;
  const totalItems = datasets.reduce((sum, d) => sum + (d.itemCount || 0), 0);
  const importingCount = datasets.filter((d) => isDatasetImporting(d.status)).length;

  const markBusy = (datasetId: number, busy: boolean) => {
    setBusyDatasetIds((prev) => {
      const next = new Set(prev);
      if (busy) {
        next.add(datasetId);
      } else {
        next.delete(datasetId);
      }
      return next;
    });
  };

  const [recommended, setRecommended] = useState<Record<number, boolean>>({});
  const choices = datasets.filter(
    (d) => d.defaultRecommended && d.status !== 'READY' && !isDatasetImporting(d.status),
  );
  const selected = choices.filter((d) => recommended[d.id] !== false);
  async function importSelected() {
    setActionError('');
    setActionSuccess('');
    selected.forEach((d) => markBusy(d.id, true));
    const results = await Promise.allSettled(selected.map((d) => onTriggerImport(d.id)));
    selected.forEach((d) => markBusy(d.id, false));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length) setActionError(`${failed.length} 个任务提交失败，请重试或上传本地文件`);
    if (results.length > failed.length)
      setActionSuccess(`已提交 ${results.length - failed.length} 个导入任务`);
  }

  const executeRemoteImport = async (dataset: BenchmarkDataset) => {
    setActionError('');
    setActionSuccess('');
    setConfirmingLargeId(null);
    markBusy(dataset.id, true);
    try {
      await onTriggerImport(dataset.id);
      setActionSuccess(`已提交「${dataset.displayName}」导入任务，后台下载入库中`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '触发远程导入失败');
    } finally {
      markBusy(dataset.id, false);
    }
  };

  const handleImportClick = (dataset: BenchmarkDataset) => {
    if (isLargeSplit(dataset) && confirmingLargeId !== dataset.id) {
      setConfirmingLargeId(dataset.id);
      return;
    }
    void executeRemoteImport(dataset);
  };

  const handleUploadButtonClick = (datasetId: number) => {
    setActionError('');
    setActionSuccess('');
    uploadTargetIdRef.current = datasetId;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const datasetId = uploadTargetIdRef.current;
    uploadTargetIdRef.current = null;
    if (!file || datasetId == null) {
      return;
    }

    const target = datasets.find((d) => d.id === datasetId);
    setActionError('');
    setActionSuccess('');
    markBusy(datasetId, true);
    try {
      await onUploadFile(datasetId, file);
      setActionSuccess(`已通过本地文件导入「${target?.displayName ?? `#${datasetId}`}」`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '本地文件导入失败');
    } finally {
      markBusy(datasetId, false);
    }
  };

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.jsonl,.json"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部概览与操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <p className="text-xs text-slate-400 dark:text-slate-500">已就绪数据集</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
              {readyCount}
              <span className="text-sm font-normal text-slate-400 dark:text-slate-500 ml-1">
                / {datasets.length}
              </span>
            </p>
          </div>
          <div className="h-8 w-px bg-slate-200 dark:bg-slate-700" />
          <div>
            <p className="text-xs text-slate-400 dark:text-slate-500">已入库题目数</p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
              {totalItems.toLocaleString()}
            </p>
          </div>
          {importingCount > 0 && (
            <>
              <div className="h-8 w-px bg-slate-200 dark:bg-slate-700" />
              <div className="flex items-center gap-2 text-sm text-blue-600 dark:text-blue-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {importingCount} 个数据集导入中{polling ? '（自动轮询）' : ''}
                </span>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>刷新状态</span>
        </button>
      </div>

      {choices.length > 0 && (
        <div className="flex flex-wrap gap-4 items-center text-sm text-slate-600 dark:text-slate-300">
          {choices.map((d) => (
            <label key={d.id} className="inline-flex gap-2 items-center">
              <input
                type="checkbox"
                checked={recommended[d.id] !== false}
                disabled={busyDatasetIds.has(d.id)}
                onChange={(e) => setRecommended({ ...recommended, [d.id]: e.target.checked })}
              />
              MRC · {formatLanguageLabel(d.language)} · {d.split}
            </label>
          ))}
          <button
            className="inline-flex gap-2 items-center font-medium text-primary-600 disabled:opacity-50"
            disabled={loading || !selected.length || selected.some((d) => busyDatasetIds.has(d.id))}
            onClick={() => void importSelected()}
          >
            <CloudDownload size={16} />
            导入所选推荐集
          </button>
        </div>
      )}

      {/* 出处与许可证声明 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-primary-500 shrink-0" />
          <span>
            数据来源：<strong>csitfun/LogiQA2.0</strong>，许可证：
            <strong>{benchmarkInfo?.license || 'CC BY-NC-SA 4.0'}</strong>
            （仅限非商业研究用途；若直连 GitHub 受限，可配置镜像或使用卡片内的“本地上传”兜底）
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Link
            to="/settings"
            className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 font-medium"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>网络代理设置</span>
          </Link>
          <a
            href="https://github.com/csitfun/LogiQA2.0"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 hover:underline font-medium"
          >
            <span>开源仓库</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {(error || actionError) && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/60 text-sm text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{actionError || error}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/60 text-sm text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* 数据集卡片网格 */}
      {loading && datasets.length === 0 ? (
        <div className="flex items-center justify-center py-20 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
          <Loader2 className="w-7 h-7 text-primary-500 animate-spin" />
        </div>
      ) : sortedDatasets.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
          <p className="text-slate-500 dark:text-slate-400 text-sm">
            暂无已登记的 LogiQA2.0 数据集，请确认后端服务已启动并刷新。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {sortedDatasets.map((dataset) => {
            const statusMeta = formatDatasetStatusMeta(dataset.status);
            const importing = isDatasetImporting(dataset.status);
            const busy = busyDatasetIds.has(dataset.id);
            const large = isLargeSplit(dataset);
            const showingConfirm = confirmingLargeId === dataset.id;

            return (
              <div
                key={dataset.id}
                className={`flex flex-col justify-between bg-white dark:bg-slate-900 rounded-2xl border p-5 shadow-sm transition-all ${
                  dataset.defaultRecommended
                    ? 'border-primary-200 dark:border-primary-800/70'
                    : 'border-slate-200/80 dark:border-slate-700/80'
                }`}
              >
                <div className="space-y-3">
                  {/* 标题与状态 */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                        {dataset.defaultRecommended && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300">
                            <Sparkles className="w-3 h-3" />
                            默认推荐
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {dataset.task}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {formatLanguageLabel(dataset.language)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {dataset.split}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                        {dataset.displayName}
                      </h3>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ${TONE_CLASSES[statusMeta.tone]}`}
                    >
                      {importing && <Loader2 className="w-3 h-3 animate-spin" />}
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* 元信息 */}
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                    <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2">
                      <span className="text-slate-400 dark:text-slate-500 block">题目数量</span>
                      <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        {dataset.itemCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2">
                      <span className="text-slate-400 dark:text-slate-500 block">最近导入</span>
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        {formatDateTime(dataset.importedAt)}
                      </span>
                    </div>
                  </div>

                  {dataset.contentSha256 && (
                    <p className="text-xs text-slate-400 dark:text-slate-500 font-mono truncate">
                      SHA-256: {dataset.contentSha256.slice(0, 16)}...
                    </p>
                  )}

                  {(dataset.skippedCount ?? 0) > 0 && (
                    <div className="rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-900/20 text-xs text-amber-800 dark:text-amber-200">
                      <button
                        type="button"
                        onClick={() => toggleWarnings(dataset.id)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-amber-100/50 dark:hover:bg-amber-900/30 rounded-lg transition-colors"
                      >
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          已跳过 {dataset.skippedCount} 条源数据异常记录
                        </span>
                        {(dataset.importWarnings?.length ?? 0) > 0 &&
                          (expandedWarningIds.has(dataset.id) ? (
                            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                          ))}
                      </button>

                      {expandedWarningIds.has(dataset.id) &&
                        (dataset.importWarnings?.length ?? 0) > 0 && (
                          <div className="px-2.5 pb-2.5 pt-1 border-t border-amber-200/60 dark:border-amber-800/50 space-y-1 max-h-36 overflow-y-auto">
                            {dataset.importWarnings.map((warning, idx) => (
                              <p
                                key={`${dataset.id}-warn-${idx}`}
                                className="text-[11px] leading-snug font-mono break-all opacity-90"
                              >
                                • {warning}
                              </p>
                            ))}
                            {dataset.skippedCount > dataset.importWarnings.length && (
                              <p className="text-[11px] opacity-75">
                                仅展示前 {dataset.importWarnings.length} 条，其余已写入后端日志
                              </p>
                            )}
                          </div>
                        )}
                    </div>
                  )}

                  {dataset.status === 'FAILED' && dataset.lastError && (
                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-900/20 text-xs text-rose-700 dark:text-rose-300">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span className="line-clamp-3 break-all">{dataset.lastError}</span>
                    </div>
                  )}

                  {showingConfirm && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                      <div className="flex items-start gap-1.5">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          训练集（train）包含约 1.26 万题（约 14
                          MB），下载与入库耗时较长，确认导入吗？
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmingLargeId(null)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void executeRemoteImport(dataset)}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-medium"
                        >
                          确认导入
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 操作按钮 */}
                <div className="flex items-center gap-2 pt-4 mt-4 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={importing || busy}
                    onClick={() => handleImportClick(dataset)}
                    title={large ? '训练集体量较大，点击后二次确认' : '从配置的开源仓库异步导入'}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-primary-600 hover:bg-primary-700 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {importing || busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {importing
                        ? '导入中...'
                        : dataset.status === 'READY'
                          ? '重新导入'
                          : '从仓库导入'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={importing || busy}
                    onClick={() => handleUploadButtonClick(dataset.id)}
                    title="上传本地 .txt / .jsonl 文件进行兜底导入"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>上传</span>
                  </button>

                  {dataset.itemCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onBrowseDataset(dataset.id)}
                      title="在题库中浏览该数据集题目"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>浏览</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
