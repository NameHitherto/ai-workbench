export type EegModelKey = 'classic' | 'labram' | 'cbramod';

export interface EegCheckReport {
  controllerOnline: boolean;
  recordingReady: boolean;
  signalReady: boolean;
  streamValid?: boolean | null;
  savedMontage?: string;
  capConfirmed?: boolean;
  canConfirmCap?: boolean;
  trial?: string | EegRecordingState;
  reason?: string;
  controlError?: string;
  signalError?: string;
  directory?: string;
  writable?: boolean;
  device?: string;
  cap?: string;
  rate?: number;
  port?: number;
  channels?: string[];
  raw?: boolean;
  reference?: string;
  montage?: string;
  unit?: 'uV' | 'V' | string;
  session?: string;
  participantMatches?: boolean;
  testExam?: boolean;
  recording?: boolean;
  checkedAt?: number;
  modelPackage?: boolean;
  missingChannels?: string[];
}

export interface EegLaunchResult {
  launched: boolean;
  alreadyRunning: boolean;
  pid?: number;
  installDir: string;
}

export type EegRecordingStatus = 'recording' | 'stopped' | 'unknown' | 'rejected';

export interface EegRecordingState {
  recordingId: string;
  participantId: string;
  installDir: string;
  requestId?: string | null;
  status: EegRecordingStatus;
  requestedAt?: number;
  startedAt?: number;
  stoppedAt?: number;
  fileVerified?: boolean;
  filePath?: string;
  directory?: string;
  trial?: boolean;
}

export type EegCalibrationStatus =
  | 'starting'
  | 'calibrating'
  | 'fitting'
  | 'gap'
  | 'ready'
  | 'error'
  | 'stopped'
  | 'invalid';

export interface EegCalibrationEvent {
  type: string;
  seq?: number;
  time?: number;
  id?: string;
  validSeconds?: number;
  requiredSeconds?: number;
  metrics?: Record<string, unknown>;
  reason?: string;
}

export interface EegCalibrationState {
  calibrationId: string;
  participantId: string;
  status: EegCalibrationStatus;
  lastSeq?: number;
  lastEvent?: EegCalibrationEvent;
}

export interface EegModelScore {
  score: number;
  mw: boolean;
}

export interface EegAnalysisEvent {
  type: 'starting' | 'loaded' | 'prediction' | 'quality' | 'gap' | 'error' | 'stopped' | string;
  seq: number;
  time: number;
  id: string;
  models?: EegModelKey[] | Record<string, EegModelScore>;
  threshold?: number;
  digest?: string;
  windowStart?: number;
  windowEnd?: number;
  quality?: string;
  interpolated?: string[];
  latencyMs?: number;
  reason?: string;
  since?: number | null;
  until?: number;
}

export interface EegAnalysisState {
  analysisId: string;
  participantId: string;
  status: 'starting' | 'loaded' | 'running' | 'gap' | 'error' | 'stopped' | string;
  models?: EegModelKey[];
  lastSeq?: number;
  lastEvent?: EegAnalysisEvent;
}

export interface EegSystemStatus {
  controllerOnline: boolean;
  lastCheck: Partial<EegCheckReport>;
  recording: EegRecordingState | null;
  recoveryError: string | null;
  modelPackage: boolean;
  calibration: EegCalibrationState | null;
  analysis: EegAnalysisState | null;
}

export interface ActiveEegRun {
  installDir: string;
  recordingEnabled: boolean;
  recordingId: string | null;
  calibrationId: string | null;
  analysisEnabled: boolean;
  analysisId: string | null;
  analysisModels: EegModelKey[];
}

export interface EegRunLogPayload {
  installDir?: string | null;
  recordingEnabled: boolean;
  recordingId?: string | null;
  recordingStatus?: string | null;
  fileVerified?: boolean | null;
  filePath?: string | null;
  directory?: string | null;
  recordingError?: string | null;
  calibrationId?: string | null;
  analysisEnabled: boolean;
  analysisId?: string | null;
  analysisModels: EegModelKey[];
}

export interface EegSessionCapture extends EegRunLogPayload {
  analysisEvents: EegAnalysisEvent[];
}
