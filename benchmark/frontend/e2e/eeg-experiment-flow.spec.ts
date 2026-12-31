import { expect, test } from '@playwright/test';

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
