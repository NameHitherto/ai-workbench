import { request } from './request';
import type {
  NetworkProxyConfig,
  NetworkProxyTestResult,
  TestNetworkProxyRequest,
  UpdateNetworkProxyRequest,
} from '../types/networkProxy';

export const networkProxyApi = {
  getConfig: () =>
    request.get<NetworkProxyConfig>('/api/settings/network-proxy'),

  updateConfig: (data: UpdateNetworkProxyRequest) =>
    request.put<NetworkProxyConfig>('/api/settings/network-proxy', data),

  testConnectivity: (data?: TestNetworkProxyRequest) =>
    request.post<NetworkProxyTestResult>('/api/settings/network-proxy/test', data),
};
