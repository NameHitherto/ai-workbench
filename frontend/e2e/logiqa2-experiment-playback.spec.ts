import { expect, test } from '@playwright/test';

const RUN_ID = '20261220-215400-01234567';
const START = `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/start`;

test.beforeEach(async ({ page }) => {
  await page.route(START, async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ participantId: 'sub-01' });
    await route.fulfill({
      json: { code: 200, message: 'success', data: { runId: RUN_ID, participantId: 'sub-01' } },
    });
  });
  await page.route(`**/experiments/${RUN_ID}/review`, async (route) => {
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          runId: RUN_ID,
          reviewId: 'abcdef0123456789abcdef0123456789',
          reviewedCount: route.request().postDataJSON().items.length,
          disagreements: [],
          unresolved: [],
        },
      },
    });
  });
});

function buildPreparedExperiment(playback: {
  questionSeconds: number;
  blockSeconds: number;
  intervalSeconds: number;
  tokensPerSecond?: number;
  postStreamWaitSeconds?: number;
}) {
  return {
    code: 200,
    message: 'success',
    data: {
      benchmark: 'logiqa2',
      runId: RUN_ID,
      participantId: 'sub-01',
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
      playback: {
        tokensPerSecond: 20,
        postStreamWaitSeconds: 2,
        ...playback,
      },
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

test('登记必填，保存失败保留输入，重试成功前禁止播放和取消', async ({ page }) => {
  await page.route('**/experiments/prepare', (route) =>
    route.fulfill({
      json: buildPreparedExperiment({ questionSeconds: 1, blockSeconds: 1, intervalSeconds: 5 }),
    }),
  );
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(START, async (route) => {
    attempts++;
    if (attempts === 1) {
      await route.fulfill({
        status: 500,
        json: { code: 500, message: '实验记录读写失败', data: null },
      });
      return;
    }
    await pending;
    await route.fallback();
  });
  await page.goto('/benchmark/logiqa2?tab=experiment');
  const input = page.getByLabel('被试 ID', { exact: true });
  const start = page.getByRole('button', { name: '开始实验' });
  const waiting = page.getByLabel('静默等待注视点');
  const prepare = page.getByRole('button', { name: '实验准备' });
  await expect(prepare).toBeDisabled();
  for (const invalid of ['   ', '../sub', 'nul']) {
    await input.fill(invalid);
    await expect(prepare).toBeDisabled();
  }
  await input.fill('  sub-01  ');
  const request = page.waitForRequest('**/experiments/prepare');
  await prepare.click();
  expect((await request).postDataJSON()).toEqual({ participantId: 'sub-01' });
  await expect(input).toBeDisabled();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('alert')).toHaveText('实验记录读写失败');
  await expect(input).toHaveValue('sub-01');
  await expect(waiting).not.toBeVisible();
  await start.click();
  await expect(input).toBeDisabled();
  await expect(page.getByRole('button', { name: '取消本次准备' })).toBeDisabled();
  await expect(waiting).not.toBeVisible();
  release();
  await expect(waiting).toBeVisible();
  expect(attempts).toBe(2);
});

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
            participantId: 'sub-01',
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

  await page.getByLabel('被试 ID', { exact: true }).fill('sub-01');
  await page.getByRole('button', { name: '实验准备' }).click();
  await expect(page.getByText('题前休息准备 (O)')).toBeVisible();
  await expect(page.getByText('0.8 秒')).toBeVisible();

  startedAt = Date.now();
  await page.getByRole('button', { name: '开始实验' }).click();

  // 登记成功后进入静默休息准备阶段，不直接显示第一题也不提前请求推理
  await expect(page.getByLabel('静默等待注视点')).toBeVisible();
  await expect(page.getByText('第一道实验题目内容')).not.toBeVisible();
  expect(executedAt).toEqual([]);

  // 首段休息准备结束后展示第一题，再播放第一题响应块
  await expect(page.getByText('第一道实验题目内容')).toBeVisible({ timeout: 3000 });
  expect(executedAt).toHaveLength(1);
  expect(executedAt[0].itemId).toBe(101);
  expect(executedAt[0].elapsedMs).toBeGreaterThanOrEqual(650);

  await expect(page.getByText('题目 101 推理结论')).toBeVisible({ timeout: 3000 });
  // 默认隐藏响应块等待进度条
  await expect(page.getByTestId('block-wait-progress')).toHaveClass(/opacity-0/);

  // 第一题播放结束后再次进入题间静默休息准备，再展示第二题
  await expect(page.getByLabel('静默等待注视点')).toBeVisible({ timeout: 3000 });
  await expect(page.getByText('第二道实验题目内容')).not.toBeVisible();

  await expect(page.getByText('第二道实验题目内容')).toBeVisible({ timeout: 3000 });
  expect(executedAt).toHaveLength(2);
  expect(executedAt[1].itemId).toBe(102);
  // 两题发起间隔应包含首题展示(0.6s) + 响应块(0.7s) + 题间休息准备(0.8s)
  expect(executedAt[1].elapsedMs - executedAt[0].elapsedMs).toBeGreaterThanOrEqual(1900);

  await expect(page.getByText('题目 102 推理结论')).toBeVisible({ timeout: 3000 });

  // 末题结束后直接收尾并进入全屏线性复核导出页，不再追加尾段静默
  const reviewOverlay = page.getByTestId('review-fullscreen-overlay');
  await expect(reviewOverlay).toBeVisible({ timeout: 5000 });
  await expect(reviewOverlay.getByTestId('research-export-card')).toBeVisible({ timeout: 3000 });
  expect(finishedAt).toBeGreaterThan(0);
  // 末题发起到结束仅经历首题同等任务时长(0.6s + 0.7s = 1.3s)，不应包含额外 0.8s 尾段休息
  const lastItemToFinishMs = finishedAt - startedAt - executedAt[1].elapsedMs;
  expect(lastItemToFinishMs).toBeLessThan(1900);
  await reviewOverlay.getByTestId('exit-review-overlay-btn').click();
  await expect(page.getByText('实验已结束（已完成）')).toBeVisible();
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
            participantId: 'sub-01',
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
  await page.getByLabel('被试 ID', { exact: true }).fill('sub-01');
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

test('准备就绪后可切换流式输出范式，按固定 token 速率流式打印并在打印后等待', async ({
  page,
}) => {
  let startedAt = 0;
  let finishedAt = 0;

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        buildPreparedExperiment({
          questionSeconds: 0.4,
          // 故意设置较大的 blockSeconds(5s)，验证流式范式不走整块停留时长
          blockSeconds: 5,
          intervalSeconds: 0.4,
          tokensPerSecond: 10,
          postStreamWaitSeconds: 0.7,
        }),
      ),
    });
  });

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/items/*/execute`,
    async (route) => {
      const match = route.request().url().match(/\/items\/(\d+)\/execute$/);
      const itemId = Number(match?.[1] ?? 0);
      const text = itemId === 101 ? '一二三四五六七八' : '第二题流式结论';
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildSseBody(itemId, text),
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
            participantId: 'sub-01',
            status: 'COMPLETED',
            startedAt: '2026-12-20T10:00:00Z',
            finishedAt: '2026-12-20T10:00:04Z',
            elapsedMs: 4400,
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
  await page.getByLabel('被试 ID', { exact: true }).fill('sub-01');
  await page.getByRole('button', { name: '实验准备' }).click();

  // 默认选中整块停留范式且默认隐藏响应块等待进度条；切换为流式输出范式并开启等待进度条
  const streamRadio = page.getByRole('radio', { name: /流式输出范式/ });
  const progressSwitch = page.getByRole('switch', { name: '显示响应块等待进度条' });
  await expect(streamRadio).toHaveAttribute('aria-checked', 'false');
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'false');
  await streamRadio.click();
  await progressSwitch.click();
  await expect(streamRadio).toHaveAttribute('aria-checked', 'true');
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('流式输出速率')).toBeVisible();
  await expect(page.getByText('10 tok/s', { exact: true })).toBeVisible();
  await expect(page.getByText('打印后等待')).toBeVisible();
  await expect(page.getByText('0.7 秒', { exact: true })).toBeVisible();

  startedAt = Date.now();
  await page.getByRole('button', { name: '开始实验' }).click();

  // 进入首题流式输出阶段：验证此时仅展示了前缀，尚未一次性出现完整 8 字文本，且流式打印期间进度条始终隐藏
  const streamingCard = page.locator('[data-phase="block_streaming"]');
  await expect(streamingCard).toBeVisible({ timeout: 3000 });
  await expect(streamingCard).toContainText('一');
  await expect(streamingCard).not.toContainText('一二三四五六七八');
  await expect(page.getByTestId('block-wait-progress')).toHaveClass(/opacity-0/);

  // 流式打印完毕后无缝切换至等待阶段：完整文本可见，已开启开关时底部倒计时进度条显现
  const waitingCard = page.locator('[data-phase="block_stream_waiting"]');
  await expect(waitingCard).toBeVisible({ timeout: 3000 });
  await expect(waitingCard).toContainText('一二三四五六七八');
  await expect(page.getByTestId('block-wait-progress')).toHaveClass(/opacity-100/);

  // 第二题正常流式输出并完成收尾，无缝进入全屏线性复核阶段
  await expect(page.getByText('第二题流式结论')).toBeVisible({ timeout: 4000 });
  const reviewOverlay = page.getByTestId('review-fullscreen-overlay');
  await expect(reviewOverlay).toBeVisible({ timeout: 5000 });
  await reviewOverlay.getByTestId('exit-review-overlay-btn').click();
  await expect(page.getByText('实验已结束（已完成）')).toBeVisible();

  const totalElapsedMs = finishedAt - startedAt;
  expect(totalElapsedMs).toBeGreaterThanOrEqual(3600);
  // 若误走 blockSeconds(5s * 2 = 10s)，总耗时将超过 11s
  expect(totalElapsedMs).toBeLessThan(8000);
});
