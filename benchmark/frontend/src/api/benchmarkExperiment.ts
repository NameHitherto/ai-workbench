import axios, { type AxiosRequestConfig } from 'axios';
import { getErrorMessage, isResult, parseResultPayload } from './request';
import type {
  ExperimentHealthMap,
  ExperimentManifest,
  ExperimentReviewRequest,
  ExperimentReviewResult,
  ExperimentSseEvent,
  ExperimentTrace,
  PrepareErrorData,
  PreparedExperiment,
  StartedExperiment,
} from '../types/benchmarkExperiment';
import type { EegRunLogPayload } from '../types/eeg';

const LOGIQA2_EXPERIMENTS_BASE = '/engine/api/v1/benchmarks/logiqa2/experiments';
const PREPARE_TIMEOUT_MS = 330_000;

export class EngineApiError extends Error {
  readonly code: number;
  readonly stage?: string;
  readonly health?: ExperimentHealthMap;
  readonly activeRunId?: string;
  readonly missingItemIds?: number[];
  readonly unexpectedItemIds?: number[];
  readonly rawData?: Record<string, unknown>;

  constructor(
    code: number,
    message: string,
    details?: PrepareErrorData | null,
    rawData?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'EngineApiError';
    this.code = code;
    this.stage = details?.stage;
    this.health = details?.health;
    this.activeRunId = details?.runId;
    this.missingItemIds = details?.missingItemIds;
    this.unexpectedItemIds = details?.unexpectedItemIds;
    this.rawData = rawData;
  }
}

function extractPrepareErrorData(rawData: unknown): PrepareErrorData | null {
  if (!rawData || typeof rawData !== 'object') {
    return null;
  }
  const record = rawData as Record<string, unknown>;
  const parseIdList = (val: unknown): number[] | undefined =>
    Array.isArray(val) && val.every((x) => typeof x === 'number') ? (val as number[]) : undefined;

  return {
    stage: typeof record.stage === 'string' ? record.stage : undefined,
    health:
      record.health && typeof record.health === 'object'
        ? (record.health as ExperimentHealthMap)
        : undefined,
    runId: typeof record.runId === 'string' ? record.runId : undefined,
    missingItemIds: parseIdList(record.missingItemIds),
    unexpectedItemIds: parseIdList(record.unexpectedItemIds),
  };
}

export async function callEngineJson<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await axios.request<unknown>({
    ...config,
    // 引擎走 Vite / Nginx 同源代理 /engine/，不拼接 Java 服务的 VITE_API_BASE_URL
    baseURL: '',
    timeout: 60000,
    validateStatus: () => true,
  });

  const payload = response.data;
  if (isResult(payload)) {
    if (response.status >= 200 && response.status < 300 && payload.code === 200) {
      return payload.data as T;
    }
    const rawData =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : undefined;
    throw new EngineApiError(
      payload.code || response.status || 500,
      payload.message || `引擎请求失败（HTTP ${response.status}）`,
      extractPrepareErrorData(payload.data),
      rawData,
    );
  }

  if (response.status >= 200 && response.status < 300) {
    return payload as T;
  }

  const fallbackMessage =
    response.status === 403
      ? '请求被实验引擎拒绝（403），请检查访问来源或跨域配置'
      : `实验引擎请求失败（HTTP ${response.status}）`;
  throw new EngineApiError(response.status, fallbackMessage);
}

export interface ExecuteItemStreamCallbacks {
  onEvent: (event: ExperimentSseEvent) => void;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return error instanceof DOMException && error.name === 'AbortError';
}

function parseSseDataLine(rawLine: string): ExperimentSseEvent | null {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!line || line.startsWith(':') || !line.startsWith('data:')) {
    return null;
  }
  const jsonText = line.slice(5).trim();
  if (!jsonText) {
    return null;
  }
  return JSON.parse(jsonText) as ExperimentSseEvent;
}

export const benchmarkExperimentApi = {
  prepareLogiQa2Experiment: (participantId: string) =>
    callEngineJson<PreparedExperiment>({
      method: 'POST',
      url: `${LOGIQA2_EXPERIMENTS_BASE}/prepare`,
      data: { participantId },
      timeout: PREPARE_TIMEOUT_MS,
    }),

  startLogiQa2Experiment: (runId: string, participantId: string) =>
    callEngineJson<StartedExperiment>({
      method: 'POST',
      url: `${LOGIQA2_EXPERIMENTS_BASE}/${encodeURIComponent(runId)}/start`,
      data: { participantId },
    }),

  finishLogiQa2Experiment: (runId: string, body?: { eeg?: EegRunLogPayload }) =>
    callEngineJson<ExperimentManifest>({
      method: 'POST',
      url: `${LOGIQA2_EXPERIMENTS_BASE}/${encodeURIComponent(runId)}/finish`,
      ...(body?.eeg ? { data: { eeg: body.eeg } } : {}),
    }),

  reviewLogiQa2Experiment: (runId: string, body: ExperimentReviewRequest) =>
    callEngineJson<ExperimentReviewResult>({
      method: 'POST',
      url: `${LOGIQA2_EXPERIMENTS_BASE}/${encodeURIComponent(runId)}/review`,
      data: body,
      timeout: Math.max(PREPARE_TIMEOUT_MS, body.items.length * 60_000),
    }),

  getLatestLogiQa2Trace: () =>
    callEngineJson<ExperimentTrace>({
      method: 'GET',
      url: `${LOGIQA2_EXPERIMENTS_BASE}/latest/trace`,
    }),

  async executeLogiQa2ItemStream(
    runId: string,
    itemId: number,
    callbacks: ExecuteItemStreamCallbacks,
    signal?: AbortSignal,
  ): Promise<{ aborted: boolean }> {
    const url = `${LOGIQA2_EXPERIMENTS_BASE}/${encodeURIComponent(runId)}/items/${encodeURIComponent(String(itemId))}/execute`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        signal,
      });

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (!response.ok || contentType.includes('json')) {
        const text = await response.text();
        const parsedResult = parseResultPayload(text);
        if (parsedResult) {
          throw new EngineApiError(
            parsedResult.code || response.status || 500,
            parsedResult.message || `单题执行失败（HTTP ${response.status}）`,
            extractPrepareErrorData(parsedResult.data),
          );
        }
        throw new EngineApiError(
          response.status || 500,
          text.trim() || `单题执行失败（HTTP ${response.status}）`,
        );
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new EngineApiError(500, '无法读取引擎 SSE 响应流');
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const event = parseSseDataLine(line);
          if (event) {
            callbacks.onEvent(event);
          }
        }
      }

      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          const event = parseSseDataLine(line);
          if (event) {
            callbacks.onEvent(event);
          }
        }
      }

      return { aborted: false };
    } catch (error) {
      if (isAbortError(error, signal)) {
        return { aborted: true };
      }
      if (error instanceof EngineApiError) {
        throw error;
      }
      throw new EngineApiError(500, getErrorMessage(error));
    }
  },
};
