import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Loader2,
  Maximize2,
  OctagonX,
  Wrench,
} from 'lucide-react';
import { benchmarkExperimentApi } from '../../api/benchmarkExperiment';
import type {
  ExperimentBlockEvent,
  ExperimentManifest,
  LogiQa2PreparedItem,
  PreparedExperiment,
} from '../../types/benchmarkExperiment';
import { formatLanguageLabel, formatOptionLetter } from './benchmarkHelpers';
import { formatBlockChannelMeta } from './experimentHelpers';

type PlaybackPhase =
  | 'question_center'
  | 'block_playing'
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
  onFinished: (manifest: ExperimentManifest | null, finishError?: string) => void;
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

function QuestionContent({
  item,
  compact,
}: {
  item: LogiQa2PreparedItem;
  compact: boolean;
}) {
  const isNli = item.task.trim().toUpperCase() === 'NLI';

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-5'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-md text-xs font-mono font-semibold bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300">
            ID #{item.itemId}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {item.task} · {formatLanguageLabel(item.language)} · {item.split}
          </span>
        </div>
        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
          {item.sourceId}
        </span>
      </div>

      {item.context && item.context.trim() !== '' && (
        <div
          className={`rounded-xl bg-slate-100/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed ${
            compact ? 'px-3.5 py-2.5 text-xs' : 'p-4 text-sm sm:text-base'
          }`}
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-1">
            {isNli ? '前提（Premises）' : '材料（Context）'}
          </span>
          {item.context}
        </div>
      )}

      <div className="space-y-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 block">
          {isNli ? '结论（Conclusion）' : '问题（Question）'}
        </span>
        <p
          className={`font-semibold text-slate-900 dark:text-white whitespace-pre-wrap leading-relaxed ${
            compact ? 'text-sm' : 'text-base sm:text-lg'
          }`}
        >
          {item.question}
        </p>
      </div>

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
  onFinished,
}: ExperimentPlayerOverlayProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentItem, setCurrentItem] = useState<LogiQa2PreparedItem>(experiment.items[0]);
  const [phase, setPhase] = useState<PlaybackPhase>('question_center');
  const [activeBlock, setActiveBlock] = useState<ExperimentBlockEvent | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [progress, setProgress] = useState<PhaseProgress>({ remainingSeconds: 0, ratio: 0 });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const [interrupting, setInterrupting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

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
    abortRef.current?.abort();
  }, [interrupting]);

  // 核心实验任务队列执行器（通过 setTimeout 0 规避 React 18 StrictMode 双次挂载误中止 SSE）
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    let runnerStarted = false;

    const runQueue = async () => {
      runnerStarted = true;
      const questionMs = experiment.playback.questionSeconds * 1000;
      const blockMs = experiment.playback.blockSeconds * 1000;
      const intervalMs = (experiment.playback.intervalSeconds ?? 5) * 1000;
      const queue = [...experiment.items];

      for (let idx = 0; idx < queue.length; idx += 1) {
        if (signal.aborted) {
          break;
        }

        const item = queue[idx];
        setCurrentIndex(idx);
        setCurrentItem(item);
        setActiveBlock(null);
        setTaskError(null);
        setPhase('question_center');

        const blockQueue: ExperimentBlockEvent[] = [];
        let streamDone = false;
        let streamErrorMsg: string | null = null;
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
                if (ev.type === 'block') {
                  blockQueue.push(ev);
                  blockQueue.sort((a, b) => a.blockIndex - b.blockIndex);
                  notifyQueue();
                } else if (ev.type === 'task_completed') {
                  streamDone = true;
                  notifyQueue();
                } else if (ev.type === 'error') {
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

        // 2. 题目上移出视觉中心但仍可见；视觉中心对每个响应块单块聚焦显示 M 秒
        let playedAnyBlock = false;
        while (!signal.aborted) {
          if (blockQueue.length > 0) {
            const nextBlock = blockQueue.shift()!;
            playedAnyBlock = true;
            setActiveBlock(nextBlock);
            setPhase('block_playing');

            const blockCompleted = await sleepWithProgress(blockMs, signal, setProgress);
            if (!blockCompleted) {
              break;
            }
            continue;
          }

          if (streamDone) {
            if (streamErrorMsg && !playedAnyBlock) {
              setTaskError(streamErrorMsg);
              setActiveBlock(null);
              setPhase('task_error');
              await sleepWithProgress(Math.min(blockMs, 3000), signal, setProgress);
            }
            break;
          }

          // 尚未收到下一块且推理仍在进行：单独显示等待状态，到块后重新计满 M 秒
          setActiveBlock(null);
          setPhase('waiting_block');
          setProgress({ remainingSeconds: 0, ratio: 0 });
          await waitForBlockOrEnd();
        }

        await streamTask;
        if (signal.aborted) {
          break;
        }

        // 3. 若还有下一任务，进入纯净静默等待 O 秒后再接入下一任务
        if (idx < queue.length - 1) {
          setActiveBlock(null);
          setTaskError(null);
          setPhase('silent_interval');
          const restCompleted = await sleepWithProgress(intervalMs, signal, setProgress);
          if (!restCompleted) {
            break;
          }
        }
      }

      // 结束或提前中断实验，通知引擎收尾落盘
      setPhase('finishing');
      let manifest: ExperimentManifest | null = null;
      let finishError: string | undefined;
      try {
        manifest = await benchmarkExperimentApi.finishLogiQa2Experiment(experiment.runId);
      } catch (err) {
        finishError = err instanceof Error ? err.message : '调用结束实验接口失败';
      }
      await exitFullscreenSafe();
      onFinishedRef.current(manifest, finishError);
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
  }, [experiment, exitFullscreenSafe]);

  const isSilent = phase === 'silent_interval';
  const isQuestionCentered = phase === 'question_center';
  const channelMeta = activeBlock ? formatBlockChannelMeta(activeBlock.channel) : null;

  const phaseLabel = (() => {
    switch (phase) {
      case 'question_center':
        return '题目呈现';
      case 'block_playing':
        return '响应块播放';
      case 'waiting_block':
        return '等待推理分块';
      case 'task_error':
        return '单题异常';
      case 'silent_interval':
        return '静默过渡';
      case 'finishing':
        return '正在结束实验';
    }
  })();

  const overlay = (
    <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50 select-text overflow-hidden">
      {/* 顶部极简控制栏（静默期自动弱化降低视觉干扰） */}
      <header
        className={`flex items-center justify-between px-6 py-3.5 transition-opacity duration-300 ${
          isSilent ? 'opacity-25 hover:opacity-95' : 'opacity-100 border-b border-slate-200/60 dark:border-slate-800/70'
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
              {(phase === 'question_center' || phase === 'block_playing') && (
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
        /* 题间纯净静默等待 O 秒：仅保留极简底色与中心注视点 */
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
        <main className="flex-1 flex flex-col px-6 py-4 max-w-5xl w-full mx-auto min-h-0">
          {/* 阶段 2 时题目平滑上移停靠在上方，保持清晰可见但不占据视觉中心 */}
          {!isQuestionCentered && (
            <motion.section
              layoutId={`question-card-${currentItem.itemId}`}
              transition={{ type: 'spring', stiffness: 260, damping: 28 }}
              className="w-full rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 backdrop-blur-sm px-5 py-3.5 shadow-xs max-h-[30vh] overflow-y-auto scrollbar-thin shrink-0"
            >
              <QuestionContent item={currentItem} compact />
            </motion.section>
          )}

          {/* 屏幕视觉中心区 */}
          <div className="flex-1 flex items-center justify-center min-h-0 py-4">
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
              /* 阶段 2：视觉中心单块聚焦切换展示每个响应块 M 秒 */
              <AnimatePresence mode="wait">
                {phase === 'block_playing' && activeBlock && channelMeta ? (
                  <motion.div
                    key={`block-${activeBlock.itemId}-${activeBlock.round}-${activeBlock.blockIndex}`}
                    initial={{ opacity: 0, y: 14, scale: 0.99 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -12, scale: 0.99 }}
                    transition={{ duration: 0.22 }}
                    className="w-full max-w-3xl rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-9 shadow-xl space-y-5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            channelMeta.tone === 'blue'
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
                              : channelMeta.tone === 'amber'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                          }`}
                        >
                          {channelMeta.label}
                        </span>
                        <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                          块 #{activeBlock.blockIndex}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                        {progress.remainingSeconds.toFixed(1)}s
                      </span>
                    </div>

                    <div className="max-h-[42vh] overflow-y-auto pr-1 scrollbar-thin">
                      {activeBlock.channel === 'tool_calls' && activeBlock.toolCall ? (
                        <div className="rounded-2xl bg-slate-900 text-slate-100 p-4 font-mono text-xs space-y-2">
                          <div className="flex items-center gap-2 text-amber-300 font-semibold">
                            <Wrench className="w-3.5 h-3.5" />
                            <span>{activeBlock.toolCall.function?.name || 'tool_call'}</span>
                          </div>
                          <pre className="whitespace-pre-wrap break-all text-slate-200 leading-relaxed">
                            {JSON.stringify(
                              activeBlock.toolCall.function?.arguments ?? activeBlock.toolCall,
                              null,
                              2,
                            )}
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
                          {activeBlock.text}
                        </p>
                      )}
                    </div>

                    <div className="h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-75 ${
                          channelMeta.tone === 'blue'
                            ? 'bg-indigo-500'
                            : channelMeta.tone === 'amber'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${progress.ratio * 100}%` }}
                      />
                    </div>
                  </motion.div>
                ) : phase === 'waiting_block' ? (
                  <motion.div
                    key="waiting-next-block"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="flex flex-col items-center justify-center gap-3 text-slate-400 dark:text-slate-500 py-12"
                  >
                    <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
                    <span className="text-sm">模型推理中，等待下一响应块…</span>
                  </motion.div>
                ) : phase === 'task_error' && taskError ? (
                  <motion.div
                    key="task-error-state"
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="w-full max-w-xl rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 p-6 flex items-start gap-3 text-rose-700 dark:text-rose-300"
                  >
                    <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold">本题推理中断</p>
                      <p className="text-xs leading-relaxed">{taskError}</p>
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            )}
          </div>
        </main>
      )}
    </div>
  );

  return createPortal(overlay, document.body);
}
