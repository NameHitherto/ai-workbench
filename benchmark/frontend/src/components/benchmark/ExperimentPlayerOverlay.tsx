import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Loader2,
  Maximize2,
  OctagonX,
  Wrench,
} from 'lucide-react';
import { benchmarkExperimentApi, EngineApiError } from '../../api/benchmarkExperiment';
import { eegApi } from '../../api/eeg';
import type {
  CapturedExperimentSession,
  ExperimentBlockEvent,
  ExperimentManifest,
  ExperimentParadigm,
  LogiQa2PreparedItem,
  PreparedExperiment,
  TriggerBindingConfig,
} from '../../types/benchmarkExperiment';
import type {
  ActiveEegRun,
  EegAnalysisEvent,
  EegRunLogPayload,
  EegSessionCapture,
} from '../../types/eeg';
import { formatOptionLetter } from './benchmarkHelpers';
import {
  extractRecordingFromErrorData,
  formatEegGapReason,
  formatEegQualityReason,
} from './eegHelpers';
import EegRealtimeBar, { type EegRealtimeAlert } from './EegRealtimeBar';
import {
  formatBlockChannelMeta,
  getBlockDisplayText,
  resolvePlaybackConfig,
  tokenizeForSimulatedStream,
} from './experimentHelpers';
import {
  buildReviewRequestItems,
  DEFAULT_TRIGGER_BINDING,
  ExperimentSessionRecorder,
  type TriggerPressInput,
} from './experimentSessionRecorder';
import { useExperimentTriggerInput } from './useExperimentTriggerInput';

type PlaybackPhase =
  | 'question_center'
  | 'block_playing'
  | 'block_streaming'
  | 'block_stream_waiting'
  | 'waiting_block'
  | 'task_error'
  | 'silent_interval'
  | 'finishing';

interface PhaseProgress {
  remainingSeconds: number;
  ratio: number;
}

interface ExperimentPlayerOverlayProps {
  experiment: PreparedExperiment;
  paradigm?: ExperimentParadigm;
  showBlockWaitProgress?: boolean;
  triggerBinding?: TriggerBindingConfig;
  participantId: string;
  eegRun?: ActiveEegRun | null;
  onFinished: (
    manifest: ExperimentManifest | null,
    session: CapturedExperimentSession,
    finishError?: string,
  ) => void;
}

function sleepWithProgress(
  durationMs: number,
  signal: AbortSignal,
  onProgress: (progress: PhaseProgress) => void,
): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (durationMs <= 0) {
    onProgress({ remainingSeconds: 0, ratio: 1 });
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    const startTime = performance.now();
    onProgress({ remainingSeconds: durationMs / 1000, ratio: 0 });

    let intervalId: number | null = null;
    let timeoutId: number | null = null;

    const cleanup = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      signal.removeEventListener('abort', handleAbort);
    };

    const handleAbort = () => {
      cleanup();
      resolve(false);
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    intervalId = window.setInterval(() => {
      const elapsed = performance.now() - startTime;
      const ratio = Math.min(1, Math.max(0, elapsed / durationMs));
      const remainingSeconds = Math.max(0, (durationMs - elapsed) / 1000);
      onProgress({ remainingSeconds, ratio });
    }, 80);

    timeoutId = window.setTimeout(() => {
      cleanup();
      onProgress({ remainingSeconds: 0, ratio: 1 });
      resolve(true);
    }, durationMs);
  });
}

function streamTokensWithRate(
  tokens: string[],
  tokensPerSecond: number,
  signal: AbortSignal,
  onTextUpdate: (text: string) => void,
): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (tokens.length === 0) {
    onTextUpdate('');
    return Promise.resolve(true);
  }

  const safeRate = tokensPerSecond > 0 ? tokensPerSecond : 20;
  const totalTokens = tokens.length;
  const fullText = tokens.join('');
  const totalDurationMs = (totalTokens / safeRate) * 1000;

  if (totalDurationMs <= 0) {
    onTextUpdate(fullText);
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    const startTime = performance.now();
    let emittedCount = 1;
    onTextUpdate(tokens[0]);

    let intervalId: number | null = null;
    let timeoutId: number | null = null;

    const cleanup = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      signal.removeEventListener('abort', handleAbort);
    };

    const handleAbort = () => {
      cleanup();
      resolve(false);
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    const tickMs = Math.max(16, Math.min(40, Math.floor(1000 / safeRate)));
    intervalId = window.setInterval(() => {
      const elapsedMs = performance.now() - startTime;
      const targetCount = Math.min(
        totalTokens,
        Math.floor((elapsedMs / 1000) * safeRate) + 1,
      );
      if (targetCount > emittedCount) {
        emittedCount = targetCount;
        onTextUpdate(tokens.slice(0, emittedCount).join(''));
      }
    }, tickMs);

    timeoutId = window.setTimeout(() => {
      cleanup();
      if (emittedCount < totalTokens) {
        onTextUpdate(fullText);
      }
      resolve(true);
    }, totalDurationMs);
  });
}

