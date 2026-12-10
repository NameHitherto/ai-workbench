export type BenchmarkDatasetStatus =
  | 'NOT_IMPORTED'
  | 'QUEUED'
  | 'IMPORTING'
  | 'READY'
  | 'FAILED';

export interface BenchmarkInfo {
  code: string;
  displayName: string;
  description: string;
  license: string;
  datasetCount: number;
}

export interface BenchmarkDataset {
  id: number;
  benchmarkCode: string;
  task: string;
  language: string;
  split: string;
  displayName: string;
  license: string | null;
  sourceUrl: string | null;
  contentSha256: string | null;
  itemCount: number;
  skippedCount: number;
  importWarnings: string[];
  status: BenchmarkDatasetStatus;
  lastError: string | null;
  importAttempt: number;
  importedAt: string | null;
  createdAt: string;
  updatedAt: string;
  defaultRecommended: boolean;
}

export interface BenchmarkTrialSummary {
  trialId: number;
  runId: number;
  status: string;
  predictedAnswer: string | null;
  correct: boolean | null;
  parseStatus: string | null;
  providerId: string;
  model: string;
  latencyMs: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface BenchmarkItemSummary {
  id: number;
  datasetId: number;
  sourceId: string;
  seqNo: number;
  questionPreview: string;
  contextPreview: string;
  optionCount: number;
  tags: string[];
  latestTrial: BenchmarkTrialSummary | null;
}

export interface BenchmarkItemPage {
  items: BenchmarkItemSummary[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

export interface BenchmarkItemDetail {
  id: number;
  datasetId: number;
  datasetDisplayName: string;
  benchmarkCode: string;
  task: string;
  language: string;
  split: string;
  sourceId: string;
  seqNo: number;
  context: string | null;
  question: string;
  options: string[];
  goldAnswer: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  trials: BenchmarkTrialSummary[];
}

export interface BenchmarkTagCount {
  tag: string;
  count: number;
}

export interface BenchmarkItemQueryParams {
  page?: number;
  size?: number;
  keyword?: string;
  tag?: string;
  evaluated?: boolean;
}
