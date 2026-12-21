import type {
  CapturedBlockDisplayRecord,
  CapturedExperimentSession,
  CapturedItemSession,
  ClockAlignmentMeta,
  ClockPoint,
  DisagreementAttributionReason,
  DisagreementReviewEvaluation,
  DisagreementType,
  ExperimentBlockEvent,
  ExperimentManifest,
  ExperimentParadigm,
  ExperimentResearchExportPayload,
  ExperimentReviewResult,
  ExperimentSseEvent,
  MindWanderingInterval,
  ParticipantRatingItem,
  PlaybackPhaseName,
  PreparedExperiment,
  ReviewDisagreementItem,
  ReviewUnresolvedReason,
  TimelineEventRecord,
  TimelineEventType,
  TriggerBindingConfig,
  TriggerInputSource,
  TriggerPressRecord,
  VisualWindow,
} from '../../types/benchmarkExperiment';

export interface ClockAdapter {
  nowMono: () => number;
  nowEpoch: () => number;
  timeOrigin?: number;
  timeZone?: string;
  utcOffsetMinutes?: number;
}

function createDefaultClockAdapter(): ClockAdapter {
  const perf = globalThis.performance;
  const fallbackOrigin = Date.now() - (perf ? perf.now() : 0);
  const timeOrigin =
    perf && typeof perf.timeOrigin === 'number' && Number.isFinite(perf.timeOrigin)
      ? perf.timeOrigin
      : fallbackOrigin;
  let resolvedTimeZone = 'UTC';
  try {
    resolvedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    resolvedTimeZone = 'UTC';
  }
  return {
    nowMono: () => (perf ? perf.now() : Date.now() - timeOrigin),
    nowEpoch: () => Date.now(),
    timeOrigin,
    timeZone: resolvedTimeZone,
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
  };
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export const DEFAULT_TRIGGER_BINDING: TriggerBindingConfig = {
  keyboard: {
    enabled: true,
    code: 'Space',
    key: ' ',
    label: 'Space（空格键）',
  },
  gamepad: {
    enabled: true,
    buttonIndex: 0,
    label: '手柄按键 B0（A / Cross）',
  },
};

export const GAMEPAD_BUTTON_PRESETS: ReadonlyArray<{
  buttonIndex: number;
  label: string;
}> = [
  { buttonIndex: 0, label: '手柄按键 B0（A / Cross）' },
  { buttonIndex: 1, label: '手柄按键 B1（B / Circle）' },
  { buttonIndex: 2, label: '手柄按键 B2（X / Square）' },
  { buttonIndex: 3, label: '手柄按键 B3（Y / Triangle）' },
  { buttonIndex: 4, label: '手柄按键 B4（LB / L1）' },
  { buttonIndex: 5, label: '手柄按键 B5（RB / R1）' },
  { buttonIndex: 6, label: '手柄按键 B6（LT / L2）' },
  { buttonIndex: 7, label: '手柄按键 B7（RT / R2）' },
  { buttonIndex: -1, label: '任意手柄按键' },
];

const FORBIDDEN_TRIGGER_CODES = new Set([
  'Escape',
  'F11',
  'F12',
  'MetaLeft',
  'MetaRight',
  'ContextMenu',
  'Tab',
]);

const FORBIDDEN_TRIGGER_KEYS = new Set(['Escape', 'F11', 'F12', 'Meta', 'Tab']);

export function isForbiddenTriggerKeyCode(code: string, key?: string): boolean {
  if (code && FORBIDDEN_TRIGGER_CODES.has(code)) {
    return true;
  }
  if (key && FORBIDDEN_TRIGGER_KEYS.has(key)) {
    return true;
  }
  return false;
}

export function formatKeyboardTriggerLabel(code: string, key: string): string {
  if (code === 'Space' || key === ' ') {
    return 'Space（空格键）';
  }
  if (code === 'Enter' || code === 'NumpadEnter') {
    return `${code}（回车键）`;
  }
  if (code.startsWith('Key') && code.length === 4) {
    return `${code}（${code.slice(3).toUpperCase()} 键）`;
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return `${code}（数字 ${code.slice(5)}）`;
  }
  const arrowLabels: Record<string, string> = {
    ArrowUp: 'ArrowUp（方向键 ↑）',
    ArrowDown: 'ArrowDown（方向键 ↓）',
    ArrowLeft: 'ArrowLeft（方向键 ←）',
    ArrowRight: 'ArrowRight（方向键 →）',
  };
  if (arrowLabels[code]) {
    return arrowLabels[code];
  }
  if (code && key && key !== code && key.length === 1) {
    return `${code}（${key.toUpperCase()}）`;
  }
  return code || key || '未知按键';
}

export function formatGamepadButtonLabel(buttonIndex: number): string {
  const matched = GAMEPAD_BUTTON_PRESETS.find((item) => item.buttonIndex === buttonIndex);
  if (matched) {
    return matched.label;
  }
  if (buttonIndex < 0) {
    return '任意手柄按键';
  }
  return `手柄按键 B${buttonIndex}`;
}

export function matchesKeyboardTrigger(
  event: { code?: string; key?: string; repeat?: boolean },
  binding: TriggerBindingConfig,
): boolean {
  if (!binding.keyboard.enabled || event.repeat) {
    return false;
  }
  const eventCode = event.code ?? '';
  const eventKey = event.key ?? '';
  if (isForbiddenTriggerKeyCode(eventCode, eventKey)) {
    return false;
  }
  if (eventCode && binding.keyboard.code) {
    return eventCode === binding.keyboard.code;
  }
  if (eventKey && binding.keyboard.key) {
    if (eventKey.length === 1 && binding.keyboard.key.length === 1) {
      return eventKey.toLowerCase() === binding.keyboard.key.toLowerCase();
    }
    return eventKey === binding.keyboard.key;
  }
  return false;
}

export function matchesGamepadButton(
  buttonIndex: number,
  binding: TriggerBindingConfig,
): boolean {
  if (!binding.gamepad.enabled || buttonIndex < 0) {
    return false;
  }
  if (binding.gamepad.buttonIndex === -1) {
    return true;
  }
  return buttonIndex === binding.gamepad.buttonIndex;
}

function formatLetter(index: number): string {
  if (index < 0 || index >= 26) {
    return String(index + 1);
  }
  return String.fromCharCode(65 + index);
}

export function resolveChoiceAnswerLabel(
  optionIndex: number,
  options: ReadonlyArray<string>,
  task: string,
): string {
  if (task.trim().toUpperCase() === 'NLI') {
    return options[optionIndex] ?? formatLetter(optionIndex);
  }
  return formatLetter(optionIndex);
}

export function checkBlindRetestCorrect(
  optionIndex: number,
  options: ReadonlyArray<string>,
  goldAnswer: string,
  task: string,
): boolean {
  const normalizedGold = goldAnswer.trim();
  if (!normalizedGold || optionIndex < 0 || optionIndex >= options.length) {
    return false;
  }
  if (task.trim().toUpperCase() === 'NLI') {
    return (options[optionIndex] ?? '').trim().toLowerCase() === normalizedGold.toLowerCase();
  }
  return formatLetter(optionIndex).toUpperCase() === normalizedGold.toUpperCase();
}

export function formatAnswerWithOptionText(
  answer: string,
  options: ReadonlyArray<string>,
  task: string,
): string {
  const normalized = answer.trim();
  if (!normalized) {
    return '—';
  }
  if (task.trim().toUpperCase() === 'NLI') {
    const idx = options.findIndex((opt) => opt.trim().toLowerCase() === normalized.toLowerCase());
    if (idx >= 0) {
      return `${formatLetter(idx)}. ${options[idx]}`;
    }
    return normalized;
  }
  if (normalized.length === 1) {
    const idx = normalized.toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) {
      return `${formatLetter(idx)}. ${options[idx]}`;
    }
  }
  return normalized;
}

