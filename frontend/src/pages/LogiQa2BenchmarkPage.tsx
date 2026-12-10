import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, BrainCircuit, Database, History } from 'lucide-react';
import { benchmarkApi } from '../api/benchmark';
import { getErrorMessage } from '../api/request';
import type {
  BenchmarkDataset,
  BenchmarkInfo,
  BenchmarkItemDetail,
  BenchmarkItemPage,
  BenchmarkTagCount,
} from '../types/benchmark';
import DatasetImportPanel from '../components/benchmark/DatasetImportPanel';
import QuestionBrowser, {
  type EvaluatedFilter,
} from '../components/benchmark/QuestionBrowser';
import QuestionDetailCard from '../components/benchmark/QuestionDetailCard';
import {
  hasActiveDatasetImport,
  pickDefaultReadyDatasetId,
} from '../components/benchmark/benchmarkHelpers';

type BenchmarkTab = 'datasets' | 'questions' | 'runs';

const LOGIQA2_CODE = 'LOGIQA2';
const DATASET_POLL_INTERVAL_MS = 2000;

export default function LogiQa2BenchmarkPage() {
  const [activeTab, setActiveTab] = useState<BenchmarkTab>('datasets');

  const [benchmarkInfo, setBenchmarkInfo] = useState<BenchmarkInfo | null>(null);
  const [datasets, setDatasets] = useState<BenchmarkDataset[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(true);
  const [datasetsError, setDatasetsError] = useState('');

  const [selectedDatasetId, setSelectedDatasetId] = useState<number | null>(null);
  const [tags, setTags] = useState<BenchmarkTagCount[]>([]);
  const [selectedTag, setSelectedTag] = useState('');
  const [keyword, setKeyword] = useState('');
  const [evaluatedFilter, setEvaluatedFilter] = useState<EvaluatedFilter>('all');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);

  const [itemPage, setItemPage] = useState<BenchmarkItemPage | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState('');

  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [itemDetail, setItemDetail] = useState<BenchmarkItemDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDatasets = useCallback(async (silent = false) => {
    if (!silent) {
      setLoadingDatasets(true);
    }
    setDatasetsError('');
    try {
      const [benchmarks, datasetList] = await Promise.all([
        benchmarkApi.listBenchmarks(),
        benchmarkApi.listDatasets(LOGIQA2_CODE),
      ]);
      const matched = benchmarks.find((item) => item.code === LOGIQA2_CODE) ?? null;
      setBenchmarkInfo(matched);
      setDatasets(datasetList);
      setSelectedDatasetId((current) => {
        if (current != null && datasetList.some((d) => d.id === current && d.itemCount > 0)) {
          return current;
        }
        return pickDefaultReadyDatasetId(datasetList);
      });
    } catch (err) {
      setDatasetsError(getErrorMessage(err));
    } finally {
      if (!silent) {
        setLoadingDatasets(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDatasets(false);
  }, [loadDatasets]);

  // 有数据集处于 QUEUED / IMPORTING 时每 2 秒自动轮询刷新状态
  const isPolling = hasActiveDatasetImport(datasets);
  useEffect(() => {
    if (!isPolling) {
      return;
    }
    pollTimerRef.current = setTimeout(() => {
      void loadDatasets(true);
    }, DATASET_POLL_INTERVAL_MS);

    return () => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isPolling, datasets, loadDatasets]);

  // 切换数据集时拉取推理类型标签列表
  useEffect(() => {
    if (selectedDatasetId == null) {
      setTags([]);
      return;
    }
    let cancelled = false;
    benchmarkApi
      .listTags(selectedDatasetId)
      .then((list) => {
        if (!cancelled) {
          setTags(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTags([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDatasetId]);

  // 题库分页查询
  useEffect(() => {
    if (activeTab !== 'questions' || selectedDatasetId == null) {
      return;
    }
    let cancelled = false;
    setLoadingItems(true);
    setItemsError('');

    const evaluated =
      evaluatedFilter === 'all' ? undefined : evaluatedFilter === 'evaluated';

    benchmarkApi
      .listItems(selectedDatasetId, {
        page,
        size: pageSize,
        keyword,
        tag: selectedTag,
        evaluated,
      })
      .then((result) => {
        if (cancelled) return;
        setItemPage(result);
        setSelectedItemId((current) => {
          if (current != null && result.items.some((item) => item.id === current)) {
            return current;
          }
          return result.items[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setItemsError(getErrorMessage(err));
        setItemPage(null);
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingItems(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedDatasetId, page, pageSize, keyword, selectedTag, evaluatedFilter]);

  // 题目详情查询
  useEffect(() => {
    if (activeTab !== 'questions' || selectedItemId == null) {
      setItemDetail(null);
      setDetailError('');
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError('');

    benchmarkApi
      .getItemDetail(selectedItemId)
      .then((detail) => {
        if (!cancelled) {
          setItemDetail(detail);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError(getErrorMessage(err));
          setItemDetail(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedItemId]);

  const handleTriggerImport = async (datasetId: number) => {
    const updated = await benchmarkApi.triggerRemoteImport(datasetId);
    setDatasets((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
  };

  const handleUploadFile = async (datasetId: number, file: File) => {
    const updated = await benchmarkApi.importFromFile(datasetId, file);
    setDatasets((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
    if (updated.itemCount > 0 && selectedDatasetId == null) {
      setSelectedDatasetId(updated.id);
    }
  };

  const handleBrowseDataset = (datasetId: number) => {
    setSelectedDatasetId(datasetId);
    setSelectedTag('');
    setKeyword('');
    setEvaluatedFilter('all');
    setPage(0);
    setSelectedItemId(null);
    setActiveTab('questions');
  };

  const handleSelectDataset = (datasetId: number) => {
    setSelectedDatasetId(datasetId);
    setSelectedTag('');
    setPage(0);
    setSelectedItemId(null);
  };

  const handleSelectTag = (tag: string) => {
    setSelectedTag(tag);
    setPage(0);
  };

  const handleKeywordChange = (nextKeyword: string) => {
    setKeyword(nextKeyword);
    setPage(0);
  };

  const handleEvaluatedFilterChange = (next: EvaluatedFilter) => {
    setEvaluatedFilter(next);
    setPage(0);
  };

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(0);
  };

  const tabs: Array<{ id: BenchmarkTab; label: string; icon: typeof Database }> = [
    { id: 'datasets', label: '数据集', icon: Database },
    { id: 'questions', label: '题库与评测', icon: BookOpen },
    { id: 'runs', label: '运行记录', icon: History },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* 页面头部 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-primary-500 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-primary-500/25">
            <BrainCircuit className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                {benchmarkInfo?.displayName || 'LogiQA 2.0'}
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-300">
                逻辑推理基准
              </span>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {benchmarkInfo?.description || '开源逻辑推理问答基准（csitfun/LogiQA2.0）'}
            </p>
          </div>
        </div>

        {/* Tab 切换 */}
        <div className="inline-flex items-center bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-1 shadow-xs">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                  active
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 内容 */}
      {activeTab === 'datasets' && (
        <DatasetImportPanel
          benchmarkInfo={benchmarkInfo}
          datasets={datasets}
          loading={loadingDatasets}
          polling={isPolling}
          error={datasetsError}
          onRefresh={() => loadDatasets(false)}
          onTriggerImport={handleTriggerImport}
          onUploadFile={handleUploadFile}
          onBrowseDataset={handleBrowseDataset}
        />
      )}

      {activeTab === 'questions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 xl:col-span-4">
            <QuestionBrowser
              datasets={datasets}
              selectedDatasetId={selectedDatasetId}
              onSelectDataset={handleSelectDataset}
              tags={tags}
              selectedTag={selectedTag}
              onSelectTag={handleSelectTag}
              keyword={keyword}
              onKeywordChange={handleKeywordChange}
              evaluatedFilter={evaluatedFilter}
              onEvaluatedFilterChange={handleEvaluatedFilterChange}
              pageData={itemPage}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={handlePageSizeChange}
              selectedItemId={selectedItemId}
              onSelectItem={setSelectedItemId}
              loading={loadingItems}
              error={itemsError}
              onGoToImportTab={() => setActiveTab('datasets')}
            />
          </div>
          <div className="lg:col-span-7 xl:col-span-8">
            <QuestionDetailCard
              detail={itemDetail}
              loading={loadingDetail}
              error={detailError}
            />
          </div>
        </div>
      )}

      {activeTab === 'runs' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-12 text-center shadow-sm">
          <History className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-800 dark:text-white">
            暂无基准运行记录
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
            单题流式评测、批量顺序/随机评测与完整上下文轨迹查看将在下一阶段（P2 / P3）接入，敬请期待。
          </p>
        </div>
      )}
    </div>
  );
}
