import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_TRIGGER_BINDING,
  isForbiddenTriggerKeyCode,
  matchesGamepadButton,
  matchesKeyboardTrigger,
} from './experimentSessionRecorder.ts';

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
