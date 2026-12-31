import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  DisagreementReviewEvaluation,
  ExperimentBlockEvent,
  ExperimentManifest,
  ExperimentReviewResult,
  PreparedExperiment,
} from '../../types/benchmarkExperiment.ts';
import {
  ATTRIBUTION_REASON_OPTIONS,
  buildMindWanderingIntervals,
  buildResearchExportFilename,
  buildResearchExportPayload,
  buildReviewRequestItems,
  checkBlindRetestCorrect,
  DEFAULT_TRIGGER_BINDING,
  ExperimentSessionRecorder,
  getInitialDisagreementAttribution,
  isForbiddenTriggerKeyCode,
  matchesGamepadButton,
  matchesKeyboardTrigger,
  resolveChoiceAnswerLabel,
} from './experimentSessionRecorder.ts';

function createSamplePreparedExperiment(): PreparedExperiment {
  return {
    runId: '20261220-215400-01234567',
    benchmark: 'logiqa2',
    participantId: 'sub-07',
    status: 'READY',
    health: {
      database: 'UP',
      dataset: 'READY',
      ollama: 'UP',
      model: 'AVAILABLE',
      preload: 'READY',
    },
    model: {
      name: 'qwen3.5:9b',
      digest: 'digest-123',
      preloadMs: 120,
    },
    playback: {
      questionSeconds: 5,
      blockSeconds: 3,
      intervalSeconds: 2,
      tokensPerSecond: 20,
      postStreamWaitSeconds: 1.5,
    },
    items: [
      {
        itemId: 101,
        task: 'MRC',
        language: 'zh',
        context: '甲和乙中只有乙到场。',
        question: '谁到场了？',
        options: ['甲', '乙'],
        status: 'PENDING',
        datasetId: 1,
        split: 'dev',
        sourceId: 'q-101',
        itemHash: 'ih-101',
        datasetHash: 'dh-1',
      },
      {
        itemId: 102,
        task: 'NLI',
        language: 'en',
        context: 'All engineers write tests.',
        question: 'Alice writes tests if she is an engineer.',
        options: ['entailed', 'not entailed'],
        status: 'PENDING',
        datasetId: 2,
        split: 'test',
        sourceId: 'q-102',
        itemHash: 'ih-102',
        datasetHash: 'dh-2',
      },
    ],
  };
}

test('触发键匹配：支持物理键码匹配、忽略长按 repeat、拦截 Escape 系统键及手柄按钮匹配', () => {
  assert.equal(isForbiddenTriggerKeyCode('Escape', 'Escape'), true);
  assert.equal(isForbiddenTriggerKeyCode('Space', ' '), false);

  // 中文输入法激活时 key 可能为 Process，但物理键码 code 仍为 Space
  assert.equal(
    matchesKeyboardTrigger({ code: 'Space', key: 'Process', repeat: false }, DEFAULT_TRIGGER_BINDING),
    true,
  );
  assert.equal(
    matchesKeyboardTrigger({ code: 'Space', key: ' ', repeat: true }, DEFAULT_TRIGGER_BINDING),
    false,
  );
  assert.equal(
    matchesKeyboardTrigger({ code: 'KeyJ', key: 'j', repeat: false }, DEFAULT_TRIGGER_BINDING),
    false,
  );

  assert.equal(matchesGamepadButton(0, DEFAULT_TRIGGER_BINDING), true);
  assert.equal(matchesGamepadButton(1, DEFAULT_TRIGGER_BINDING), false);
  assert.equal(
    matchesGamepadButton(5, {
      ...DEFAULT_TRIGGER_BINDING,
      gamepad: { enabled: true, buttonIndex: -1, label: '任意手柄按键' },
    }),
    true,
  );
});

