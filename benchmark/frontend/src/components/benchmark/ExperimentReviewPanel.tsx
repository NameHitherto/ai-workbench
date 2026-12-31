import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  EyeOff,
  FileJson,
  Loader2,
  LogOut,
  Maximize2,
  Play,
  RotateCcw,
} from 'lucide-react';
import type {
  CapturedExperimentSession,
  CapturedItemSession,
  DisagreementAttributionReason,
  DisagreementReviewEvaluation,
  ExperimentReviewResult,
  MindWanderingSubStageSelection,
  ReviewDisagreementItem,
  VisualWindow,
} from '../../types/benchmarkExperiment';
import { formatOptionLetter, isGoldOption } from './benchmarkHelpers';
import { formatBlockChannelMeta, formatDurationMs } from './experimentHelpers';
import {
  ATTRIBUTION_REASON_OPTIONS,
  buildMindWanderingIntervals,
  buildResearchExportFilename,
  buildResearchExportPayload,
  buildReviewRequestItems,
  checkBlindRetestCorrect,
  getDisagreementType,
  getInitialDisagreementAttribution,
  resolveChoiceAnswerLabel,
} from './experimentSessionRecorder';

interface ExperimentReviewPanelProps {
  session: CapturedExperimentSession;
  reviewLoading: boolean;
  reviewResult: ExperimentReviewResult | null;
  reviewError: string;
  fullscreenOpen: boolean;
  onExitFullscreen: () => void;
  onReenterFullscreen: () => void;
  onRetryReview: () => void;
}

function formatWindowSpan(win: VisualWindow | null | undefined): string {
  if (!win) {
    return '未记录';
  }
  const onsetMs = (win.painted ?? win.start).relativeMs;
  const endMs = win.end?.relativeMs;
  const startSec = (onsetMs / 1000).toFixed(2);
  if (endMs == null) {
    return `+${startSec}s`;
  }
  const endSec = (endMs / 1000).toFixed(2);
  const durText = win.durationMs != null ? `（${formatDurationMs(win.durationMs)}）` : '';
  return `+${startSec}s ~ +${endSec}s${durText}`;
}

function isSameSubStage(
  a: MindWanderingSubStageSelection,
  b: MindWanderingSubStageSelection,
): boolean {
  return a.stageType === b.stageType && a.blockIndex === b.blockIndex;
}

