export type NetworkProxyMode = 'DIRECT' | 'MANUAL';

export interface NetworkProxyScopeStatus {
  code: string;
  name: string;
  description: string;
  supported: boolean;
  enabled: boolean;
}

export interface NetworkProxyConfig {
  mode: NetworkProxyMode;
  proxyUrl: string | null;
  benchmarkDownloadEnabled: boolean;
  scopes: NetworkProxyScopeStatus[];
  testTargetUrl: string;
  updatedAt: string | null;
}

export interface UpdateNetworkProxyRequest {
  mode: NetworkProxyMode;
  proxyUrl: string | null;
  benchmarkDownloadEnabled: boolean;
}

export interface TestNetworkProxyRequest {
  mode: NetworkProxyMode;
  proxyUrl: string | null;
}

export interface NetworkProxyTestResult {
  success: boolean;
  message: string;
  latencyMs: number;
  httpStatus: number | null;
  usedProxy: boolean;
  proxyEndpoint: string | null;
  targetUrl: string;
}