test('MRC 与 NLI 盲答正误判定与默认走神归因规则', () => {
  assert.equal(resolveChoiceAnswerLabel(1, ['甲', '乙'], 'MRC'), 'B');
  assert.equal(resolveChoiceAnswerLabel(1, ['entailed', 'not entailed'], 'NLI'), 'not entailed');

  assert.equal(checkBlindRetestCorrect(1, ['甲', '乙'], 'B', 'MRC'), true);
  assert.equal(checkBlindRetestCorrect(0, ['甲', '乙'], 'B', 'MRC'), false);
  assert.equal(
    checkBlindRetestCorrect(0, ['entailed', 'not entailed'], 'entailed', 'NLI'),
    true,
  );

  // 模型答错、被试实验时未按触发键(participantCorrect=true)，盲答答对 -> 自动判定走神候选
  const autoMw = getInitialDisagreementAttribution(
    {
      itemId: 101,
      context: '材料',
      question: '问题',
      options: ['甲', '乙'],
      goldAnswer: 'B',
      modelAnswer: 'A',
      modelCorrect: false,
      participantCorrect: true,
    },
    true,
  );
  assert.equal(autoMw.disagreementType, 'missed_error');
  assert.equal(autoMw.autoMindWanderingCandidate, true);
  assert.equal(autoMw.confirmedMindWandering, true);
  assert.equal(autoMw.attributionReason, 'mind_wandering');

  assert.deepEqual(
    ATTRIBUTION_REASON_OPTIONS.map((item) => item.value),
    ['mind_wandering', 'question_difficulty'],
  );

  // 模型答对、被试按下触发键(participantCorrect=false)，盲答答对 -> 默认归因题目理解偏差
  const flagged = getInitialDisagreementAttribution(
    {
      itemId: 102,
      context: 'Premise',
      question: 'Conclusion',
      options: ['entailed', 'not entailed'],
      goldAnswer: 'entailed',
      modelAnswer: 'entailed',
      modelCorrect: true,
      participantCorrect: false,
    },
    true,
  );
  assert.equal(flagged.disagreementType, 'flagged_correct');
  assert.equal(flagged.autoMindWanderingCandidate, false);
  assert.equal(flagged.confirmedMindWandering, false);
  assert.equal(flagged.attributionReason, 'question_difficulty');
});