export default function ExperimentReviewPanel({
  session,
  reviewLoading,
  reviewResult,
  reviewError,
  fullscreenOpen,
  onExitFullscreen,
  onReenterFullscreen,
  onRetryReview,
}: ExperimentReviewPanelProps) {
  const participantId = session.initialParticipantId;
  const ratingsSubmitted = useMemo(() => buildReviewRequestItems(session), [session]);
  const succeededCount = ratingsSubmitted.length;

  const itemSessionMap = useMemo(
    () =>
      new Map<number, CapturedItemSession>(
        session.items.map((item) => [item.snapshot.itemId, item]),
      ),
    [session.items],
  );

  const disagreements = reviewResult?.disagreements ?? [];

  const [currentIndex, setCurrentIndex] = useState(0);
  const [stepPhase, setStepPhase] = useState<'blind_retest' | 'evaluation'>('blind_retest');
  const [selectedOptionIndex, setSelectedOptionIndex] = useState<number | null>(null);
  const [retestStartWallMs, setRetestStartWallMs] = useState<number>(() => Date.now());
  const [retestStartMonoMs, setRetestStartMonoMs] = useState<number>(() => performance.now());

  const [retestMeta, setRetestMeta] = useState<{
    startedIsoUtc: string;
    submittedIsoUtc: string;
    durationMs: number;
    retestCorrect: boolean;
    autoMindWanderingCandidate: boolean;
  } | null>(null);

  const [attributionReason, setAttributionReason] =
    useState<DisagreementAttributionReason>('mind_wandering');
  const [confirmedMindWandering, setConfirmedMindWandering] = useState(false);
  const [selectedSubStages, setSelectedSubStages] = useState<MindWanderingSubStageSelection[]>(
    [],
  );
  const [itemNotes, setItemNotes] = useState('');
  const [showModelOutput, setShowModelOutput] = useState(true);
  const [evaluations, setEvaluations] = useState<DisagreementReviewEvaluation[]>([]);

  const [sessionNotes, setSessionNotes] = useState('');
  const [customFilename, setCustomFilename] = useState('');
  const [filenameEdited, setFilenameEdited] = useState(false);
  const [savedTimeLabel, setSavedTimeLabel] = useState<string | null>(null);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const [headerVisible, setHeaderVisible] = useState(false);

  const headerRef = useRef<HTMLElement | null>(null);
  const isHeaderHoveredRef = useRef(false);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  // 新一轮复核结果到来时重置逐题向导
  useEffect(() => {
    setCurrentIndex(0);
    setStepPhase('blind_retest');
    setSelectedOptionIndex(null);
    setRetestStartWallMs(Date.now());
    setRetestStartMonoMs(performance.now());
    setRetestMeta(null);
    setSelectedSubStages([]);
    setItemNotes('');
    setEvaluations([]);
    setSavedTimeLabel(null);
  }, [session.runId, reviewResult?.reviewId]);

  useEffect(() => {
    if (!filenameEdited) {
      setCustomFilename(buildResearchExportFilename(session.runId, participantId));
    }
  }, [session.runId, participantId, filenameEdited]);

  const currentDisagreement: ReviewDisagreementItem | null =
    reviewResult && currentIndex < disagreements.length ? disagreements[currentIndex] : null;
  const currentCapturedItem = currentDisagreement
    ? (itemSessionMap.get(currentDisagreement.itemId) ?? null)
    : null;
  const currentTask = currentCapturedItem?.snapshot.task ?? 'MRC';

  const allDisagreementsReviewed =
    reviewResult !== null &&
    (disagreements.length === 0 || evaluations.length >= disagreements.length);

  // 每次线性步骤切换时自动滚动舞台回到顶部
  useEffect(() => {
    if (stageScrollRef.current) {
      stageScrollRef.current.scrollTop = 0;
    }
  }, [fullscreenOpen, reviewLoading, reviewError, currentIndex, stepPhase, allDisagreementsReviewed]);

  // 监听浏览器全屏状态变化：按 Esc 仅退出全屏，不自动关闭复核遮罩
  useEffect(() => {
    if (!fullscreenOpen) {
      return;
    }
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, [fullscreenOpen]);

  // 与正式实验一致的顶部悬浮控制栏自动显隐交互
  useEffect(() => {
    if (!fullscreenOpen) {
      setHeaderVisible(false);
      isHeaderHoveredRef.current = false;
      return;
    }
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
  }, [fullscreenOpen]);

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

  const enterFullscreen = useCallback(() => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {
        // 浏览器策略不允许时保留视口级全屏遮罩降级展示
      });
    }
  }, []);

  const handleExitFullscreenOverlay = useCallback(async () => {
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        // 忽略退出全屏异常
      }
    }
    onExitFullscreen();
  }, [onExitFullscreen]);

  const handleSubmitBlindRetest = () => {
    if (!currentDisagreement || selectedOptionIndex === null) {
      return;
    }
    const nowWall = Date.now();
    const durationMs = Math.round(Math.max(0, performance.now() - retestStartMonoMs));
    const retestCorrect = checkBlindRetestCorrect(
      selectedOptionIndex,
      currentDisagreement.options,
      currentDisagreement.goldAnswer,
      currentTask,
    );
    const initial = getInitialDisagreementAttribution(currentDisagreement, retestCorrect);

    setRetestMeta({
      startedIsoUtc: new Date(retestStartWallMs).toISOString(),
      submittedIsoUtc: new Date(nowWall).toISOString(),
      durationMs,
      retestCorrect,
      autoMindWanderingCandidate: initial.autoMindWanderingCandidate,
    });
    setAttributionReason(initial.attributionReason);
    setConfirmedMindWandering(initial.confirmedMindWandering);
    setSelectedSubStages([]);
    setItemNotes('');
    setShowModelOutput(true);
    setStepPhase('evaluation');
  };

  const handleToggleSubStage = (target: MindWanderingSubStageSelection) => {
    setSelectedSubStages((prev) => {
      const exists = prev.some((item) => isSameSubStage(item, target));
      if (exists) {
        return prev.filter((item) => !isSameSubStage(item, target));
      }
      return [...prev, target];
    });
  };

  const handleConfirmCurrentEvaluation = () => {
    if (!currentDisagreement || selectedOptionIndex === null || !retestMeta) {
      return;
    }
    const selectedLabel = resolveChoiceAnswerLabel(
      selectedOptionIndex,
      currentDisagreement.options,
      currentTask,
    );
    const evaluation: DisagreementReviewEvaluation = {
      itemId: currentDisagreement.itemId,
      disagreementType: getDisagreementType(currentDisagreement),
      goldAnswer: currentDisagreement.goldAnswer,
      modelAnswer: currentDisagreement.modelAnswer,
      modelCorrect: currentDisagreement.modelCorrect,
      participantCorrect: currentDisagreement.participantCorrect,
      selectedOptionIndex,
      selectedAnswerLabel: selectedLabel,
      selectedOptionText: currentDisagreement.options[selectedOptionIndex] ?? '',
      retestCorrect: retestMeta.retestCorrect,
      retestStartedIsoUtc: retestMeta.startedIsoUtc,
      retestSubmittedIsoUtc: retestMeta.submittedIsoUtc,
      retestDurationMs: retestMeta.durationMs,
      autoMindWanderingCandidate: retestMeta.autoMindWanderingCandidate,
      confirmedMindWandering,
      attributionReason,
      selectedSubStages: confirmedMindWandering ? selectedSubStages : [],
      notes: itemNotes.trim(),
    };

    setEvaluations((prev) => [...prev, evaluation]);
    const nextIdx = currentIndex + 1;
    setCurrentIndex(nextIdx);
    setStepPhase('blind_retest');
    setSelectedOptionIndex(null);
    setRetestMeta(null);
    setSelectedSubStages([]);
    setItemNotes('');
    setRetestStartWallMs(Date.now());
    setRetestStartMonoMs(performance.now());
  };

  const handleDownloadResearchJson = (
    statusOverride?: 'completed' | 'skipped_no_succeeded_items' | 'failed',
  ) => {
    const resolvedStatus =
      statusOverride ??
      (succeededCount === 0
        ? 'skipped_no_succeeded_items'
        : reviewError
          ? 'failed'
          : 'completed');

    const payload = buildResearchExportPayload({
      session,
      participantNotes: sessionNotes,
      reviewStatus: resolvedStatus,
      reviewResult,
      reviewError: reviewError || null,
      evaluations,
    });

    const jsonText = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const rawName =
      customFilename.trim() || buildResearchExportFilename(session.runId, participantId);
    const finalName = rawName.toLowerCase().endsWith('.json') ? rawName : `${rawName}.json`;

    const link = document.createElement('a');
    link.href = url;
    link.download = finalName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    const now = new Date();
    setSavedTimeLabel(
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`,
    );
  };

  const mindWanderingIntervals = useMemo(
    () => buildMindWanderingIntervals(session, evaluations),
    [session, evaluations],
  );
  const mindWanderingItemCount = useMemo(
    () => new Set(mindWanderingIntervals.map((i) => i.itemId)).size,
    [mindWanderingIntervals],
  );
  const mindWanderingTotalMs = useMemo(
    () => mindWanderingIntervals.reduce((acc, cur) => acc + (cur.window.durationMs ?? 0), 0),
    [mindWanderingIntervals],
  );

  const renderExportCard = (
    reviewStatus: 'completed' | 'skipped_no_succeeded_items' | 'failed',
    heading: string,
    subtext: string,
  ) => (
    <div
      data-testid="research-export-card"
      className="rounded-3xl border border-indigo-200/80 dark:border-indigo-800/60 bg-white dark:bg-slate-900 p-6 sm:p-7 shadow-xl space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileJson className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h4 className="text-base font-bold text-slate-900 dark:text-white">{heading}</h4>
            {savedTimeLabel && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-3 h-3" />
                已导出（{savedTimeLabel}）
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{subtext}</p>
        </div>

        <button
          type="button"
          data-testid="save-research-json-btn"
          onClick={() => handleDownloadResearchJson(reviewStatus)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>保存实验研究数据 (.json)</span>
        </button>
      </div>

      {/* 核心时钟与走神统计预览 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            单调时钟总时长
          </span>
          <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
            {formatDurationMs(session.clockAlignment.totalDurationMs)}
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            对齐事件节点 / 按键
          </span>
          <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
            {session.timelineEvents.length} 节点 · {session.triggerEvents.length} 次按键
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            确认走神题数
          </span>
          <span className="text-sm font-bold font-mono text-amber-600 dark:text-amber-400">
            {mindWanderingItemCount} 题（{mindWanderingIntervals.length} 段）
          </span>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            走神累计时间窗
          </span>
          <span className="text-sm font-bold font-mono text-amber-600 dark:text-amber-400">
            {mindWanderingIntervals.length > 0 ? formatDurationMs(mindWanderingTotalMs) : '0 ms'}
          </span>
        </div>
      </div>

      {session.eeg?.recordingEnabled && (
        <div
          data-testid="review-eeg-file-path"
          className="rounded-xl bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-800/60 px-3.5 py-2.5 text-xs space-y-1"
        >
          <span className="font-semibold text-indigo-800 dark:text-indigo-200 block">
            本次实验脑电原始信号保存位置（已同步记录至实验日志与导出 JSON）
          </span>
          <p className="font-mono text-slate-700 dark:text-slate-200 break-all">
            {session.eeg.filePath || session.eeg.directory || '未核实到原始文件路径'}
          </p>
          {session.eeg.recordingError && (
            <p className="text-amber-700 dark:text-amber-300">{session.eeg.recordingError}</p>
          )}
        </div>
      )}

      {/* 导出元数据表单 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            本轮被试 ID（只读）
          </span>
          <input
            type="text"
            value={participantId}
            readOnly
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            保存文件名
          </span>
          <input
            type="text"
            value={customFilename}
            onChange={(e) => {
              setFilenameEdited(true);
              setCustomFilename(e.target.value);
            }}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
          实验会话备注（可选，一并写入导出文件）
        </span>
        <input
          type="text"
          value={sessionNotes}
          onChange={(e) => setSessionNotes(e.target.value)}
          placeholder="例如：EEG / 眼动同步采集批次、实验环境记录等"
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
        />
      </label>
    </div>
  );

  // 全屏线性复核模式：与正式实验同一层级遮罩，不与控制台界面争夺注意力
  if (fullscreenOpen && succeededCount > 0) {
    const hoverHeaderBadge = reviewLoading
      ? '等待复核'
      : reviewError
        ? '复核异常'
        : currentDisagreement && !allDisagreementsReviewed
          ? `复核 ${currentIndex + 1} / ${disagreements.length}`
          : '复核完成';

    const hoverHeaderPhaseLabel = reviewLoading
      ? '比对答案中'
      : reviewError
        ? '请求失败'
        : currentDisagreement && !allDisagreementsReviewed
          ? stepPhase === 'blind_retest'
            ? '盲答重测'
            : '归因评估'
          : '数据导出';

    const stageKey = reviewLoading
      ? 'loading'
      : reviewError
        ? 'error'
        : currentDisagreement && !allDisagreementsReviewed
          ? `item-${currentDisagreement.itemId}-${stepPhase}`
          : 'completed';

    const overlay = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="实验后复核"
        data-testid="review-fullscreen-overlay"
        className="fixed inset-0 z-[100] flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50 select-text overflow-hidden"
      >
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
            <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono">
              {hoverHeaderBadge}
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {hoverHeaderPhaseLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {!isFullscreen && (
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
              onClick={() => void handleExitFullscreenOverlay()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-900 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors shadow-sm cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>退出复核</span>
            </button>
          </div>
        </header>

        {/* 主视觉舞台 */}
        <main
          ref={stageScrollRef}
          className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-6 py-8 sm:py-10"
        >
          <AnimatePresence mode="wait">
            {reviewLoading ? (
              /* 阶段 0：等待复核接口返回 */
              <motion.div
                key={stageKey}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="min-h-full flex flex-col items-center justify-center gap-3 text-center"
              >
                <Loader2 className="w-7 h-7 text-primary-500 animate-spin" />
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  正在提取模型选项并比对标准答案…
                </p>
              </motion.div>
            ) : reviewError ? (
              /* 阶段 0（异常态）：重试 + 应急导出 */
              <motion.div
                key={stageKey}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="min-h-full w-full max-w-3xl mx-auto flex flex-col justify-center space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 px-5 py-4">
                  <div className="flex items-start gap-2.5 text-sm text-rose-700 dark:text-rose-300">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">获取复核题目失败</p>
                      <p className="text-xs mt-0.5">{reviewError}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onRetryReview}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>重新请求复核</span>
                  </button>
                </div>

                {renderExportCard(
                  'failed',
                  '应急导出原始实验时钟对齐数据',
                  '复核接口暂不可用时，仍可完整保存本轮实验全部题目、响应块、休息段与触发键的高精度时间戳',
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    data-testid="exit-review-overlay-btn"
                    onClick={() => void handleExitFullscreenOverlay()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>返回实验控制台</span>
                  </button>
                </div>
              </motion.div>
            ) : currentDisagreement && !allDisagreementsReviewed ? (
              /* 阶段 1 & 2：逐题线性复核向导 */
              <motion.div
                key={stageKey}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.2 }}
                data-testid="disagreement-review-wizard"
                className={
                  stepPhase === 'blind_retest'
                    ? 'min-h-full w-full max-w-3xl mx-auto flex flex-col justify-center'
                    : 'w-full max-w-4xl mx-auto py-2'
                }
              >
                {stepPhase === 'blind_retest' ? (
                  /* 阶段 1：隐藏标准答案与模型输出，独立盲答 */
                  <div data-testid="blind-retest-step" className="space-y-5">
                    <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-indigo-50/90 dark:bg-indigo-950/35 border border-indigo-200/80 dark:border-indigo-800/60 text-xs sm:text-sm font-medium text-indigo-800 dark:text-indigo-200">
                      <EyeOff className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                      <span>
                        请独立阅读原题并选择你认为正确的答案
                      </span>
                    </div>

                    <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 shadow-xl space-y-5">
                      {currentDisagreement.context &&
                        currentDisagreement.context.trim() !== '' && (
                          <div className="p-4 rounded-2xl bg-slate-100/80 dark:bg-slate-800/70 text-sm sm:text-base text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {currentDisagreement.context}
                          </div>
                        )}

                      <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white whitespace-pre-wrap leading-relaxed">
                        {currentDisagreement.question}
                      </p>

                      <div
                        role="radiogroup"
                        aria-label="隐藏答案重新答题选项"
                        className="space-y-2.5"
                      >
                        {currentDisagreement.options.map((option, idx) => {
                          const checked = selectedOptionIndex === idx;
                          return (
                            <button
                              key={`${idx}-${option}`}
                              type="button"
                              role="radio"
                              aria-checked={checked}
                              onClick={() => setSelectedOptionIndex(idx)}
                              className={`w-full text-left flex items-start gap-3 p-3.5 rounded-2xl border text-sm sm:text-base transition-all cursor-pointer ${
                                checked
                                  ? 'bg-primary-50/70 dark:bg-primary-950/30 border-primary-500 ring-2 ring-primary-500/20 text-slate-900 dark:text-white'
                                  : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <span
                                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${
                                  checked
                                    ? 'bg-primary-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {formatOptionLetter(idx)}
                              </span>
                              <span className="leading-relaxed whitespace-pre-wrap flex-1">
                                {option}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={selectedOptionIndex === null}
                        onClick={handleSubmitBlindRetest}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <span>提交重答并揭晓答案对比</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* 阶段 2：题目与高亮选项对比 + 归因评价与走神子阶段细化 */
                  retestMeta &&
                  selectedOptionIndex !== null && (
                    <div data-testid="review-evaluation-step" className="space-y-5">
                      {/* 题目、高亮选项与模型完整输出回顾 */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4">
                        {currentDisagreement.context &&
                          currentDisagreement.context.trim() !== '' && (
                            <div className="p-3.5 rounded-2xl bg-slate-100/80 dark:bg-slate-800/70 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                              {currentDisagreement.context}
                            </div>
                          )}
                        <p className="text-base font-semibold text-slate-900 dark:text-white whitespace-pre-wrap leading-relaxed">
                          {currentDisagreement.question}
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {currentDisagreement.options.map((option, idx) => {
                            const isGold = isGoldOption(
                              idx,
                              option,
                              currentDisagreement.goldAnswer,
                              currentTask,
                            );
                            const isModel = isGoldOption(
                              idx,
                              option,
                              currentDisagreement.modelAnswer,
                              currentTask,
                            );
                            const isRetest = idx === selectedOptionIndex;

                            return (
                              <div
                                key={`${idx}-${option}`}
                                className={`flex items-start gap-2.5 p-3 rounded-2xl border text-xs sm:text-sm ${
                                  isGold
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-700'
                                    : isModel
                                      ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800'
                                      : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800'
                                }`}
                              >
                                <span className="w-5 h-5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                                  {formatOptionLetter(idx)}
                                </span>
                                <div className="flex-1 min-w-0 space-y-1.5">
                                  <p className="text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                                    {option}
                                  </p>
                                  <div className="flex flex-wrap gap-1">
                                    {isGold && (
                                      <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-600 text-white">
                                        标准答案
                                      </span>
                                    )}
                                    {isModel && (
                                      <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-indigo-600 text-white">
                                        模型答案
                                      </span>
                                    )}
                                    {isRetest && (
                                      <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-slate-700 text-white">
                                        你的重答
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* 实验期间呈现的模型输出内容回顾 */}
                        {currentCapturedItem &&
                          (currentCapturedItem.displayedBlocks.length > 0 ||
                            currentCapturedItem.aggregatedResponses.length > 0) && (
                            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                              <button
                                type="button"
                                onClick={() => setShowModelOutput((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline cursor-pointer"
                              >
                                {showModelOutput ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {showModelOutput ? '收起' : '展开'}实验期间模型输出的推理与正文（共{' '}
                                  {currentCapturedItem.displayedBlocks.length} 个响应块）
                                </span>
                              </button>

                              {showModelOutput && (
                                <div className="mt-2.5 space-y-2 max-h-56 overflow-y-auto pr-1 scrollbar-thin">
                                  {currentCapturedItem.displayedBlocks.length > 0 ? (
                                    currentCapturedItem.displayedBlocks.map((blk) => {
                                      const meta = formatBlockChannelMeta(blk.channel);
                                      return (
                                        <div
                                          key={`${blk.round}-${blk.blockIndex}`}
                                          className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3 text-xs space-y-1"
                                        >
                                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                                              响应块 #{blk.blockIndex} · {meta.label}
                                            </span>
                                            <span className="font-mono">
                                              {formatWindowSpan(blk.displayWindow)}
                                            </span>
                                          </div>
                                          <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                                            {blk.text}
                                          </p>
                                        </div>
                                      );
                                    })
                                  ) : (
                                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                                      {currentCapturedItem.aggregatedResponses[0]?.content ||
                                        currentCapturedItem.aggregatedResponses[0]?.thinking ||
                                        '无输出记录'}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                      </div>

                      {/* 归因追问与走神时间段细化表单 */}
                      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4">
                        <div className="space-y-2.5">
                          <label className="block text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100">
                            回顾归因评价（请选择最符合当时实际情况的原因）
                          </label>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {ATTRIBUTION_REASON_OPTIONS.filter((opt) =>
                              opt.applicableTo.includes(
                                getDisagreementType(currentDisagreement),
                              ),
                            ).map((opt) => {
                              const active = attributionReason === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  onClick={() => {
                                    setAttributionReason(opt.value);
                                    setConfirmedMindWandering(opt.impliesMindWandering);
                                  }}
                                  className={`text-left rounded-2xl border p-3.5 transition-all cursor-pointer ${
                                    active
                                      ? 'bg-primary-50/60 dark:bg-primary-950/30 border-primary-500 ring-1 ring-primary-500/30'
                                      : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 hover:border-primary-300'
                                  }`}
                                >
                                  <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                                    {opt.label}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                                    {opt.description}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 走神确认开关与子阶段勾选细化 */}
                        <div className="rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3">
                          <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <div className="space-y-0.5">
                              <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                                将本题纳入「被试走神时间段」研究记录
                              </span>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                默认导出本题完整呈现区间（
                                {formatWindowSpan(
                                  currentCapturedItem?.fullPresentationWindow,
                                )}
                                ）；也可在下方勾选细化到具体走神子阶段
                              </p>
                            </div>
                            <input
                              type="checkbox"
                              checked={confirmedMindWandering}
                              onChange={(e) => setConfirmedMindWandering(e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                            />
                          </label>

                          {confirmedMindWandering && currentCapturedItem && (
                            <div className="space-y-2 pt-2.5 border-t border-amber-200/60 dark:border-amber-800/50">
                              <span className="text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5" />
                                <span>
                                  可选细化：勾选发生走神的具体子阶段（不勾选则按整题完整呈现时段记录）
                                </span>
                              </span>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                {currentCapturedItem.questionWindow && (
                                  <label className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-white/90 dark:bg-slate-900/80 px-3 py-2.5 text-xs cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={selectedSubStages.some((s) =>
                                        isSameSubStage(s, {
                                          stageType: 'question_center',
                                          blockIndex: null,
                                        }),
                                      )}
                                      onChange={() =>
                                        handleToggleSubStage({
                                          stageType: 'question_center',
                                          blockIndex: null,
                                        })
                                      }
                                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-amber-600"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                                        题目中心呈现阶段
                                      </p>
                                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                        {formatWindowSpan(currentCapturedItem.questionWindow)}
                                      </p>
                                    </div>
                                  </label>
                                )}

                                {currentCapturedItem.displayedBlocks.map((blk) => {
                                  const channelMeta = formatBlockChannelMeta(blk.channel);
                                  const target: MindWanderingSubStageSelection = {
                                    stageType: 'response_block',
                                    blockIndex: blk.blockIndex,
                                  };
                                  return (
                                    <label
                                      key={`mw-sub-${blk.round}-${blk.blockIndex}`}
                                      className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-white/90 dark:bg-slate-900/80 px-3 py-2.5 text-xs cursor-pointer"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={selectedSubStages.some((s) =>
                                          isSameSubStage(s, target),
                                        )}
                                        onChange={() => handleToggleSubStage(target)}
                                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-amber-600"
                                      />
                                      <div className="min-w-0 flex-1">
                                        <p className="font-semibold text-slate-800 dark:text-slate-100">
                                          响应块 #{blk.blockIndex}（{channelMeta.shortLabel}）
                                        </p>
                                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                          {formatWindowSpan(blk.displayWindow)}
                                        </p>
                                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                          {blk.text}
                                        </p>
                                      </div>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>

                        <label className="block space-y-1.5">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            补充追问备注（可选）
                          </span>
                          <textarea
                            rows={2}
                            value={itemNotes}
                            onChange={(e) => setItemNotes(e.target.value)}
                            placeholder="可记录被试口头反馈的具体原因或走神细节…"
                            className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-primary-500"
                          />
                        </label>

                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            onClick={handleConfirmCurrentEvaluation}
                            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>
                              {currentIndex + 1 < disagreements.length
                                ? '确认本题评价，进入下一题'
                                : '完成全部复核'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                )}
              </motion.div>
            ) : (
              /* 阶段 3：复核完成 -> 导出研究数据与返回实验控制台 */
              <motion.div
                key={stageKey}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.2 }}
                className="min-h-full w-full max-w-3xl mx-auto flex flex-col justify-center space-y-5"
              >
                {renderExportCard(
                  'completed',
                  '保存本轮学术研究实验数据',
                  '导出包含双时钟对齐基准、开始实验/休息/题目呈现/各响应块呈现/触发键按下精确时间戳、复核盲答及走神时间段的完整 JSON 文件',
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    data-testid="exit-review-overlay-btn"
                    onClick={() => void handleExitFullscreenOverlay()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl text-sm font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>返回实验控制台</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>
    );

    return createPortal(overlay, document.body);
  }

  // 非全屏控制台模式（退出复核后 / 无成功完成题提前中断后），仅展示精简续接或数据保存卡片
  return (
    <section
      aria-label="实验复核与学术数据导出"
      className="space-y-4"
    >
      {succeededCount === 0 && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 text-xs text-slate-600 dark:text-slate-300">
            本轮实验在首道题目推理完成前已结束，没有需要提交复核的题目。如仍需保留中断前的时钟记录，可直接保存下方文件。
          </div>
          {renderExportCard(
            'skipped_no_succeeded_items',
            '导出实验时钟对齐记录',
            '包含实验启动、休息阶段与中断时刻的高精度时间戳记录',
          )}
        </div>
      )}

      {succeededCount > 0 && reviewLoading && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm">
          <div className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <Loader2 className="w-4 h-4 text-primary-500 animate-spin" />
            <span>正在提取模型选项并比对标准答案…</span>
          </div>
          <button
            type="button"
            onClick={onReenterFullscreen}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-white transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>进入全屏复核</span>
          </button>
        </div>
      )}

      {succeededCount > 0 && !reviewLoading && reviewError && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 px-5 py-4">
            <div className="flex items-start gap-2.5 text-sm text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">获取复核题目失败</p>
                <p className="text-xs mt-0.5">{reviewError}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={onRetryReview}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重新请求复核</span>
            </button>
          </div>

          {renderExportCard(
            'failed',
            '应急导出原始实验时钟对齐数据',
            '复核接口暂不可用时，仍可完整保存本轮实验全部题目、响应块、休息段与触发键的高精度时间戳',
          )}
        </div>
      )}

      {succeededCount > 0 &&
        !reviewLoading &&
        !reviewError &&
        reviewResult &&
        !allDisagreementsReviewed && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/25 px-5 py-4">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
              本轮尚有 {disagreements.length - evaluations.length} 道异议题未完成复核
            </p>
            <button
              type="button"
              onClick={onReenterFullscreen}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-white transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>继续全屏复核</span>
            </button>
          </div>
        )}

      {succeededCount > 0 &&
        !reviewLoading &&
        !reviewError &&
        allDisagreementsReviewed &&
        renderExportCard(
          'completed',
          '保存本轮学术研究实验数据',
          '导出包含双时钟对齐基准、开始实验/休息/题目呈现/各响应块呈现/触发键按下精确时间戳、复核盲答及走神时间段的完整 JSON 文件',
        )}
    </section>
  );
}
