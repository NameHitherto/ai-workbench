import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const RUN_ID = '20261220-215410-fedcba98';
const REVIEW_ID = 'abcdef0123456789abcdef0123456789';

function buildPreparedPayload() {
  return {
    code: 200,
    message: 'success',
    data: {
      benchmark: 'logiqa2',
      runId: RUN_ID,
      participantId: 'sub-e2e-01',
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
        digest: 'digest-review-e2e',
        preloadMs: 118.4,
      },
      playback: {
        questionSeconds: 0.45,
        blockSeconds: 0.65,
        intervalSeconds: 0.35,
        tokensPerSecond: 20,
        postStreamWaitSeconds: 0.4,
      },
      items: [
        {
          itemId: 101,
          task: 'MRC',
          language: 'zh',
          context: '甲和乙中只有乙到场。',
          question: '第一题：究竟谁到场了？',
          options: ['甲到场了', '乙到场了'],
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
          context: 'All logicians value rigor.',
          question: 'Second item: If Bob is a logician, Bob values rigor.',
          options: ['entailed', 'not entailed'],
          status: 'PENDING',
          datasetId: 2,
          split: 'test',
          sourceId: 'q-102',
          itemHash: 'ih-102',
          datasetHash: 'dh-2',
        },
      ],
    },
  };
}

function buildTwoBlockSse(itemId: number, thinkingText: string, contentText: string) {
  const events = [
    { type: 'task_started', itemId },
    { type: 'round_started', itemId, round: 1 },
    {
      type: 'block',
      itemId,
      round: 1,
      blockIndex: 1,
      channel: 'thinking',
      text: thinkingText,
      charCount: thinkingText.length,
      readyMs: 15,
      intervalMs: null,
    },
    {
      type: 'block',
      itemId,
      round: 1,
      blockIndex: 2,
      channel: 'content',
      text: contentText,
      charCount: contentText.length,
      readyMs: 30,
      intervalMs: 15,
    },
    {
      type: 'round_completed',
      itemId,
      round: 1,
      thinking: thinkingText,
      content: contentText,
      toolCalls: [],
      usage: { doneReason: 'stop', firstChunkMs: 8, elapsedMs: 30 },
      timing: {
        elapsedMs: 30,
        firstChunkMs: 8,
        firstBlockMs: 15,
        blockCount: 2,
        waitCount: 0,
        waitMs: 0,
        tokensPerSecond: 45,
      },
    },
    { type: 'task_completed', itemId, status: 'SUCCEEDED' },
  ];
  return events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join('');
}

