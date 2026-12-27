import { expect, test as base } from '@playwright/test';

export { expect, type Page, type Route } from '@playwright/test';

// 业务场景独立模拟单人模式，认证配置失败由 auth-config.spec.ts 单独覆盖。
export const test = base.extend({
  page: async ({ page }, use) => {
    if (process.env.E2E_EXPERIMENT === '1') {
      const platformRequests: string[] = [];
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith('/api/')) platformRequests.push(path);
      });
      await use(page);
      expect(platformRequests).toEqual([]);
      return;
    }
    await page.route('**/api/auth/config', route => route.fulfill({
      json: { code: 200, message: 'success', data: { authEnabled: false, registrationEnabled: false } },
    }));
    await use(page);
  },
});
