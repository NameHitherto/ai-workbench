package interview.guide.modules.networkproxy.model;

/** 网络代理连通性测试请求（允许在保存前先测试表单中的候选配置）。 */
public record TestNetworkProxyRequest(
    NetworkProxyMode mode,
    String proxyUrl) {
}
