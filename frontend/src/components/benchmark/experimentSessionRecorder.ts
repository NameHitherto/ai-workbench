import type {
  CapturedBlockDisplayRecord,
  CapturedExperimentSession,
  CapturedItemSession,
  ClockAlignmentMeta,
  ClockPoint,
  ExperimentBlockEvent,
  ExperimentManifest,
  ExperimentParadigm,
  ExperimentSseEvent,
  ParticipantRatingItem,
  PlaybackPhaseName,
  PreparedExperiment,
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
