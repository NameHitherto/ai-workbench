package interview.guide.infrastructure.http;

/** 基础设施层网络代理查询接口（按作用域解析当前生效代理，避免反向依赖业务模块）。 */
public interface NetworkProxyResolver {

  /**
   * 解析指定作用域当前生效的代理配置。
   *
   * @return 生效的代理配置；未启用或处于直连模式时返回 {@code null}
   */
  ProxyConfig resolveForScope(NetworkProxyScope scope);
}
