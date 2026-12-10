package interview.guide.modules.networkproxy.model;

/** 网络代理连通性测试响应。 */
public record NetworkProxyTestResponse(
    boolean success,
    String message,
    long latencyMs,
    Integer httpStatus,
    boolean usedProxy,
    String proxyEndpoint,
    String targetUrl) {
}
