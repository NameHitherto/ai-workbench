import { expect, test } from '@playwright/test';

const RUN_ID = '0123456789abcdef0123456789abcdef';

function buildPreparedExperiment(playback: {
  questionSeconds: number;
  blockSeconds: number;
  intervalSeconds: number;
}) {
  return {
    code: 200,
    message: 'success',
    data: {
      benchmark: 'logiqa2',
      runId: RUN_ID,
      status: 'READY',
      health: {
        database: 'UP',
        dataset: 'READY',
        ollama: 'UP',
        model: 'AVAILABLE',
        preload: 'READY',
      },
      model: {
        name: 'qwen3:14b',
        digest: 'abcdef1234567890',
        preloadMs: 120,
      },
      playback,
      items: [
        {
          itemId: 101,
          task: 'MRC',
          language: 'zh',
          context: '测试材料一',
          question: '第一道实验题目内容',
          options: ['选项甲', '选项乙'],
          status: 'PENDING',
          datasetId: 1,
          split: 'dev',
          sourceId: 'q-101',
          itemHash: 'ih-101',
          datasetHash: 'dh-1',
        },
        {
          itemId: 102,
          task: 'MRC',
          language: 'zh',
          context: '测试材料二',
          question: '第二道实验题目内容',
          options: ['选项丙', '选项丁'],
          status: 'PENDING',
          datasetId: 1,
          split: 'dev',
          sourceId: 'q-102',
          itemHash: 'ih-102',
          datasetHash: 'dh-1',
        },
      ],
    },
  };
}

function buildSseBody(itemId: number, text: string) {
  const events = [
    { type: 'task_started', itemId },
    { type: 'round_started', itemId, round: 1 },
    {
      type: 'block',
      itemId,
      round: 1,
      blockIndex: 1,
      channel: 'content',
      text,
      charCount: text.length,
      readyMs: 20,
      intervalMs: null,
    },
    {
      type: 'round_completed',
      itemId,
      round: 1,
      thinking: '',
      content: text,
      toolCalls: [],
      usage: { doneReason: 'stop', firstChunkMs: 10, elapsedMs: 20 },
      timing: {
        elapsedMs: 20,
        firstChunkMs: 10,
        firstBlockMs: 20,
        blockCount: 1,
        waitCount: 0,
        waitMs: 0,
        tokensPerSecond: 40,
      },
    },
    { type: 'task_completed', itemId, status: 'SUCCEEDED' },
  ];

  return events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join('');
}

