import { useEffect, useRef } from 'react';
import type { TriggerBindingConfig } from '../../types/benchmarkExperiment';
import {
  formatGamepadButtonLabel,
  formatKeyboardTriggerLabel,
  matchesGamepadButton,
  matchesKeyboardTrigger,
  type TriggerPressInput,
} from './experimentSessionRecorder';

export interface UseExperimentTriggerInputOptions {
  enabled: boolean;
  binding: TriggerBindingConfig;
  onTrigger: (press: TriggerPressInput) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function useExperimentTriggerInput({
  enabled,
  binding,
  onTrigger,
}: UseExperimentTriggerInputOptions): void {
  const bindingRef = useRef(binding);
  bindingRef.current = binding;

  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;

  // 键盘触发监听：捕获阶段拦截，避免触发聚焦按钮点击或长文本滚动，且不产生任何 React 状态更新
  useEffect(() => {
    if (!enabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }
      const currentBinding = bindingRef.current;
      if (!matchesKeyboardTrigger(event, currentBinding)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const nowMono = performance.now();
      const rawTimeStamp = event.timeStamp;
      const monoMs =
        typeof rawTimeStamp === 'number' &&
        Number.isFinite(rawTimeStamp) &&
        rawTimeStamp > 0 &&
        rawTimeStamp <= nowMono + 100
          ? rawTimeStamp
          : nowMono;

      const code = event.code || currentBinding.keyboard.code;
      const key = event.key || currentBinding.keyboard.key;

      onTriggerRef.current({
        source: 'keyboard',
        code,
        keyOrButton: key,
        label: formatKeyboardTriggerLabel(code, key),
        monoMs,
      });
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [enabled]);

  // 手柄触发监听：Web Gamepad API 无按钮 DOM 事件，采用 rAF 帧轮询 + 上升沿检测
  useEffect(() => {
    if (
      !enabled ||
      !binding.gamepad.enabled ||
      typeof navigator === 'undefined' ||
      typeof navigator.getGamepads !== 'function'
    ) {
      return;
    }

    const prevPressed = new Map<string, boolean>();
    let isFirstScan = true;
    let rafId = 0;

    const pollGamepads = () => {
      const currentBinding = bindingRef.current;
      if (currentBinding.gamepad.enabled) {
        let gamepads: ReadonlyArray<Gamepad | null> = [];
        try {
          gamepads = navigator.getGamepads() ?? [];
        } catch {
          gamepads = [];
        }

        const nowMono = performance.now();
        for (const gp of gamepads) {
          if (!gp || !gp.connected) {
            continue;
          }
          for (let btnIdx = 0; btnIdx < gp.buttons.length; btnIdx += 1) {
            const btn = gp.buttons[btnIdx];
            const isPressed = Boolean(btn && (btn.pressed || btn.value > 0.5));
            const stateKey = `${gp.index}:${btnIdx}`;
            const wasPressed = prevPressed.get(stateKey) ?? false;
            prevPressed.set(stateKey, isPressed);

            // 首帧仅记录初始按压基线，防止进入实验前未松开的按键误触发首题
            if (!isFirstScan && !wasPressed && isPressed) {
              if (matchesGamepadButton(btnIdx, currentBinding)) {
                onTriggerRef.current({
                  source: 'gamepad',
                  code: `GamepadButton${btnIdx}`,
                  keyOrButton: `B${btnIdx}`,
                  label: formatGamepadButtonLabel(btnIdx),
                  monoMs: nowMono,
                  gamepadIndex: gp.index,
                  gamepadId: gp.id || undefined,
                });
              }
            }
          }
        }
        isFirstScan = false;
      }

      rafId = window.requestAnimationFrame(pollGamepads);
    };

    rafId = window.requestAnimationFrame(pollGamepads);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [enabled, binding.gamepad.enabled]);
}