test('时钟对齐记录器：精确记录实验全节点、静默休息按键隔离、题内锁定不认可及研究 JSON 走神时间段导出', () => {
  let monoNow = 1000;
  const originEpoch = 1_766_230_000_000;
  const recorder = new ExperimentSessionRecorder({
    experiment: createSamplePreparedExperiment(),
    paradigm: 'sse_stream',
    showBlockWaitProgress: false,
    triggerBinding: DEFAULT_TRIGGER_BINDING,
    initialParticipantId: 'sub-07',
    clock: {
      nowMono: () => monoNow,
      nowEpoch: () => originEpoch + monoNow,
      timeOrigin: originEpoch,
      timeZone: 'Asia/Shanghai',
      utcOffsetMinutes: 480,
    },
  });

  recorder.startExperiment();

  // 第 1 题：静默休息 2000ms (期间按下一次延迟按键，不应将第 1 题标为不认可)
  recorder.beginRest(0);
  monoNow = 1016;
  recorder.markRestPainted(0, 1016);
  monoNow = 1500;
  const restPress = recorder.recordTriggerPress({
    source: 'keyboard',
    code: 'Space',
    keyOrButton: ' ',
    label: 'Space（空格键）',
  });
  assert.equal(restPress.mappedItemId, null);
  assert.equal(restPress.contextItemId, 101);

  monoNow = 3016;
  recorder.endRest(0);
  recorder.markItemExecutionRequested(101);
  recorder.beginQuestionCenter(101);
  monoNow = 3032;
  recorder.markQuestionPainted(101, 3032);

  const block101_1: ExperimentBlockEvent = {
    type: 'block',
    itemId: 101,
    round: 1,
    blockIndex: 1,
    channel: 'thinking',
    text: '先看谁在场',
    charCount: 5,
    readyMs: 400,
    intervalMs: null,
  };
  const block101_2: ExperimentBlockEvent = {
    type: 'block',
    itemId: 101,
    round: 1,
    blockIndex: 2,
    channel: 'content',
    text: '因此答案选 A。',
    charCount: 8,
    readyMs: 700,
    intervalMs: 300,
  };

  monoNow = 3400;
  recorder.recordSseEvent({ type: 'task_started', itemId: 101 });
  recorder.recordSseEvent({ type: 'round_started', itemId: 101, round: 1 });
  recorder.recordSseEvent(block101_1);
  monoNow = 3700;
  recorder.recordSseEvent(block101_2);
  recorder.recordSseEvent({
    type: 'round_completed',
    itemId: 101,
    round: 1,
    thinking: '先看谁在场',
    content: '因此答案选 A。',
    toolCalls: [],
    usage: { doneReason: 'stop', firstChunkMs: 120, elapsedMs: 680 },
    timing: {
      elapsedMs: 700,
      firstChunkMs: 120,
      firstBlockMs: 400,
      blockCount: 2,
      waitCount: 0,
      waitMs: 0,
      tokensPerSecond: 25,
    },
  });
  recorder.recordSseEvent({ type: 'task_completed', itemId: 101, status: 'SUCCEEDED' });

  monoNow = 8032;
  recorder.endQuestionCenter(101);

  // 播放第 101 题两个响应块（被试全程未按触发键 -> participantCorrect 保持 true）
  recorder.beginBlockDisplay(block101_1, 'block_streaming');
  monoNow = 8048;
  recorder.markBlockPainted(block101_1, 8048);
  monoNow = 8300;
  recorder.markBlockStreamCompleted(block101_1);
  monoNow = 9800;
  recorder.endBlockDisplay(block101_1);

  recorder.beginBlockDisplay(block101_2, 'block_streaming');
  monoNow = 9816;
  recorder.markBlockPainted(block101_2, 9816);
  monoNow = 10200;
  recorder.markBlockStreamCompleted(block101_2);
  monoNow = 11700;
  recorder.endBlockDisplay(block101_2);

  // 第 2 题：被试在响应块播放期间连续按两次手柄触发键 -> 锁定 participantCorrect = false
  recorder.beginRest(1);
  monoNow = 13700;
  recorder.endRest(1);
  recorder.markItemExecutionRequested(102);
  recorder.beginQuestionCenter(102);
  monoNow = 13716;
  recorder.markQuestionPainted(102, 13716);
  recorder.recordSseEvent({ type: 'task_started', itemId: 102 });

  const block102_1: ExperimentBlockEvent = {
    type: 'block',
    itemId: 102,
    round: 1,
    blockIndex: 1,
    channel: 'content',
    text: 'Conclusion is entailed.',
    charCount: 23,
    readyMs: 300,
    intervalMs: null,
  };
  monoNow = 14000;
  recorder.recordSseEvent(block102_1);
  recorder.recordSseEvent({ type: 'task_completed', itemId: 102, status: 'SUCCEEDED' });

  monoNow = 18716;
  recorder.endQuestionCenter(102);
  recorder.beginBlockDisplay(block102_1, 'block_streaming');
  monoNow = 18732;
  recorder.markBlockPainted(block102_1, 18732);

  monoNow = 19232;
  const press1 = recorder.recordTriggerPress({
    source: 'gamepad',
    code: 'GamepadButton0',
    keyOrButton: 'B0',
    label: '手柄按键 B0（A / Cross）',
    gamepadIndex: 0,
    gamepadId: 'Xbox Controller',
  });
  monoNow = 19600;
  const press2 = recorder.recordTriggerPress({
    source: 'gamepad',
    code: 'GamepadButton0',
    keyOrButton: 'B0',
    label: '手柄按键 B0（A / Cross）',
    gamepadIndex: 0,
    gamepadId: 'Xbox Controller',
  });

  assert.equal(press1.mappedItemId, 102);
  assert.equal(press1.firstDisapprovalForItem, true);
  assert.equal(press1.offsetFromQuestionOnsetMs, 5516);
  assert.equal(press1.offsetFromBlockOnsetMs, 500);
  assert.equal(press2.firstDisapprovalForItem, false);

  monoNow = 20500;
  recorder.endBlockDisplay(block102_1);
  recorder.markFinishRequested();
  monoNow = 20600;

  const manifest: ExperimentManifest = {
    benchmark: 'logiqa2',
    participantId: 'sub-07',
    runId: '20261220-215400-01234567',
    participantStartedAt: new Date(originEpoch + 1100).toISOString(),
    status: 'COMPLETED',
    startedAt: new Date(originEpoch + 1000).toISOString(),
    finishedAt: new Date(originEpoch + 20600).toISOString(),
    elapsedMs: 19600,
    summary: {
      total: 2,
      pending: 0,
      running: 0,
      succeeded: 2,
      failed: 0,
      skipped: 0,
    },
  };

  const session = recorder.finalize(manifest);
  assert.equal(session.clockAlignment.totalDurationMs, 19600);
  assert.equal(session.triggerEvents.length, 3);

  const ratings = buildReviewRequestItems(session);
  assert.deepEqual(ratings, [
    { itemId: 101, participantCorrect: true },
    { itemId: 102, participantCorrect: false },
  ]);

  // 构造复核评价：第 101 题确认为走神，并细化勾选了第 2 个响应块；同时验证未勾选子阶段时的整题回退
  const evalSubStage: DisagreementReviewEvaluation = {
    itemId: 101,
    disagreementType: 'missed_error',
    goldAnswer: 'B',
    modelAnswer: 'A',
    modelCorrect: false,
    participantCorrect: true,
    selectedOptionIndex: 1,
    selectedAnswerLabel: 'B',
    selectedOptionText: '乙',
    retestCorrect: true,
    retestStartedIsoUtc: '2026-12-20T10:01:00.000Z',
    retestSubmittedIsoUtc: '2026-12-20T10:01:04.200Z',
    retestDurationMs: 4200,
    autoMindWanderingCandidate: true,
    confirmedMindWandering: true,
    attributionReason: 'mind_wandering',
    selectedSubStages: [{ stageType: 'response_block', blockIndex: 2 }],
    notes: '看正文结论块时走神了',
  };

  const subIntervals = buildMindWanderingIntervals(session, [evalSubStage]);
  assert.equal(subIntervals.length, 1);
  assert.equal(subIntervals[0].granularity, 'sub_stage');
  assert.equal(subIntervals[0].blockIndex, 2);
  // 响应块 #2 上屏点 9816 -> 结束点 11700，持续 1884ms
  assert.equal(subIntervals[0].window.painted?.relativeMs, 8816);
  assert.equal(subIntervals[0].window.end?.relativeMs, 10700);
  assert.equal(subIntervals[0].window.durationMs, 1884);
  // 仍附带整题完整呈现窗口 (3032 -> 11700, 持续 8668ms)
  assert.equal(subIntervals[0].itemFullWindow.durationMs, 8668);

  // 未细化子阶段时默认使用整题呈现区间
  const fullIntervals = buildMindWanderingIntervals(session, [
    { ...evalSubStage, selectedSubStages: [] },
  ]);
  assert.equal(fullIntervals.length, 1);
  assert.equal(fullIntervals[0].granularity, 'full_item');
  assert.equal(fullIntervals[0].window.durationMs, 8668);

  const reviewResult: ExperimentReviewResult = {
    runId: session.runId,
    reviewId: 'abcdef0123456789abcdef0123456789',
    reviewedCount: 2,
    disagreements: [
      {
        itemId: 101,
        context: '甲和乙中只有乙到场。',
        question: '谁到场了？',
        options: ['甲', '乙'],
        goldAnswer: 'B',
        modelAnswer: 'A',
        modelCorrect: false,
        participantCorrect: true,
      },
    ],
    unresolved: [],
  };

  const payload = buildResearchExportPayload({
    session,
    participantNotes: 'EEG 同步采集批次 A',
    reviewStatus: 'completed',
    reviewResult,
    evaluations: [evalSubStage],
    exportedAt: new Date('2026-12-20T14:00:00Z'),
  });

  assert.equal(payload.schemaVersion, 'logiqa2-study-v1');
  assert.equal(payload.participant.participantId, 'sub-07');
  assert.equal(payload.mindWanderingSummary.mindWanderingItemCount, 1);
  assert.equal(payload.mindWanderingSummary.totalDurationMs, 1884);
  assert.equal(payload.items[0].modelCorrect, false);
  // 第 102 题不在 disagreements 中且 participantCorrect=false，推断 modelCorrect=false（即被试质疑正确）
  assert.equal(payload.items[1].modelCorrect, false);

  const fileName = buildResearchExportFilename(
    session.runId,
    'sub-07',
    new Date(2026, 11, 20, 21, 55, 9),
  );
  assert.equal(fileName, 'logiqa2_study_sub-07_01234567_20261220-215509.json');
  assert.match(buildResearchExportFilename(session.runId, '被试/007'), /^logiqa2_study_被试-007_/);
});

