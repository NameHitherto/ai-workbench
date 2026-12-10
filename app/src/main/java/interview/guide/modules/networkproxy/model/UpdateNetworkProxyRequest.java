package interview.guide.modules.networkproxy.model;

import jakarta.validation.constraints.NotNull;

/** 更新网络代理配置请求。 */
public record UpdateNetworkProxyRequest(
    @NotNull(message = "代理模式不能为空") NetworkProxyMode mode,
    String proxyUrl,
    boolean benchmarkDownloadEnabled) {
}
