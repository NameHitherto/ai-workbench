export type ExperimentRunStatus = 'READY' | 'RUNNING' | 'COMPLETED' | 'STOPPED' | 'INTERRUPTED';

export type ExperimentTaskStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export type ExperimentBlockChannel = 'thinking' | 'content' | 'tool_calls';

export type ExperimentHealthComponent = 'database' | 'dataset' | 'ollama' | 'model' | 'preload';

export type ExperimentHealthStage =
  | 'config'
  | 'database'
  | 'templates'
  | 'dataset'
  | 'ollama'
  | 'model'
  | 'preload'
  | 'storage';

export type ExperimentHealthMap = Partial<Record<ExperimentHealthComponent, string>>;

export type ExperimentParadigm = 'block_hold' | 'sse_stream';

export interface ExperimentPlaybackInfo {
  questionSeconds: number;
  blockSeconds: number;
  intervalSeconds: number;
  tokensPerSecond: number;
  postStreamWaitSeconds: number;
}

export interface PreparedModelInfo {
  name: string;
  digest: string;
  preloadMs: number;
}

export interface LogiQa2SnapshotItem {
  itemId: number;
  task: string;
  language: string;
  context: string | null;
  question: string;
  options: string[];
  datasetId: number;
  split: string;
  sourceId: string;
  itemHash: string;
  datasetHash: string;
}

export interface LogiQa2PreparedItem extends LogiQa2SnapshotItem {
  status: 'PENDING';
}

export interface PreparedExperiment {
  participantId: string;
  runId: string;
  benchmark: string;
  status: 'READY';
  health: ExperimentHealthMap;
  model: PreparedModelInfo;
  playback: ExperimentPlaybackInfo;
  items: LogiQa2PreparedItem[];
}

export interface StartedExperiment {
  runId: string;
  participantId: string;
}

export interface PrepareErrorData {
  stage?: ExperimentHealthStage | string;
  health?: ExperimentHealthMap;
  runId?: string;
  missingItemIds?: number[];
  unexpectedItemIds?: number[];
}

export interface ToolCallPayload {
  function?: {
    name?: string;
    arguments?: unknown;
  };
  [key: string]: unknown;
}

export interface ExperimentBlockEvent {
  type: 'block';
  itemId: number;
  round: number;
  blockIndex: number;
  channel: ExperimentBlockChannel;
  text: string;
  charCount: number;
  readyMs: number;
  intervalMs: number | null;
  separatorBefore?: string;
  splitReason?: string;
  toolCall?: ToolCallPayload;
}

export interface RoundUsage {
  doneReason?: string | null;
  firstChunkMs?: number | null;
  elapsedMs?: number | null;
  promptEvalCount?: number | null;
  promptEvalDuration?: number | null;
  evalCount?: number | null;
  evalDuration?: number | null;
  loadDuration?: number | null;
  totalDuration?: number | null;
  [key: string]: unknown;
}

export interface RoundTiming {
  elapsedMs: number;
  firstChunkMs: number | null;
  firstBlockMs: number | null;
  blockCount: number;
  waitCount: number;
  waitMs: number;
  tokensPerSecond: number | null;
}

export interface ExperimentRoundCompletedEvent {
  type: 'round_completed';
  itemId: number;
  round: number;
  thinking: string;
  content: string;
  toolCalls: ToolCallPayload[];
  usage: RoundUsage;
  timing: RoundTiming;
}

export type ExperimentSseEvent =
  | { type: 'task_started'; itemId: number }
  | { type: 'round_started'; itemId: number; round: number }
  | ExperimentBlockEvent
  | ExperimentRoundCompletedEvent
  | { type: 'task_completed'; itemId: number; status: ExperimentTaskStatus }
  | { type: 'error'; itemId: number; round?: number; message: string };

export interface ExperimentSummary {
  total: number;
  pending: number;
  running: number;
  succeeded: number;
  failed: number;
  skipped: number;
}

