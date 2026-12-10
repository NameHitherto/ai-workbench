import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  Loader2,
  Tag,
} from 'lucide-react';
import type { BenchmarkItemDetail } from '../../types/benchmark';
import { formatDateTime } from '../../utils/date';
import {
  formatLanguageLabel,
  formatLatencyMs,
  formatOptionLetter,
  getTrialOutcomeBadge,
  isGoldOption,
  type StatusTone,
} from './benchmarkHelpers';

interface QuestionDetailCardProps {
  detail: BenchmarkItemDetail | null;
  loading: boolean;
  error: string;
}

const BADGE_CLASSES: Record<StatusTone, string> = {
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
};

export default function QuestionDetailCard({
  detail,
  loading,
  error,
}: QuestionDetailCardProps) {
  const [showGoldAnswer, setShowGoldAnswer] = useState(false);

  // 切换题目时默认重新隐藏标准答案，避免误看
  useEffect(() => {
    setShowGoldAnswer(false);
  }, [detail?.id]);

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-12 flex items-center justify-center shadow-sm min-h-[540px]">
        <Loader2 className="w-7 h-7 text-primary-500 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-12 flex flex-col items-center justify-center text-rose-600 dark:text-rose-400 shadow-sm min-h-[540px] gap-2">
        <AlertCircle className="w-6 h-6" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-12 flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 shadow-sm min-h-[540px]">
        <BookOpen className="w-9 h-9 mb-3 opacity-60" />
        <p className="text-sm">从左侧题库中选择一道题目查看详情</p>
      </div>
    );
  }

  const isNli = detail.task.trim().toUpperCase() === 'NLI';

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm p-6 space-y-6">
      {/* 题目头信息 */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-primary-600 dark:text-primary-400 font-mono">
              #{detail.seqNo}
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
              source_id: {detail.sourceId}
            </span>
            <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {detail.task} · {formatLanguageLabel(detail.language)} · {detail.split}
            </span>
          </div>

          {detail.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              {detail.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md text-xs bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowGoldAnswer((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          {showGoldAnswer ? (
            <>
              <EyeOff className="w-3.5 h-3.5" />
              <span>隐藏标准答案</span>
            </>
          ) : (
            <>
              <Eye className="w-3.5 h-3.5" />
              <span>显示标准答案</span>
            </>
          )}
        </button>
      </div>

      {/* 背景材料 / 前提 */}
      {detail.context && detail.context.trim() !== '' && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {isNli ? '前提（Premises）' : '材料（Context）'}
          </h4>
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
            {detail.context}
          </div>
        </div>
      )}

      {/* 题干 */}
      <div className="space-y-1.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {isNli ? '结论（Conclusion）' : '问题（Question）'}
        </h4>
        <p className="text-base font-medium text-slate-900 dark:text-white leading-relaxed whitespace-pre-wrap">
          {detail.question}
        </p>
      </div>

      {/* 选项列表 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            选项（{detail.options.length}）
          </h4>
          {showGoldAnswer && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              标准答案：{detail.goldAnswer}
            </span>
          )}
        </div>

        <div className="space-y-2">
          {detail.options.map((option, index) => {
            const isGold =
              showGoldAnswer && isGoldOption(index, option, detail.goldAnswer, detail.task);

            return (
              <div
                key={`${index}-${option}`}
                className={`flex items-start gap-3 p-3.5 rounded-xl border text-sm transition-colors ${
                  isGold
                    ? 'bg-emerald-50/80 dark:bg-emerald-900/20 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${
                    isGold
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {formatOptionLetter(index)}
                </span>
                <span className="leading-relaxed whitespace-pre-wrap flex-1">{option}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 历史作答列表 */}
      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" />
            历史作答记录（{detail.trials.length}）
          </h4>
        </div>

        {detail.trials.length === 0 ? (
          <div className="px-4 py-5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
            该题暂无模型评测记录。后续接入单题评测与批量评测后，每次作答与完整上下文轨迹会显示在此处。
          </div>
        ) : (
          <div className="space-y-2">
            {detail.trials.map((trial) => {
              const badge = getTrialOutcomeBadge(trial);
              return (
                <div
                  key={trial.trialId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${BADGE_CLASSES[badge.tone]}`}
                    >
                      {badge.label}
                    </span>
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      {trial.model}
                    </span>
                    <span className="text-slate-400">({trial.providerId})</span>
                    {trial.predictedAnswer && (
                      <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-700 dark:text-slate-200">
                        预测: {trial.predictedAnswer}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-slate-400 dark:text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatLatencyMs(trial.latencyMs)}
                    </span>
                    <span>{formatDateTime(trial.completedAt ?? trial.createdAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
