import { request } from './request';
import type {
  BenchmarkDataset,
  BenchmarkInfo,
  BenchmarkItemDetail,
  BenchmarkItemPage,
  BenchmarkItemQueryParams,
  BenchmarkTagCount,
} from '../types/benchmark';

export const benchmarkApi = {
  listBenchmarks: () =>
    request.get<BenchmarkInfo[]>('/api/benchmark/benchmarks'),

  listDatasets: (benchmark?: string) =>
    request.get<BenchmarkDataset[]>('/api/benchmark/datasets', {
      params: benchmark ? { benchmark } : undefined,
    }),

  triggerRemoteImport: (datasetId: number) =>
    request.post<BenchmarkDataset>(`/api/benchmark/datasets/${datasetId}/import`),

  importFromFile: (datasetId: number, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return request.upload<BenchmarkDataset>(
      `/api/benchmark/datasets/${datasetId}/import-file`,
      formData,
    );
  },

  listItems: (datasetId: number, params?: BenchmarkItemQueryParams) =>
    request.get<BenchmarkItemPage>(`/api/benchmark/datasets/${datasetId}/items`, {
      params: {
        page: params?.page ?? 0,
        size: params?.size ?? 20,
        ...(params?.keyword?.trim() ? { keyword: params.keyword.trim() } : {}),
        ...(params?.tag?.trim() ? { tag: params.tag.trim() } : {}),
        ...(typeof params?.evaluated === 'boolean' ? { evaluated: params.evaluated } : {}),
      },
    }),

  listTags: (datasetId: number) =>
    request.get<BenchmarkTagCount[]>(`/api/benchmark/datasets/${datasetId}/tags`),

  getItemDetail: (itemId: number) =>
    request.get<BenchmarkItemDetail>(`/api/benchmark/items/${itemId}`),
};
