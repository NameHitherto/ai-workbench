import assert from 'node:assert/strict';
import test from 'node:test';

import type { EegCalibrationState, EegCheckReport } from '../../types/eeg.ts';
import {
  extractRecordingFromErrorData,
  formatCalibrationStatusMeta,
  formatEegGapReason,
  formatEegQualityReason,
  getEegStartBlocker,
  isCalibrationReadyForParticipant,
  isValidWindowsInstallDir,
} from './eegHelpers.ts';

test('Windows 安装根目录格式校验', () => {
  assert.equal(isValidWindowsInstallDir('C:\\Program Files (x86)\\Neuracle\\Neusen W'), true);
  assert.equal(isValidWindowsInstallDir('D:/NeusenW'), true);
  assert.equal(isValidWindowsInstallDir(''), false);
  assert.equal(isValidWindowsInstallDir('relative/path'), false);
  assert.equal(isValidWindowsInstallDir('C:\\Neusen\\..\\Other'), false);
});

test('EEG 启动前置条件校验：录制就绪、ICA 校准与模型选择', () => {
  const readyReport: EegCheckReport = {
    controllerOnline: true,
    recordingReady: true,
    signalReady: true,
    modelPackage: true,
  };
  const readyCal: EegCalibrationState = {
    calibrationId: 'a'.repeat(32),
    participantId: 'sub-01',
    status: 'ready',
  };

  // 未完成顶部连通性校验时不阻断实验启动
  assert.equal(
    getEegStartBlocker({
      eegChecked: false,
      checkReport: null,
      participantId: 'sub-01',
      recordEeg: true,
      enableAnalysis: true,
      calibration: null,
      analysisModels: [],
    }),
    null,
  );

  // 录制勾选但未就绪
  assert.match(
    getEegStartBlocker({
      eegChecked: true,
      checkReport: { ...readyReport, recordingReady: false, controlError: '请打开 Recorder' },
      participantId: 'sub-01',
      recordEeg: true,
      enableAnalysis: false,
      calibration: null,
      analysisModels: ['classic'],
    }) ?? '',
    /Recorder/,
  );

  // 走神分析勾选但校准属于其他被试
  assert.match(
    getEegStartBlocker({
      eegChecked: true,
      checkReport: readyReport,
      participantId: 'sub-02',
      recordEeg: false,
      enableAnalysis: true,
      calibration: readyCal,
      analysisModels: ['classic'],
    }) ?? '',
    /ICA 校准/,
  );

  // 走神分析勾选但未选模型
  assert.match(
    getEegStartBlocker({
      eegChecked: true,
      checkReport: readyReport,
      participantId: 'sub-01',
      recordEeg: true,
      enableAnalysis: true,
      calibration: readyCal,
      analysisModels: [],
    }) ?? '',
    /至少选择一个/,
  );

  // 全部就绪时放行
  assert.equal(
    getEegStartBlocker({
      eegChecked: true,
      checkReport: readyReport,
      participantId: 'sub-01',
      recordEeg: true,
      enableAnalysis: true,
      calibration: readyCal,
      analysisModels: ['classic', 'labram'],
    }),
    null,
  );

  assert.equal(isCalibrationReadyForParticipant(readyCal, 'sub-01'), true);
  assert.equal(isCalibrationReadyForParticipant(readyCal, 'sub-02'), false);
});

test('校准状态、信号质量/缺口文案与错误明细提取', () => {
  assert.equal(formatCalibrationStatusMeta('calibrating').label, '采集校准数据');
  assert.equal(formatCalibrationStatusMeta('ready').tone, 'emerald');
  assert.equal(formatEegQualityReason('warmup'), '滤波器预热中');
  assert.equal(formatEegGapReason('disconnected'), 'DataService TCP 连接中断，正在重试');
  assert.deepEqual(
    extractRecordingFromErrorData({
      recording: { status: 'stopped', fileVerified: false },
    }),
    { status: 'stopped', fileVerified: false },
  );
  assert.equal(extractRecordingFromErrorData(null), null);
});
