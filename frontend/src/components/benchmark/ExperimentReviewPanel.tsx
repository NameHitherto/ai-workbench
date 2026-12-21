import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  EyeOff,
  FileJson,
  HelpCircle,
  Keyboard,
  Loader2,
  RotateCcw,
  Sparkles,
  XCircle,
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
import { formatLanguageLabel, formatOptionLetter, isGoldOption } from './benchmarkHelpers';
import { formatBlockChannelMeta, formatDurationMs } from './experimentHelpers';
import {
  ATTRIBUTION_REASON_OPTIONS,
  buildMindWanderingIntervals,
  buildResearchExportFilename,
  buildResearchExportPayload,
  buildReviewRequestItems,
  checkBlindRetestCorrect,
  formatAnswerWithOptionText,
  getDisagreementType,
  getInitialDisagreementAttribution,
  resolveChoiceAnswerLabel,
  UNRESOLVED_REASON_LABELS,
} from './experimentSessionRecorder';

interface ExperimentReviewPanelProps {
  session: CapturedExperimentSession;
  reviewLoading: boolean;
  reviewResult: ExperimentReviewResult | null;
  reviewError: string;
  onRetryReview: () => void;
  participantId: string;
  onChangeParticipantId: (next: string) => void;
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
  onRetryReview,
  participantId,
  onChangeParticipantId,
}: ExperimentReviewPanelProps) {
  const ratingsSubmitted = useMemo(() => buildReviewRequestItems(session), [session]);
  const succeededCount = ratingsSubmitted.length;
  const disapprovedCount = ratingsSubmitted.filter((r) => !r.participantCorrect).length;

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
      participantId,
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
      className="rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FileJson className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">{heading}</h4>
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
        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            单调时钟总时长
          </span>
          <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
            {formatDurationMs(session.clockAlignment.totalDurationMs)}
          </span>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            对齐事件节点 / 按键
          </span>
          <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
            {session.timelineEvents.length} 节点 · {session.triggerEvents.length} 次按键
          </span>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            确认走神题数
          </span>
          <span className="text-sm font-bold font-mono text-amber-600 dark:text-amber-400">
            {mindWanderingItemCount} 题（{mindWanderingIntervals.length} 段）
          </span>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5">
          <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
            走神累计时间窗
          </span>
          <span className="text-sm font-bold font-mono text-amber-600 dark:text-amber-400">
            {mindWanderingIntervals.length > 0 ? formatDurationMs(mindWanderingTotalMs) : '0 ms'}
          </span>
        </div>
      </div>

      {/* 导出元数据表单 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            被试编号（participantId）
          </span>
          <input
            type="text"
            value={participantId}
            onChange={(e) => onChangeParticipantId(e.target.value)}
            placeholder="例如 sub-01"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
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

  return (
    <section
      aria-label="实验复核与学术数据导出"
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm space-y-5"
    >
      {/* 头部概览 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary-500" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              实验结果复核与走神评估
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            比对被试触发键反馈与模型实际答题正误，对分歧题目通过盲答重测定位走神时段并导出精确时钟对齐数据
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium">
            完成题数 {succeededCount} / {session.items.length}
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 font-medium">
            <Keyboard className="w-3.5 h-3.5" />
            标记不认可 {disapprovedCount} 题（共按键 {session.triggerEvents.length} 次）
          </span>
          {reviewResult && (
            <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-medium">
              需复核异议 {disagreements.length} 题
            </span>
          )}
        </div>
      </div>

      {/* 场景 1：无成功完成题目（例如开场休息期提前中断） */}
      {succeededCount === 0 && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
            本轮实验在首道题目推理完成前已结束，没有需要提交复核的题目。如仍需保留中断前的时钟记录，可直接保存下方文件。
          </div>
          {renderExportCard(
            'skipped_no_succeeded_items',
            '导出实验时钟对齐记录',
            '包含实验启动、休息阶段与中断时刻的高精度时间戳记录',
          )}
        </div>
      )}

      {/* 场景 2：正在请求复核 API */}
      {succeededCount > 0 && reviewLoading && (
        <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
          <Loader2 className="w-7 h-7 text-primary-500 animate-spin" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              正在调用复核 API 提取模型选项并比对标准答案…
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              共提交 {succeededCount} 道完成题目的被试反馈（串行提取答案可能需要数秒至数十秒）
            </p>
          </div>
        </div>
      )}

      {/* 场景 3：复核 API 失败（支持重试 + 应急保存原始时钟数据） */}
      {succeededCount > 0 && !reviewLoading && reviewError && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 px-4 py-3">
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

      {/* 场景 4：复核结果已返回 */}
      {succeededCount > 0 && !reviewLoading && !reviewError && reviewResult && (
        <div className="space-y-5">
          {/* 未决题目说明（如有） */}
          {reviewResult.unresolved.length > 0 && (
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>
                  有 {reviewResult.unresolved.length} 道题目未能自动提取唯一选项（不计入错判异议，将一并记录至导出文件）
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {reviewResult.unresolved.map((u) => (
                  <span
                    key={`${u.itemId}-${u.reason}`}
                    className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-white/80 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200"
                  >
                    ID: {u.itemId} · {UNRESOLVED_REASON_LABELS[u.reason] || u.reason}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 4A. 逐题异议复核向导 */}
          {currentDisagreement && !allDisagreementsReviewed && (
            <div
              data-testid="disagreement-review-wizard"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-5 space-y-5"
            >
              {/* 向导进度头 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-primary-600 text-white">
                    复核条目 {currentIndex + 1} / {disagreements.length}
                  </span>
                  <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100">
                    题目 ID: {currentDisagreement.itemId}
                  </span>
                  {currentCapturedItem && (
                    <span className="px-2 py-0.5 rounded text-[11px] bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      任务 #{currentCapturedItem.order} · {currentCapturedItem.snapshot.task} ·{' '}
                      {formatLanguageLabel(currentCapturedItem.snapshot.language)}
                    </span>
                  )}
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                    currentDisagreement.participantCorrect
                      ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      : 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {currentDisagreement.participantCorrect
                    ? '实验期间：未按触发键（默认认可）'
                    : '实验期间：已按触发键（表示不认可）'}
                </span>
              </div>

              {stepPhase === 'blind_retest' ? (
                /* 第一步：隐藏标准答案与模型答案，让被试独立盲答 */
                <div data-testid="blind-retest-step" className="space-y-4">
                  <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-indigo-50/90 dark:bg-indigo-950/35 border border-indigo-200/80 dark:border-indigo-800/60 text-xs font-medium text-indigo-800 dark:text-indigo-200">
                    <EyeOff className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                    <span>
                      第一步（盲答重测）：当前已隐藏标准答案与模型输出，请独立阅读原题并选择你认为正确的答案
                    </span>
                  </div>

                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
                    {currentDisagreement.context &&
                      currentDisagreement.context.trim() !== '' && (
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                          {currentDisagreement.context}
                        </div>
                      )}

                    <p className="text-base font-semibold text-slate-900 dark:text-white whitespace-pre-wrap leading-relaxed">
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
                            className={`w-full text-left flex items-start gap-3 p-3.5 rounded-xl border text-sm transition-all cursor-pointer ${
                              checked
                                ? 'bg-primary-50/70 dark:bg-primary-950/30 border-primary-500 ring-2 ring-primary-500/20 text-slate-900 dark:text-white'
                                : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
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
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <span>提交重答并揭晓答案对比</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* 第二步：揭晓标准答案与模型输出、自动判定走神并补充追问 */
                retestMeta &&
                selectedOptionIndex !== null && (
                  <div data-testid="review-evaluation-step" className="space-y-4">
                    {/* 自动走神判定高亮提示（模型答错 + 实验未按键 + 盲答答对） */}
                    {retestMeta.autoMindWanderingCandidate && (
                      <div
                        data-testid="auto-mind-wandering-banner"
                        className="flex items-start gap-3 p-4 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/80 text-amber-900 dark:text-amber-200"
                      >
                        <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-1 text-xs leading-relaxed">
                          <p className="text-sm font-bold">
                            盲答正确：基本确定实验期间未察觉模型错误的原因是走神了
                          </p>
                          <p>
                            模型在本题输出了错误结论而实验期间未按下触发键，但你在隐藏答案的情况下独立作答正确。系统已默认标记为「走神 / 注意力游离」，你可在下方确认或细化走神发生的阶段。
                          </p>
                        </div>
                      </div>
                    )}

                    {/* 四维答案对比面板 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/70 p-3.5 space-y-1">
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          标准答案
                        </span>
                        <p className="text-sm font-bold text-emerald-950 dark:text-emerald-100 break-words">
                          {formatAnswerWithOptionText(
                            currentDisagreement.goldAnswer,
                            currentDisagreement.options,
                            currentTask,
                          )}
                        </p>
                      </div>

                      <div
                        className={`rounded-xl border p-3.5 space-y-1 ${
                          currentDisagreement.modelCorrect
                            ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-800/60'
                            : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            模型提取答案
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              currentDisagreement.modelCorrect
                                ? 'bg-emerald-600 text-white'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {currentDisagreement.modelCorrect ? '模型答对' : '模型答错'}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white break-words">
                          {formatAnswerWithOptionText(
                            currentDisagreement.modelAnswer,
                            currentDisagreement.options,
                            currentTask,
                          )}
                        </p>
                      </div>

                      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-1">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          实验期间被试反馈
                        </span>
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          {currentDisagreement.participantCorrect
                            ? '未按键（认可模型）'
                            : '按下触发键（不认可）'}
                        </p>
                      </div>

                      <div
                        className={`rounded-xl border p-3.5 space-y-1 ${
                          retestMeta.retestCorrect
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70'
                            : 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            本次盲答结果
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              retestMeta.retestCorrect
                                ? 'bg-emerald-600 text-white'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {retestMeta.retestCorrect ? (
                              <>
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                <span>重答正确</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="w-2.5 h-2.5" />
                                <span>重答错误</span>
                              </>
                            )}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white break-words">
                          {formatOptionLetter(selectedOptionIndex)}.{' '}
                          {currentDisagreement.options[selectedOptionIndex]}
                        </p>
                      </div>
                    </div>

                    {/* 题目、高亮选项与模型完整输出回顾 */}
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3.5">
                      {currentDisagreement.context &&
                        currentDisagreement.context.trim() !== '' && (
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {currentDisagreement.context}
                          </div>
                        )}
                      <p className="text-sm font-semibold text-slate-900 dark:text-white whitespace-pre-wrap">
                        {currentDisagreement.question}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
                              className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-xs ${
                                isGold
                                  ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-700'
                                  : isModel
                                    ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800'
                                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800'
                              }`}
                            >
                              <span className="w-5 h-5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold flex items-center justify-center shrink-0">
                                {formatOptionLetter(idx)}
                              </span>
                              <div className="flex-1 min-w-0 space-y-1">
                                <p className="text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                                  {option}
                                </p>
                                <div className="flex flex-wrap gap-1">
                                  {isGold && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-600 text-white">
                                      标准答案
                                    </span>
                                  )}
                                  {isModel && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-600 text-white">
                                      模型答案
                                    </span>
                                  )}
                                  {isRetest && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-700 text-white">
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
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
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
                    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-4">
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                          回顾归因评价（请选择最符合当时实际情况的原因）
                        </label>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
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
                                className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                                  active
                                    ? 'bg-primary-50/60 dark:bg-primary-950/30 border-primary-500 ring-1 ring-primary-500/30'
                                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 hover:border-primary-300'
                                }`}
                              >
                                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                                  {opt.label}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                                  {opt.description}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 走神确认开关与子阶段勾选细化 */}
                      <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20 p-3.5 space-y-3">
                        <label className="flex items-center justify-between gap-3 cursor-pointer">
                          <div className="space-y-0.5">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              将本题纳入「被试走神时间段」研究记录
                            </span>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
                          <div className="space-y-1.5 pt-2 border-t border-amber-200/60 dark:border-amber-800/50">
                            <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5" />
                              <span>
                                可选细化：勾选发生走神的具体子阶段（不勾选则按整题完整呈现时段记录）
                              </span>
                            </span>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                              {currentCapturedItem.questionWindow && (
                                <label className="flex items-start gap-2.5 rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-white/90 dark:bg-slate-900/80 px-3 py-2 text-xs cursor-pointer">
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
                                    className="flex items-start gap-2.5 rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-white/90 dark:bg-slate-900/80 px-3 py-2 text-xs cursor-pointer"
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

                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          补充追问备注（可选）
                        </span>
                        <textarea
                          rows={2}
                          value={itemNotes}
                          onChange={(e) => setItemNotes(e.target.value)}
                          placeholder="可记录被试口头反馈的具体原因或走神细节…"
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-primary-500"
                        />
                      </label>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleConfirmCurrentEvaluation}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors cursor-pointer"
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
            </div>
          )}

          {/* 4B. 全部异议题复核完成（或 0 异议题） -> 复核小结 + 保存研究文件 */}
          {allDisagreementsReviewed && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/60 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-sm">
                    {disagreements.length === 0
                      ? `复核比对完成：共 ${reviewResult.reviewedCount} 道有效题目，被试按键判断与模型实际正误完全一致，无需重答复核`
                      : `已完成全部 ${disagreements.length} 道异议题的盲答重测与回顾评价（其中确认走神 ${mindWanderingItemCount} 题）`}
                  </p>
                  {evaluations.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {evaluations.map((ev) => {
                        const reasonMeta = ATTRIBUTION_REASON_OPTIONS.find(
                          (o) => o.value === ev.attributionReason,
                        );
                        return (
                          <span
                            key={ev.itemId}
                            className={`px-2 py-0.5 rounded-md font-mono text-[11px] border ${
                              ev.confirmedMindWandering
                                ? 'bg-amber-100/80 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                                : 'bg-white/80 dark:bg-slate-900/70 border-emerald-200 dark:border-emerald-800 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            ID:{ev.itemId} · 盲答{ev.retestCorrect ? '正确' : '错误'} ·{' '}
                            {reasonMeta?.label || ev.attributionReason}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {renderExportCard(
                'completed',
                '保存本轮学术研究实验数据',
                '导出包含双时钟对齐基准、开始实验/休息/题目呈现/各响应块呈现/触发键按下精确时间戳、复核盲答及走神时间段的完整 JSON 文件',
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
