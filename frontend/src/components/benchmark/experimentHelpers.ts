import type {
  ExperimentBlockChannel,
  ExperimentBlockEvent,
  ExperimentConfigSnapshot,
  ExperimentHealthComponent,
  ExperimentHealthMap,
  ExperimentPlaybackInfo,
  ExperimentRunStatus,
  ExperimentTaskStatus,
  ExperimentTemplatePair,
  LogiQa2ItemTrace,
  RawResponsePayload,
  RoundTrace,
} from '../../types/benchmarkExperiment';
import type { StatusBadgeMeta, StatusTone } from './benchmarkHelpers';

export interface HealthCheckStageItem {
  key: ExperimentHealthComponent;
  label: string;
  rawValue: string;
  state: 'ok' | 'failed' | 'unreached';
}

const HEALTH_STAGE_DEFS: ReadonlyArray<{
  key: ExperimentHealthComponent;
  label: string;
  expected: string;
  relatedStages: ReadonlyArray<string>;
}> = [
  {
    key: 'database',
    label: '题库数据库',
    expected: 'UP',
    relatedStages: ['database'],
  },
  {
    key: 'dataset',
    label: '配置与题组',
    expected: 'READY',
    relatedStages: ['config', 'dataset', 'templates'],
  },
  {
    key: 'ollama',
    label: 'Ollama 服务',
    expected: 'UP',
    relatedStages: ['ollama'],
  },
  {
    key: 'model',
    label: '模型能力校验',
    expected: 'AVAILABLE',
    relatedStages: ['model'],
  },
  {
    key: 'preload',
    label: '模型预加载',
    expected: 'READY',
    relatedStages: ['preload', 'storage'],
  },
];

export function buildHealthCheckStages(
  health?: ExperimentHealthMap | null,
  failedStage?: string,
): HealthCheckStageItem[] {
  return HEALTH_STAGE_DEFS.map((def) => {
    const raw = health?.[def.key];
    if (raw === def.expected && !(failedStage === 'templates' && def.key === 'dataset')) {
      return {
        key: def.key,
        label: def.label,
        rawValue: raw,
        state: 'ok',
      };
    }

    if (
      (failedStage && def.relatedStages.includes(failedStage)) ||
      (raw !== undefined && raw !== def.expected)
    ) {
      return {
        key: def.key,
        label: def.label,
        rawValue: raw ?? (failedStage ? failedStage.toUpperCase() : 'FAILED'),
        state: 'failed',
      };
    }

    return {
      key: def.key,
      label: def.label,
      rawValue: '未检查',
      state: 'unreached',
    };
  });
}

export function formatRunStatusMeta(status: ExperimentRunStatus): StatusBadgeMeta {
  switch (status) {
    case 'READY':
      return { label: '准备就绪', tone: 'emerald' };
    case 'RUNNING':
      return { label: '实验进行中', tone: 'blue' };
    case 'COMPLETED':
      return { label: '已完成', tone: 'emerald' };
    case 'STOPPED':
      return { label: '提前结束', tone: 'amber' };
    case 'INTERRUPTED':
      return { label: '异常中断', tone: 'rose' };
  }
}

export function formatTaskStatusMeta(status: ExperimentTaskStatus): StatusBadgeMeta {
  switch (status) {
    case 'PENDING':
      return { label: '待执行', tone: 'slate' };
    case 'RUNNING':
      return { label: '执行中', tone: 'blue' };
    case 'SUCCEEDED':
      return { label: '已完成', tone: 'emerald' };
    case 'FAILED':
      return { label: '失败', tone: 'rose' };
    case 'SKIPPED':
      return { label: '已跳过', tone: 'amber' };
  }
}

export function formatBlockChannelMeta(channel: ExperimentBlockChannel): {
  label: string;
  shortLabel: string;
  tone: StatusTone;
} {
  switch (channel) {
    case 'thinking':
      return { label: '思考推理', shortLabel: '思考块', tone: 'blue' };
    case 'content':
      return { label: '模型回答', shortLabel: '正文块', tone: 'emerald' };
    case 'tool_calls':
      return { label: '工具调用', shortLabel: '工具', tone: 'amber' };
  }
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(2)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainSeconds = (seconds % 60).toFixed(1);
  return `${minutes}m ${remainSeconds}s`;
}