export interface ExperimentManifest {
  benchmark: string;
  runId: string;
  participantId: string;
  participantStartedAt: string | null;
  status: ExperimentRunStatus;
  startedAt: string;
  finishedAt: string | null;
  elapsedMs: number | null;
  summary: ExperimentSummary | null;
}

export interface RawResponsePayload {
  encoding: 'utf-8' | 'base64';
  data: string;
}

export interface RoundRequestMessage {
  role: string;
  content?: string;
  [key: string]: unknown;
}

export interface RoundRequestPayload {
  model?: string;
  messages?: RoundRequestMessage[];
  stream?: boolean;
  options?: Record<string, unknown>;
  think?: boolean | string | null;
  [key: string]: unknown;
}

export interface RoundResponsePayload {
  thinking: string;
  content: string;
  toolCalls: ToolCallPayload[];
}

export interface RoundTrace {
  round: number;
  request: RoundRequestPayload | null;
  rawResponse: RawResponsePayload;
  response: RoundResponsePayload;
  blocks: ExperimentBlockEvent[];
  usage: RoundUsage;
  timing: RoundTiming | null;
  error: string | null;
}

export interface LogiQa2ItemTrace extends LogiQa2SnapshotItem {
  status: ExperimentTaskStatus;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  rounds: RoundTrace[];
}

export interface ExperimentConfigSnapshot {
  experiment?: {
    name?: string;
    itemIds?: number[];
    inferenceConfig?: string;
  };
  response?: {
    mode?: string;
    channels?: string[];
    strategy?: string;
    hideControlTokens?: boolean;
  };
  playback?: Partial<ExperimentPlaybackInfo>;
  agent?: {
    name?: string;
    prompt?: string | null;
  };
  model?: {
    name?: string;
    temperature?: number;
    seed?: number;
    numPredict?: number;
    think?: boolean | string | null;
  };
  runtime?: {
    timeoutSeconds?: number;
    stream?: boolean;
    maxRetries?: number;
  };
  trace?: {
    saveRequest?: boolean;
    saveRawStream?: boolean;
  };
  [key: string]: unknown;
}

