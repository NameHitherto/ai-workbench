package interview.guide.modules.networkproxy.model;

/** 网络代理模式。 */
public enum NetworkProxyMode {
  /** 默认直连，不使用任何代理。 */
  DIRECT,
  /** 使用用户配置的自定义/本地代理地址。 */
  MANUAL
}
