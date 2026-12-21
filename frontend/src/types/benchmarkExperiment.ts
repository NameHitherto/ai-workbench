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
  runId: string;
  benchmark: string;
  status: 'READY';
  health: ExperimentHealthMap;
  model: PreparedModelInfo;
  playback: ExperimentPlaybackInfo;
  items: LogiQa2PreparedItem[];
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

export type TriggerInputSource = 'keyboard' | 'gamepad';
