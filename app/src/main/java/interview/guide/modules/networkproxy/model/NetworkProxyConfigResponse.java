package interview.guide.modules.networkproxy.model;

import java.time.LocalDateTime;
import java.util.List;

/** 网络代理配置响应（明确展示当前模式、代理地址及各作用域接入状态）。 */
public record NetworkProxyConfigResponse(
    NetworkProxyMode mode,
    String proxyUrl,
    boolean benchmarkDownloadEnabled,
    List<NetworkProxyScopeStatusDTO> scopes,
    String testTargetUrl,
    LocalDateTime updatedAt) {
}