export function getDisagreementType(disagreement: ReviewDisagreementItem): DisagreementType {
  return !disagreement.modelCorrect && disagreement.participantCorrect
    ? 'missed_error'
    : 'flagged_correct';
}

export interface AttributionOptionMeta {
  value: DisagreementAttributionReason;
  label: string;
  description: string;
  applicableTo: ReadonlyArray<DisagreementType>;
  impliesMindWandering: boolean;
}

export const ATTRIBUTION_REASON_OPTIONS: ReadonlyArray<AttributionOptionMeta> = [
  {
    value: 'mind_wandering',
    label: '走神 / 注意力游离',
    description: '当时注意力短暂偏离，未能专注审视模型的推理过程或结论',
    applicableTo: ['missed_error', 'flagged_correct'],
    impliesMindWandering: true,
  },
  {
    value: 'misled_by_model',
    label: '被模型推理思路误导',
    description: '认真阅读了模型输出，但被模型表面合理的错误论证说服',
    applicableTo: ['missed_error'],
    impliesMindWandering: false,
  },
  {
    value: 'question_difficulty',
    label: '题目本身推理困难 / 理解偏差',
    description: '对该题逻辑关系判断不一致，并非因为注意力游离',
    applicableTo: ['missed_error', 'flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'insufficient_reading_time',
    label: '呈现节奏较快未读完',
    description: '题目或响应块停留时间不足，未来得及完成核验',
    applicableTo: ['missed_error', 'flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'forgot_or_late_trigger',
    label: '已察觉异常但漏按 / 延迟按下触发键',
    description: '实验时发现了问题，但在切换到下一阶段前未能及时按下触发键',
    applicableTo: ['missed_error'],
    impliesMindWandering: false,
  },
  {
    value: 'model_reasoning_flaw',
    label: '模型中间推理有瑕疵（最终答案碰巧正确）',
    description: '模型提取出的最终选项虽与标准答案一致，但推导步骤存在逻辑漏洞',
    applicableTo: ['flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'participant_misjudgment',
    label: '实验时自身瞬时判断有误',
    description: '专注阅读了内容，但当时对选项真假做出了错误判断',
    applicableTo: ['flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'accidental_trigger',
    label: '误触触发键',
    description: '手指误碰键盘或手柄按键，本意并非质疑该题',
    applicableTo: ['flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'extraction_mismatch',
    label: '提取答案与模型正文表述不一致',
    description: '模型正文实际表达存疑或模糊，自动提取出的选项未能反映正文问题',
    applicableTo: ['missed_error', 'flagged_correct'],
    impliesMindWandering: false,
  },
  {
    value: 'other',
    label: '其他原因（在备注中说明）',
    description: '不属于以上分类的其他主观或环境因素',
    applicableTo: ['missed_error', 'flagged_correct'],
    impliesMindWandering: false,
  },
];

export const UNRESOLVED_REASON_LABELS: Record<ReviewUnresolvedReason, string> = {
  TASK_FAILED: '单题推理失败或提前取消',
  INVALID_RECORD: '原始响应记录缺失或损坏',
  EMPTY_CONTENT: '模型未输出正文内容',
  UNKNOWN: '模型输出无法提取出唯一选项',
  EXTRACTION_FAILED: '答案提取模型调用超时或格式异常',
};

export function getInitialDisagreementAttribution(
  disagreement: ReviewDisagreementItem,
  retestCorrect: boolean,
): {
  disagreementType: DisagreementType;
  autoMindWanderingCandidate: boolean;
  confirmedMindWandering: boolean;
  attributionReason: DisagreementAttributionReason;
} {
  const disagreementType = getDisagreementType(disagreement);
  if (disagreementType === 'missed_error') {
    if (retestCorrect) {
      return {
        disagreementType,
        autoMindWanderingCandidate: true,
        confirmedMindWandering: true,
        attributionReason: 'mind_wandering',
      };
    }
    return {
      disagreementType,
      autoMindWanderingCandidate: false,
      confirmedMindWandering: false,
      attributionReason: 'question_difficulty',
    };
  }

  return {
    disagreementType,
    autoMindWanderingCandidate: false,
    confirmedMindWandering: false,
    attributionReason: retestCorrect ? 'model_reasoning_flaw' : 'participant_misjudgment',
  };
}

export interface SessionRecorderInitOptions {
  experiment: PreparedExperiment;
  paradigm: ExperimentParadigm;
  showBlockWaitProgress: boolean;
  triggerBinding: TriggerBindingConfig;
  initialParticipantId?: string;
  clock?: ClockAdapter;
}

export interface TriggerPressInput {
  source: TriggerInputSource;
  code: string;
  keyOrButton: string;
  label: string;
  monoMs?: number;
  gamepadIndex?: number;
  gamepadId?: string;
}

export class ExperimentSessionRecorder {
  private readonly experiment: PreparedExperiment;
  private readonly paradigm: ExperimentParadigm;
  private readonly showBlockWaitProgress: boolean;
  private readonly triggerBinding: TriggerBindingConfig;
  private readonly initialParticipantId: string;
  private readonly clock: ClockAdapter;
  private readonly timeOriginEpochMs: number;
  private readonly timeZone: string;
  private readonly utcOffsetMinutes: number;

  private startMonoMs = 0;
  private startDateNowEpochMs = 0;
  private started = false;
  private interruptedByUser = false;

  private phase: PlaybackPhaseName = 'silent_interval';
  private currentItemIndex: number | null = null;
  private currentItemId: number | null = null;

  private readonly orderedItems: CapturedItemSession[] = [];
  private readonly itemsById = new Map<number, CapturedItemSession>();
  private readonly receivedBlockTimes = new Map<string, ClockPoint>();
  private readonly timelineEvents: TimelineEventRecord[] = [];
  private readonly triggerEvents: TriggerPressRecord[] = [];

  private activeRestEventSeq: number | null = null;
  private activeQuestionEventSeq: number | null = null;
  private activeWaitingWindow: VisualWindow | null = null;
  private activeBlockRecord: CapturedBlockDisplayRecord | null = null;
  private activeBlockEventSeq: number | null = null;

  constructor(options: SessionRecorderInitOptions) {
    this.experiment = options.experiment;
    this.paradigm = options.paradigm;
    this.showBlockWaitProgress = options.showBlockWaitProgress;
    this.triggerBinding = structuredClone(options.triggerBinding);
    this.initialParticipantId = (options.initialParticipantId ?? '').trim();
    this.clock = options.clock ?? createDefaultClockAdapter();
    this.timeOriginEpochMs =
      this.clock.timeOrigin ?? this.clock.nowEpoch() - this.clock.nowMono();
    this.timeZone = this.clock.timeZone ?? 'UTC';
    this.utcOffsetMinutes = this.clock.utcOffsetMinutes ?? -new Date().getTimezoneOffset();

    options.experiment.items.forEach((snapshot, idx) => {
      const itemSession: CapturedItemSession = {
        order: idx + 1,
        snapshot,
        status: 'PENDING',
        error: null,
        restWindow: null,
        executionRequestedAt: null,
        questionWindow: null,
        fullPresentationWindow: null,
        waitingWindows: [],
        displayedBlocks: [],
        aggregatedResponses: [],
        triggerPressed: false,
        participantCorrect: true,
        firstTriggerAt: null,
        triggerPresses: [],
      };
      this.orderedItems.push(itemSession);
      this.itemsById.set(snapshot.itemId, itemSession);
    });
  }

  private normalizeMonoMs(candidateMonoMs?: number): number {
    const nowMono = this.clock.nowMono();
    if (
      typeof candidateMonoMs === 'number' &&
      Number.isFinite(candidateMonoMs) &&
      candidateMonoMs > 0 &&
      candidateMonoMs <= nowMono + 100
    ) {
      return candidateMonoMs;
    }
    return nowMono;
  }

  private toClockPoint(monoMs?: number): ClockPoint {
    const resolvedMono = this.normalizeMonoMs(monoMs);
    const baseMono = this.started ? this.startMonoMs : resolvedMono;
    const epochMs = roundMs(this.timeOriginEpochMs + resolvedMono);
    return {
      monoMs: roundMs(resolvedMono),
      epochMs,
      isoUtc: new Date(epochMs).toISOString(),
      relativeMs: roundMs(resolvedMono - baseMono),
    };
  }

  private closeWindow(windowObj: VisualWindow | null, endPoint: ClockPoint): void {
    if (!windowObj || windowObj.end !== null) {
      return;
    }
    windowObj.end = endPoint;
    const onset = windowObj.painted ?? windowObj.start;
    windowObj.durationMs = roundMs(Math.max(0, endPoint.monoMs - onset.monoMs));
  }

  private appendEvent(
    type: TimelineEventType,
    at: ClockPoint,
    params?: {
      itemId?: number | null;
      itemOrder?: number | null;
      blockIndex?: number | null;
      detail?: Record<string, unknown>;
    },
  ): TimelineEventRecord {
    const record: TimelineEventRecord = {
      seq: this.timelineEvents.length + 1,
      type,
      at,
      itemId: params?.itemId ?? null,
      itemOrder: params?.itemOrder ?? null,
      blockIndex: params?.blockIndex ?? null,
      detail: params?.detail,
    };
    this.timelineEvents.push(record);
    return record;
  }

  private markEventPainted(seq: number | null, paintedPoint: ClockPoint): void {
    if (seq === null) {
      return;
    }
    const target = this.timelineEvents[seq - 1];
    if (target) {
      target.paintedAt = paintedPoint;
    }
  }

  private blockKey(itemId: number, round: number, blockIndex: number): string {
    return `${itemId}-${round}-${blockIndex}`;
  }

  startExperiment(): ClockPoint {
    const mono = this.clock.nowMono();
    this.startMonoMs = mono;
    this.startDateNowEpochMs = this.clock.nowEpoch();
    this.started = true;
    this.phase = 'silent_interval';
    const startPoint = this.toClockPoint(mono);
    this.appendEvent('experiment_started', startPoint, {
      detail: {
        runId: this.experiment.runId,
        paradigm: this.paradigm,
        showBlockWaitProgress: this.showBlockWaitProgress,
        itemCount: this.orderedItems.length,
        keyboardTrigger: this.triggerBinding.keyboard,
        gamepadTrigger: this.triggerBinding.gamepad,
      },
    });
    return startPoint;
  }

  beginRest(itemIndex: number): void {
    if (!this.started) {
      this.startExperiment();
    }
    const at = this.toClockPoint();
    this.closeActiveSegments(at);
    this.phase = 'silent_interval';
    this.currentItemIndex = itemIndex;
    this.currentItemId = null;

    const item = this.orderedItems[itemIndex];
    if (!item) {
      return;
    }
    item.restWindow = {
      start: at,
      painted: null,
      end: null,
      durationMs: null,
    };
    const ev = this.appendEvent('rest_started', at, {
      itemId: item.snapshot.itemId,
      itemOrder: item.order,
      detail: {
        plannedSeconds: this.experiment.playback.intervalSeconds,
        isInitialRest: itemIndex === 0,
      },
    });
    this.activeRestEventSeq = ev.seq;
  }

  markRestPainted(itemIndex: number, rafMonoMs?: number): void {
    const item = this.orderedItems[itemIndex];
    if (!item?.restWindow || item.restWindow.painted !== null) {
      return;
    }
    const painted = this.toClockPoint(rafMonoMs);
    item.restWindow.painted = painted;
    this.markEventPainted(this.activeRestEventSeq, painted);
  }

  endRest(itemIndex: number): void {
    const item = this.orderedItems[itemIndex];
    if (!item?.restWindow || item.restWindow.end !== null) {
      return;
    }
    const endPoint = this.toClockPoint();
    this.closeWindow(item.restWindow, endPoint);
    this.activeRestEventSeq = null;
    this.appendEvent('rest_ended', endPoint, {
      itemId: item.snapshot.itemId,
      itemOrder: item.order,
      detail: {
        durationMs: item.restWindow.durationMs,
      },
    });
  }

  markItemExecutionRequested(itemId: number): void {
    const item = this.itemsById.get(itemId);
    if (!item) {
      return;
    }
    const at = this.toClockPoint();
    item.executionRequestedAt = at;
    this.appendEvent('item_execution_requested', at, {
      itemId,
      itemOrder: item.order,
    });
  }

  beginQuestionCenter(itemId: number): void {
    const item = this.itemsById.get(itemId);
    if (!item) {
      return;
    }
    const at = this.toClockPoint();
    this.closeActiveSegments(at);
    this.phase = 'question_center';
    this.currentItemIndex = item.order - 1;
    this.currentItemId = itemId;

    item.questionWindow = {
      start: at,
      painted: null,
      end: null,
      durationMs: null,
    };
    item.fullPresentationWindow = {
      start: at,
      painted: null,
      end: null,
      durationMs: null,
    };
    const ev = this.appendEvent('question_presented', at, {
      itemId,
      itemOrder: item.order,
      detail: {
        task: item.snapshot.task,
        language: item.snapshot.language,
        plannedSeconds: this.experiment.playback.questionSeconds,
      },
    });
    this.activeQuestionEventSeq = ev.seq;
  }

  markQuestionPainted(itemId: number, rafMonoMs?: number): void {
    const item = this.itemsById.get(itemId);
    if (!item?.questionWindow || item.questionWindow.painted !== null) {
      return;
    }
    const painted = this.toClockPoint(rafMonoMs);
    item.questionWindow.painted = painted;
    if (item.fullPresentationWindow && item.fullPresentationWindow.painted === null) {
      item.fullPresentationWindow.painted = painted;
    }
    this.markEventPainted(this.activeQuestionEventSeq, painted);
  }

  endQuestionCenter(itemId: number): void {
    const item = this.itemsById.get(itemId);
    if (!item?.questionWindow || item.questionWindow.end !== null) {
      return;
    }
    const endPoint = this.toClockPoint();
    this.closeWindow(item.questionWindow, endPoint);
    this.updateFullPresentationEnd(item, endPoint);
    this.activeQuestionEventSeq = null;
    this.appendEvent('question_docked', endPoint, {
      itemId,
      itemOrder: item.order,
      detail: {
        durationMs: item.questionWindow.durationMs,
      },
    });
  }

  recordSseEvent(event: ExperimentSseEvent): void {
    const at = this.toClockPoint();
    const item = this.itemsById.get(event.itemId) ?? null;
    const itemOrder = item?.order ?? null;

    switch (event.type) {
      case 'task_started': {
        if (item && item.status === 'PENDING') {
          item.status = 'RUNNING';
        }
        this.appendEvent('sse_task_started', at, {
          itemId: event.itemId,
          itemOrder,
        });
        break;
      }
      case 'round_started': {
        this.appendEvent('sse_round_started', at, {
          itemId: event.itemId,
          itemOrder,
          detail: { round: event.round },
        });
        break;
      }
      case 'block': {
        this.receivedBlockTimes.set(
          this.blockKey(event.itemId, event.round, event.blockIndex),
          at,
        );
        this.appendEvent('sse_block_received', at, {
          itemId: event.itemId,
          itemOrder,
          blockIndex: event.blockIndex,
          detail: {
            round: event.round,
            channel: event.channel,
            charCount: event.charCount,
            serverReadyMs: event.readyMs,
            serverIntervalMs: event.intervalMs,
            splitReason: event.splitReason ?? null,
          },
        });
        break;
      }
      case 'round_completed': {
        if (item) {
          item.aggregatedResponses.push({
            round: event.round,
            thinking: event.thinking,
            content: event.content,
            toolCalls: event.toolCalls,
            usage: event.usage,
            timing: event.timing,
            receivedAt: at,
          });
        }
        this.appendEvent('sse_round_completed', at, {
          itemId: event.itemId,
          itemOrder,
          detail: {
            round: event.round,
            thinkingChars: event.thinking.length,
            contentChars: event.content.length,
            toolCallCount: event.toolCalls.length,
            usage: event.usage,
            timing: event.timing,
          },
        });
        break;
      }
      case 'task_completed': {
        if (item) {
          item.status = event.status;
        }
        this.appendEvent('sse_task_completed', at, {
          itemId: event.itemId,
          itemOrder,
          detail: { status: event.status },
        });
        break;
      }
      case 'error': {
        if (item) {
          item.status = 'FAILED';
          item.error = event.message;
        }
        this.appendEvent('sse_error', at, {
          itemId: event.itemId,
          itemOrder,
          detail: { round: event.round ?? null, message: event.message },
        });
        break;
      }
    }
  }

  beginWaitingBlock(itemId: number): void {
    const item = this.itemsById.get(itemId);
    if (!item) {
      return;
    }
    const at = this.toClockPoint();
    this.closeActiveBlockAndWaiting(at);
    this.phase = 'waiting_block';
    this.currentItemId = itemId;

    const waitWindow: VisualWindow = {
      start: at,
      painted: null,
      end: null,
      durationMs: null,
    };
    item.waitingWindows.push(waitWindow);
    this.activeWaitingWindow = waitWindow;
    this.appendEvent('block_wait_started', at, {
      itemId,
      itemOrder: item.order,
    });
  }

  endWaitingBlock(itemId: number): void {
    if (!this.activeWaitingWindow) {
      return;
    }
    const item = this.itemsById.get(itemId);
    const endPoint = this.toClockPoint();
    const durationTarget = this.activeWaitingWindow;
    this.closeWindow(durationTarget, endPoint);
    this.activeWaitingWindow = null;
    if (item) {
      this.updateFullPresentationEnd(item, endPoint);
    }
    this.appendEvent('block_wait_ended', endPoint, {
      itemId,
      itemOrder: item?.order ?? null,
      detail: {
        durationMs: durationTarget.durationMs,
      },
    });
  }

  beginBlockDisplay(
    block: ExperimentBlockEvent,
    initialPhase: 'block_playing' | 'block_streaming',
  ): void {
    const item = this.itemsById.get(block.itemId);
    if (!item) {
      return;
    }
    const at = this.toClockPoint();
    this.closeActiveBlockAndWaiting(at);
    this.phase = initialPhase;
    this.currentItemIndex = item.order - 1;
    this.currentItemId = block.itemId;

    const record: CapturedBlockDisplayRecord = {
      itemId: block.itemId,
      round: block.round,
      blockIndex: block.blockIndex,
      channel: block.channel,
      text: block.text,
      charCount: block.charCount,
      serverReadyMs: block.readyMs,
      serverIntervalMs: block.intervalMs,
      separatorBefore: block.separatorBefore,
      splitReason: block.splitReason,
      toolCall: block.toolCall,
      receivedAt:
        this.receivedBlockTimes.get(this.blockKey(block.itemId, block.round, block.blockIndex)) ??
        null,
      displayWindow: {
        start: at,
        painted: null,
        end: null,
        durationMs: null,
      },
      streamCompletedAt: null,
      triggerPressSeqs: [],
    };
    item.displayedBlocks.push(record);
    this.activeBlockRecord = record;

    const ev = this.appendEvent('block_presented', at, {
      itemId: block.itemId,
      itemOrder: item.order,
      blockIndex: block.blockIndex,
      detail: {
        round: block.round,
        channel: block.channel,
        charCount: block.charCount,
        mode: initialPhase,
      },
    });
    this.activeBlockEventSeq = ev.seq;
  }

  markBlockPainted(block: ExperimentBlockEvent, rafMonoMs?: number): void {
    if (
      !this.activeBlockRecord ||
      this.activeBlockRecord.itemId !== block.itemId ||
      this.activeBlockRecord.blockIndex !== block.blockIndex ||
      this.activeBlockRecord.displayWindow.painted !== null
    ) {
      return;
    }
    const painted = this.toClockPoint(rafMonoMs);
    this.activeBlockRecord.displayWindow.painted = painted;
    this.markEventPainted(this.activeBlockEventSeq, painted);
  }

  markBlockStreamCompleted(block: ExperimentBlockEvent): void {
    if (
      !this.activeBlockRecord ||
      this.activeBlockRecord.itemId !== block.itemId ||
      this.activeBlockRecord.blockIndex !== block.blockIndex
    ) {
      return;
    }
    const at = this.toClockPoint();
    this.phase = 'block_stream_waiting';
    this.activeBlockRecord.streamCompletedAt = at;
    const item = this.itemsById.get(block.itemId);
    this.appendEvent('block_stream_completed', at, {
      itemId: block.itemId,
      itemOrder: item?.order ?? null,
      blockIndex: block.blockIndex,
      detail: {
        round: block.round,
        channel: block.channel,
      },
    });
  }

  endBlockDisplay(block: ExperimentBlockEvent): void {
    if (
      !this.activeBlockRecord ||
      this.activeBlockRecord.itemId !== block.itemId ||
      this.activeBlockRecord.blockIndex !== block.blockIndex
    ) {
      return;
    }
    const endPoint = this.toClockPoint();
    const closedBlock = this.activeBlockRecord;
    this.closeWindow(closedBlock.displayWindow, endPoint);
    this.activeBlockRecord = null;
    this.activeBlockEventSeq = null;

    const item = this.itemsById.get(block.itemId);
    if (item) {
      this.updateFullPresentationEnd(item, endPoint);
    }
    this.appendEvent('block_ended', endPoint, {
      itemId: block.itemId,
      itemOrder: item?.order ?? null,
      blockIndex: block.blockIndex,
      detail: {
        round: block.round,
        channel: block.channel,
        durationMs: closedBlock.displayWindow.durationMs,
      },
    });
  }

  recordTaskErrorDisplay(itemId: number, message: string): void {
    const at = this.toClockPoint();
    this.closeActiveBlockAndWaiting(at);
    this.phase = 'task_error';
    this.currentItemId = itemId;
    const item = this.itemsById.get(itemId);
    if (item) {
      item.status = 'FAILED';
      item.error = message;
      this.updateFullPresentationEnd(item, at);
    }
    this.appendEvent('task_error_displayed', at, {
      itemId,
      itemOrder: item?.order ?? null,
      detail: { message },
    });
  }

  recordTriggerPress(input: TriggerPressInput): TriggerPressRecord {
    if (!this.started) {
      this.startExperiment();
    }
    const at = this.toClockPoint(input.monoMs);
    const isItemActivePhase =
      this.phase !== 'silent_interval' &&
      this.phase !== 'finishing' &&
      this.currentItemId !== null;

    const activeItem =
      isItemActivePhase && this.currentItemId !== null
        ? (this.itemsById.get(this.currentItemId) ?? null)
        : null;
    const contextItem =
      this.currentItemIndex !== null ? (this.orderedItems[this.currentItemIndex] ?? null) : null;

    let firstDisapprovalForItem = false;
    let offsetFromQuestionOnsetMs: number | null = null;
    let offsetFromBlockOnsetMs: number | null = null;

    if (activeItem) {
      firstDisapprovalForItem = !activeItem.triggerPressed;
      if (firstDisapprovalForItem) {
        activeItem.triggerPressed = true;
        activeItem.participantCorrect = false;
        activeItem.firstTriggerAt = at;
      }

      const qOnset = activeItem.questionWindow?.painted ?? activeItem.questionWindow?.start ?? null;
      if (qOnset) {
        offsetFromQuestionOnsetMs = roundMs(Math.max(0, at.monoMs - qOnset.monoMs));
      }
      if (this.activeBlockRecord && this.activeBlockRecord.itemId === activeItem.snapshot.itemId) {
        const bOnset =
          this.activeBlockRecord.displayWindow.painted ??
          this.activeBlockRecord.displayWindow.start;
        offsetFromBlockOnsetMs = roundMs(Math.max(0, at.monoMs - bOnset.monoMs));
      }
    }

    const record: TriggerPressRecord = {
      seq: this.triggerEvents.length + 1,
      source: input.source,
      code: input.code,
      keyOrButton: input.keyOrButton,
      label: input.label,
      gamepadIndex: input.gamepadIndex,
      gamepadId: input.gamepadId,
      at,
      phase: this.phase,
      mappedItemId: activeItem ? activeItem.snapshot.itemId : null,
      contextItemId: activeItem
        ? activeItem.snapshot.itemId
        : (contextItem?.snapshot.itemId ?? null),
      itemOrder: activeItem ? activeItem.order : (contextItem?.order ?? null),
      blockIndex: this.activeBlockRecord ? this.activeBlockRecord.blockIndex : null,
      blockChannel: this.activeBlockRecord ? this.activeBlockRecord.channel : null,
      offsetFromQuestionOnsetMs,
      offsetFromBlockOnsetMs,
      firstDisapprovalForItem,
    };

    this.triggerEvents.push(record);
    if (activeItem) {
      activeItem.triggerPresses.push(record);
      if (this.activeBlockRecord && this.activeBlockRecord.itemId === activeItem.snapshot.itemId) {
        this.activeBlockRecord.triggerPressSeqs.push(record.seq);
      }
    }

    this.appendEvent('trigger_pressed', at, {
      itemId: record.mappedItemId,
      itemOrder: record.itemOrder,
      blockIndex: record.blockIndex,
      detail: {
        triggerSeq: record.seq,
        source: record.source,
        code: record.code,
        label: record.label,
        phase: record.phase,
        contextItemId: record.contextItemId,
        firstDisapprovalForItem,
        offsetFromQuestionOnsetMs,
        offsetFromBlockOnsetMs,
      },
    });

    return record;
  }

  markInterrupted(): void {
    if (this.interruptedByUser) {
      return;
    }
    this.interruptedByUser = true;
    const at = this.toClockPoint();
    this.appendEvent('experiment_interrupted', at, {
      itemId: this.currentItemId,
      itemOrder:
        this.currentItemIndex !== null
          ? (this.orderedItems[this.currentItemIndex]?.order ?? null)
          : null,
      detail: { phaseAtInterrupt: this.phase },
    });
  }

  markFinishRequested(): void {
    if (!this.started) {
      this.startExperiment();
    }
    const at = this.toClockPoint();
    this.closeActiveSegments(at);
    this.phase = 'finishing';
    this.currentItemId = null;
    this.appendEvent('finish_requested', at);
  }

  finalize(manifest: ExperimentManifest | null): CapturedExperimentSession {
    if (!this.started) {
      this.startExperiment();
    }
    const endPoint = this.toClockPoint();
    this.closeActiveSegments(endPoint);
    this.phase = 'finishing';

    for (const item of this.orderedItems) {
      if (item.status === 'RUNNING') {
        item.status = 'FAILED';
        item.error = item.error ?? '实验提前结束';
      } else if (item.status === 'PENDING') {
        item.status = 'SKIPPED';
      }
      if (item.fullPresentationWindow && item.fullPresentationWindow.end === null) {
        this.closeWindow(item.fullPresentationWindow, endPoint);
      }
    }

    const startPoint = this.toClockPoint(this.startMonoMs);
    const engineStartedAtIso = manifest?.startedAt ?? null;
    const engineFinishedAtIso = manifest?.finishedAt ?? null;
    const parsedEngineStart = engineStartedAtIso ? Date.parse(engineStartedAtIso) : Number.NaN;
    const clientToEngineStartOffsetMs = Number.isFinite(parsedEngineStart)
      ? roundMs(startPoint.epochMs - parsedEngineStart)
      : null;

    const clockAlignment: ClockAlignmentMeta = {
      timeOriginEpochMs: roundMs(this.timeOriginEpochMs),
      startDateNowEpochMs: this.startDateNowEpochMs,
      clockSkewMs: roundMs(this.startDateNowEpochMs - startPoint.epochMs),
      timeZone: this.timeZone,
      utcOffsetMinutes: this.utcOffsetMinutes,
      experimentStart: startPoint,
      experimentEnd: endPoint,
      totalDurationMs: roundMs(Math.max(0, endPoint.monoMs - startPoint.monoMs)),
      engineStartedAtIso,
      engineFinishedAtIso,
      clientToEngineStartOffsetMs,
    };

    this.appendEvent('experiment_finished', endPoint, {
      detail: {
        status: manifest?.status ?? null,
        engineElapsedMs: manifest?.elapsedMs ?? null,
        totalDurationMs: clockAlignment.totalDurationMs,
      },
    });

    return {
      runId: this.experiment.runId,
      benchmark: this.experiment.benchmark,
      paradigm: this.paradigm,
      showBlockWaitProgress: this.showBlockWaitProgress,
      initialParticipantId: this.initialParticipantId,
      triggerBinding: structuredClone(this.triggerBinding),
      model: structuredClone(this.experiment.model),
      playback: structuredClone(this.experiment.playback),
      interruptedByUser: this.interruptedByUser,
      clockAlignment,
      manifest: manifest ? structuredClone(manifest) : null,
      items: structuredClone(this.orderedItems),
      triggerEvents: structuredClone(this.triggerEvents),
      timelineEvents: structuredClone(this.timelineEvents),
    };
  }

  private updateFullPresentationEnd(item: CapturedItemSession, endPoint: ClockPoint): void {
    if (!item.fullPresentationWindow) {
      return;
    }
    item.fullPresentationWindow.end = endPoint;
    const onset = item.fullPresentationWindow.painted ?? item.fullPresentationWindow.start;
    item.fullPresentationWindow.durationMs = roundMs(Math.max(0, endPoint.monoMs - onset.monoMs));
  }

  private closeActiveBlockAndWaiting(endPoint: ClockPoint): void {
    if (this.activeWaitingWindow) {
      this.closeWindow(this.activeWaitingWindow, endPoint);
      this.activeWaitingWindow = null;
    }
    if (this.activeBlockRecord) {
      this.closeWindow(this.activeBlockRecord.displayWindow, endPoint);
      const item = this.itemsById.get(this.activeBlockRecord.itemId);
      if (item) {
        this.updateFullPresentationEnd(item, endPoint);
      }
      this.activeBlockRecord = null;
      this.activeBlockEventSeq = null;
    }
  }

  private closeActiveSegments(endPoint: ClockPoint): void {
    this.closeActiveBlockAndWaiting(endPoint);
    for (const item of this.orderedItems) {
      if (item.restWindow && item.restWindow.end === null) {
        this.closeWindow(item.restWindow, endPoint);
      }
      if (item.questionWindow && item.questionWindow.end === null) {
        this.closeWindow(item.questionWindow, endPoint);
        this.updateFullPresentationEnd(item, endPoint);
      }
    }
    this.activeRestEventSeq = null;
    this.activeQuestionEventSeq = null;
  }
}

export function buildReviewRequestItems(
  session: CapturedExperimentSession,
): ParticipantRatingItem[] {
  return session.items
    .filter((item) => item.status === 'SUCCEEDED')
    .map((item) => ({
      itemId: item.snapshot.itemId,
      participantCorrect: item.participantCorrect,
    }));
}

export function buildMindWanderingIntervals(
  session: CapturedExperimentSession,
  evaluations: ReadonlyArray<DisagreementReviewEvaluation>,
): MindWanderingInterval[] {
  const intervals: MindWanderingInterval[] = [];
  const itemMap = new Map<number, CapturedItemSession>(
    session.items.map((item) => [item.snapshot.itemId, item]),
  );

  for (const evaluation of evaluations) {
    if (!evaluation.confirmedMindWandering) {
      continue;
    }
    const item = itemMap.get(evaluation.itemId);
    if (!item) {
      continue;
    }
    const fallbackWindow = item.questionWindow ?? item.displayedBlocks[0]?.displayWindow ?? null;
    const itemFullWindow = item.fullPresentationWindow ?? fallbackWindow;
    if (!itemFullWindow) {
      continue;
    }

    const evidence = {
      disagreementType: evaluation.disagreementType,
      blindRetestCorrect: evaluation.retestCorrect,
      autoCandidate: evaluation.autoMindWanderingCandidate,
      attributionReason: evaluation.attributionReason,
      notes: evaluation.notes.trim() ? evaluation.notes.trim() : null,
    };

    if (evaluation.selectedSubStages.length === 0) {
      intervals.push({
        itemId: evaluation.itemId,
        itemOrder: item.order,
        granularity: 'full_item',
        stageType: 'full_presentation',
        stageLabel: `任务 #${item.order}（ID: ${evaluation.itemId}）完整呈现区间`,
        blockIndex: null,
        channel: null,
        window: structuredClone(itemFullWindow),
        itemFullWindow: structuredClone(itemFullWindow),
        evidence,
      });
      continue;
    }

    let matchedSubStage = false;
    for (const sub of evaluation.selectedSubStages) {
      if (sub.stageType === 'question_center' && item.questionWindow) {
        matchedSubStage = true;
        intervals.push({
          itemId: evaluation.itemId,
          itemOrder: item.order,
          granularity: 'sub_stage',
          stageType: 'question_center',
          stageLabel: `任务 #${item.order} · 题目呈现阶段`,
          blockIndex: null,
          channel: null,
          window: structuredClone(item.questionWindow),
          itemFullWindow: structuredClone(itemFullWindow),
          evidence,
        });
      } else if (sub.stageType === 'response_block' && sub.blockIndex !== null) {
        const matchedBlock = item.displayedBlocks.find((b) => b.blockIndex === sub.blockIndex);
        if (matchedBlock) {
          matchedSubStage = true;
          intervals.push({
            itemId: evaluation.itemId,
            itemOrder: item.order,
            granularity: 'sub_stage',
            stageType: 'response_block',
            stageLabel: `任务 #${item.order} · 响应块 #${matchedBlock.blockIndex}`,
            blockIndex: matchedBlock.blockIndex,
            channel: matchedBlock.channel,
            window: structuredClone(matchedBlock.displayWindow),
            itemFullWindow: structuredClone(itemFullWindow),
            evidence,
          });
        }
      }
    }

    if (!matchedSubStage) {
      intervals.push({
        itemId: evaluation.itemId,
        itemOrder: item.order,
        granularity: 'full_item',
        stageType: 'full_presentation',
        stageLabel: `任务 #${item.order}（ID: ${evaluation.itemId}）完整呈现区间`,
        blockIndex: null,
        channel: null,
        window: structuredClone(itemFullWindow),
        itemFullWindow: structuredClone(itemFullWindow),
        evidence,
      });
    }
  }

  return intervals;
}

export interface BuildResearchExportParams {
  session: CapturedExperimentSession;
  participantId?: string;
  participantNotes?: string;
  reviewStatus: 'completed' | 'skipped_no_succeeded_items' | 'failed';
  reviewResult: ExperimentReviewResult | null;
  reviewError?: string | null;
  evaluations: ReadonlyArray<DisagreementReviewEvaluation>;
  exportedAt?: Date;
}

export function buildResearchExportPayload(
  params: BuildResearchExportParams,
): ExperimentResearchExportPayload {
  const { session, reviewResult, evaluations } = params;
  const exportedAtIso = (params.exportedAt ?? new Date()).toISOString();
  const normalizedParticipantId = (params.participantId ?? session.initialParticipantId).trim();
  const normalizedNotes = (params.participantNotes ?? '').trim();

  const mindWanderingIntervals = buildMindWanderingIntervals(session, evaluations);
  const mindWanderingItemIds = Array.from(
    new Set(mindWanderingIntervals.map((interval) => interval.itemId)),
  );
  const totalDurationMs = roundMs(
    mindWanderingIntervals.reduce(
      (sum, interval) => sum + (interval.window.durationMs ?? 0),
      0,
    ),
  );

  const disagreementById = new Map<number, ReviewDisagreementItem>(
    (reviewResult?.disagreements ?? []).map((item) => [item.itemId, item]),
  );
  const unresolvedById = new Map<number, ReviewUnresolvedReason>(
    (reviewResult?.unresolved ?? []).map((item) => [item.itemId, item.reason]),
  );
  const evaluationById = new Map<number, DisagreementReviewEvaluation>(
    evaluations.map((ev) => [ev.itemId, ev]),
  );

  const enrichedItems = session.items.map((item) => {
    const itemId = item.snapshot.itemId;
    const disagreement = disagreementById.get(itemId) ?? null;
    const unresolvedReason = unresolvedById.get(itemId) ?? null;
    const reviewEvaluation = evaluationById.get(itemId) ?? null;

    // 若复核已完成、该题 SUCCEEDED、非 unresolved 且不在 disagreements 中，则 modelCorrect 与 participantCorrect 一致
    const inferredModelCorrect =
      disagreement !== null
        ? disagreement.modelCorrect
        : params.reviewStatus === 'completed' &&
            reviewResult !== null &&
            item.status === 'SUCCEEDED' &&
            unresolvedReason === null
          ? item.participantCorrect
          : null;

    return {
      ...structuredClone(item),
      goldAnswer: disagreement?.goldAnswer ?? null,
      modelExtractedAnswer: disagreement?.modelAnswer ?? null,
      modelCorrect: inferredModelCorrect,
      unresolvedReason,
      reviewEvaluation: reviewEvaluation ? structuredClone(reviewEvaluation) : null,
    };
  });

  return {
    schemaVersion: 'logiqa2-study-v1',
    exportedAt: exportedAtIso,
    participant: {
      participantId: normalizedParticipantId || null,
      notes: normalizedNotes || null,
    },
    experiment: {
      benchmark: session.benchmark,
      runId: session.runId,
      paradigm: session.paradigm,
      showBlockWaitProgress: session.showBlockWaitProgress,
      interruptedByUser: session.interruptedByUser,
      triggerBinding: structuredClone(session.triggerBinding),
      model: structuredClone(session.model),
      playbackConfig: structuredClone(session.playback),
      engineManifest: session.manifest ? structuredClone(session.manifest) : null,
    },
    clockAlignment: structuredClone(session.clockAlignment),
    participantRatingsSubmitted: buildReviewRequestItems(session),
    mindWanderingSummary: {
      mindWanderingItemIds,
      mindWanderingItemCount: mindWanderingItemIds.length,
      intervalCount: mindWanderingIntervals.length,
      totalDurationMs,
    },
    mindWanderingIntervals,
    review: {
      status: params.reviewStatus,
      reviewId: reviewResult?.reviewId ?? null,
      reviewedCount: reviewResult?.reviewedCount ?? 0,
      errorMessage: params.reviewError?.trim() ? params.reviewError.trim() : null,
      unresolved: structuredClone(reviewResult?.unresolved ?? []),
      evaluations: structuredClone([...evaluations]),
    },
    triggerEvents: structuredClone(session.triggerEvents),
    items: enrichedItems,
    timelineEvents: structuredClone(session.timelineEvents),
  };
}

export function buildResearchExportFilename(
  runId: string,
  participantId?: string,
  now: Date = new Date(),
): string {
  const safeParticipant = (participantId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  const runPrefix = runId.slice(0, 8) || 'run';
  const subjectPart = safeParticipant ? `${safeParticipant}_` : '';
  return `logiqa2_study_${subjectPart}${runPrefix}_${stamp}.json`;
}
