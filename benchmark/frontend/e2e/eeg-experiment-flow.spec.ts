import { expect, test } from '@playwright/test';

const RUN_ID = '20261230-183000-abcdef12';
const CALIBRATION_ID = 'a'.repeat(32);
const RECORDING_ID = 'b'.repeat(32);
const ANALYSIS_ID = 'c'.repeat(32);
const INSTALL_DIR = 'C:\\Program Files (x86)\\Neuracle\\Neusen W';
const SAVED_BDF_PATH = 'C:\\NeusenData\\sub-01\\exam-01\\data.bdf';

function buildPreparedExperiment() {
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
        questionSeconds: 0.4,
        blockSeconds: 0.6,
        intervalSeconds: 0.3,
        tokensPerSecond: 20,
        postStreamWaitSeconds: 0.5,
      },
      items: [
        {
          itemId: 201,
          task: 'MRC',
          language: 'zh',
          context: '测试背景',
          question: 'EEG 联动测试题目',
          options: ['选项 A', '选项 B'],
          status: 'PENDING',
          datasetId: 1,
          split: 'dev',
          sourceId: 'q-201',
          itemHash: 'ih-201',
          datasetHash: 'dh-1',
        },
      ],
    },
  };
}

function buildItemSse(itemId: number) {
  const events = [
    { type: 'task_started', itemId },
    { type: 'round_started', itemId, round: 1 },
    {
      type: 'block',
      itemId,
      round: 1,
      blockIndex: 1,
      channel: 'content',
      text: '结论为选项 A。',
      charCount: 8,
      readyMs: 20,
      intervalMs: null,
    },
    {
      type: 'round_completed',
      itemId,
      round: 1,
      thinking: '',
      content: '结论为选项 A。',
      toolCalls: [],
      usage: { doneReason: 'stop', firstChunkMs: 10, elapsedMs: 20 },
      timing: {
        elapsedMs: 20,
        firstChunkMs: 10,
        firstBlockMs: 20,
        blockCount: 1,
        waitCount: 0,
        waitMs: 0,
        tokensPerSecond: 30,
      },
    },
    { type: 'task_completed', itemId, status: 'SUCCEEDED' },
  ];
  return events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join('');
}

test('未完成 EEG 连通性校验时，实验准备完成界面隐藏 EEG 模块', async ({ page }) => {
  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    await route.fulfill({ json: buildPreparedExperiment() });
  });

  await page.goto('/');
  await expect(page.getByTestId('eeg-system-panel')).toBeVisible();
  await expect(page.getByRole('button', { name: '启动采集系统' })).toBeDisabled();

  await page.getByLabel('被试 ID', { exact: true }).fill('sub-01');
  await page.getByRole('button', { name: '实验准备' }).click();

  await expect(page.getByText('实验环境就绪（READY）')).toBeVisible();
  await expect(page.getByTestId('eeg-prepare-section')).not.toBeVisible();
});

