import assert from 'node:assert/strict';
import test from 'node:test';

import type { LogiQa2ItemTrace } from '../../types/benchmarkExperiment.ts';
import {
  buildHealthCheckStages,
  buildTaskTrajectoryModel,
  decodeRawResponse,
  formatDurationMs,
  formatOllamaNs,
  getBlockDisplayText,
  matchesTrajectorySearch,
  resolvePlaybackConfig,
  tokenizeForSimulatedStream,
} from './experimentHelpers.ts';

test('五阶段健康检查在全绿与中途失败时准确映射节点状态', () => {
  const allReady = buildHealthCheckStages({
    database: 'UP',
    dataset: 'READY',
    ollama: 'UP',
    model: 'AVAILABLE',
    preload: 'READY',
  });
  assert.deepEqual(
    allReady.map((s) => s.state),
    ['ok', 'ok', 'ok', 'ok', 'ok'],
  );

  const preloadFailed = buildHealthCheckStages(
    {
      database: 'UP',
      dataset: 'READY',
      ollama: 'UP',
      model: 'AVAILABLE',
      preload: 'FAILED',
    },
    'preload',
  );
  assert.deepEqual(
    preloadFailed.map((s) => s.state),
    ['ok', 'ok', 'ok', 'ok', 'failed'],
  );

  const ollamaDown = buildHealthCheckStages(
    {
      database: 'UP',
      dataset: 'READY',
      ollama: 'DOWN',
    },
    'ollama',
  );
  assert.deepEqual(
    ollamaDown.map((s) => s.state),
    ['ok', 'ok', 'failed', 'unreached', 'unreached'],
  );
});

test('decodeRawResponse 支持 UTF-8 NDJSON 与含损坏尾字节的 Base64 安全解码', () => {
  const utf8Stream = decodeRawResponse({
    encoding: 'utf-8',
    data: '{"message":{"thinking":"A"},"done":false}\n{"message":{"content":"B"},"done":true}\n',
  });
  assert.equal(utf8Stream.isBase64Fallback, false);
  assert.equal(utf8Stream.lineCount, 2);
  assert.ok(utf8Stream.text.includes('"content":"B"'));

  const validPrefix = Buffer.from('{"message":{"thinking":"前半段"}}\n', 'utf-8');
  const corrupted = Buffer.concat([validPrefix, Buffer.from([0xff])]);
  const b64Stream = decodeRawResponse({
    encoding: 'base64',
    data: corrupted.toString('base64'),
  });
  assert.equal(b64Stream.isBase64Fallback, true);
  assert.equal(b64Stream.byteLength, corrupted.byteLength);
  assert.ok(b64Stream.text.includes('前半段'));
});

test('格式化耗时与 Ollama 纳秒指标', () => {
  assert.equal(formatDurationMs(null), '—');
  assert.equal(formatDurationMs(640), '640 ms');
  assert.equal(formatDurationMs(10236.5), '10.24 s');
  assert.equal(formatOllamaNs(200_000_000), '200 ms');
});