test('脑电录制文件路径与实时分析事件完整写入会话与研究导出 JSON', () => {
  let monoNow = 500;
  const originEpoch = 1_766_230_000_000;
  const recorder = new ExperimentSessionRecorder({
    experiment: createSamplePreparedExperiment(),
    paradigm: 'block_hold',
    showBlockWaitProgress: false,
    triggerBinding: DEFAULT_TRIGGER_BINDING,
    initialParticipantId: 'sub-07',
    clock: {
      nowMono: () => monoNow,
      nowEpoch: () => originEpoch + monoNow,
      timeOrigin: originEpoch,
      timeZone: 'Asia/Shanghai',
      utcOffsetMinutes: 480,
    },
  });

  recorder.startExperiment();
  monoNow = 1200;
  const eegCapture = {
    installDir: 'C:\\Program Files (x86)\\Neuracle\\Neusen W',
    recordingEnabled: true,
    recordingId: 'a'.repeat(32),
    recordingStatus: 'stopped',
    fileVerified: true,
    filePath: 'C:\\NeusenData\\sub-07\\exam-1\\data.bdf',
    directory: 'C:\\NeusenData\\sub-07\\exam-1',
    recordingError: null,
    calibrationId: 'b'.repeat(32),
    analysisEnabled: true,
    analysisId: 'c'.repeat(32),
    analysisModels: ['classic', 'labram'] as Array<'classic' | 'labram' | 'cbramod'>,
    analysisEvents: [
      {
        type: 'prediction',
        seq: 2,
        time: 1766230001,
        id: 'c'.repeat(32),
        models: {
          classic: { score: 0.72, mw: true },
          labram: { score: 0.41, mw: false },
        },
        latencyMs: 35,
      },
    ],
  };
  const session = recorder.finalize(null, eegCapture);
  assert.equal(session.eeg?.filePath, 'C:\\NeusenData\\sub-07\\exam-1\\data.bdf');
  assert.equal(session.eeg?.analysisEvents.length, 1);

  const exported = buildResearchExportPayload({
    session,
    reviewStatus: 'skipped_no_succeeded_items',
    reviewResult: null,
    evaluations: [],
  });
  assert.equal(exported.eeg?.filePath, 'C:\\NeusenData\\sub-07\\exam-1\\data.bdf');
  assert.deepEqual(exported.eeg?.analysisModels, ['classic', 'labram']);
});
