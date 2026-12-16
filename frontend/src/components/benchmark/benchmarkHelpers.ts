import type {
  BenchmarkDataset,
  BenchmarkDatasetStatus,
} from '../../types/benchmark';

export type StatusTone = 'slate' | 'amber' | 'blue' | 'emerald' | 'rose';

export interface StatusBadgeMeta {
  label: string;
  tone: StatusTone;
}

const SPLIT_ORDER: Record<string, number> = {
  test: 0,
  dev: 1,
  train: 2,
};

const LANGUAGE_ORDER: Record<string, number> = {
  en: 0,
  zh: 1,
};

export function isDatasetImporting(status: BenchmarkDatasetStatus): boolean {
  return status === 'QUEUED' || status === 'IMPORTING';
}

export function hasActiveDatasetImport(
  datasets: ReadonlyArray<Pick<BenchmarkDataset, 'status'>>,
): boolean {
  return datasets.some((dataset) => isDatasetImporting(dataset.status));
}

export function isLargeSplit(dataset: Pick<BenchmarkDataset, 'split'>): boolean {
  return dataset.split.trim().toLowerCase() === 'train';
}

export function sortDatasetsForDisplay<
  T extends Pick<BenchmarkDataset, 'id' | 'defaultRecommended' | 'split' | 'language' | 'task'>,
>(datasets: ReadonlyArray<T>): T[] {
  return [...datasets].sort((a, b) => {
    if (a.defaultRecommended !== b.defaultRecommended) {
      return a.defaultRecommended ? -1 : 1;
    }
    const splitDiff =
      (SPLIT_ORDER[a.split.toLowerCase()] ?? 99) - (SPLIT_ORDER[b.split.toLowerCase()] ?? 99);
    if (splitDiff !== 0) {
      return splitDiff;
    }
    const langDiff =
      (LANGUAGE_ORDER[a.language.toLowerCase()] ?? 99) -
      (LANGUAGE_ORDER[b.language.toLowerCase()] ?? 99);
    if (langDiff !== 0) {
      return langDiff;
    }
    if (a.task !== b.task) {
      return a.task.localeCompare(b.task);
    }
    return a.id - b.id;
  });
}

export function pickDefaultReadyDatasetId(
  datasets: ReadonlyArray<
    Pick<
      BenchmarkDataset,
      'id' | 'status' | 'itemCount' | 'defaultRecommended' | 'split' | 'language' | 'task'
    >
  >,
): number | null {
  const ready = sortDatasetsForDisplay(datasets).filter(
    (dataset) => dataset.status === 'READY' && dataset.itemCount > 0,
  );
  if (ready.length > 0) {
    return ready[0].id;
  }
  const anyWithItems = sortDatasetsForDisplay(datasets).find((dataset) => dataset.itemCount > 0);
  return anyWithItems ? anyWithItems.id : null;
}

export function formatDatasetStatusMeta(status: BenchmarkDatasetStatus): StatusBadgeMeta {
  switch (status) {
    case 'NOT_IMPORTED':
      return { label: '未导入', tone: 'slate' };
    case 'QUEUED':
      return { label: '排队中', tone: 'amber' };
    case 'IMPORTING':
      return { label: '导入中', tone: 'blue' };
    case 'READY':
      return { label: '已就绪', tone: 'emerald' };
    case 'FAILED':
      return { label: '导入失败', tone: 'rose' };
  }
}

export function formatLanguageLabel(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (normalized === 'en') return 'English';
  if (normalized === 'zh') return '中文';
  return language;
}

export function formatOptionLetter(index: number): string {
  if (index < 0 || index >= 26) {
    return String(index + 1);
  }
  return String.fromCharCode(65 + index);
}

export function isGoldOption(
  index: number,
  optionText: string,
  goldAnswer: string,
  task: string,
): boolean {
  const normalizedGold = goldAnswer.trim();
  if (!normalizedGold) {
    return false;
  }
  if (task.trim().toUpperCase() === 'NLI') {
    return optionText.trim().toLowerCase() === normalizedGold.toLowerCase();
  }
  return formatOptionLetter(index).toUpperCase() === normalizedGold.toUpperCase();
}