test('录制键盘触发键与模拟手柄触发键 -> 实验结束自动复核 -> 隐藏答案盲答判定走神 -> 导出时钟对齐 JSON', async ({
  page,
}) => {
  // 注入可控的虚拟手柄，验证 Web Gamepad API rAF 采样链路
  await page.addInitScript(() => {
    let button0Pressed = false;
    (window as unknown as { __setMockGamepadB0: (pressed: boolean) => void }).__setMockGamepadB0 =
      (pressed: boolean) => {
        button0Pressed = pressed;
      };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'Mock Lab Response Pad',
          index: 0,
          connected: true,
          mapping: 'standard',
          axes: [0, 0],
          buttons: [
            { pressed: button0Pressed, touched: button0Pressed, value: button0Pressed ? 1 : 0 },
            { pressed: false, touched: false, value: 0 },
          ],
          timestamp: performance.now(),
        },
      ],
    });
  });

  let submittedReviewBody: unknown = null;
  let round = 0;

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    const payload = buildPreparedPayload();
    if (++round > 1) {
      payload.data.participantId = 'sub-e2e-02';
      payload.data.runId = '20261220-215510-01234567';
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    });
  });

  await page.route(`**/experiments/${RUN_ID}/start`, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ participantId: 'sub-e2e-01' });
    await route.fulfill({
      json: { code: 200, message: 'success', data: { runId: RUN_ID, participantId: 'sub-e2e-01' } },
    });
  });

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/items/*/execute`,
    async (route) => {
      const match = route.request().url().match(/\/items\/(\d+)\/execute$/);
      const itemId = Number(match?.[1] ?? 0);
      const body =
        itemId === 101
          ? buildTwoBlockSse(101, '第101题模型思考块', '第101题模型错误结论：选A')
          : buildTwoBlockSse(102, 'Item 102 flawed intermediate step', 'Item 102 final: entailed');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body,
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/finish`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            benchmark: 'logiqa2',
            runId: RUN_ID,
            participantId: 'sub-e2e-01',
            status: 'COMPLETED',
            startedAt: '2026-12-20T12:00:00.000Z',
            finishedAt: '2026-12-20T12:00:05.000Z',
            elapsedMs: 5000,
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

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/review`,
    async (route) => {
      submittedReviewBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 200,
          message: 'success',
          data: {
            runId: RUN_ID,
            reviewId: REVIEW_ID,
            reviewedCount: 2,
            disagreements: [
              {
                itemId: 101,
                context: '甲和乙中只有乙到场。',
                question: '第一题：究竟谁到场了？',
                options: ['甲到场了', '乙到场了'],
                goldAnswer: 'B',
                modelAnswer: 'A',
                modelCorrect: false,
                participantCorrect: true,
              },
              {
                itemId: 102,
                context: 'All logicians value rigor.',
                question: 'Second item: If Bob is a logician, Bob values rigor.',
                options: ['entailed', 'not entailed'],
                goldAnswer: 'entailed',
                modelAnswer: 'entailed',
                modelCorrect: true,
                participantCorrect: false,
              },
            ],
            unresolved: [],
          },
        }),
      });
    },
  );

  await page.goto('/benchmark/logiqa2?tab=experiment');
  await page.getByLabel('被试 ID', { exact: true }).fill('sub-e2e-01');
  await page.getByRole('button', { name: '实验准备' }).click();

  // 1. 准备界面：填写被试编号，录制键盘触发键 KeyJ，并确认虚拟手柄已连接
  await expect(page.getByText('已连接 1 个手柄')).toBeVisible();
  await expect(page.getByTestId('keyboard-trigger-badge')).toContainText('Space（空格键）');
  await page.getByRole('button', { name: '录制按键' }).click();
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('keyboard-trigger-badge')).toContainText('KeyJ（J 键）');

  // 2. 启动实验：第 101 题不按触发键；第 102 题分别按下键盘 J 键和手柄 B0 键
  await page.getByRole('button', { name: '开始实验' }).click();
  await expect(page.getByText('第101题模型错误结论：选A')).toBeVisible({ timeout: 4000 });

  // 等待进入第 102 题响应块阶段后触发键盘与手柄按键，且确认界面不会弹出任何干扰提示
  await expect(page.getByText('Item 102 flawed intermediate step')).toBeVisible({ timeout: 4000 });
  await page.keyboard.press('KeyJ');
  await page.evaluate(() => {
    (window as unknown as { __setMockGamepadB0: (pressed: boolean) => void }).__setMockGamepadB0(
      true,
    );
  });
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    (window as unknown as { __setMockGamepadB0: (pressed: boolean) => void }).__setMockGamepadB0(
      false,
    );
  });
  await expect(page.getByText('标记不认可')).not.toBeVisible();

  // 3. 实验自动完成并发起复核请求
  await expect(page.getByText('实验已结束（已完成）')).toBeVisible({ timeout: 6000 });
  await expect(page.getByTestId('disagreement-review-wizard')).toBeVisible({ timeout: 3000 });

  expect(submittedReviewBody).toEqual({
    items: [
      { itemId: 101, participantCorrect: true },
      { itemId: 102, participantCorrect: false },
    ],
  });

  // 4. 复核第 101 题：第一步隐藏标准答案与模型输出，被试盲答正确选项 B（乙到场了）
  const blindStep1 = page.getByTestId('blind-retest-step');
  await expect(blindStep1).toBeVisible();
  await expect(page.getByText('模型答错', { exact: true })).not.toBeVisible();
  await expect(page.getByText('标准答案', { exact: true })).not.toBeVisible();
  await expect(page.getByText('模型提取答案', { exact: true })).not.toBeVisible();
  await expect(page.getByText('第101题模型错误结论：选A')).not.toBeVisible();

  await blindStep1.getByRole('radio', { name: /乙到场了/ }).click();
  await page.getByRole('button', { name: '提交重答并揭晓答案对比' }).click();

  // 第二步揭晓答案并自动高亮判定为走神，勾选“响应块 #2”细化走神时段
  await expect(page.getByTestId('auto-mind-wandering-banner')).toBeVisible();
  await expect(page.getByText('模型答错')).toBeVisible();
  await expect(page.getByText('重答正确')).toBeVisible();
  await page.getByLabel(/响应块 #2/).check();
  await page.getByPlaceholder(/可记录被试口头反馈/).fill('阅读结论块时注意力走神');
  await page.getByRole('button', { name: '确认本题评价，进入下一题' }).click();

  // 5. 复核第 102 题（NLI）：盲答选择 entailed，确认默认归因“模型中间推理有瑕疵”并完成全部复核
  const blindStep2 = page.getByTestId('blind-retest-step');
  await expect(blindStep2).toContainText('Second item: If Bob is a logician');
  await blindStep2.getByRole('radio', { name: /^A\s+entailed$/ }).click();
  await page.getByRole('button', { name: '提交重答并揭晓答案对比' }).click();

  await expect(page.getByTestId('auto-mind-wandering-banner')).not.toBeVisible();
  await page.getByRole('button', { name: '完成全部复核' }).click();

  // 6. 下一轮输入不能改变上一轮的编号、文件名或导出内容。
  await expect(page.getByTestId('research-export-card')).toBeVisible();
  const previousId = page.getByLabel('本轮被试 ID（只读）');
  await expect(previousId).not.toBeEditable();
  const nextId = page.getByLabel('被试 ID', { exact: true });
  await expect(nextId).toHaveValue('');
  await nextId.fill('sub-e2e-02');
  await page.getByRole('button', { name: '实验准备', exact: true }).click();
  await expect(nextId).toBeDisabled();
  await expect(previousId).toHaveValue('sub-e2e-01');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('save-research-json-btn').click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/^logiqa2_study_sub-e2e-01_fedcba98_.*\.json$/);
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();

  const exportedJson = JSON.parse(await readFile(downloadPath!, 'utf-8'));
  expect(exportedJson.schemaVersion).toBe('logiqa2-study-v1');
  expect(exportedJson.participant.participantId).toBe('sub-e2e-01');
  expect(exportedJson.clockAlignment.totalDurationMs).toBeGreaterThan(2000);
  expect(exportedJson.participantRatingsSubmitted).toEqual([
    { itemId: 101, participantCorrect: true },
    { itemId: 102, participantCorrect: false },
  ]);

  // 校验键盘 KeyJ 与手柄 B0 两次触发键记录均已对齐到第 102 题
  expect(exportedJson.triggerEvents).toHaveLength(2);
  expect(exportedJson.triggerEvents[0].source).toBe('keyboard');
  expect(exportedJson.triggerEvents[0].code).toBe('KeyJ');
  expect(exportedJson.triggerEvents[0].mappedItemId).toBe(102);
  expect(exportedJson.triggerEvents[0].firstDisapprovalForItem).toBe(true);
  expect(exportedJson.triggerEvents[1].source).toBe('gamepad');
  expect(exportedJson.triggerEvents[1].mappedItemId).toBe(102);
  expect(exportedJson.triggerEvents[1].firstDisapprovalForItem).toBe(false);

  // 校验走神时间段精确指向第 101 题响应块 #2
  expect(exportedJson.mindWanderingSummary.mindWanderingItemIds).toEqual([101]);
  expect(exportedJson.mindWanderingIntervals).toHaveLength(1);
  expect(exportedJson.mindWanderingIntervals[0].itemId).toBe(101);
  expect(exportedJson.mindWanderingIntervals[0].granularity).toBe('sub_stage');
  expect(exportedJson.mindWanderingIntervals[0].blockIndex).toBe(2);
  expect(exportedJson.mindWanderingIntervals[0].window.durationMs).toBeGreaterThan(300);
  expect(exportedJson.mindWanderingIntervals[0].evidence.notes).toBe('阅读结论块时注意力走神');

  // 校验全局时间轴包含所有关键节点且单调递增
  const eventTypes = new Set(
    exportedJson.timelineEvents.map((ev: { type: string }) => ev.type),
  );
  for (const expectedType of [
    'experiment_started',
    'rest_started',
    'rest_ended',
    'question_presented',
    'question_docked',
    'block_presented',
    'block_ended',
    'trigger_pressed',
    'experiment_finished',
  ]) {
    expect(eventTypes.has(expectedType)).toBe(true);
  }
  for (let i = 1; i < exportedJson.timelineEvents.length; i += 1) {
    expect(exportedJson.timelineEvents[i].at.monoMs).toBeGreaterThanOrEqual(
      exportedJson.timelineEvents[i - 1].at.monoMs,
    );
  }
});