test('完整 EEG 接入流程：校验 -> 启动 -> ICA 校准 -> 录制与实时走神分析 -> 结束保存路径至日志', async ({
  page,
}) => {
  const apiOrder: string[] = [];
  let statusPollCount = 0;
  let finishPayload: Record<string, unknown> | null = null;

  await page.route('**/engine/api/v1/eeg/check', async (route) => {
    const body = route.request().postDataJSON();
    expect(body).toEqual({ installDir: INSTALL_DIR, mode: 'inspect' });
    apiOrder.push('eeg/check');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          controllerOnline: true,
          recordingReady: true,
          signalReady: true,
          device: 'NSW3BA0064',
          cap: 'EEGCap64-V3.0',
          rate: 1000,
          port: 8712,
          unit: 'uV',
          montage: 'EEGCap64-V3.0',
          directory: 'C:\\NeusenData',
          writable: true,
          modelPackage: true,
          missingChannels: [],
        },
      },
    });
  });

  await page.route('**/engine/api/v1/eeg/launch', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ installDir: INSTALL_DIR });
    apiOrder.push('eeg/launch');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          launched: true,
          alreadyRunning: false,
          pid: 9012,
          installDir: INSTALL_DIR,
        },
      },
    });
  });

  await page.route('**/engine/api/v1/eeg/status', async (route) => {
    statusPollCount += 1;
    const calibration =
      statusPollCount <= 1
        ? null
        : statusPollCount === 2
          ? {
              calibrationId: CALIBRATION_ID,
              participantId: 'sub-01',
              status: 'calibrating',
              lastEvent: { type: 'calibrating', validSeconds: 30, requiredSeconds: 60 },
            }
          : {
              calibrationId: CALIBRATION_ID,
              participantId: 'sub-01',
              status: 'ready',
              lastEvent: { type: 'ready' },
            };
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          controllerOnline: true,
          lastCheck: {},
          recording: null,
          recoveryError: null,
          modelPackage: true,
          calibration,
          analysis: null,
        },
      },
    });
  });

  await page.route('**/engine/api/v1/eeg/calibrations', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ participantId: 'sub-01', seconds: 60 });
    apiOrder.push('eeg/calibrations');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          calibrationId: CALIBRATION_ID,
          participantId: 'sub-01',
          status: 'starting',
        },
      },
    });
  });

  await page.route('**/engine/api/v1/eeg/recordings', async (route) => {
    const body = route.request().postDataJSON();
    expect(body.participantId).toBe('sub-01');
    expect(typeof body.requestId).toBe('string');
    apiOrder.push('eeg/recordings');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          recordingId: RECORDING_ID,
          participantId: 'sub-01',
          installDir: INSTALL_DIR,
          status: 'recording',
        },
      },
    });
  });

  await page.route(`**/engine/api/v1/eeg/recordings/${RECORDING_ID}/stop`, async (route) => {
    apiOrder.push('eeg/recordings/stop');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          recordingId: RECORDING_ID,
          participantId: 'sub-01',
          installDir: INSTALL_DIR,
          status: 'stopped',
          fileVerified: true,
          filePath: SAVED_BDF_PATH,
          directory: 'C:\\NeusenData\\sub-01\\exam-01',
        },
      },
    });
  });

  await page.route('**/engine/api/v1/eeg/analyses', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      participantId: 'sub-01',
      calibrationId: CALIBRATION_ID,
      models: ['classic', 'labram'],
    });
    apiOrder.push('eeg/analyses');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          analysisId: ANALYSIS_ID,
          participantId: 'sub-01',
          status: 'starting',
          models: ['classic', 'labram'],
        },
      },
    });
  });

  await page.route(`**/engine/api/v1/eeg/analyses/${ANALYSIS_ID}/events*`, async (route) => {
    const sse = [
      {
        type: 'loaded',
        seq: 1,
        time: 1766230001,
        id: ANALYSIS_ID,
        models: ['classic', 'labram'],
        threshold: 0.5,
      },
      {
        type: 'prediction',
        seq: 2,
        time: 1766230003,
        id: ANALYSIS_ID,
        models: {
          classic: { score: 0.78, mw: true },
          labram: { score: 0.31, mw: false },
        },
        quality: 'ok',
        latencyMs: 42,
      },
    ]
      .map((ev) => `id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`)
      .join('');
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    });
  });

  await page.route(`**/engine/api/v1/eeg/analyses/${ANALYSIS_ID}/stop`, async (route) => {
    apiOrder.push('eeg/analyses/stop');
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          analysisId: ANALYSIS_ID,
          participantId: 'sub-01',
          status: 'stopped',
        },
      },
    });
  });

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/prepare', async (route) => {
    await route.fulfill({ json: buildPreparedExperiment() });
  });

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/start`,
    async (route) => {
      apiOrder.push('experiments/start');
      await route.fulfill({
        json: { code: 200, message: 'success', data: { runId: RUN_ID, participantId: 'sub-01' } },
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/items/*/execute`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildItemSse(201),
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/finish`,
    async (route) => {
      finishPayload = route.request().postDataJSON();
      apiOrder.push('experiments/finish');
      await route.fulfill({
        json: {
          code: 200,
          message: 'success',
          data: {
            benchmark: 'logiqa2',
            runId: RUN_ID,
            participantId: 'sub-01',
            participantStartedAt: '2026-12-30T10:00:00Z',
            status: 'COMPLETED',
            startedAt: '2026-12-30T10:00:00Z',
            finishedAt: '2026-12-30T10:00:02Z',
            elapsedMs: 2000,
            summary: { total: 1, pending: 0, running: 0, succeeded: 1, failed: 0, skipped: 0 },
            eeg: finishPayload?.eeg ?? null,
          },
        },
      });
    },
  );

  await page.route(
    `**/engine/api/v1/benchmarks/logiqa2/experiments/${RUN_ID}/review`,
    async (route) => {
      await route.fulfill({
        json: {
          code: 200,
          message: 'success',
          data: {
            runId: RUN_ID,
            reviewId: 'd'.repeat(32),
            reviewedCount: 1,
            disagreements: [],
            unresolved: [],
          },
        },
      });
    },
  );

  await page.route('**/engine/api/v1/benchmarks/logiqa2/experiments/latest/trace', async (route) => {
    await route.fulfill({
      json: {
        code: 200,
        message: 'success',
        data: {
          benchmark: 'logiqa2',
          runId: RUN_ID,
          participantId: 'sub-01',
          participantStartedAt: '2026-12-30T10:00:00Z',
          status: 'COMPLETED',
          startedAt: '2026-12-30T10:00:00Z',
          finishedAt: '2026-12-30T10:00:02Z',
          elapsedMs: 2000,
          summary: { total: 1, pending: 0, running: 0, succeeded: 1, failed: 0, skipped: 0 },
          eeg: finishPayload?.eeg ?? null,
          config: {},
          model: { name: 'qwen3:14b', preloadMs: 120 },
          playback: {
            questionSeconds: 0.4,
            blockSeconds: 0.6,
            intervalSeconds: 0.3,
            tokensPerSecond: 20,
            postStreamWaitSeconds: 0.5,
          },
          templates: {},
          items: [
            {
              itemId: 201,
              task: 'MRC',
              language: 'zh',
              context: '测试背景',
              question: 'EEG 联动测试题目',
              options: ['选项 A', '选项 B'],
              status: 'SUCCEEDED',
              startedAt: '2026-12-30T10:00:00Z',
              finishedAt: '2026-12-30T10:00:01Z',
              error: null,
              datasetId: 1,
              split: 'dev',
              sourceId: 'q-201',
              itemHash: 'ih-201',
              datasetHash: 'dh-1',
              rounds: [],
            },
          ],
        },
      },
    });
  });

  await page.goto('/');

  // 1. 输入安装目录并校验连通性，展示状态并启用启动按钮
  await page.getByLabel('EEG 采集系统根目录').fill(INSTALL_DIR);
  await page.getByRole('button', { name: '检验连通性' }).click();
  await expect(page.getByTestId('eeg-status-grid')).toBeVisible();
  await expect(page.getByText('NSW3BA0064')).toBeVisible();
  await expect(page.getByRole('button', { name: '启动采集系统' })).toBeEnabled();

  await page.getByRole('button', { name: '启动采集系统' }).click();
  await expect(page.getByTestId('eeg-launch-feedback')).toContainText('PID: 9012');

  // 2. 点击实验准备，展示 EEG 模块并完成 ICA 校准
  await page.getByLabel('被试 ID', { exact: true }).fill('sub-01');
  await page.getByRole('button', { name: '实验准备' }).click();

  const eegSection = page.getByTestId('eeg-prepare-section');
  await expect(eegSection).toBeVisible();
  await eegSection.getByLabel('录制 EEG 信号').check();
  await eegSection.getByLabel('走神分析').check();

  // 取消勾选 CBraMod，仅保留 classic 与 labram
  await eegSection.getByLabel('模型 CBraMod').uncheck();
  // 未完成 ICA 校准时开始实验按钮应禁用
  await expect(page.getByRole('button', { name: '开始实验' })).toBeDisabled();

  await eegSection.getByRole('button', { name: '开始 ICA 校准' }).click();
  await expect(eegSection.getByTestId('eeg-calibration-ready')).toBeVisible({ timeout: 6000 });
  await expect(page.getByRole('button', { name: '开始实验' })).toBeEnabled();

  // 3. 开始实验并观察界面下方实时走神分析结果
  await page.getByRole('button', { name: '开始实验' }).click();

  const realtimeBar = page.getByTestId('eeg-realtime-bar');
  await expect(realtimeBar).toBeVisible({ timeout: 3000 });
  await expect(realtimeBar.getByTestId('eeg-recording-indicator')).toContainText('EEG 录制中');
  await expect(realtimeBar.getByTestId('eeg-model-score-classic')).toContainText('78%');
  await expect(realtimeBar.getByTestId('eeg-model-score-classic')).toContainText('走神');
  await expect(realtimeBar.getByTestId('eeg-model-score-labram')).toContainText('31%');
  await expect(realtimeBar.getByTestId('eeg-model-score-labram')).toContainText('专注');

  // 4. 实验自动结束后进入复核页，验证复核页、结束横幅与运行轨迹均显示脑电原始文件路径
  const reviewOverlay = page.getByTestId('review-fullscreen-overlay');
  await expect(reviewOverlay).toBeVisible({ timeout: 5000 });
  await expect(reviewOverlay.getByTestId('review-eeg-file-path')).toContainText(SAVED_BDF_PATH);

  await reviewOverlay.getByTestId('exit-review-overlay-btn').click();
  await expect(page.getByTestId('finished-eeg-path')).toContainText(SAVED_BDF_PATH);

  expect(apiOrder).toEqual([
    'eeg/check',
    'eeg/launch',
    'eeg/calibrations',
    'eeg/recordings',
    'eeg/analyses',
    'experiments/start',
    'eeg/analyses/stop',
    'eeg/recordings/stop',
    'experiments/finish',
  ]);
  expect((finishPayload as { eeg?: { filePath?: string; fileVerified?: boolean } })?.eeg).toMatchObject({
    recordingEnabled: true,
    recordingId: RECORDING_ID,
    fileVerified: true,
    filePath: SAVED_BDF_PATH,
    calibrationId: CALIBRATION_ID,
    analysisEnabled: true,
    analysisId: ANALYSIS_ID,
    analysisModels: ['classic', 'labram'],
  });

  // 5. 查询运行轨迹亦展示脑电文件路径
  await page.getByRole('button', { name: '查看本次运行轨迹' }).click();
  await expect(page.getByTestId('trace-eeg-summary')).toContainText(SAVED_BDF_PATH);
});

test('磁盘仍为八导时先核对实际全导，确认后重新检测', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/engine/api/v1/eeg/status', route =>
    route.fulfill({ json: { code: 200, message: 'success', data: { calibration: null } } }),
  );
  await page.route('**/engine/api/v1/eeg/check', async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    const confirmed = body.confirmCapFor === '123-456';
    await route.fulfill({ json: {
      code: 200,
      message: 'success',
      data: {
        controllerOnline: true,
        recordingReady: true,
        session: '123-456',
        savedMontage: 'SSVEP-8',
        streamValid: true,
        signalReady: confirmed,
        canConfirmCap: !confirmed,
        capConfirmed: confirmed,
        signalError: confirmed ? undefined : '请核对默认导联顺序和设备原始参考',
        missingChannels: confirmed ? [] : ['AF3'],
      },
    } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '检验连通性' }).click();
  await expect(page.getByText('已收到数据 · 待核对')).toBeVisible();
  await expect(page.getByText(/SSVEP-8/)).toBeVisible();
  await expect(page.getByText(/未收到信号|AF3/)).toHaveCount(0);
  await page.getByRole('button', { name: '已核对全导与原始参考，重新检测' }).click();
  await expect(page.getByText('信号正常')).toBeVisible();
  expect(requests).toEqual([
    { installDir: INSTALL_DIR, mode: 'inspect' },
    { installDir: INSTALL_DIR, mode: 'inspect', confirmCapFor: '123-456' },
  ]);
});
