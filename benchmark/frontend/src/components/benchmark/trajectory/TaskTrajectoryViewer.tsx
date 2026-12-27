import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  WrapText,
} from 'lucide-react';
import type {
  ExperimentConfigSnapshot,
  ExperimentTemplatePair,
  LogiQa2ItemTrace,
} from '../../../types/benchmarkExperiment';
import { formatDateTime } from '../../../utils/date';
import { formatLanguageLabel, formatOptionLetter } from '../benchmarkHelpers';
import {
  buildTaskTrajectoryModel,
  formatDurationMs,
  formatOllamaNs,
  formatTaskStatusMeta,
  formatThroughput,
  formatTokensCount,
  matchesTrajectorySearch,
  type TrajectoryRecord,
  type TrajectoryRecordKind,
} from '../experimentHelpers';
import TrajectoryTimeline from './TrajectoryTimeline';
import TrajectoryToolbar from './TrajectoryToolbar';

interface TaskTrajectoryViewerProps {
  item: LogiQa2ItemTrace;
  itemIndex: number;
  totalItems: number;
  templates: Record<string, ExperimentTemplatePair>;
  config: ExperimentConfigSnapshot;
  modelName?: string;
  onPrevItem?: () => void;
  onNextItem?: () => void;
}

const KIND_TAG_CLASSES: Record<TrajectoryRecordKind, string> = {
  system: 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  user: 'bg-emerald-100/90 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  assistant: 'bg-fuchsia-100/90 text-fuchsia-800 dark:bg-fuchsia-900/35 dark:text-fuchsia-300',
  thinking_block: 'bg-indigo-100/85 text-indigo-700 dark:bg-indigo-900/35 dark:text-indigo-300',
  content_block: 'bg-teal-100/85 text-teal-800 dark:bg-teal-900/35 dark:text-teal-300',
  tool: 'bg-amber-100/90 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
};

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 忽略剪贴板权限拒绝
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
    >
      {copied ? (
        <>
          <Check className="w-3 h-3 text-emerald-500" />
          <span>已复制</span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

function RecordInspector({
  record,
  item,
}: {
  record: TrajectoryRecord | null;
  item: LogiQa2ItemTrace;
}) {
  const [activeTab, setActiveTab] = useState<string>('primary');
  const [wrapLines, setWrapLines] = useState<boolean>(true);
  const [thinkingOpen, setThinkingOpen] = useState<boolean>(true);

  useEffect(() => {
    setActiveTab('primary');
    setThinkingOpen(true);
  }, [record?.id]);

  if (!record) {
    return (
      <div className="h-full min-h-[420px] flex flex-col items-center justify-center p-8 text-center text-slate-400 dark:text-slate-500">
        <p className="text-xs">
          {item.rounds.length === 0
            ? `本题状态为 ${item.status}，未产生模型推理记录`
            : '点击左侧事件账本行或顶部时间线色块检查运行详情'}
        </p>
        {item.error && (
          <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{item.error}</p>
        )}
      </div>
    );
  }

  const tabs: Array<{ id: string; label: string }> = (() => {
    switch (record.kind) {
      case 'system':
        return [
          { id: 'primary', label: '系统提示词' },
          { id: 'options', label: '选项' },
        ];
      case 'user':
        return [
          { id: 'primary', label: '预览' },
          { id: 'raw', label: '原始内容' },
        ];
      case 'assistant':
        return [
          { id: 'primary', label: '概述' },
          { id: 'timing', label: '计时' },
          { id: 'usage', label: '用量' },
          { id: 'rawOutput', label: '原始输出' },
        ];
      default:
        return [
          { id: 'primary', label: '预览' },
          { id: 'timing', label: '计时' },
          { id: 'json', label: '原始 JSON' },
        ];
    }
  })();

  return (
    <div className="flex flex-col h-full min-h-[440px] bg-white dark:bg-slate-900">
      {/* 检查器头部与标签栏 */}
      <div className="px-4 pt-3 pb-0 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-mono text-slate-400">#{record.indexLabel}</span>
            <span
              className={`px-2 py-0.5 rounded text-xs font-semibold ${KIND_TAG_CLASSES[record.kind]}`}
            >
              {record.tagLabel}
            </span>
            {record.isError && (
              <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
                失败
              </span>
            )}
          </div>
          <span className="text-xs font-mono text-slate-400 dark:text-slate-500 shrink-0">
            第 {record.round} 轮 · {record.timeMetric}
          </span>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  selected
                    ? 'border-primary-600 text-primary-600 dark:border-primary-400 dark:text-primary-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 检查器内容区 */}
      <div className="flex-1 p-4 overflow-y-auto max-h-[540px] scrollbar-thin space-y-4 text-xs">
        {/* 1. 系统记录检查器 */}
        {record.kind === 'system' && record.systemData && (
          <>
            {activeTab === 'primary' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    生效系统指令
                  </span>
                  <CopyButton text={record.systemData.systemPrompt} />
                </div>
                {record.systemData.systemPrompt ? (
                  <pre className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 text-[13px] leading-5 text-slate-800 dark:text-slate-100 whitespace-pre-wrap font-sans">
                    {record.systemData.systemPrompt}
                  </pre>
                ) : (
                  <p className="text-slate-400">本次请求没有系统提示词</p>
                )}
              </div>
            )}

            {activeTab === 'options' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    请求模型与冻结配置 JSON
                  </span>
                  <CopyButton
                    text={JSON.stringify(
                      {
                        model: record.systemData.requestModel,
                        requestOptions: record.systemData.requestOptions,
                        experimentConfig: record.systemData.config,
                      },
                      null,
                      2,
                    )}
                  />
                </div>
                <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-[12px] leading-relaxed overflow-x-auto">
                  {JSON.stringify(
                    {
                      model: record.systemData.requestModel,
                      options: record.systemData.requestOptions,
                      responsePolicy: record.systemData.config.response,
                      runtime: record.systemData.config.runtime,
                    },
                    null,
                    2,
                  )}
                </pre>
              </div>
            )}
          </>
        )}

        {/* 2. 用户记录检查器 */}
        {record.kind === 'user' && record.userData && (
          <>
            {activeTab === 'primary' && (
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    ID #{record.userData.itemId}
                  </span>
                  <span>·</span>
                  <span>
                    {record.userData.task} · {formatLanguageLabel(record.userData.language)} ·{' '}
                    {record.userData.split}
                  </span>
                  <span>·</span>
                  <span className="font-mono">{record.userData.sourceId}</span>
                </div>

                {record.userData.context && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold uppercase text-slate-400">
                      材料 / 前提
                    </span>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-[13px] leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {record.userData.context}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <span className="text-[11px] font-semibold uppercase text-slate-400">
                    题干问题
                  </span>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white leading-relaxed whitespace-pre-wrap">
                    {record.userData.question}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase text-slate-400">
                    候选项（{record.userData.options.length}）
                  </span>
                  {record.userData.options.map((opt, idx) => (
                    <div
                      key={`${idx}-${opt}`}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-[13px] text-slate-700 dark:text-slate-200"
                    >
                      <span className="w-5 h-5 rounded bg-slate-200/80 dark:bg-slate-700 text-[11px] font-semibold flex items-center justify-center shrink-0">
                        {formatOptionLetter(idx)}
                      </span>
                      <span className="whitespace-pre-wrap leading-relaxed">{opt}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'raw' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    实际发送 User 消息原文
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWrapLines((w) => !w)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                        wrapLines
                          ? 'bg-primary-50 dark:bg-primary-900/30 border-primary-200 dark:border-primary-800 text-primary-700 dark:text-primary-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <WrapText className="w-3 h-3" />
                      <span>自动换行</span>
                    </button>
                    <CopyButton text={record.userData.rawPrompt} />
                  </div>
                </div>
                <pre
                  className={`p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-[12px] leading-5 overflow-x-auto ${
                    wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                  }`}
                >
                  {record.userData.rawPrompt || '（无原始消息记录）'}
                </pre>
              </div>
            )}
          </>
        )}

        {/* 3. 助手推理记录检查器 */}
        {record.kind === 'assistant' && record.assistantData && (
          <>
            {activeTab === 'primary' && (
              <div className="space-y-4">
                {record.assistantData.taskError && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">执行失败</p>
                      <p className="leading-relaxed whitespace-pre-wrap">
                        {record.assistantData.taskError}
                      </p>
                    </div>
                  </div>
                )}

                {(record.assistantData.truncatedByLength ||
                  record.assistantData.emptyContentWarning) && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      {record.assistantData.truncatedByLength
                        ? 'doneReason 为 length（达到 num_predict 上限截断），回答可能不完整。'
                        : '模型未输出非空正文（content 为空）。'}
                    </span>
                  </div>
                )}

                {/* 紧凑 13px/20px 思考折叠区（参照 deepseek-harness 检查器排版） */}
                {record.assistantData.roundTrace.response.thinking && (() => {
                  const cleanThinking = record.assistantData.roundTrace.response.thinking
                    .replace(/^<think>\s*/i, '')
                    .replace(/\s*<\/think>$/i, '')
                    .trim();
                  if (!cleanThinking) return null;
                  return (
                    <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-800/50 bg-indigo-50/40 dark:bg-indigo-950/20 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setThinkingOpen((o) => !o)}
                        className="w-full px-3.5 py-2 flex items-center justify-between text-left text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/40 dark:hover:bg-indigo-900/30 transition-colors cursor-pointer"
                      >
                        <span>思考（{cleanThinking.length} 字）</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            thinkingOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {thinkingOpen && (
                        <div className="px-3.5 pb-3 pt-1 border-t border-indigo-100 dark:border-indigo-900/50 text-[13px] leading-[20px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                          {cleanThinking}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 助手正文 Markdown 渲染 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      助手输出正文
                    </span>
                    {record.assistantData.roundTrace.response.content && (
                      <CopyButton text={record.assistantData.roundTrace.response.content} />
                    )}
                  </div>
                  {record.assistantData.roundTrace.response.content ? (
                    <div className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 prose prose-sm dark:prose-invert max-w-none">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {record.assistantData.roundTrace.response.content}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">无正文输出</p>
                  )}
                </div>

                {/* 工具调用列表 */}
                {record.assistantData.roundTrace.response.toolCalls.length > 0 && (
                  <div className="space-y-2">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      工具调用（{record.assistantData.roundTrace.response.toolCalls.length}）
                    </span>
                    {record.assistantData.roundTrace.response.toolCalls.map((tc, i) => (
                      <pre
                        key={i}
                        className="p-3 rounded-xl bg-slate-950 text-amber-200 font-mono text-[12px] overflow-x-auto"
                      >
                        {JSON.stringify(tc, null, 2)}
                      </pre>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'timing' && (
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { label: '任务开始时间', value: formatDateTime(item.startedAt) },
                  { label: '任务结束时间', value: formatDateTime(item.finishedAt) },
                  {
                    label: '首 Token 延迟 (TTFT)',
                    value: formatDurationMs(
                      record.assistantData.roundTrace.timing?.firstChunkMs ??
                        record.assistantData.roundTrace.usage?.firstChunkMs,
                    ),
                  },
                  {
                    label: '首块就绪耗时',
                    value: formatDurationMs(record.assistantData.roundTrace.timing?.firstBlockMs),
                  },
                  {
                    label: '单轮总耗时',
                    value: formatDurationMs(
                      record.assistantData.roundTrace.timing?.elapsedMs ??
                        record.assistantData.roundTrace.usage?.elapsedMs,
                    ),
                  },
                  {
                    label: '生成吞吐量',
                    value: formatThroughput(
                      record.assistantData.roundTrace.timing?.tokensPerSecond,
                    ),
                  },
                  {
                    label: '分段展示块数',
                    value: `${
                      record.assistantData.roundTrace.timing?.blockCount ??
                      record.assistantData.roundTrace.blocks.length
                    } 块`,
                  },
                  {
                    label: '模拟播放额外等待',
                    value:
                      record.assistantData.roundTrace.timing != null
                        ? `${record.assistantData.roundTrace.timing.waitCount} 次（${formatDurationMs(record.assistantData.roundTrace.timing.waitMs)}）`
                        : '—',
                  },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60"
                  >
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                      {metric.label}
                    </span>
                    <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5 block">
                      {metric.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {activeTab === 'usage' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    {
                      label: '输入 Token (promptEvalCount)',
                      value: formatTokensCount(
                        record.assistantData.roundTrace.usage?.promptEvalCount,
                      ),
                    },
                    {
                      label: '输出 Token (evalCount)',
                      value: formatTokensCount(record.assistantData.roundTrace.usage?.evalCount),
                    },
                    {
                      label: '结束原因 (doneReason)',
                      value: record.assistantData.roundTrace.usage?.doneReason || '—',
                    },
                    {
                      label: '模型加载耗时 (loadDuration)',
                      value: formatOllamaNs(record.assistantData.roundTrace.usage?.loadDuration),
                    },
                    {
                      label: '提示词评估耗时 (promptEvalDuration)',
                      value: formatOllamaNs(
                        record.assistantData.roundTrace.usage?.promptEvalDuration,
                      ),
                    },
                    {
                      label: '生成解码耗时 (evalDuration)',
                      value: formatOllamaNs(record.assistantData.roundTrace.usage?.evalDuration),
                    },
                  ].map((u) => (
                    <div
                      key={u.label}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60"
                    >
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                        {u.label}
                      </span>
                      <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5 block">
                        {u.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'rawOutput' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono">
                      response.ndjson · {record.assistantData.decodedRaw.lineCount} 行 ·{' '}
                      {record.assistantData.decodedRaw.byteLength} B
                    </span>
                    {record.assistantData.decodedRaw.isBase64Fallback && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                        Base64 字节恢复
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWrapLines((w) => !w)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                        wrapLines
                          ? 'bg-primary-50 dark:bg-primary-900/30 border-primary-200 dark:border-primary-800 text-primary-700 dark:text-primary-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <WrapText className="w-3 h-3" />
                      <span>自动换行</span>
                    </button>
                    <CopyButton text={record.assistantData.decodedRaw.text} label="复制流" />
                  </div>
                </div>

                {record.assistantData.decodedRaw.text ? (
                  <div className="rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] leading-5 p-3 overflow-x-auto max-h-96 overflow-y-auto scrollbar-thin">
                    {record.assistantData.decodedRaw.text
                      .split('\n')
                      .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ''))
                      .map((line, idx) => (
                        <div key={idx} className="flex gap-3">
                          <span className="text-slate-600 select-none w-7 text-right shrink-0">
                            {idx + 1}
                          </span>
                          <span
                            className={
                              wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                            }
                          >
                            {line}
                          </span>
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className="text-slate-400">未落盘原始响应流</p>
                )}
              </div>
            )}
          </>
        )}

        {/* 4. 分段展示块 / 工具调用子记录检查器 */}
        {record.blockData && (
          <>
            {activeTab === 'primary' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    块 #{record.blockData.block.blockIndex} · {record.tagLabel}
                  </span>
                  <CopyButton text={record.blockData.block.text} />
                </div>

                {record.blockData.block.channel === 'tool_calls' &&
                record.blockData.block.toolCall ? (
                  <pre className="p-3.5 rounded-xl bg-slate-950 text-amber-200 font-mono text-[12px] leading-relaxed overflow-x-auto">
                    {JSON.stringify(record.blockData.block.toolCall, null, 2)}
                  </pre>
                ) : (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 text-[13px] leading-6 text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                    {record.blockData.block.text}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'timing' && (
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { label: '块序号 (blockIndex)', value: `#${record.blockData.block.blockIndex}` },
                  { label: '输出通道 (channel)', value: record.blockData.block.channel },
                  {
                    label: '服务端就绪时刻 (readyMs)',
                    value: formatDurationMs(record.blockData.block.readyMs),
                  },
                  {
                    label: '相邻块间隔 (intervalMs)',
                    value:
                      record.blockData.block.intervalMs != null
                        ? formatDurationMs(record.blockData.block.intervalMs)
                        : '首块 (null)',
                  },
                  { label: '字符长度 (charCount)', value: `${record.blockData.block.charCount} 字` },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60"
                  >
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                      {m.label}
                    </span>
                    <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5 block">
                      {m.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {activeTab === 'json' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                    SSE 块事件原始 JSON
                  </span>
                  <CopyButton text={JSON.stringify(record.blockData.block, null, 2)} />
                </div>
                <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-[12px] leading-relaxed overflow-x-auto">
                  {JSON.stringify(record.blockData.block, null, 2)}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function TaskTrajectoryViewer({
  item,
  itemIndex,
  totalItems,
  templates,
  config,
  modelName,
  onPrevItem,
  onNextItem,
}: TaskTrajectoryViewerProps) {
  const [actualDuration, setActualDuration] = useState(true);
  const [collapsedTurns, setCollapsedTurns] = useState<Set<number>>(new Set());
  const [collapsedAssistants, setCollapsedAssistants] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const trajectory = useMemo(
    () => buildTaskTrajectoryModel(item, templates, config, modelName),
    [item, templates, config, modelName],
  );

  // 切换题目时默认选中助手推理主记录（若无则选第一条记录）
  useEffect(() => {
    setCollapsedTurns(new Set());
    setCollapsedAssistants(new Set());
    const defaultAssistant = trajectory.allRecords.find((r) => r.kind === 'assistant');
    setSelectedRecordId(defaultAssistant?.id ?? trajectory.allRecords[0]?.id ?? null);
  }, [item.itemId, trajectory]);

  const matchedRecordIds = useMemo(() => {
    if (!searchQuery.trim()) {
      return null;
    }
    const set = new Set<string>();
    for (const rec of trajectory.allRecords) {
      if (matchesTrajectorySearch(rec, searchQuery)) {
        set.add(rec.id);
      }
    }
    return set;
  }, [trajectory.allRecords, searchQuery]);

  const assistantIds = useMemo(
    () => trajectory.allRecords.filter((r) => r.kind === 'assistant').map((r) => r.id),
    [trajectory.allRecords],
  );

  const allTurnsCollapsed =
    trajectory.turns.length > 0 && collapsedTurns.size === trajectory.turns.length;
  const allBlocksCollapsed =
    assistantIds.length > 0 && assistantIds.every((id) => collapsedAssistants.has(id));

  const toggleAllTurns = () => {
    if (allTurnsCollapsed) {
      setCollapsedTurns(new Set());
    } else {
      setCollapsedTurns(new Set(trajectory.turns.map((t) => t.round)));
    }
  };

  const toggleAllBlocks = () => {
    if (allBlocksCollapsed) {
      setCollapsedAssistants(new Set());
    } else {
      setCollapsedAssistants(new Set(assistantIds));
    }
  };

  const handleSelectRecordFromTimeline = (recordId: string) => {
    const target = trajectory.allRecords.find((r) => r.id === recordId);
    if (target) {
      setCollapsedTurns((prev) => {
        if (!prev.has(target.round)) return prev;
        const next = new Set(prev);
        next.delete(target.round);
        return next;
      });
      if (target.parentAssistantId) {
        setCollapsedAssistants((prev) => {
          if (!prev.has(target.parentAssistantId!)) return prev;
          const next = new Set(prev);
          next.delete(target.parentAssistantId!);
          return next;
        });
      }
    }
    setSelectedRecordId(recordId);
  };

  const selectedRecord =
    trajectory.allRecords.find((r) => r.id === selectedRecordId) ?? null;
  const taskStatusMeta = formatTaskStatusMeta(item.status);

  return (
    <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      {/* 顶部当前任务信息与上下题快速导航 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="px-2.5 py-0.5 rounded-md text-xs font-bold bg-primary-600 text-white font-mono">
            任务 #{itemIndex + 1} / {totalItems}
          </span>
          <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100">
            ID: {item.itemId}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {item.task} · {formatLanguageLabel(item.language)} · {item.split}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-medium ${
              taskStatusMeta.tone === 'emerald'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/35 dark:text-emerald-300'
                : taskStatusMeta.tone === 'rose'
                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/35 dark:text-rose-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-900/35 dark:text-amber-300'
            }`}
          >
            {taskStatusMeta.label}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!onPrevItem}
            onClick={onPrevItem}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>上一题</span>
          </button>
          <button
            type="button"
            disabled={!onNextItem}
            onClick={onNextItem}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <span>下一题</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 1. 顶部固定三泳道交互式时间概览 (TrajectoryTimeline) */}
      <TrajectoryTimeline
        spans={trajectory.spans}
        totalDurationMs={trajectory.totalDurationMs}
        actualDuration={actualDuration}
        selectedRecordId={selectedRecordId}
        matchedRecordIds={matchedRecordIds}
        onSelectRecord={handleSelectRecordFromTimeline}
      />

      {/* 2. 粘性轨迹工具栏 (TrajectoryToolbar) */}
      <TrajectoryToolbar
        actualDuration={actualDuration}
        onActualDurationChange={setActualDuration}
        allTurnsCollapsed={allTurnsCollapsed}
        onToggleAllTurns={toggleAllTurns}
        allBlocksCollapsed={allBlocksCollapsed}
        onToggleAllBlocks={toggleAllBlocks}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        matchCount={matchedRecordIds ? matchedRecordIds.size : null}
      />

      {/* 3. 左右分栏：左侧轮次事件账本 (Event Ledger) + 右侧记录检查器 (Record Inspector) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800">
        {/* 左侧账本 */}
        <div className="lg:col-span-7 max-h-[580px] overflow-y-auto scrollbar-thin bg-slate-50/40 dark:bg-slate-950/30">
          {trajectory.turns.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400 dark:text-slate-500 space-y-1.5">
              <p>该任务未进入模型推理轮次（状态：{taskStatusMeta.label}）</p>
              {item.error && (
                <p className="text-rose-600 dark:text-rose-400 font-mono">{item.error}</p>
              )}
            </div>
          ) : (
            trajectory.turns.map((turn) => {
              const turnCollapsed = collapsedTurns.has(turn.round);

              return (
                <div key={turn.round} className="border-b border-slate-200/60 dark:border-slate-800/70 last:border-b-0">
                  {/* 粘性轮次头：第 N 轮 + 输入 / 输出 / 思考 / 时间 四列对齐标题 */}
                  <div className="sticky top-0 z-[5] flex items-center justify-between px-3.5 py-2 bg-slate-100/95 dark:bg-slate-900/95 border-b border-slate-200/70 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedTurns((prev) => {
                          const next = new Set(prev);
                          if (next.has(turn.round)) next.delete(turn.round);
                          else next.add(turn.round);
                          return next;
                        })
                      }
                      className="inline-flex items-center gap-1.5 hover:text-primary-600 dark:hover:text-primary-400 cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          turnCollapsed ? '-rotate-90' : ''
                        }`}
                      />
                      <span>第 {turn.round} 轮</span>
                    </button>

                    <div
                      aria-hidden="true"
                      className="hidden sm:grid grid-cols-4 gap-2 w-[256px] text-left text-[11px] font-normal text-slate-400 dark:text-slate-500"
                    >
                      <span>输入</span>
                      <span>输出</span>
                      <span>思考</span>
                      <span>时间</span>
                    </div>
                  </div>

                  {!turnCollapsed && (
                    <div className="p-2.5 space-y-1.5">
                      {/* 请求分隔头 */}
                      <div className="px-2.5 py-1 text-[11px] font-mono text-slate-400 dark:text-slate-500 flex items-center justify-between">
                        <span>{turn.requestLabel}</span>
                        {turn.isError && (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">
                            异常终止
                          </span>
                        )}
                      </div>

                      {turn.records.map((rec) => {
                        const isHiddenChild =
                          rec.isChildBlock &&
                          rec.parentAssistantId != null &&
                          collapsedAssistants.has(rec.parentAssistantId) &&
                          !(matchedRecordIds && matchedRecordIds.has(rec.id));

                        if (isHiddenChild) {
                          return null;
                        }

                        if (matchedRecordIds && !matchedRecordIds.has(rec.id)) {
                          // 搜索激活时，若父助手自身未命中但子块命中，仍保留父助手行弱化显示
                          const hasMatchingChild =
                            rec.kind === 'assistant' &&
                            turn.records.some(
                              (child) =>
                                child.parentAssistantId === rec.id &&
                                matchedRecordIds.has(child.id),
                            );
                          if (!hasMatchingChild) {
                            return null;
                          }
                        }

                        const selected = selectedRecordId === rec.id;
                        const childCount =
                          rec.kind === 'assistant'
                            ? turn.records.filter((c) => c.parentAssistantId === rec.id).length
                            : 0;
                        const assistantCollapsed =
                          rec.kind === 'assistant' && collapsedAssistants.has(rec.id);

                        return (
                          <div key={rec.id} className="space-y-1">
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedRecordId(rec.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedRecordId(rec.id);
                                }
                              }}
                              className={`flex items-center h-[38px] rounded-lg border transition-all cursor-pointer select-none ${
                                rec.isChildBlock ? 'pl-7 pr-2.5' : 'pl-3 pr-2.5'
                              } ${
                                selected
                                  ? 'border-transparent ring-2 ring-inset ring-primary-500 bg-primary-50/50 dark:bg-primary-950/30'
                                  : 'border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              {/* 序号 */}
                              <span className="w-8 shrink-0 text-[12px] font-mono text-slate-400 dark:text-slate-500">
                                #{rec.indexLabel}
                              </span>

                              {/* 角色/类型标签 */}
                              <span className="w-[74px] shrink-0 flex items-center gap-1">
                                <span
                                  className={`inline-flex items-center h-[21px] px-1.5 rounded text-[11px] font-semibold ${KIND_TAG_CLASSES[rec.kind]}`}
                                >
                                  {rec.tagLabel}
                                </span>
                              </span>

                              {/* 助手子块折叠按钮 */}
                              {rec.kind === 'assistant' && childCount > 0 && (
                                <button
                                  type="button"
                                  title={assistantCollapsed ? '展开分段块' : '收起分段块'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCollapsedAssistants((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(rec.id)) next.delete(rec.id);
                                      else next.add(rec.id);
                                      return next;
                                    });
                                  }}
                                  className="mr-1.5 p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                >
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 transition-transform ${
                                      assistantCollapsed ? '-rotate-90' : ''
                                    }`}
                                  />
                                </button>
                              )}

                              {/* 单行摘要文本 */}
                              <span
                                className={`flex-1 min-w-0 truncate text-[13px] pr-3 ${
                                  rec.isError
                                    ? 'text-rose-600 dark:text-rose-400 font-medium'
                                    : 'text-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {rec.summary}
                              </span>

                              {/* 右对齐四列指标（与轮次头同几何宽度 256px） */}
                              <span className="hidden sm:grid grid-cols-4 gap-2 w-[256px] shrink-0 text-left text-[12px] font-mono text-slate-400 dark:text-slate-500">
                                <span className="truncate">{rec.inputMetric}</span>
                                <span className="truncate">{rec.outputMetric}</span>
                                <span className="truncate">{rec.thinkMetric}</span>
                                <span className="truncate">{rec.timeMetric}</span>
                              </span>
                              <span className="sm:hidden text-[11px] font-mono text-slate-400 shrink-0">
                                {rec.timeMetric}
                              </span>
                            </div>

                            {/* 已收起分段块的摘要条（遵循 deepseek-harness 交互） */}
                            {assistantCollapsed && childCount > 0 && !matchedRecordIds && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCollapsedAssistants((prev) => {
                                    const next = new Set(prev);
                                    next.delete(rec.id);
                                    return next;
                                  })
                                }
                                className="w-full text-left pl-9 pr-3 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 bg-slate-100/70 dark:bg-slate-800/50 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                ⊞ 已收起 {childCount} 个分段展示块，点击展开查看逐块就绪耗时
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* 右侧检查器 */}
        <div className="lg:col-span-5">
          <RecordInspector record={selectedRecord} item={item} />
        </div>
      </div>
    </div>
  );
}
