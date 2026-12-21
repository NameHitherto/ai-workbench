import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Gamepad2,
  Keyboard,
  Radio,
  RotateCcw,
  UserRound,
} from 'lucide-react';
import type { TriggerBindingConfig } from '../../types/benchmarkExperiment';
import {
  DEFAULT_TRIGGER_BINDING,
  formatGamepadButtonLabel,
  formatKeyboardTriggerLabel,
  GAMEPAD_BUTTON_PRESETS,
  isForbiddenTriggerKeyCode,
} from './experimentSessionRecorder';

interface TriggerKeyConfigSectionProps {
  binding: TriggerBindingConfig;
  onChange: (next: TriggerBindingConfig) => void;
  participantId: string;
  onChangeParticipantId: (next: string) => void;
  disabled?: boolean;
}

export default function TriggerKeyConfigSection({
  binding,
  onChange,
  participantId,
  onChangeParticipantId,
  disabled = false,
}: TriggerKeyConfigSectionProps) {
  const [capturingMode, setCapturingMode] = useState<'none' | 'keyboard' | 'gamepad'>('none');
  const [captureHint, setCaptureHint] = useState('');
  const [connectedGamepadNames, setConnectedGamepadNames] = useState<string[]>([]);

  const scanConnectedGamepads = useCallback(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      setConnectedGamepadNames([]);
      return;
    }
    try {
      const pads = navigator.getGamepads() ?? [];
      const names = pads
        .filter((gp): gp is Gamepad => Boolean(gp && gp.connected))
        .map((gp) => gp.id || `Gamepad #${gp.index + 1}`);
      setConnectedGamepadNames(names);
    } catch {
      setConnectedGamepadNames([]);
    }
  }, []);

  useEffect(() => {
    scanConnectedGamepads();
    window.addEventListener('gamepadconnected', scanConnectedGamepads);
    window.addEventListener('gamepaddisconnected', scanConnectedGamepads);
    const timer = window.setInterval(scanConnectedGamepads, 1500);
    return () => {
      window.removeEventListener('gamepadconnected', scanConnectedGamepads);
      window.removeEventListener('gamepaddisconnected', scanConnectedGamepads);
      window.clearInterval(timer);
    };
  }, [scanConnectedGamepads]);

  // 键盘触发键交互式录制
  useEffect(() => {
    if (capturingMode !== 'keyboard' || disabled) {
      return;
    }

    const handleCaptureKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.code === 'Escape' || event.key === 'Escape') {
        setCapturingMode('none');
        setCaptureHint('已取消按键录制（Esc 为系统退出全屏保留键）');
        return;
      }

      if (isForbiddenTriggerKeyCode(event.code, event.key)) {
        setCaptureHint(`按键 ${event.code || event.key} 为浏览器保留键，请换用其他按键`);
        return;
      }

      const nextCode = event.code || event.key;
      const nextKey = event.key || event.code;
      const nextLabel = formatKeyboardTriggerLabel(nextCode, nextKey);

      onChange({
        ...binding,
        keyboard: {
          enabled: true,
          code: nextCode,
          key: nextKey,
          label: nextLabel,
        },
      });
      setCapturingMode('none');
      setCaptureHint(`已绑定键盘触发键：${nextLabel}`);
    };

    window.addEventListener('keydown', handleCaptureKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleCaptureKey, { capture: true });
    };
  }, [capturingMode, disabled, binding, onChange]);

  // 手柄触发键交互式录制
  useEffect(() => {
    if (
      capturingMode !== 'gamepad' ||
      disabled ||
      typeof navigator === 'undefined' ||
      typeof navigator.getGamepads !== 'function'
    ) {
      return;
    }

    const baselinePressed = new Set<string>();
    let initialized = false;
    let rafId = 0;

    const pollCapture = () => {
      let pads: ReadonlyArray<Gamepad | null> = [];
      try {
        pads = navigator.getGamepads() ?? [];
      } catch {
        pads = [];
      }

      for (const gp of pads) {
        if (!gp || !gp.connected) {
          continue;
        }
        for (let idx = 0; idx < gp.buttons.length; idx += 1) {
          const btn = gp.buttons[idx];
          const pressed = Boolean(btn && (btn.pressed || btn.value > 0.5));
          const key = `${gp.index}:${idx}`;

          if (!initialized) {
            if (pressed) {
              baselinePressed.add(key);
            }
            continue;
          }

          if (!pressed) {
            baselinePressed.delete(key);
            continue;
          }

          if (!baselinePressed.has(key)) {
            const label = formatGamepadButtonLabel(idx);
            onChange({
              ...binding,
              gamepad: {
                enabled: true,
                buttonIndex: idx,
                label,
              },
            });
            setConnectedGamepadNames((prev) =>
              prev.length > 0 ? prev : [gp.id || `Gamepad #${gp.index + 1}`],
            );
            setCapturingMode('none');
            setCaptureHint(`已识别并绑定：${label}`);
            return;
          }
        }
      }

      initialized = true;
      rafId = window.requestAnimationFrame(pollCapture);
    };

    const handleCancelEsc = (ev: KeyboardEvent) => {
      if (ev.code === 'Escape' || ev.key === 'Escape') {
        setCapturingMode('none');
        setCaptureHint('已取消手柄按键识别');
      }
    };

    window.addEventListener('keydown', handleCancelEsc);
    rafId = window.requestAnimationFrame(pollCapture);
    return () => {
      window.removeEventListener('keydown', handleCancelEsc);
      window.cancelAnimationFrame(rafId);
    };
  }, [capturingMode, disabled, binding, onChange]);

  const isDefaultKeyboard =
    binding.keyboard.code === DEFAULT_TRIGGER_BINDING.keyboard.code;
  const presetsContainCurrentGamepad = GAMEPAD_BUTTON_PRESETS.some(
    (p) => p.buttonIndex === binding.gamepad.buttonIndex,
  );
  const bothDisabled = !binding.keyboard.enabled && !binding.gamepad.enabled;

  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              异议触发键与被试采集配置
            </span>
            <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-indigo-100/80 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300">
              全程静默无视觉干扰
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            实验期间被试不认可模型分析或答案时按下触发键即可标记该题，实验结束后自动发起复核
          </p>
        </div>

        {/* 可选被试标识 */}
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5">
          <UserRound className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            被试编号
          </span>
          <input
            type="text"
            disabled={disabled}
            value={participantId}
            onChange={(e) => onChangeParticipantId(e.target.value)}
            placeholder="可选，如 sub-01"
            aria-label="被试编号"
            className="w-28 sm:w-32 text-xs font-mono text-slate-800 dark:text-slate-100 bg-transparent focus:outline-none placeholder:text-slate-400"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* 键盘触发键 */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-primary-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                键盘触发键
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-label="启用键盘触发键"
              aria-checked={binding.keyboard.enabled}
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...binding,
                  keyboard: {
                    ...binding.keyboard,
                    enabled: !binding.keyboard.enabled,
                  },
                })
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 cursor-pointer ${
                binding.keyboard.enabled
                  ? 'bg-primary-600'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                  binding.keyboard.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="keyboard-trigger-badge"
              className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border ${
                binding.keyboard.enabled
                  ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200/60 dark:border-slate-800 text-slate-400 line-through'
              }`}
            >
              {binding.keyboard.label}
            </span>

            <div className="flex items-center gap-1.5">
              {!isDefaultKeyboard && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange({
                      ...binding,
                      keyboard: { ...DEFAULT_TRIGGER_BINDING.keyboard },
                    });
                    setCaptureHint('');
                  }}
                  title="恢复默认空格键"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>默认</span>
                </button>
              )}

              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setCaptureHint('');
                  setCapturingMode((prev) => (prev === 'keyboard' ? 'none' : 'keyboard'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  capturingMode === 'keyboard'
                    ? 'bg-amber-50 dark:bg-amber-900/30 border-amber-400 text-amber-700 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Radio
                  className={`w-3.5 h-3.5 ${capturingMode === 'keyboard' ? 'animate-pulse' : ''}`}
                />
                <span>
                  {capturingMode === 'keyboard' ? '请按键（Esc 取消）…' : '录制按键'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* 手柄触发键 */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Gamepad2 className="w-4 h-4 text-indigo-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                手柄触发键
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium truncate ${
                  connectedGamepadNames.length > 0
                    ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                }`}
                title={
                  connectedGamepadNames.length > 0
                    ? connectedGamepadNames.join(' / ')
                    : '连接手柄后按任意手柄键即可被浏览器识别'
                }
              >
                {connectedGamepadNames.length > 0
                  ? `已连接 ${connectedGamepadNames.length} 个手柄`
                  : '待按键唤醒'}
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-label="启用手柄触发键"
              aria-checked={binding.gamepad.enabled}
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...binding,
                  gamepad: {
                    ...binding.gamepad,
                    enabled: !binding.gamepad.enabled,
                  },
                })
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 cursor-pointer ${
                binding.gamepad.enabled
                  ? 'bg-indigo-600'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                  binding.gamepad.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="选择手柄触发按键"
              disabled={disabled || !binding.gamepad.enabled}
              value={binding.gamepad.buttonIndex}
              onChange={(e) => {
                const idx = Number(e.target.value);
                onChange({
                  ...binding,
                  gamepad: {
                    ...binding.gamepad,
                    buttonIndex: idx,
                    label: formatGamepadButtonLabel(idx),
                  },
                });
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-100 disabled:opacity-50 focus:outline-none"
            >
              {GAMEPAD_BUTTON_PRESETS.map((preset) => (
                <option key={preset.buttonIndex} value={preset.buttonIndex}>
                  {preset.label}
                </option>
              ))}
              {!presetsContainCurrentGamepad && (
                <option value={binding.gamepad.buttonIndex}>
                  {binding.gamepad.label}
                </option>
              )}
            </select>

            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setCaptureHint('');
                setCapturingMode((prev) => (prev === 'gamepad' ? 'none' : 'gamepad'));
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                capturingMode === 'gamepad'
                  ? 'bg-amber-50 dark:bg-amber-900/30 border-amber-400 text-amber-700 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Radio
                className={`w-3.5 h-3.5 ${capturingMode === 'gamepad' ? 'animate-pulse' : ''}`}
              />
              <span>
                {capturingMode === 'gamepad' ? '请按手柄键（Esc 取消）…' : '识别手柄键'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {captureHint && (
        <p className="text-xs text-primary-600 dark:text-primary-400 font-medium">
          {captureHint}
        </p>
      )}

      {bothDisabled && (
        <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 rounded-lg px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>当前已关闭键盘与手柄触发输入，本轮实验所有完成题目均将默认作为“认可模型答案”提交复核。</span>
        </div>
      )}
    </div>
  );
}
