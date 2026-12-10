package interview.guide.modules.networkproxy.model;

/** 单个业务作用域的代理接入与生效状态描述。 */
public record NetworkProxyScopeStatusDTO(
    String code,
    String name,
    String description,
    boolean supported,
    boolean enabled) {
}