test('buildTaskTrajectoryModel 构建三泳道时间线、TTFT 双段比例、分段子记录与搜索匹配', () => {
  const sampleItem: LogiQa2ItemTrace = {
    itemId: 101,
    datasetId: 1,
    task: 'MRC',
    language: 'zh',
    split: 'dev',
    sourceId: 'q-101',
    itemHash: 'ih',
    datasetHash: 'dh',
    context: '所有程序员都喜欢逻辑题。',
    question: '以下哪项一定为真？',
    options: ['甲喜欢逻辑题', '乙不是程序员'],
    status: 'SUCCEEDED',
    startedAt: '2026-12-16T10:00:01Z',
    finishedAt: '2026-12-16T10:00:03Z',
    error: null,
    rounds: [
      {
        round: 1,
        request: {
          model: 'qwen3.5:9b',
          messages: [
            { role: 'system', content: '只输出正确选项字母' },
            { role: 'user', content: '材料與问题' },
          ],
          options: { temperature: 0, seed: 42 },
        },
        rawResponse: {
          encoding: 'utf-8',
          data: '{"message":{"content":"答案：A"},"done":true}\n',
        },
        response: {
          thinking: '先分析全称命题推理',
          content: '答案：A',
          toolCalls: [],
        },
        blocks: [
          {
            type: 'block',
            itemId: 101,
            round: 1,
            blockIndex: 1,
            channel: 'thinking',
            text: '先分析全称命题推理',
            charCount: 9,
            readyMs: 1200,
            intervalMs: null,
          },
          {
            type: 'block',
            itemId: 101,
            round: 1,
            blockIndex: 2,
            channel: 'content',
            text: '答案：A',
            charCount: 4,
            readyMs: 2000,
            intervalMs: 800,
          },
        ],
        usage: {
          doneReason: 'stop',
          firstChunkMs: 500,
          elapsedMs: 1950,
          promptEvalCount: 88,
          evalCount: 25,
          evalDuration: 1_000_000_000,
        },
        timing: {
          elapsedMs: 2000,
          firstChunkMs: 500,
          firstBlockMs: 1200,
          blockCount: 2,
          waitCount: 0,
          waitMs: 0,
          tokensPerSecond: 25,
        },
        error: null,
      },
    ],
  };

  const model = buildTaskTrajectoryModel(sampleItem, {}, { model: { name: 'qwen3.5:9b' } });
  assert.equal(model.turns.length, 1);
  assert.equal(model.allRecords.length, 5);
  assert.deepEqual(
    model.allRecords.map((r) => r.kind),
    ['system', 'user', 'assistant', 'thinking_block', 'content_block'],
  );

  const assistantSpan = model.spans.find((s) => s.kind === 'assistant');
  assert.ok(assistantSpan);
  assert.equal(assistantSpan.lane, 1);
  assert.equal(assistantSpan.ttftPercent, 25);

  const blockSpans = model.spans.filter((s) => s.lane === 2);
  assert.equal(blockSpans.length, 2);

  const thinkingRecord = model.allRecords[3];
  assert.equal(matchesTrajectorySearch(thinkingRecord, '全称命题'), true);
  assert.equal(matchesTrajectorySearch(thinkingRecord, '不存在的词'), false);
});

test('tokenizeForSimulatedStream 按混合分词规则切分且无损还原原始文本', () => {
  assert.deepEqual(tokenizeForSimulatedStream(''), []);
  assert.deepEqual(tokenizeForSimulatedStream('答案：A'), ['答', '案', '：', 'A']);
  assert.deepEqual(tokenizeForSimulatedStream('选A还是选B'), ['选', 'A', '还', '是', '选', 'B']);

  const mixed = 'Step 12: LogiQA2.0基准测试 -> 答案是B。\n  下一行 🚀!';
  const tokens = tokenizeForSimulatedStream(mixed);
  assert.equal(tokens.join(''), mixed);
  assert.ok(tokens.includes('Step'));
  assert.ok(tokens.includes('12'));
  assert.ok(tokens.includes('LogiQA'));
  assert.ok(tokens.includes('基'));
  assert.ok(tokens.includes('准'));

  const toolText = getBlockDisplayText({
    type: 'block',
    itemId: 101,
    round: 1,
    blockIndex: 1,
    channel: 'tool_calls',
    text: 'lookup(x)',
    charCount: 9,
    readyMs: 100,
    intervalMs: null,
    toolCall: { function: { name: 'lookup', arguments: { key: '逻辑' } } },
  });
  assert.equal(tokenizeForSimulatedStream(toolText).join(''), toolText);
  assert.ok(toolText.includes('"逻辑"'));
});

test('resolvePlaybackConfig 对完整配置和缺失新字段的旧配置安全归一化', () => {
  assert.deepEqual(resolvePlaybackConfig(undefined), {
    questionSeconds: 10,
    blockSeconds: 5,
    intervalSeconds: 5,
    tokensPerSecond: 20,
    postStreamWaitSeconds: 2,
  });

  assert.deepEqual(
    resolvePlaybackConfig({
      questionSeconds: 8,
      blockSeconds: 4,
      intervalSeconds: 3,
      tokensPerSecond: 32,
      postStreamWaitSeconds: 1.5,
    }),
    {
      questionSeconds: 8,
      blockSeconds: 4,
      intervalSeconds: 3,
      tokensPerSecond: 32,
      postStreamWaitSeconds: 1.5,
    },
  );

  assert.deepEqual(
    resolvePlaybackConfig({
      questionSeconds: 6,
      blockSeconds: 3,
      tokensPerSecond: 0,
      postStreamWaitSeconds: -1,
    }),
    {
      questionSeconds: 6,
      blockSeconds: 3,
      intervalSeconds: 5,
      tokensPerSecond: 20,
      postStreamWaitSeconds: 2,
    },
  );
});