export function formatElapsedSecondsCompact(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatOllamaNs(ns: number | null | undefined): string {
  if (ns == null || !Number.isFinite(ns) || ns < 0) {
    return '—';
  }
  return formatDurationMs(ns / 1_000_000);
}

export function formatTokensCount(tokens: number | null | undefined): string {
  if (tokens == null || !Number.isFinite(tokens)) {
    return '—';
  }
  if (tokens >= 10_000) {
    return `${(tokens / 1000).toFixed(1)}k tok`;
  }
  return `${tokens} tok`;
}

export function formatThroughput(tps: number | null | undefined): string {
  if (tps == null || !Number.isFinite(tps)) {
    return '—';
  }
  return `${tps.toFixed(1)} tok/s`;
}

export interface ResolvedPlaybackConfig {
  questionSeconds: number;
  blockSeconds: number;
  intervalSeconds: number;
  tokensPerSecond: number;
  postStreamWaitSeconds: number;
}

export function resolvePlaybackConfig(
  playback: Partial<ExperimentPlaybackInfo> | null | undefined,
): ResolvedPlaybackConfig {
  const positiveOr = (value: number | undefined, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;

  return {
    questionSeconds: positiveOr(playback?.questionSeconds, 10),
    blockSeconds: positiveOr(playback?.blockSeconds, 5),
    intervalSeconds: positiveOr(playback?.intervalSeconds, 5),
    tokensPerSecond: positiveOr(playback?.tokensPerSecond, 20),
    postStreamWaitSeconds: positiveOr(playback?.postStreamWaitSeconds, 2),
  };
}

export function getBlockDisplayText(block: ExperimentBlockEvent): string {
  if (block.channel === 'tool_calls' && block.toolCall) {
    return JSON.stringify(block.toolCall.function?.arguments ?? block.toolCall, null, 2);
  }
  return block.text;
}

const STREAM_TOKEN_REGEX =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u3000-\u303F\uFF00-\uFFEF]|(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u3000-\u303F\uFF00-\uFFEF])\p{L})+|(?:(?![\u3000-\u303F\uFF00-\uFFEF])\p{N})+|\s+|[^\p{L}\p{N}\s\u3000-\u303F\uFF00-\uFFEF]+|./gus;

export function tokenizeForSimulatedStream(text: string): string[] {
  if (!text) {
    return [];
  }
  return text.match(STREAM_TOKEN_REGEX) ?? [text];
}

function decodeBase64ToBytes(base64Text: string): Uint8Array {
  const normalized = base64Text.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(normalized, 'base64'));
}

export interface DecodedRawStream {
  text: string;
  isBase64Fallback: boolean;
  lineCount: number;
  byteLength: number;
}

export function decodeRawResponse(raw: RawResponsePayload | null | undefined): DecodedRawStream {
  if (!raw || !raw.data) {
    return {
      text: '',
      isBase64Fallback: raw?.encoding === 'base64',
      lineCount: 0,
      byteLength: 0,
    };
  }

  if (raw.encoding === 'base64') {
    try {
      const bytes = decodeBase64ToBytes(raw.data);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const lineCount = text.split('\n').filter((line) => line.trim().length > 0).length;
      return {
        text,
        isBase64Fallback: true,
        lineCount,
        byteLength: bytes.byteLength,
      };
    } catch {
      return {
        text: raw.data,
        isBase64Fallback: true,
        lineCount: 1,
        byteLength: raw.data.length,
      };
    }
  }

  const byteLength = new TextEncoder().encode(raw.data).byteLength;
  const lineCount = raw.data.split('\n').filter((line) => line.trim().length > 0).length;
  return {
    text: raw.data,
    isBase64Fallback: false,
    lineCount,
    byteLength,
  };
}

export type TrajectoryRecordKind =
  | 'system'
  | 'user'
  | 'assistant'
  | 'thinking_block'
  | 'content_block'
  | 'tool';

export type TrajectoryTimelineLane = 0 | 1 | 2;

export interface TrajectoryRecord {
  id: string;
  round: number;
  indexLabel: string;
  kind: TrajectoryRecordKind;
  tagLabel: string;
  summary: string;
  searchableText: string;
  isChildBlock: boolean;
  parentAssistantId?: string;
  isError: boolean;
  inputMetric: string;
  outputMetric: string;
  thinkMetric: string;
  timeMetric: string;
  startMs: number;
  endMs: number;
  ttftMs: number | null;
  systemData?: {
    systemPrompt: string;
    requestModel: string;
    requestOptions: Record<string, unknown>;
    config: ExperimentConfigSnapshot;
  };
  userData?: {
    rawPrompt: string;
    context: string | null;
    question: string;
    options: string[];
    task: string;
    language: string;
    split: string;
    sourceId: string;
    itemId: number;
  };
  assistantData?: {
    roundTrace: RoundTrace;
    decodedRaw: DecodedRawStream;
    truncatedByLength: boolean;
    emptyContentWarning: boolean;
    taskError: string | null;
  };
  blockData?: {
    block: ExperimentBlockEvent;
  };
}

