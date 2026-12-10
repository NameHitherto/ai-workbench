import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatDatasetStatusMeta,
  formatLatencyMs,
  formatOptionLetter,
  getTrialOutcomeBadge,
  hasActiveDatasetImport,
  isGoldOption,
  isLargeSplit,
  pickDefaultReadyDatasetId,
  sortDatasetsForDisplay,
} from './benchmarkHelpers.ts';

test('按推荐优先、split(test/dev/train)、语言(en/zh)排序数据集', () => {
  const sorted = sortDatasetsForDisplay([
    { id: 5, defaultRecommended: false, split: 'train', language: 'en', task: 'MRC' },
    { id: 4, defaultRecommended: false, split: 'dev', language: 'zh', task: 'MRC' },
    { id: 2, defaultRecommended: true, split: 'test', language: 'zh', task: 'MRC' },
    { id: 1, defaultRecommended: true, split: 'test', language: 'en', task: 'MRC' },
    { id: 3, defaultRecommended: false, split: 'dev', language: 'en', task: 'MRC' },
  ]);

  assert.deepEqual(
    sorted.map((d) => d.id),
    [1, 2, 3, 4, 5],
  );
});

test('优先选择默认推荐且已就绪的数据集作为题库默认项', () => {
  const picked = pickDefaultReadyDatasetId([
    { id: 1, status: 'NOT_IMPORTED', itemCount: 0, defaultRecommended: true, split: 'test', language: 'en', task: 'MRC' },
    { id: 2, status: 'READY', itemCount: 1572, defaultRecommended: true, split: 'test', language: 'zh', task: 'MRC' },
    { id: 3, status: 'READY', itemCount: 1569, defaultRecommended: false, split: 'dev', language: 'en', task: 'MRC' },
  ]);

  assert.equal(picked, 2);
});

test('检测导入中状态并识别大数据量 train split', () => {
  assert.equal(hasActiveDatasetImport([{ status: 'READY' }, { status: 'NOT_IMPORTED' }]), false);
  assert.equal(hasActiveDatasetImport([{ status: 'READY' }, { status: 'QUEUED' }]), true);
  assert.equal(hasActiveDatasetImport([{ status: 'IMPORTING' }]), true);

  assert.equal(isLargeSplit({ split: 'train' }), true);
  assert.equal(isLargeSplit({ split: 'test' }), false);
  assert.equal(formatDatasetStatusMeta('READY').label, '已就绪');
});

test('MRC 与 NLI 选项命中标准答案判定正确', () => {
  assert.equal(formatOptionLetter(0), 'A');
  assert.equal(formatOptionLetter(3), 'D');

  assert.equal(isGoldOption(3, 'Option D', 'D', 'MRC'), true);
  assert.equal(isGoldOption(2, 'Option C', 'D', 'MRC'), false);
  assert.equal(isGoldOption(0, 'entailed', 'entailed', 'NLI'), true);
  assert.equal(isGoldOption(1, 'not entailed', 'entailed', 'NLI'), false);
});

test('作答状态徽章与耗时格式化正确', () => {
  assert.deepEqual(
    getTrialOutcomeBadge({ status: 'SUCCEEDED', correct: true, parseStatus: 'PARSED' }),
    { label: '答对', tone: 'emerald' },
  );
  assert.deepEqual(
    getTrialOutcomeBadge({ status: 'SUCCEEDED', correct: false, parseStatus: 'UNPARSEABLE' }),
    { label: '未解析', tone: 'amber' },
  );
  assert.deepEqual(
    getTrialOutcomeBadge({ status: 'SUCCEEDED', correct: false, parseStatus: 'PARSED' }),
    { label: '答错', tone: 'rose' },
  );
  assert.equal(formatLatencyMs(420), '420 ms');
  assert.equal(formatLatencyMs(1850), '1.85 s');
  assert.equal(formatLatencyMs(null), '-');
});
