import type {
  TriggerBindingConfig,
  TriggerInputSource,
} from '../../types/benchmarkExperiment';

export const DEFAULT_TRIGGER_BINDING: TriggerBindingConfig = {
  keyboard: {
    enabled: true,
    code: 'Space',
    key: ' ',
    label: 'Space（空格键）',
  },
  gamepad: {
    enabled: true,
    buttonIndex: 0,
    label: '手柄按键 B0（A / Cross）',
  },
};

export const GAMEPAD_BUTTON_PRESETS: ReadonlyArray<{
  buttonIndex: number;
  label: string;
}> = [
  { buttonIndex: 0, label: '手柄按键 B0（A / Cross）' },
  { buttonIndex: 1, label: '手柄按键 B1（B / Circle）' },
  { buttonIndex: 2, label: '手柄按键 B2（X / Square）' },
  { buttonIndex: 3, label: '手柄按键 B3（Y / Triangle）' },
  { buttonIndex: 4, label: '手柄按键 B4（LB / L1）' },
  { buttonIndex: 5, label: '手柄按键 B5（RB / R1）' },
  { buttonIndex: 6, label: '手柄按键 B6（LT / L2）' },
  { buttonIndex: 7, label: '手柄按键 B7（RT / R2）' },
  { buttonIndex: -1, label: '任意手柄按键' },
];

const FORBIDDEN_TRIGGER_CODES = new Set([
  'Escape',
  'F11',
  'F12',
  'MetaLeft',
  'MetaRight',
  'ContextMenu',
  'Tab',
]);

const FORBIDDEN_TRIGGER_KEYS = new Set(['Escape', 'F11', 'F12', 'Meta', 'Tab']);

export function isForbiddenTriggerKeyCode(code: string, key?: string): boolean {
  if (code && FORBIDDEN_TRIGGER_CODES.has(code)) {
    return true;
  }
  if (key && FORBIDDEN_TRIGGER_KEYS.has(key)) {
    return true;
  }
  return false;
}

export function formatKeyboardTriggerLabel(code: string, key: string): string {
  if (code === 'Space' || key === ' ') {
    return 'Space（空格键）';
  }
  if (code === 'Enter' || code === 'NumpadEnter') {
    return `${code}（回车键）`;
  }
  if (code.startsWith('Key') && code.length === 4) {
    return `${code}（${code.slice(3).toUpperCase()} 键）`;
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return `${code}（数字 ${code.slice(5)}）`;
  }
  const arrowLabels: Record<string, string> = {
    ArrowUp: 'ArrowUp（方向键 ↑）',
    ArrowDown: 'ArrowDown（方向键 ↓）',
    ArrowLeft: 'ArrowLeft（方向键 ←）',
    ArrowRight: 'ArrowRight（方向键 →）',
  };
  if (arrowLabels[code]) {
    return arrowLabels[code];
  }
  if (code && key && key !== code && key.length === 1) {
    return `${code}（${key.toUpperCase()}）`;
  }
  return code || key || '未知按键';
}

export function formatGamepadButtonLabel(buttonIndex: number): string {
  const matched = GAMEPAD_BUTTON_PRESETS.find((item) => item.buttonIndex === buttonIndex);
  if (matched) {
    return matched.label;
  }
  if (buttonIndex < 0) {
    return '任意手柄按键';
  }
  return `手柄按键 B${buttonIndex}`;
}

export function matchesKeyboardTrigger(
  event: { code?: string; key?: string; repeat?: boolean },
  binding: TriggerBindingConfig,
): boolean {
  if (!binding.keyboard.enabled || event.repeat) {
    return false;
  }
  const eventCode = event.code ?? '';
  const eventKey = event.key ?? '';
  if (isForbiddenTriggerKeyCode(eventCode, eventKey)) {
    return false;
  }
  if (eventCode && binding.keyboard.code) {
    return eventCode === binding.keyboard.code;
  }
  if (eventKey && binding.keyboard.key) {
    if (eventKey.length === 1 && binding.keyboard.key.length === 1) {
      return eventKey.toLowerCase() === binding.keyboard.key.toLowerCase();
    }
    return eventKey === binding.keyboard.key;
  }
  return false;
}

export function matchesGamepadButton(
  buttonIndex: number,
  binding: TriggerBindingConfig,
): boolean {
  if (!binding.gamepad.enabled || buttonIndex < 0) {
    return false;
  }
  if (binding.gamepad.buttonIndex === -1) {
    return true;
  }
  return buttonIndex === binding.gamepad.buttonIndex;
}

export interface TriggerPressInput {
  source: TriggerInputSource;
  code: string;
  keyOrButton: string;
  label: string;
  monoMs?: number;
  gamepadIndex?: number;
  gamepadId?: string;
}