function QuestionContent({
  item,
  compact,
}: {
  item: LogiQa2PreparedItem;
  compact: boolean;
}) {
  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-5'}>
      {item.context && item.context.trim() !== '' && (
        <div
          className={`rounded-xl bg-slate-100/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed ${
            compact ? 'px-3.5 py-2.5 text-xs' : 'p-4 text-sm sm:text-base'
          }`}
        >
          {item.context}
        </div>
      )}

      <p
        className={`font-semibold text-slate-900 dark:text-white whitespace-pre-wrap leading-relaxed ${
          compact ? 'text-sm' : 'text-base sm:text-lg'
        }`}
      >
        {item.question}
      </p>

      <div
        className={
          compact
            ? 'grid grid-cols-1 sm:grid-cols-2 gap-1.5'
            : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
        }
      >
        {item.options.map((option, idx) => (
          <div
            key={`${idx}-${option}`}
            className={`flex items-start gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 ${
              compact ? 'px-3 py-1.5 text-xs' : 'p-3 text-sm'
            }`}
          >
            <span
              className={`rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold flex items-center justify-center shrink-0 ${
                compact ? 'w-5 h-5 text-[11px]' : 'w-6 h-6 text-xs'
              }`}
            >
              {formatOptionLetter(idx)}
            </span>
            <span className="leading-relaxed whitespace-pre-wrap flex-1">{option}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ExperimentPlayerOverlay({
  experiment,
  paradigm = 'block_hold',
  showBlockWaitProgress = false,
  triggerBinding = DEFAULT_TRIGGER_BINDING,
  participantId,
  eegRun = null,
  onFinished,
}: ExperimentPlayerOverlayProps) {
  const initialPlayback = resolvePlaybackConfig(experiment.playback);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentItem, setCurrentItem] = useState<LogiQa2PreparedItem>(experiment.items[0]);
  const [phase, setPhase] = useState<PlaybackPhase>('silent_interval');
  const [activeBlock, setActiveBlock] = useState<ExperimentBlockEvent | null>(null);
  const [streamedText, setStreamedText] = useState<string>('');
  const [taskError, setTaskError] = useState<string | null>(null);
  const [progress, setProgress] = useState<PhaseProgress>({
    remainingSeconds: initialPlayback.intervalSeconds,
    ratio: 0,
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const [interrupting, setInterrupting] = useState(false);
  const [headerVisible, setHeaderVisible] = useState(false);
  const [eegStreamStatus, setEegStreamStatus] = useState<
    'connecting' | 'loading' | 'running' | 'error' | 'stopped'
  >('connecting');
  const [latestEegPrediction, setLatestEegPrediction] = useState<EegAnalysisEvent | null>(null);
  const [latestEegAlert, setLatestEegAlert] = useState<EegRealtimeAlert | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const eegStreamAbortRef = useRef<AbortController | null>(null);
  const eegAnalysisEventsRef = useRef<EegAnalysisEvent[]>([]);
  const eegRunRef = useRef<ActiveEegRun | null>(eegRun);
  eegRunRef.current = eegRun;
  const recorderRef = useRef<ExperimentSessionRecorder | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const isHeaderHoveredRef = useRef(false);
  const blockScrollRef = useRef<HTMLDivElement | null>(null);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const showBlockWaitProgressRef = useRef(showBlockWaitProgress);
  showBlockWaitProgressRef.current = showBlockWaitProgress;
  const triggerBindingRef = useRef(triggerBinding);
  triggerBindingRef.current = triggerBinding;

  const handleTriggerInput = useCallback((press: TriggerPressInput) => {
    recorderRef.current?.recordTriggerPress(press);
  }, []);

  useExperimentTriggerInput({
    enabled: !interrupting && phase !== 'finishing',
    binding: triggerBinding,
    onTrigger: handleTriggerInput,
  });

  useEffect(() => {
    if (blockScrollRef.current) {
      blockScrollRef.current.scrollTop = 0;
    }
  }, [activeBlock?.itemId, activeBlock?.round, activeBlock?.blockIndex]);

  useEffect(() => {
    if (phase !== 'block_streaming') {
      return;
    }
    const container = blockScrollRef.current;
    if (container && container.scrollHeight > container.clientHeight) {
      container.scrollTop = container.scrollHeight;
    }
  }, [phase, streamedText]);

  useEffect(() => {
    const topTriggerZone = 32;

    const handleWindowMouseMove = (event: MouseEvent) => {
      const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? 64;
      if (event.clientY <= topTriggerZone) {
        setHeaderVisible(true);
      } else if (!isHeaderHoveredRef.current && event.clientY > Math.max(headerBottom + 12, 68)) {
        setHeaderVisible(false);
      }
    };

    const handleDocumentMouseLeave = () => {
      isHeaderHoveredRef.current = false;
      setHeaderVisible(false);
    };

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleDocumentMouseLeave);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      document.removeEventListener('mouseleave', handleDocumentMouseLeave);
    };
  }, []);

  const handleHeaderMouseEnter = useCallback(() => {
    isHeaderHoveredRef.current = true;
    setHeaderVisible(true);
  }, []);

  const handleHeaderMouseLeave = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    isHeaderHoveredRef.current = false;
    if (event.clientY > 32) {
      setHeaderVisible(false);
    }
  }, []);

  // 监听浏览器全屏状态变化：按 Esc 仅退出全屏，不自动中断实验
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  const enterFullscreen = useCallback(() => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {
        // 浏览器策略不允许时保留视口级全屏遮罩降级展示
      });
    }
  }, []);

  const exitFullscreenSafe = useCallback(async () => {
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        // 忽略退出全屏异常
      }
    }
  }, []);

  const handleInterrupt = useCallback(() => {
    if (interrupting) {
      return;
    }
    setInterrupting(true);
    setPhase('finishing');
    recorderRef.current?.markInterrupted();
    abortRef.current?.abort();
  }, [interrupting]);

  // 订阅实时走神分析 SSE（使用 setTimeout 0 规避 React 18 StrictMode 双次挂载误中止）
  useEffect(() => {
    if (!eegRun?.analysisEnabled || !eegRun.analysisId) {
      return;
    }
    const analysisId = eegRun.analysisId;
    const controller = new AbortController();
    eegStreamAbortRef.current = controller;
    let started = false;

    const timer = window.setTimeout(() => {
      started = true;
      setEegStreamStatus('connecting');
      void eegApi.streamEegAnalysisEvents(analysisId, {
        signal: controller.signal,
        onEvent(event) {
          eegAnalysisEventsRef.current.push(event);
          if (event.type === 'starting') {
            setEegStreamStatus('loading');
          } else if (event.type === 'loaded') {
            setEegStreamStatus('running');
            setLatestEegAlert(null);
          } else if (event.type === 'prediction') {
            setEegStreamStatus('running');
            setLatestEegPrediction(event);
            setLatestEegAlert(null);
          } else if (event.type === 'quality') {
            setLatestEegAlert({
              kind: 'quality',
              message: formatEegQualityReason(event.reason),
            });
          } else if (event.type === 'gap') {
            setLatestEegAlert({
              kind: 'gap',
              message: formatEegGapReason(event.reason),
            });
          } else if (event.type === 'error') {
            setEegStreamStatus('error');
            setLatestEegAlert({
              kind: 'error',
              message: event.reason || '实时走神分析任务异常终止',
            });
          } else if (event.type === 'stopped') {
            setEegStreamStatus('stopped');
          }
        },
        onError(message) {
          setEegStreamStatus('error');
          setLatestEegAlert({ kind: 'error', message });
        },
      });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      if (started) {
        controller.abort();
      }
      if (eegStreamAbortRef.current === controller) {
        eegStreamAbortRef.current = null;
      }
    };
  }, [eegRun?.analysisEnabled, eegRun?.analysisId]);

  // 核心实验任务队列执行器（通过 setTimeout 0 规避 React 18 StrictMode 双次挂载误中止 SSE）
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    let runnerStarted = false;

    const runQueue = async () => {
      runnerStarted = true;
      const recorder = new ExperimentSessionRecorder({
        experiment,
        paradigm,
        showBlockWaitProgress: showBlockWaitProgressRef.current,
        triggerBinding: triggerBindingRef.current,
        initialParticipantId: participantId,
      });
      recorderRef.current = recorder;
      recorder.startExperiment();

      const playbackConfig = resolvePlaybackConfig(experiment.playback);
      const questionMs = playbackConfig.questionSeconds * 1000;
      const blockMs = playbackConfig.blockSeconds * 1000;
      const intervalMs = playbackConfig.intervalSeconds * 1000;
      const postStreamWaitMs = playbackConfig.postStreamWaitSeconds * 1000;
      const queue = [...experiment.items];

      for (let idx = 0; idx < queue.length; idx += 1) {
        if (signal.aborted) {
          break;
        }

        const item = queue[idx];
        setCurrentIndex(idx);
        setCurrentItem(item);
        setActiveBlock(null);
        setStreamedText('');
        setTaskError(null);

        // 0. 每道任务展示前先进入纯净静默休息准备 O 秒（首题前为开场准备，后续题前为题间过渡）
        setPhase('silent_interval');
        recorder.beginRest(idx);
        window.requestAnimationFrame((rafTs) => {
          if (!signal.aborted) {
            recorder.markRestPainted(idx, rafTs);
          }
        });
        const restCompleted = await sleepWithProgress(intervalMs, signal, setProgress);
        if (!restCompleted) {
          break;
        }
        recorder.endRest(idx);

        setPhase('question_center');
        recorder.markItemExecutionRequested(item.itemId);
        recorder.beginQuestionCenter(item.itemId);
        window.requestAnimationFrame((rafTs) => {
          if (!signal.aborted) {
            recorder.markQuestionPainted(item.itemId, rafTs);
          }
        });

        const blockQueue: ExperimentBlockEvent[] = [];
        let streamDone = false;
        let streamErrorMsg: string | null = null;
        let sawErrorEvent = false;
        let wakeWaiter: (() => void) | null = null;

        const notifyQueue = () => {
          if (wakeWaiter) {
            const fn = wakeWaiter;
            wakeWaiter = null;
            fn();
          }
        };

        const waitForBlockOrEnd = () =>
          new Promise<void>((resolve) => {
            if (signal.aborted || blockQueue.length > 0 || streamDone) {
              resolve();
              return;
            }
            const onAbort = () => {
              wakeWaiter = null;
              resolve();
            };
            signal.addEventListener('abort', onAbort, { once: true });
            wakeWaiter = () => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            };
          });

        // 发起单题 SSE 执行请求，与 N 秒题目中心展示并行计时
        const streamTask = benchmarkExperimentApi
          .executeLogiQa2ItemStream(
            experiment.runId,
            item.itemId,
            {
              onEvent(ev) {
                recorder.recordSseEvent(ev);
                if (ev.type === 'block') {
                  blockQueue.push(ev);
                  blockQueue.sort((a, b) => a.blockIndex - b.blockIndex);
                  notifyQueue();
                } else if (ev.type === 'task_completed') {
                  streamDone = true;
                  notifyQueue();
                } else if (ev.type === 'error') {
                  sawErrorEvent = true;
                  streamErrorMsg = ev.message || '单题推理失败';
                  streamDone = true;
                  notifyQueue();
                }
              },
            },
            signal,
          )
          .then(() => {
            streamDone = true;
            notifyQueue();
          })
          .catch((err) => {
            if (!signal.aborted) {
              streamErrorMsg = err instanceof Error ? err.message : '单题流式连接异常中断';
              if (!sawErrorEvent) {
                recorder.recordSseEvent({
                  type: 'error',
                  itemId: item.itemId,
                  message: streamErrorMsg,
                });
              }
            }
            streamDone = true;
            notifyQueue();
          });

        // 1. 屏幕中心展示 N 秒题目内容
        const questionCompleted = await sleepWithProgress(questionMs, signal, setProgress);
        if (!questionCompleted) {
          await streamTask;
          break;
        }
        recorder.endQuestionCenter(item.itemId);

        // 2. 题目上移出视觉中心但仍可见；按所选范式在视觉中心单块展示响应块
        let playedAnyBlock = false;
        while (!signal.aborted) {
          if (blockQueue.length > 0) {
            const nextBlock = blockQueue.shift()!;
            playedAnyBlock = true;
            setActiveBlock(nextBlock);

            if (paradigm === 'sse_stream') {
              const displayText = getBlockDisplayText(nextBlock);
              const tokens = tokenizeForSimulatedStream(displayText);
              setStreamedText(tokens[0] ?? '');
              setPhase('block_streaming');
              setProgress({ remainingSeconds: 0, ratio: 0 });
              recorder.beginBlockDisplay(nextBlock, 'block_streaming');
              window.requestAnimationFrame((rafTs) => {
                if (!signal.aborted) {
                  recorder.markBlockPainted(nextBlock, rafTs);
                }
              });

              const streamCompleted = await streamTokensWithRate(
                tokens,
                playbackConfig.tokensPerSecond,
                signal,
                setStreamedText,
              );
              if (!streamCompleted) {
                break;
              }

              setPhase('block_stream_waiting');
              recorder.markBlockStreamCompleted(nextBlock);
              const waitCompleted = await sleepWithProgress(
                postStreamWaitMs,
                signal,
                setProgress,
              );
              if (!waitCompleted) {
                break;
              }
              recorder.endBlockDisplay(nextBlock);
              continue;
            }

            setPhase('block_playing');
            recorder.beginBlockDisplay(nextBlock, 'block_playing');
            window.requestAnimationFrame((rafTs) => {
              if (!signal.aborted) {
                recorder.markBlockPainted(nextBlock, rafTs);
              }
            });
            const blockCompleted = await sleepWithProgress(blockMs, signal, setProgress);
            if (!blockCompleted) {
              break;
            }
            recorder.endBlockDisplay(nextBlock);
            continue;
          }

          if (streamDone) {
            if (streamErrorMsg && !playedAnyBlock) {
              setTaskError(streamErrorMsg);
              setActiveBlock(null);
              setStreamedText('');
              setPhase('task_error');
              recorder.recordTaskErrorDisplay(item.itemId, streamErrorMsg);
              await sleepWithProgress(Math.min(blockMs, 3000), signal, setProgress);
            }
            break;
          }

          // 尚未收到下一块且推理仍在进行：单独显示等待状态，到块后重新播放下一块
          setActiveBlock(null);
          setStreamedText('');
          setPhase('waiting_block');
          setProgress({ remainingSeconds: 0, ratio: 0 });
          recorder.beginWaitingBlock(item.itemId);
          await waitForBlockOrEnd();
          recorder.endWaitingBlock(item.itemId);
        }

        await streamTask;
        if (signal.aborted) {
          break;
        }
      }

      // 结束或提前中断实验，先停止 EEG 分析/录制并收集文件路径，再通知引擎收尾落盘
      setPhase('finishing');
      recorder.markFinishRequested();
      eegStreamAbortRef.current?.abort();

      const activeEeg = eegRunRef.current;
      let eegLog: EegRunLogPayload | undefined;
      let eegCapture: EegSessionCapture | undefined;

      if (activeEeg && (activeEeg.recordingEnabled || activeEeg.analysisEnabled)) {
        if (activeEeg.analysisEnabled && activeEeg.analysisId) {
          await eegApi.stopEegAnalysis(activeEeg.analysisId).catch(() => undefined);
        }

        let recordingStatus: string | null = activeEeg.recordingEnabled ? 'unknown' : null;
        let fileVerified: boolean | null = null;
        let filePath: string | null = null;
        let directory: string | null = null;
        let recordingError: string | null = null;

        if (activeEeg.recordingEnabled && activeEeg.recordingId) {
          try {
            const stopped = await eegApi.stopEegRecording(activeEeg.recordingId);
            recordingStatus = stopped.status;
            fileVerified = stopped.fileVerified ?? null;
            filePath = stopped.filePath ?? null;
            directory = stopped.directory ?? null;
          } catch (err) {
            recordingError = err instanceof Error ? err.message : '停止 EEG 录制失败';
            if (err instanceof EngineApiError) {
              const partial = extractRecordingFromErrorData(err.rawData);
              if (partial) {
                recordingStatus = partial.status ?? recordingStatus;
                fileVerified = partial.fileVerified ?? false;
                filePath = partial.filePath ?? null;
                directory = partial.directory ?? null;
              }
            }
          }
        }

        eegLog = {
          installDir: activeEeg.installDir,
          recordingEnabled: activeEeg.recordingEnabled,
          recordingId: activeEeg.recordingId,
          recordingStatus,
          fileVerified,
          filePath,
          directory,
          recordingError,
          calibrationId: activeEeg.calibrationId,
          analysisEnabled: activeEeg.analysisEnabled,
          analysisId: activeEeg.analysisId,
          analysisModels: activeEeg.analysisModels,
        };
        eegCapture = {
          ...eegLog,
          analysisEvents: [...eegAnalysisEventsRef.current],
        };
      }

      let manifest: ExperimentManifest | null = null;
      let finishError: string | undefined;
      try {
        manifest = await benchmarkExperimentApi.finishLogiQa2Experiment(
          experiment.runId,
          eegLog ? { eeg: eegLog } : undefined,
        );
      } catch (err) {
        finishError = err instanceof Error ? err.message : '调用结束实验接口失败';
      }
      const capturedSession = recorder.finalize(manifest, eegCapture);
      const willEnterLinearReview =
        Boolean(manifest) &&
        !finishError &&
        buildReviewRequestItems(capturedSession).length > 0;
      if (!willEnterLinearReview) {
        await exitFullscreenSafe();
      }
      onFinishedRef.current(manifest, capturedSession, finishError);
    };

    const bootTimer = window.setTimeout(() => {
      void runQueue();
    }, 0);

    return () => {
      window.clearTimeout(bootTimer);
      if (runnerStarted) {
        controller.abort();
      }
    };
  }, [experiment, paradigm, participantId, exitFullscreenSafe]);

  const isSilent = phase === 'silent_interval';
  const isQuestionCentered = phase === 'question_center';
  const isBlockActivePhase =
    phase === 'block_playing' ||
    phase === 'block_streaming' ||
    phase === 'block_stream_waiting';
  const isBlockCountdownPhase =
    phase === 'block_playing' || phase === 'block_stream_waiting';
  const showBlockProgressBar = showBlockWaitProgress && isBlockCountdownPhase;
  const channelMeta = activeBlock ? formatBlockChannelMeta(activeBlock.channel) : null;

  const phaseLabel = (() => {
    switch (phase) {
      case 'question_center':
        return '题目呈现';
      case 'block_playing':
        return '响应块播放';
      case 'block_streaming':
        return '响应块流式输出';
      case 'block_stream_waiting':
        return '响应块停留等待';
      case 'waiting_block':
        return '等待推理分块';
      case 'task_error':
        return '单题异常';
      case 'silent_interval':
        return '静默休息准备';
      case 'finishing':
        return '正在结束实验';
    }
  })();

  const blockTopPaddingToneClass = (() => {
    if (phase === 'task_error') {
      return 'before:bg-rose-100/90 dark:before:bg-rose-900/50 before:border-b before:border-rose-200/80 dark:before:border-rose-800/60';
    }
    if (isBlockActivePhase && channelMeta) {
      if (channelMeta.tone === 'blue') {
        return 'before:bg-indigo-100/90 dark:before:bg-indigo-900/50 before:border-b before:border-indigo-200/80 dark:before:border-indigo-800/60';
      }
      if (channelMeta.tone === 'amber') {
        return 'before:bg-amber-100/90 dark:before:bg-amber-900/50 before:border-b before:border-amber-200/80 dark:before:border-amber-800/60';
      }
      return 'before:bg-emerald-100/90 dark:before:bg-emerald-900/50 before:border-b before:border-emerald-200/80 dark:before:border-emerald-800/60';
    }
    return 'before:bg-slate-100/80 dark:before:bg-slate-800/60 before:border-b before:border-slate-200/70 dark:before:border-slate-700/60';
  })();

  const blockProgressToneClass =
    channelMeta?.tone === 'blue'
      ? 'bg-indigo-500'
      : channelMeta?.tone === 'amber'
        ? 'bg-amber-500'
        : channelMeta?.tone === 'emerald'
          ? 'bg-emerald-500'
          : 'bg-slate-300 dark:bg-slate-700';

  const overlay = (
    <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50 select-text overflow-hidden">
      {/* 顶部悬浮控制栏：默认隐藏且脱离文档流，仅当鼠标移至页面顶部时显现 */}
      <header
        ref={headerRef}
        onMouseEnter={handleHeaderMouseEnter}
        onMouseLeave={handleHeaderMouseLeave}
        className={`absolute top-0 left-0 right-0 z-30 flex items-center justify-between px-6 py-3.5 bg-slate-50/92 dark:bg-slate-950/92 backdrop-blur-md border-b border-slate-200/70 dark:border-slate-800/80 shadow-sm transition-all duration-200 ${
          headerVisible
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 -translate-y-full pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3">
          {!isSilent && (
            <>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono">
                任务 {currentIndex + 1} / {experiment.items.length}
              </span>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {phaseLabel}
              </span>
              {(phase === 'question_center' || isBlockCountdownPhase) && (
                <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                  {progress.remainingSeconds.toFixed(1)}s
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {!isFullscreen && phase !== 'finishing' && (
            <button
              type="button"
              onClick={enterFullscreen}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>恢复全屏</span>
            </button>
          )}

          <button
            type="button"
            disabled={interrupting || phase === 'finishing'}
            onClick={handleInterrupt}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 transition-colors shadow-sm cursor-pointer"
          >
            {interrupting || phase === 'finishing' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <OctagonX className="w-3.5 h-3.5" />
            )}
            <span>{interrupting || phase === 'finishing' ? '正在结束…' : '中断实验'}</span>
          </button>
        </div>
      </header>

      {/* 主视觉舞台 */}
      {isSilent ? (
        /* 题前/题间纯净静默休息准备 O 秒：仅保留极简底色与中心注视点 */
        <main className="flex-1 flex items-center justify-center relative">
          <span
            aria-label="静默等待注视点"
            className="text-4xl font-extralight text-slate-400 dark:text-slate-600 select-none leading-none"
          >
            +
          </span>
          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-slate-200/50 dark:bg-slate-900">
            <div
              className="h-full bg-slate-400/50 dark:bg-slate-700 transition-[width] duration-75"
              style={{ width: `${progress.ratio * 100}%` }}
            />
          </div>
        </main>
      ) : phase === 'finishing' ? (
        <main className="flex-1 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-7 h-7 text-primary-500 animate-spin" />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            正在同步保存实验记录与运行轨迹…
          </p>
        </main>
      ) : (
        <main className="relative flex-1 w-full max-w-5xl mx-auto px-6 h-full min-h-0">
          {/* 阶段 2 时题目平滑上移停靠在上方，保持清晰可见但不影响视觉中心定位 */}
          {!isQuestionCentered && (
            <motion.section
              layoutId={`question-card-${currentItem.itemId}`}
              transition={{ type: 'spring', stiffness: 260, damping: 28 }}
              className="absolute top-4 left-6 right-6 z-10 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 backdrop-blur-sm px-5 py-3.5 shadow-xs max-h-[calc(31vh-2rem)] overflow-y-auto scrollbar-thin"
            >
              <QuestionContent item={currentItem} compact />
            </motion.section>
          )}

          {/* 屏幕几何视觉中心区 */}
          <div className="h-full w-full flex items-center justify-center min-h-0">
            {isQuestionCentered ? (
              /* 阶段 1：屏幕中心聚焦展示题目 N 秒 */
              <motion.section
                layoutId={`question-card-${currentItem.itemId}`}
                transition={{ type: 'spring', stiffness: 260, damping: 28 }}
                className="w-full max-w-3xl rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-9 shadow-xl max-h-[76vh] overflow-y-auto scrollbar-thin relative"
              >
                <QuestionContent item={currentItem} compact={false} />
                <div className="mt-6 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-primary-500 transition-[width] duration-75"
                    style={{ width: `${progress.ratio * 100}%` }}
                  />
                </div>
              </motion.section>
            ) : (
              /* 阶段 2：固定宽高且居中常驻的响应块容器，仅内部文本平滑过渡，上方内边距以原有配色区分推理思考/正文 */
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.22 }}
                data-phase={phase}
                data-channel={isBlockActivePhase && activeBlock ? activeBlock.channel : phase}
                className={`relative overflow-hidden w-[min(48rem,100%)] h-[min(22rem,38vh)] rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-7 sm:px-9 pb-6 sm:pb-7 pt-12 sm:pt-14 shadow-xl flex flex-col before:content-[''] before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-7 sm:before:h-8 before:transition-colors before:duration-300 ${blockTopPaddingToneClass}`}
              >
                <div
                  ref={blockScrollRef}
                  className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-1 py-1 scrollbar-thin flex flex-col"
                >
                  <AnimatePresence mode="wait">
                    {isBlockActivePhase && activeBlock ? (
                      <motion.div
                        key={`block-${activeBlock.itemId}-${activeBlock.round}-${activeBlock.blockIndex}`}
                        initial={{ opacity: 0, y: 14, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -12, scale: 0.99 }}
                        transition={{ duration: 0.22 }}
                        className="w-full"
                      >
                        {activeBlock.channel === 'tool_calls' && activeBlock.toolCall ? (
                          <div className="rounded-2xl bg-slate-900 text-slate-100 p-4 font-mono text-xs space-y-2">
                            <div className="flex items-center gap-2 text-amber-300 font-semibold">
                              <Wrench className="w-3.5 h-3.5" />
                              <span>{activeBlock.toolCall.function?.name || 'tool_call'}</span>
                            </div>
                            <pre className="whitespace-pre-wrap break-all text-slate-200 leading-relaxed">
                              {phase === 'block_streaming'
                                ? streamedText
                                : getBlockDisplayText(activeBlock)}
                            </pre>
                          </div>
                        ) : (
                          <p
                            className={`leading-relaxed whitespace-pre-wrap ${
                              activeBlock.channel === 'thinking'
                                ? 'text-base sm:text-lg text-slate-700 dark:text-slate-200'
                                : 'text-lg sm:text-xl font-medium text-slate-900 dark:text-white'
                            }`}
                          >
                            {phase === 'block_streaming' ? streamedText : activeBlock.text}
                          </p>
                        )}
                      </motion.div>
                    ) : phase === 'waiting_block' ? (
                      <motion.div
                        key="waiting-next-block"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.22 }}
                        className="my-auto flex items-center justify-center text-slate-400 dark:text-slate-500"
                      >
                        <Loader2
                          aria-label="等待推理分块"
                          className="w-6 h-6 animate-spin text-primary-500"
                        />
                      </motion.div>
                    ) : phase === 'task_error' && taskError ? (
                      <motion.div
                        key="task-error-state"
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.22 }}
                        className="my-auto w-full rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 p-5 flex items-start gap-3 text-rose-700 dark:text-rose-300"
                      >
                        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="text-sm font-semibold">本题推理中断</p>
                          <p className="text-xs leading-relaxed">{taskError}</p>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>

                <div
                  aria-hidden={!showBlockProgressBar}
                  data-testid="block-wait-progress"
                  className={`mt-4 shrink-0 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden transition-opacity duration-150 ${
                    showBlockProgressBar ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <div
                    className={`h-full transition-[width] duration-75 ${blockProgressToneClass}`}
                    style={{ width: `${showBlockProgressBar ? progress.ratio * 100 : 0}%` }}
                  />
                </div>
              </motion.div>
            )}
          </div>
        </main>
      )}

      {/* 界面下方实时走神分析与 EEG 录制状态栏 */}
      {eegRun && phase !== 'finishing' && (
        <EegRealtimeBar
          recordingEnabled={eegRun.recordingEnabled}
          analysisEnabled={eegRun.analysisEnabled}
          models={eegRun.analysisModels}
          streamStatus={eegStreamStatus}
          latestPrediction={latestEegPrediction}
          latestAlert={latestEegAlert}
        />
      )}
    </div>
  );

  return createPortal(overlay, document.body);
}