export interface ExperimentModelSnapshot {
  name?: string;
  digest?: string;
  version?: string;
  url?: string;
  preloadMs?: number;
  show?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ExperimentTemplatePair {
  system?: string;
  user?: string;
}

export interface ExperimentTrace extends ExperimentManifest {
  config: ExperimentConfigSnapshot;
  model: ExperimentModelSnapshot;
  playback: ExperimentPlaybackInfo;
  templates: Record<string, ExperimentTemplatePair>;
  items: LogiQa2ItemTrace[];
}

export interface ParticipantRatingItem {
  itemId: number;
  participantCorrect: boolean;
}

export interface ExperimentReviewRequest {
  items: ParticipantRatingItem[];
}

export interface ReviewDisagreementItem {
  itemId: number;
  context: string | null;
  question: string;
  options: string[];
  goldAnswer: string;
  modelAnswer: string;
  modelCorrect: boolean;
  participantCorrect: boolean;
}

export type ReviewUnresolvedReason =
  | 'TASK_FAILED'
  | 'INVALID_RECORD'
  | 'EMPTY_CONTENT'
  | 'UNKNOWN'
  | 'EXTRACTION_FAILED';

export interface ReviewUnresolvedItem {
  itemId: number;
  reason: ReviewUnresolvedReason;
}

export interface ExperimentReviewResult {
  runId: string;
  reviewId: string;
  reviewedCount: number;
  disagreements: ReviewDisagreementItem[];
  unresolved: ReviewUnresolvedItem[];
}

export interface KeyboardTriggerBinding {
  enabled: boolean;
  code: string;
  key: string;
  label: string;
}

export interface GamepadTriggerBinding {
  enabled: boolean;
  buttonIndex: number;
  label: string;
}

export interface TriggerBindingConfig {
  keyboard: KeyboardTriggerBinding;
  gamepad: GamepadTriggerBinding;
}

export interface ClockPoint {
  monoMs: number;
  epochMs: number;
  isoUtc: string;
  relativeMs: number;
}

export interface VisualWindow {
  start: ClockPoint;
  painted: ClockPoint | null;
  end: ClockPoint | null;
  durationMs: number | null;
}

export type PlaybackPhaseName =
  | 'silent_interval'
  | 'question_center'
  | 'block_playing'
  | 'block_streaming'
  | 'block_stream_waiting'
  | 'waiting_block'
  | 'task_error'
  | 'finishing';

export type TriggerInputSource = 'keyboard' | 'gamepad';

export interface TriggerPressRecord {
  seq: number;
  source: TriggerInputSource;
  code: string;
  keyOrButton: string;
  label: string;
  gamepadIndex?: number;
  gamepadId?: string;
  at: ClockPoint;
  phase: PlaybackPhaseName;
  mappedItemId: number | null;
  contextItemId: number | null;
  itemOrder: number | null;
  blockIndex: number | null;
  blockChannel: ExperimentBlockChannel | null;
  offsetFromQuestionOnsetMs: number | null;
  offsetFromBlockOnsetMs: number | null;
  firstDisapprovalForItem: boolean;
}

export type TimelineEventType =
  | 'experiment_started'
  | 'rest_started'
  | 'rest_ended'
  | 'item_execution_requested'
  | 'question_presented'
  | 'question_docked'
  | 'sse_task_started'
  | 'sse_round_started'
  | 'sse_block_received'
  | 'sse_round_completed'
  | 'sse_task_completed'
  | 'sse_error'
  | 'block_wait_started'
  | 'block_wait_ended'
  | 'block_presented'
  | 'block_stream_completed'
  | 'block_ended'
  | 'task_error_displayed'
  | 'trigger_pressed'
  | 'experiment_interrupted'
  | 'finish_requested'
  | 'experiment_finished';

export interface TimelineEventRecord {
  seq: number;
  type: TimelineEventType;
  at: ClockPoint;
  paintedAt?: ClockPoint | null;
  itemId: number | null;
  itemOrder: number | null;
  blockIndex: number | null;
  detail?: Record<string, unknown>;
}

export interface CapturedBlockDisplayRecord {
  itemId: number;
  round: number;
  blockIndex: number;
  channel: ExperimentBlockChannel;
  text: string;
  charCount: number;
  serverReadyMs: number;
  serverIntervalMs: number | null;
  separatorBefore?: string;
  splitReason?: string;
  toolCall?: ToolCallPayload;
  receivedAt: ClockPoint | null;
  displayWindow: VisualWindow;
  streamCompletedAt: ClockPoint | null;
  triggerPressSeqs: number[];
}

export interface CapturedAggregatedResponse {
  round: number;
  thinking: string;
  content: string;
  toolCalls: ToolCallPayload[];
  usage: RoundUsage;
  timing: RoundTiming;
  receivedAt: ClockPoint;
}

export interface CapturedItemSession {
  order: number;
  snapshot: LogiQa2PreparedItem;
  status: ExperimentTaskStatus;
  error: string | null;
  restWindow: VisualWindow | null;
  executionRequestedAt: ClockPoint | null;
  questionWindow: VisualWindow | null;
  fullPresentationWindow: VisualWindow | null;
  waitingWindows: VisualWindow[];
  displayedBlocks: CapturedBlockDisplayRecord[];
  aggregatedResponses: CapturedAggregatedResponse[];
  triggerPressed: boolean;
  participantCorrect: boolean;
  firstTriggerAt: ClockPoint | null;
  triggerPresses: TriggerPressRecord[];
}

export interface ClockAlignmentMeta {
  timeOriginEpochMs: number;
  startDateNowEpochMs: number;
  clockSkewMs: number;
  timeZone: string;
  utcOffsetMinutes: number;
  experimentStart: ClockPoint;
  experimentEnd: ClockPoint;
  totalDurationMs: number;
  engineStartedAtIso: string | null;
  engineFinishedAtIso: string | null;
  clientToEngineStartOffsetMs: number | null;
}

export interface CapturedExperimentSession {
  runId: string;
  benchmark: string;
  paradigm: ExperimentParadigm;
  showBlockWaitProgress: boolean;
  initialParticipantId: string;
  triggerBinding: TriggerBindingConfig;
  model: PreparedModelInfo;
  playback: ExperimentPlaybackInfo;
  interruptedByUser: boolean;
  clockAlignment: ClockAlignmentMeta;
  manifest: ExperimentManifest | null;
  items: CapturedItemSession[];
  triggerEvents: TriggerPressRecord[];
  timelineEvents: TimelineEventRecord[];
}

export type DisagreementType = 'missed_error' | 'flagged_correct';

export type DisagreementAttributionReason =
  | 'mind_wandering'
  | 'misled_by_model'
  | 'question_difficulty'
  | 'insufficient_reading_time'
  | 'forgot_or_late_trigger'
  | 'model_reasoning_flaw'
  | 'participant_misjudgment'
  | 'accidental_trigger'
  | 'extraction_mismatch'
  | 'other';

export interface MindWanderingSubStageSelection {
  stageType: 'question_center' | 'response_block';
  blockIndex: number | null;
}

export interface DisagreementReviewEvaluation {
  itemId: number;
  disagreementType: DisagreementType;
  goldAnswer: string;
  modelAnswer: string;
  modelCorrect: boolean;
  participantCorrect: boolean;
  selectedOptionIndex: number;
  selectedAnswerLabel: string;
  selectedOptionText: string;
  retestCorrect: boolean;
  retestStartedIsoUtc: string;
  retestSubmittedIsoUtc: string;
  retestDurationMs: number;
  autoMindWanderingCandidate: boolean;
  confirmedMindWandering: boolean;
  attributionReason: DisagreementAttributionReason;
  selectedSubStages: MindWanderingSubStageSelection[];
  notes: string;
}

export interface MindWanderingInterval {
  itemId: number;
  itemOrder: number;
  granularity: 'full_item' | 'sub_stage';
  stageType: 'full_presentation' | 'question_center' | 'response_block';
  stageLabel: string;
  blockIndex: number | null;
  channel: ExperimentBlockChannel | null;
  window: VisualWindow;
  itemFullWindow: VisualWindow;
  evidence: {
    disagreementType: DisagreementType;
    blindRetestCorrect: boolean;
    autoCandidate: boolean;
    attributionReason: DisagreementAttributionReason;
    notes: string | null;
  };
}

export interface ExperimentResearchExportPayload {
  schemaVersion: 'logiqa2-study-v1';
  exportedAt: string;
  participant: {
    participantId: string | null;
    notes: string | null;
  };
  experiment: {
    benchmark: string;
    runId: string;
    paradigm: ExperimentParadigm;
    showBlockWaitProgress: boolean;
    interruptedByUser: boolean;
    triggerBinding: TriggerBindingConfig;
    model: PreparedModelInfo;
    playbackConfig: ExperimentPlaybackInfo;
    engineManifest: ExperimentManifest | null;
  };
  clockAlignment: ClockAlignmentMeta;
  participantRatingsSubmitted: ParticipantRatingItem[];
  mindWanderingSummary: {
    mindWanderingItemIds: number[];
    mindWanderingItemCount: number;
    intervalCount: number;
    totalDurationMs: number;
  };
  mindWanderingIntervals: MindWanderingInterval[];
  review: {
    status: 'completed' | 'skipped_no_succeeded_items' | 'failed';
    reviewId: string | null;
    reviewedCount: number;
    errorMessage: string | null;
    unresolved: ReviewUnresolvedItem[];
    evaluations: DisagreementReviewEvaluation[];
  };
  triggerEvents: TriggerPressRecord[];
  items: Array<
    CapturedItemSession & {
      goldAnswer: string | null;
      modelExtractedAnswer: string | null;
      modelCorrect: boolean | null;
      unresolvedReason: ReviewUnresolvedReason | null;
      reviewEvaluation: DisagreementReviewEvaluation | null;
    }
  >;
  timelineEvents: TimelineEventRecord[];
}
