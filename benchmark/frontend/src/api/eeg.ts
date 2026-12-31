import { callEngineJson, EngineApiError } from './benchmarkExperiment';
import { getErrorMessage, parseResultPayload } from './request';
import type {
  EegAnalysisEvent,
  EegAnalysisState,
  EegCalibrationState,
  EegCheckReport,
  EegLaunchResult,
  EegModelKey,
  EegRecordingState,
  EegSystemStatus,
} from '../types/eeg';

const EEG_API_BASE = '/engine/api/v1/eeg';

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return error instanceof DOMException && error.name === 'AbortError';
}

function parseEegSseLine(rawLine: string): EegAnalysisEvent | null {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!line || line.startsWith(':') || !line.startsWith('data:')) {
    return null;
  }
  const jsonText = line.slice(5).trim();
  if (!jsonText) {
    return null;
  }
  return JSON.parse(jsonText) as EegAnalysisEvent;
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface StreamEegEventsOptions {
  after?: number;
  onEvent: (event: EegAnalysisEvent) => void;
  onError?: (message: string) => void;
  signal?: AbortSignal;
}

export const eegApi = {
  checkEeg: (installDir: string, mode: 'inspect' | 'trial' = 'inspect', confirmCapFor?: string) =>
    callEngineJson<EegCheckReport>({
      method: 'POST',
      url: `${EEG_API_BASE}/check`,
      data: { installDir, mode, confirmCapFor },
      timeout: 35_000,
    }),

  launchEeg: (installDir: string) =>
    callEngineJson<EegLaunchResult>({
      method: 'POST',
      url: `${EEG_API_BASE}/launch`,
      data: { installDir },
      timeout: 30_000,
    }),

  getEegStatus: () =>
    callEngineJson<EegSystemStatus>({
      method: 'GET',
      url: `${EEG_API_BASE}/status`,
      timeout: 15_000,
    }),

  startEegRecording: (participantId: string, requestId?: string) =>
    callEngineJson<EegRecordingState>({
      method: 'POST',
      url: `${EEG_API_BASE}/recordings`,
      data: requestId ? { participantId, requestId } : { participantId },
      timeout: 35_000,
    }),

  stopEegRecording: (recordingId: string) =>
    callEngineJson<EegRecordingState>({
      method: 'POST',
      url: `${EEG_API_BASE}/recordings/${encodeURIComponent(recordingId)}/stop`,
      timeout: 35_000,
    }),

  startEegCalibration: (participantId: string, seconds = 60) =>
    callEngineJson<EegCalibrationState>({
      method: 'POST',
      url: `${EEG_API_BASE}/calibrations`,
      data: { participantId, seconds },
      timeout: 35_000,
    }),

  startEegAnalysis: (
    participantId: string,
    calibrationId: string,
    models: EegModelKey[],
  ) =>
    callEngineJson<EegAnalysisState>({
      method: 'POST',
      url: `${EEG_API_BASE}/analyses`,
      data: { participantId, calibrationId, models },
      timeout: 35_000,
    }),

  stopEegAnalysis: (analysisId: string) =>
    callEngineJson<EegAnalysisState>({
      method: 'POST',
      url: `${EEG_API_BASE}/analyses/${encodeURIComponent(analysisId)}/stop`,
      timeout: 20_000,
    }),

  async streamEegAnalysisEvents(
    analysisId: string,
    options: StreamEegEventsOptions,
  ): Promise<{ aborted: boolean; lastSeq: number }> {
    let cursor = options.after ?? 0;
    let consecutiveFailures = 0;

    while (!options.signal?.aborted) {
      const url = `${EEG_API_BASE}/analyses/${encodeURIComponent(analysisId)}/events?after=${cursor}`;
      let sawTerminal = false;

      try {
        const response = await fetch(url, {
          method: 'GET',
          signal: options.signal,
        });

        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        if (!response.ok || contentType.includes('json')) {
          const text = await response.text();
          const parsed = parseResultPayload(text);
          const message =
            parsed?.message || text.trim() || `脑电分析事件订阅失败（HTTP ${response.status}）`;
          if (response.status === 404 || response.status === 403) {
            options.onError?.(message);
            return { aborted: false, lastSeq: cursor };
          }
          throw new EngineApiError(parsed?.code || response.status || 500, message);
        }

        const reader = response.body?.getReader();
        if (!reader) {
          throw new EngineApiError(500, '无法读取脑电分析 SSE 响应流');
        }

        consecutiveFailures = 0;
        const decoder = new TextDecoder();
        let buffer = '';

        const handleLine = (line: string) => {
          const event = parseEegSseLine(line);
          if (!event) {
            return;
          }
          if (typeof event.seq === 'number' && event.seq > cursor) {
            cursor = event.seq;
          }
          options.onEvent(event);
          if (event.type === 'stopped' || event.type === 'error') {
            sawTerminal = true;
          }
        };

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
            handleLine(line);
          }
        }

        if (buffer.trim()) {
          for (const line of buffer.split('\n')) {
            handleLine(line);
          }
        }

        if (sawTerminal || options.signal?.aborted) {
          return { aborted: Boolean(options.signal?.aborted), lastSeq: cursor };
        }
        // 流自然结束（如后端任务已结束或测试 mock 单次返回完整流）时不再无限重连
        return { aborted: false, lastSeq: cursor };
      } catch (error) {
        if (isAbortError(error, options.signal)) {
          return { aborted: true, lastSeq: cursor };
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= 5) {
          options.onError?.(getErrorMessage(error));
          return { aborted: false, lastSeq: cursor };
        }
        const ok = await delayWithAbort(1000, options.signal);
        if (!ok) {
          return { aborted: true, lastSeq: cursor };
        }
      }
    }

    return { aborted: true, lastSeq: cursor };
  },
};
