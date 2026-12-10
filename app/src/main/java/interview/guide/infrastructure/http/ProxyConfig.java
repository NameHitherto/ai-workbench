package interview.guide.infrastructure.http;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** 不可变代理端点配置，负责校验代理 URL 并转换为 JDK {@link Proxy}。 */
public record ProxyConfig(
    Proxy.Type type,
    String scheme,
    String host,
    int port,
    String normalizedUrl) {

  private static final int MIN_PORT = 1;
  private static final int MAX_PORT = 65535;

  public ProxyConfig {
    if (type == null || type == Proxy.Type.DIRECT) {
      throw new IllegalArgumentException("proxy type must be HTTP or SOCKS");
    }
    if (host == null || host.isBlank()) {
      throw new IllegalArgumentException("proxy host must not be blank");
    }
    if (port < MIN_PORT || port > MAX_PORT) {
      throw new IllegalArgumentException("proxy port out of range: " + port);
    }
  }

  /** 解析并校验代理地址，仅支持 http / socks / socks5，且禁止明文携带账号密码。 */
  public static ProxyConfig parse(String rawUrl) {
    if (rawUrl == null || rawUrl.isBlank()) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, "代理地址不能为空");
    }
    String trimmed = rawUrl.trim();
    URI uri;
    try {
      uri = new URI(trimmed);
    } catch (URISyntaxException e) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "代理地址格式非法，示例：http://127.0.0.1:7890");
    }

    String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
    Proxy.Type proxyType = switch (scheme) {
      case "http" -> Proxy.Type.HTTP;
      case "socks", "socks5" -> Proxy.Type.SOCKS;
      default -> throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          "代理协议仅支持 http:// 或 socks5://（当前为: " + (scheme.isEmpty() ? "空" : scheme) + "）");
    };

    if (uri.getRawUserInfo() != null && !uri.getRawUserInfo().isBlank()) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "暂不支持在代理地址中明文包含用户名和密码");
    }

    String host = uri.getHost();
    if (host == null || host.isBlank()) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "代理地址缺少合法主机名，示例：http://127.0.0.1:7890");
    }

    int port = uri.getPort();
    if (port < MIN_PORT || port > MAX_PORT) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "代理地址必须指定合法端口（1-65535），示例：http://127.0.0.1:7890");
    }

    if ((uri.getRawPath() != null && !uri.getRawPath().isEmpty() && !"/".equals(uri.getRawPath()))
        || uri.getRawQuery() != null
        || uri.getRawFragment() != null) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "代理地址只需填写协议、主机和端口，例如：http://127.0.0.1:7890");
    }

    String normalizedScheme = "socks".equals(scheme) ? "socks5" : scheme;
    String normalizedUrl = normalizedScheme + "://" + host + ":" + port;
    return new ProxyConfig(proxyType, normalizedScheme, host, port, normalizedUrl);
  }

  /** 转换为 JDK {@link Proxy}（使用未解析地址，支持代理端解析目标域名）。 */
  public Proxy toJavaProxy() {
    return new Proxy(type, InetSocketAddress.createUnresolved(host, port));
  }

  public String displayEndpoint() {
    return normalizedUrl;
  }
}