test('点击开始实验后，首题及后续每题展示前均先进入 interval_seconds 休息准备', async ({
  page,
}) => {
  const executedAt: Array<{ itemId: number; elapsedMs: number }> = [];
  let startedAt = 0;
  let finishedAt = 0;

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        buildPreparedExperiment({
          questionSeconds: 0.6,
          blockSeconds: 0.7,
          intervalSeconds: 0.8,
        }),
      ),
    });
  });

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/items/*/execute`,
    async (route) => {
      const match = route.request().url().match(/\/items\/(\d+)\/execute$/);
      const itemId = Number(match?.[1] ?? 0);
      executedAt.push({ itemId, elapsedMs: Date.now() - startedAt });

      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildSseBody(itemId, `题目 ${itemId} 推理结论`),
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/finish`,
    async (route) => {
      finishedAt = Date.now();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            benchmark: 'logiqa2',
            runId: RUN_ID,
            status: 'COMPLETED',
            startedAt: '2026-12-20T10:00:00Z',
            finishedAt: '2026-12-20T10:00:04Z',
            elapsedMs: 4000,
            summary: {
              total: 2,
              pending: 0,
              running: 0,
              succeeded: 2,
              failed: 0,
              skipped: 0,
            },
          },
        }),
      });
    },
  );

  await page.goto('/benchmark/logiqa2?tab=experiment');

  await page.getByRole('button', { name: '实验准备' }).click();
  await expect(page.getByText('题前休息准备 (O)')).toBeVisible();
  await expect(page.getByText('0.8 秒')).toBeVisible();

  startedAt = Date.now();
  await page.getByRole('button', { name: '开始实验' }).click();

  // 刚点击开始实验时应立即进入静默休息准备阶段，不直接显示第一题也不提前请求推理
  await expect(page.getByLabel('静默等待注视点')).toBeVisible();
  await expect(page.getByText('第一道实验题目内容')).not.toBeVisible();
  expect(executedAt).toEqual([]);

  // 首段休息准备结束后展示第一题，再播放第一题响应块
  await expect(page.getByText('第一道实验题目内容')).toBeVisible({ timeout: 3000 });
  expect(executedAt).toHaveLength(1);
  expect(executedAt[0].itemId).toBe(101);
  expect(executedAt[0].elapsedMs).toBeGreaterThanOrEqual(650);

  await expect(page.getByText('题目 101 推理结论')).toBeVisible({ timeout: 3000 });

  // 第一题播放结束后再次进入题间静默休息准备，再展示第二题
  await expect(page.getByLabel('静默等待注视点')).toBeVisible({ timeout: 3000 });
  await expect(page.getByText('第二道实验题目内容')).not.toBeVisible();

  await expect(page.getByText('第二道实验题目内容')).toBeVisible({ timeout: 3000 });
  expect(executedAt).toHaveLength(2);
  expect(executedAt[1].itemId).toBe(102);
  // 两题发起间隔应包含首题展示(0.6s) + 响应块(0.7s) + 题间休息准备(0.8s)
  expect(executedAt[1].elapsedMs - executedAt[0].elapsedMs).toBeGreaterThanOrEqual(1900);

  await expect(page.getByText('题目 102 推理结论')).toBeVisible({ timeout: 3000 });

  // 末题结束后直接收尾，不再追加尾段静默
  await expect(page.getByText('实验已结束（已完成）')).toBeVisible({ timeout: 5000 });
  expect(finishedAt).toBeGreaterThan(0);
  // 末题发起到结束仅经历首题同等任务时长(0.6s + 0.7s = 1.3s)，不应包含额外 0.8s 尾段休息
  const lastItemToFinishMs = finishedAt - startedAt - executedAt[1].elapsedMs;
  expect(lastItemToFinishMs).toBeLessThan(1900);
});

test('在首题前的休息准备阶段中断实验时不会发起任何单题推理', async ({ page }) => {
  const executedItemIds: number[] = [];
  let finishCalled = false;

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        buildPreparedExperiment({
          questionSeconds: 1,
          blockSeconds: 1,
          intervalSeconds: 5,
        }),
      ),
    });
  });

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/items/*/execute`,
    async (route) => {
      const match = route.request().url().match(/\/items\/(\d+)\/execute$/);
      executedItemIds.push(Number(match?.[1] ?? 0));
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildSseBody(101, '不应触发'),
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/finish`,
    async (route) => {
      finishCalled = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            benchmark: 'logiqa2',
            runId: RUN_ID,
            status: 'STOPPED',
            startedAt: '2026-12-20T10:00:00Z',
            finishedAt: '2026-12-20T10:00:01Z',
            elapsedMs: 1000,
            summary: {
              total: 2,
              pending: 0,
              running: 0,
              succeeded: 0,
              failed: 0,
              skipped: 2,
            },
          },
        }),
      });
    },
  );

  await page.goto('/benchmark/logiqa2?tab=experiment');
  await page.getByRole('button', { name: '实验准备' }).click();
  await page.getByRole('button', { name: '开始实验' }).click();

  await expect(page.getByLabel('静默等待注视点')).toBeVisible();
  // 鼠标移至顶部唤出悬浮控制栏并点击中断实验
  await page.mouse.move(400, 10);
  await page.getByRole('button', { name: '中断实验' }).click();

  await expect(page.getByText('实验已结束（提前结束）')).toBeVisible({ timeout: 5000 });
  expect(finishCalled).toBe(true);
  expect(executedItemIds).toEqual([]);
});