export interface TrajectoryTimelineSpan {
  id: string;
  recordId: string;
  round: number;
  lane: TrajectoryTimelineLane;
  kind: TrajectoryRecordKind;
  label: string;
  tooltip: string;
  isError: boolean;
  startMs: number;
  endMs: number;
  durationMs: number;
  leftPercent: number;
  widthPercent: number;
  equalLeftPercent: number;
  equalWidthPercent: number;
  ttftPercent: number | null;
}

export interface TrajectoryTurnSection {
  round: number;
  requestLabel: string;
  modelName: string;
  doneReason: string | null;
  isError: boolean;
  records: TrajectoryRecord[];
}

export interface TaskTrajectoryModel {
  totalDurationMs: number;
  turns: TrajectoryTurnSection[];
  allRecords: TrajectoryRecord[];
  spans: TrajectoryTimelineSpan[];
}

function collapseOneLine(text: string, fallback = '无内容'): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed || fallback;
}

function summarizeToolBlock(block: ExperimentBlockEvent): string {
  const fnName = block.toolCall?.function?.name;
  if (!fnName) {
    return collapseOneLine(block.text, '（工具调用）');
  }
  const argsText =
    block.toolCall?.function?.arguments !== undefined
      ? JSON.stringify(block.toolCall.function.arguments)
      : '';
  return `${fnName}(${collapseOneLine(argsText, '')})`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function buildTaskTrajectoryModel(
  item: LogiQa2ItemTrace,
  templates: Record<string, ExperimentTemplatePair>,
  config: ExperimentConfigSnapshot,
  fallbackModelName?: string,
): TaskTrajectoryModel {
  const turns: TrajectoryTurnSection[] = [];
  const allRecords: TrajectoryRecord[] = [];
  const rawSpans: Array<
    Omit<
      TrajectoryTimelineSpan,
      'leftPercent' | 'widthPercent' | 'equalLeftPercent' | 'equalWidthPercent'
    >
  > = [];

  let cumulativeOffsetMs = 0;
  let seqCounter = 1;

  for (const roundTrace of item.rounds) {
    const roundNum = roundTrace.round;
    const messages = roundTrace.request?.messages ?? [];
    const templateKey = `${item.task}_${item.language}`;
    const systemMsg =
      messages.find((m) => m.role === 'system')?.content ??
      templates[templateKey]?.system ??
      '';
    const userMsg = messages.find((m) => m.role === 'user')?.content ?? '';
    const modelName =
      roundTrace.request?.model ?? config.model?.name ?? fallbackModelName ?? 'unknown';
    const maxBlockReadyMs = roundTrace.blocks.reduce(
      (maxVal, b) => Math.max(maxVal, b.readyMs || 0),
      0,
    );
    const roundDurationMs = Math.max(
      roundTrace.timing?.elapsedMs ?? 0,
      roundTrace.usage?.elapsedMs ?? 0,
      maxBlockReadyMs,
      1,
    );
    const ttftMs = roundTrace.timing?.firstChunkMs ?? roundTrace.usage?.firstChunkMs ?? null;
    const roundError = roundTrace.error ?? item.error;
    const isRoundError = Boolean(roundError || item.status === 'FAILED');
    const roundRecords: TrajectoryRecord[] = [];

    // 1. 系统提示词记录
    const systemId = `r${roundNum}-system`;
    const systemIndex = seqCounter++;
    const systemRecord: TrajectoryRecord = {
      id: systemId,
      round: roundNum,
      indexLabel: `${systemIndex}`,
      kind: 'system',
      tagLabel: '系统',
      summary: collapseOneLine(systemMsg, '本次请求无系统提示词'),
      searchableText: `${systemMsg} ${modelName} ${JSON.stringify(roundTrace.request?.options ?? {})}`,
      isChildBlock: false,
      isError: false,
      inputMetric: '',
      outputMetric: '',
      thinkMetric: '',
      timeMetric: '0ms',
      startMs: cumulativeOffsetMs,
      endMs: cumulativeOffsetMs,
      ttftMs: null,
      systemData: {
        systemPrompt: systemMsg,
        requestModel: modelName,
        requestOptions: roundTrace.request?.options ?? {},
        config,
      },
    };
    roundRecords.push(systemRecord);
    allRecords.push(systemRecord);

    // 2. 用户题目输入记录
    const userId = `r${roundNum}-user`;
    const userIndex = seqCounter++;
    const userPreview = [item.context, item.question].filter(Boolean).join(' · ');
    const userRecord: TrajectoryRecord = {
      id: userId,
      round: roundNum,
      indexLabel: `${userIndex}`,
      kind: 'user',
      tagLabel: '用户',
      summary: collapseOneLine(userPreview || userMsg, `题目 #${item.itemId}`),
      searchableText: `${userMsg} ${item.context ?? ''} ${item.question} ${item.options.join(' ')}`,
      isChildBlock: false,
      isError: false,
      inputMetric:
        roundTrace.usage?.promptEvalCount != null
          ? formatTokensCount(roundTrace.usage.promptEvalCount)
          : '',
      outputMetric: '',
      thinkMetric: '',
      timeMetric: '0ms',
      startMs: cumulativeOffsetMs,
      endMs: cumulativeOffsetMs,
      ttftMs: null,
      userData: {
        rawPrompt: userMsg,
        context: item.context,
        question: item.question,
        options: item.options,
        task: item.task,
        language: item.language,
        split: item.split,
        sourceId: item.sourceId,
        itemId: item.itemId,
      },
    };
    roundRecords.push(userRecord);
    allRecords.push(userRecord);

    rawSpans.push({
      id: `span-${userId}`,
      recordId: userId,
      round: roundNum,
      lane: 0,
      kind: 'user',
      label: `第 ${roundNum} 轮输入`,
      tooltip: `用户请求 #${userIndex} · 起点 ${formatDurationMs(cumulativeOffsetMs)}`,
      isError: false,
      startMs: cumulativeOffsetMs,
      endMs: cumulativeOffsetMs + Math.max(roundDurationMs * 0.04, 15),
      durationMs: 0,
      ttftPercent: null,
    });

    // 3. 助手推理主记录
    const assistantId = `r${roundNum}-assistant`;
    const assistantIndex = seqCounter++;
    const decodedRaw = decodeRawResponse(roundTrace.rawResponse);
    const contentText = roundTrace.response?.content ?? '';
    const thinkingText = roundTrace.response?.thinking ?? '';
    const assistantSummary = isRoundError && !contentText.trim()
      ? collapseOneLine(roundError ?? '推理失败')
      : collapseOneLine(
          contentText ||
            (roundTrace.response?.toolCalls?.length ? '（工具调用）' : thinkingText),
          '无输出内容',
        );

    const assistantRecord: TrajectoryRecord = {
      id: assistantId,
      round: roundNum,
      indexLabel: `${assistantIndex}`,
      kind: 'assistant',
      tagLabel: '助手',
      summary: assistantSummary,
      searchableText: `${thinkingText} ${contentText} ${roundError ?? ''} ${JSON.stringify(roundTrace.response?.toolCalls ?? [])}`,
      isChildBlock: false,
      isError: isRoundError,
      inputMetric: formatTokensCount(roundTrace.usage?.promptEvalCount),
      outputMetric:
        roundTrace.usage?.evalCount != null
          ? formatTokensCount(roundTrace.usage.evalCount)
          : contentText
            ? `${contentText.length} 字`
            : '—',
      thinkMetric: thinkingText ? `${thinkingText.length} 字` : '—',
      timeMetric: formatElapsedSecondsCompact(
        roundTrace.timing?.elapsedMs ?? roundTrace.usage?.elapsedMs,
      ),
      startMs: cumulativeOffsetMs,
      endMs: cumulativeOffsetMs + roundDurationMs,
      ttftMs,
      assistantData: {
        roundTrace,
        decodedRaw,
        truncatedByLength: roundTrace.usage?.doneReason === 'length',
        emptyContentWarning: !isRoundError && contentText.trim().length === 0,
        taskError: roundError,
      },
    };
    roundRecords.push(assistantRecord);
    allRecords.push(assistantRecord);

    const ttftPercent =
      ttftMs != null && roundDurationMs > 0
        ? clamp((ttftMs / roundDurationMs) * 100, 4, 96)
        : null;

    rawSpans.push({
      id: `span-${assistantId}`,
      recordId: assistantId,
      round: roundNum,
      lane: 1,
      kind: 'assistant',
      label: `第 ${roundNum} 轮推理`,
      tooltip: [
        `模型推理 · 总计 ${formatDurationMs(roundDurationMs)}`,
        ttftMs != null ? `TTFT ${formatDurationMs(ttftMs)}` : null,
        roundTrace.timing?.tokensPerSecond != null
          ? `吞吐 ${formatThroughput(roundTrace.timing.tokensPerSecond)}`
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
      isError: isRoundError,
      startMs: cumulativeOffsetMs,
      endMs: cumulativeOffsetMs + roundDurationMs,
      durationMs: roundDurationMs,
      ttftPercent,
    });

    // 4. 分段展示块 / 工具调用子记录
    let prevReadyMs = ttftMs != null ? Math.min(ttftMs, maxBlockReadyMs) : 0;
    for (const block of roundTrace.blocks) {
      const blockId = `r${roundNum}-b${block.blockIndex}`;
      const blockKind: TrajectoryRecordKind =
        block.channel === 'thinking'
          ? 'thinking_block'
          : block.channel === 'tool_calls'
            ? 'tool'
            : 'content_block';
      const channelMeta = formatBlockChannelMeta(block.channel);
      const blockSummary =
        block.channel === 'tool_calls'
          ? summarizeToolBlock(block)
          : collapseOneLine(block.text, '（空块）');

      const blockStart = cumulativeOffsetMs + Math.min(prevReadyMs, block.readyMs);
      const blockEnd = cumulativeOffsetMs + Math.max(block.readyMs, prevReadyMs + 10);
      prevReadyMs = block.readyMs;

      const blockRecord: TrajectoryRecord = {
        id: blockId,
        round: roundNum,
        indexLabel: `${assistantIndex}.${block.blockIndex}`,
        kind: blockKind,
        tagLabel: channelMeta.shortLabel,
        summary: blockSummary,
        searchableText: `${block.text} ${block.toolCall ? JSON.stringify(block.toolCall) : ''}`,
        isChildBlock: true,
        parentAssistantId: assistantId,
        isError: false,
        inputMetric: '',
        outputMetric: block.channel === 'content' ? `${block.charCount} 字` : '',
        thinkMetric: block.channel === 'thinking' ? `${block.charCount} 字` : '',
        timeMetric: `+${formatElapsedSecondsCompact(block.readyMs)}`,
        startMs: blockStart,
        endMs: blockEnd,
        ttftMs: null,
        blockData: { block },
      };
      roundRecords.push(blockRecord);
      allRecords.push(blockRecord);

      rawSpans.push({
        id: `span-${blockId}`,
        recordId: blockId,
        round: roundNum,
        lane: 2,
        kind: blockKind,
        label: `块 #${block.blockIndex}`,
        tooltip: [
          `块 #${block.blockIndex} (${channelMeta.shortLabel})`,
          `就绪 ${formatDurationMs(block.readyMs)}`,
          block.intervalMs != null ? `间隔 ${formatDurationMs(block.intervalMs)}` : null,
          `${block.charCount} 字`,
        ]
          .filter(Boolean)
          .join(' · '),
        isError: false,
        startMs: blockStart,
        endMs: blockEnd,
        durationMs: Math.max(blockEnd - blockStart, 0),
        ttftPercent: null,
      });
    }

    const doneReason = roundTrace.usage?.doneReason ?? null;
    const requestParts = [`请求 #${roundNum}`, modelName];
    if (doneReason) {
      requestParts.push(`done=${doneReason}`);
    }
    if (roundTrace.timing?.tokensPerSecond != null) {
      requestParts.push(formatThroughput(roundTrace.timing.tokensPerSecond));
    }

    turns.push({
      round: roundNum,
      requestLabel: requestParts.join(' · '),
      modelName,
      doneReason,
      isError: isRoundError,
      records: roundRecords,
    });

    cumulativeOffsetMs += roundDurationMs;
  }

  const totalDurationMs = Math.max(cumulativeOffsetMs, 1);
  const spanCount = Math.max(rawSpans.length, 1);
  const equalStep = 100 / spanCount;

  const spans: TrajectoryTimelineSpan[] = rawSpans.map((span, idx) => {
    const rawLeft = (span.startMs / totalDurationMs) * 100;
    const rawWidth = ((span.endMs - span.startMs) / totalDurationMs) * 100;
    const leftPercent = clamp(rawLeft, 0, 98.5);
    const widthPercent = clamp(rawWidth, 1.5, 100 - leftPercent);

    return {
      ...span,
      leftPercent,
      widthPercent,
      equalLeftPercent: idx * equalStep + 0.5,
      equalWidthPercent: Math.max(equalStep - 1, 1.5),
    };
  });

  return {
    totalDurationMs: item.rounds.length > 0 ? cumulativeOffsetMs : 0,
    turns,
    allRecords,
    spans,
  };
}

export function matchesTrajectorySearch(record: TrajectoryRecord, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return (
    record.searchableText.toLowerCase().includes(normalized) ||
    record.tagLabel.toLowerCase().includes(normalized) ||
    record.summary.toLowerCase().includes(normalized)
  );
}
