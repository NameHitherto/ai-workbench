import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle,
  Globe,
  Loader2,
  Plug,
  RefreshCw,
  Save,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { networkProxyApi } from '../../api/networkProxy';
import { getErrorMessage } from '../../api/request';
import type {
  NetworkProxyConfig,
  NetworkProxyMode,
  NetworkProxyTestResult,
} from '../../types/networkProxy';
import { formatDateTime } from '../../utils/date';

interface NetworkProxySectionProps {
  onToast: (message: string, type?: 'success' | 'error') => void;
}

export default function NetworkProxySection({ onToast }: NetworkProxySectionProps) {
  const [config, setConfig] = useState<NetworkProxyConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [mode, setMode] = useState<NetworkProxyMode>('DIRECT');
  const [proxyUrl, setProxyUrl] = useState('');
  const [benchmarkDownloadEnabled, setBenchmarkDownloadEnabled] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<NetworkProxyTestResult | null>(null);

  const applyConfig = useCallback((next: NetworkProxyConfig) => {
    setConfig(next);
    setMode(next.mode);
    setProxyUrl(next.proxyUrl ?? '');
    setBenchmarkDownloadEnabled(next.benchmarkDownloadEnabled);
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await networkProxyApi.getConfig();
      applyConfig(data);
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [applyConfig]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleModeChange = (nextMode: NetworkProxyMode) => {
    setMode(nextMode);
    setTestResult(null);
    // 首次从直连切到自定义代理时，默认勾选当前唯一已接入的 Benchmark 作用域
    if (nextMode === 'MANUAL' && !benchmarkDownloadEnabled) {
      setBenchmarkDownloadEnabled(true);
    }
  };

  const trimmedProxyUrl = proxyUrl.trim();
  const isDirty =
    config != null &&
    (mode !== config.mode ||
      trimmedProxyUrl !== (config.proxyUrl ?? '') ||
      benchmarkDownloadEnabled !== config.benchmarkDownloadEnabled);

  const handleSave = async () => {
    if (mode === 'MANUAL' && !trimmedProxyUrl) {
      onToast('请输入本地或自定义代理地址，例如 http://127.0.0.1:7890', 'error');
      return;
    }

    setSaving(true);
    try {
      const saved = await networkProxyApi.updateConfig({
        mode,
        proxyUrl: trimmedProxyUrl || null,
        benchmarkDownloadEnabled,
      });
      applyConfig(saved);
      onToast('网络代理配置已保存');
    } catch (err) {
      onToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (mode === 'MANUAL' && !trimmedProxyUrl) {
      onToast('请先填写代理地址再测试连通性', 'error');
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const result = await networkProxyApi.testConnectivity({
        mode,
        proxyUrl: trimmedProxyUrl || null,
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        success: false,
        message: getErrorMessage(err),
        latencyMs: 0,
        httpStatus: null,
        usedProxy: mode === 'MANUAL',
        proxyEndpoint: mode === 'MANUAL' ? trimmedProxyUrl : null,
        targetUrl: config?.testTargetUrl ?? '',
      });
    } finally {
      setTesting(false);
    }
  };

  const manualMode = mode === 'MANUAL';

  return (
    <div className="mt-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-800 dark:text-white">网络代理</h2>
        {config?.updatedAt && (
          <span className="text-xs text-slate-400 dark:text-slate-500">
            上次更新：{formatDateTime(config.updatedAt)}
          </span>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-primary-500" />
          </div>
        ) : loadError ? (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-red-50 px-4 py-3 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">
            <div className="flex items-center gap-2">
              <XCircle className="h-4 w-4 shrink-0" />
              <span>加载网络代理配置失败：{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadConfig()}
              className="rounded-md bg-white px-2.5 py-1 font-medium text-red-700 shadow-xs hover:bg-red-50 dark:bg-slate-800 dark:text-red-300"
            >
              重试
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* 顶部标题与状态徽章 */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300">
                  <Globe className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-800 dark:text-white">
                  出站连接方式
                </h3>
              </div>

              <span
                className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ${
                  manualMode && benchmarkDownloadEnabled
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                }`}
              >
                <Plug className="h-3 w-3" />
                {manualMode
                  ? benchmarkDownloadEnabled
                    ? '代理已启用（Benchmark）'
                    : '自定义代理（未启用作用域）'
                  : '默认直连'}
              </span>
            </div>

            {/* 连接模式选择 */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <button
                type="button"
                onClick={() => handleModeChange('DIRECT')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  !manualMode
                    ? 'border-primary-400 bg-primary-50/60 ring-1 ring-primary-400/40 dark:border-primary-500 dark:bg-primary-900/20'
                    : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/30 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-800 dark:text-white">
                    直连（默认）
                  </span>
                  <span
                    className={`h-4 w-4 rounded-full border-2 ${
                      !manualMode
                        ? 'border-primary-600 bg-primary-600 shadow-[inset_0_0_0_3px_white]'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleModeChange('MANUAL')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  manualMode
                    ? 'border-primary-400 bg-primary-50/60 ring-1 ring-primary-400/40 dark:border-primary-500 dark:bg-primary-900/20'
                    : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/30 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-800 dark:text-white">
                    本地 / 自定义代理
                  </span>
                  <span
                    className={`h-4 w-4 rounded-full border-2 ${
                      manualMode
                        ? 'border-primary-600 bg-primary-600 shadow-[inset_0_0_0_3px_white]'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                </div>
              </button>
            </div>

            {/* 代理地址输入框 */}
            {manualMode && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  代理地址 <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={proxyUrl}
                  onChange={(e) => {
                    setProxyUrl(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder="例如: http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 dark:border-slate-600 dark:bg-slate-700 dark:text-white"
                />
              </div>
            )}

            {/* 作用域区分区 */}
            <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-900/30">
              <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <ShieldCheck className="h-4 w-4 text-primary-500" />
                <span>代理生效作用域</span>
              </div>

              <div className="space-y-2.5">
                {(config?.scopes ?? []).map((scope) => {
                  const isBenchmark = scope.code === 'BENCHMARK_DOWNLOAD';
                  const checked = isBenchmark && manualMode && benchmarkDownloadEnabled;

                  return (
                    <label
                      key={scope.code}
                      className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                        scope.supported
                          ? 'cursor-pointer border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800/80'
                          : 'cursor-not-allowed border-slate-100 bg-slate-100/60 opacity-70 dark:border-slate-800 dark:bg-slate-900/40'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!scope.supported || !manualMode}
                          onChange={(e) => {
                            if (isBenchmark) {
                              setBenchmarkDownloadEnabled(e.target.checked);
                            }
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {scope.name}
                            </span>
                            {scope.supported ? (
                              <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                                已接入
                              </span>
                            ) : (
                              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-slate-700 dark:text-slate-400">
                                暂未接入 · 保持直连
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                            {scope.description}
                          </p>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* 连通性测试结果 */}
            {testResult && (
              <div
                className={`rounded-xl px-3.5 py-3 text-xs ${
                  testResult.success
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-900/20 dark:text-emerald-200'
                    : 'border border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-900/20 dark:text-red-300'
                }`}
              >
                <div className="flex items-start gap-2">
                  {testResult.success ? (
                    <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div className="min-w-0 space-y-1">
                    <div className="font-medium">
                      {testResult.message}
                      {testResult.httpStatus != null && `（HTTP ${testResult.httpStatus}）`}
                      {testResult.latencyMs > 0 && ` · ${testResult.latencyMs} ms`}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] opacity-80 font-mono break-all">
                      <span>
                        出口：{testResult.usedProxy ? testResult.proxyEndpoint || '代理' : '直连'}
                      </span>
                      {testResult.targetUrl && <span>目标：{testResult.targetUrl}</span>}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 操作栏 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing || saving || (manualMode && !trimmedProxyUrl)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-800/60 dark:bg-blue-900/20 dark:text-blue-300 dark:hover:bg-blue-900/30"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>连通性测试</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || testing || !isDirty || (manualMode && !trimmedProxyUrl)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-600 px-4 text-xs font-medium text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>保存配置</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
