package interview.guide.infrastructure.http;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 受限的远程数据集流式下载器。
 *
 * <p>安全与资源护栏：
 * <ul>
 *   <li>仅允许 http/https 且命中域名白名单的 URL，防止 SSRF；</li>
 *   <li>禁用自动重定向，逐跳校验重定向目标域名（最多 3 跳）；</li>
 *   <li>强制连接超时与读取超时；</li>
 *   <li>流式落盘到临时文件并同步计算 SHA-256，严格执行字节大小上限。</li>
 * </ul>
 */
@Slf4j
@Component
public class RemoteDatasetDownloader {

  private static final int BUFFER_SIZE = 8192;
  private static final int MAX_REDIRECTS = 3;
  private static final Set<String> ALLOWED_SCHEMES = Set.of("http", "https");
  private static final Set<Integer> REDIRECT_STATUSES = Set.of(301, 302, 303, 307, 308);

  /** 下载策略（由调用方按模块配置构造，避免基础设施层反向依赖业务模块）。 */
  public record DownloadPolicy(
      List<String> allowedHosts,
      Duration connectTimeout,
      Duration readTimeout,
      long maxBytes,
      ProxyConfig proxy) {

    public DownloadPolicy(
        List<String> allowedHosts,
        Duration connectTimeout,
        Duration readTimeout,
        long maxBytes) {
      this(allowedHosts, connectTimeout, readTimeout, maxBytes, null);
    }

    public DownloadPolicy {
      if (allowedHosts == null || allowedHosts.isEmpty()) {
        throw new IllegalArgumentException("allowedHosts must not be empty");
      }
      if (connectTimeout == null || connectTimeout.isNegative() || connectTimeout.isZero()) {
        throw new IllegalArgumentException("connectTimeout must be positive");
      }
      if (readTimeout == null || readTimeout.isNegative() || readTimeout.isZero()) {
        throw new IllegalArgumentException("readTimeout must be positive");
      }
      if (maxBytes <= 0) {
        throw new IllegalArgumentException("maxBytes must be positive");
      }
    }
  }

  /** 代理/直连连通性探测结果。 */
  public record ConnectivityProbeResult(
      boolean success,
      Integer httpStatus,
      long latencyMs,
      boolean usedProxy,
      String resolvedUrl,
      String message) {
  }

  /** 流式下载结果句柄，使用完毕后通过 try-with-resources 自动删除临时文件。 */
  public static final class DownloadedFile implements AutoCloseable {

    private final Path file;
    private final String sha256;
    private final long sizeBytes;
    private final String resolvedUrl;

    public DownloadedFile(Path file, String sha256, long sizeBytes, String resolvedUrl) {
      this.file = file;
      this.sha256 = sha256;
      this.sizeBytes = sizeBytes;
      this.resolvedUrl = resolvedUrl;
    }

    public Path file() {
      return file;
    }

    public String sha256() {
      return sha256;
    }

    public long sizeBytes() {
      return sizeBytes;
    }

    public String resolvedUrl() {
      return resolvedUrl;
    }

    @Override
    public void close() {
      deleteQuietly(file);
    }
  }

  /**
   * 按策略流式下载远程文件到临时文件，并同步计算 SHA-256。
   * 必须在数据库事务外调用。
   */
  public DownloadedFile download(String url, DownloadPolicy policy) {
    Set<String> normalizedHosts = normalizeAllowedHosts(policy.allowedHosts());
    URI currentUri = parseAndValidateUri(url, normalizedHosts);

    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
      HttpURLConnection connection = null;
      try {
        connection = openConnection(currentUri, policy);
        int status = connection.getResponseCode();

        if (REDIRECT_STATUSES.contains(status)) {
          if (hop == MAX_REDIRECTS) {
            throw new BusinessException(
                ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载重定向次数超过上限: " + MAX_REDIRECTS);
          }
          String location = connection.getHeaderField("Location");
          if (location == null || location.isBlank()) {
            throw new BusinessException(
                ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载重定向缺少 Location 响应头");
          }
          URI nextUri = currentUri.resolve(location.trim());
          validateUri(nextUri, normalizedHosts);
          currentUri = nextUri;
          continue;
        }

        if (status < 200 || status >= 300) {
          throw new BusinessException(
              ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载失败，HTTP 状态码: " + status);
        }

        long contentLength = connection.getContentLengthLong();
        if (contentLength > policy.maxBytes()) {
          throw new BusinessException(
              ErrorCode.BENCHMARK_IMPORT_FAILED,
              "远程文件大小超过上限（" + contentLength + " > " + policy.maxBytes() + " 字节）");
        }

        try (InputStream in = connection.getInputStream()) {
          return stageStream(in, policy.maxBytes(), currentUri.toString());
        }
      } catch (BusinessException e) {
        throw e;
      } catch (SocketTimeoutException e) {
        log.warn("[RemoteDatasetDownloader] 下载超时: url={}", currentUri, e);
        throw new BusinessException(
            ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载超时: " + e.getMessage());
      } catch (IOException e) {
        log.warn("[RemoteDatasetDownloader] 下载 I/O 异常: url={}", currentUri, e);
        throw new BusinessException(
            ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载失败: " + e.getMessage());
      } finally {
        if (connection != null) {
          connection.disconnect();
        }
      }
    }

    throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载失败: 超过最大重定向次数");
  }

  /**
   * 将输入流按大小上限落盘为临时文件并同步计算 SHA-256（同时服务于远程下载与本地上传兜底）。
   */
  public DownloadedFile stageStream(InputStream in, long maxBytes, String sourceLabel) {
    Path tempFile = null;
    try {
      tempFile = Files.createTempFile("benchmark-dataset-", ".jsonl");
      MessageDigest digest = createSha256Digest();
      long totalBytes = 0L;
      byte[] buffer = new byte[BUFFER_SIZE];

      try (OutputStream out = Files.newOutputStream(tempFile)) {
        int read;
        while ((read = in.read(buffer)) != -1) {
          totalBytes += read;
          if (totalBytes > maxBytes) {
            throw new BusinessException(
                ErrorCode.BENCHMARK_IMPORT_FAILED,
                "数据集文件超过大小上限（最大 " + maxBytes + " 字节）");
          }
          digest.update(buffer, 0, read);
          out.write(buffer, 0, read);
        }
      }

      if (totalBytes == 0L) {
        throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "数据集文件内容为空");
      }

      String sha256 = HexFormat.of().formatHex(digest.digest());
      return new DownloadedFile(tempFile, sha256, totalBytes, sourceLabel);
    } catch (BusinessException e) {
      deleteQuietly(tempFile);
      throw e;
    } catch (SocketTimeoutException e) {
      deleteQuietly(tempFile);
      log.warn("[RemoteDatasetDownloader] 读取数据流超时: source={}", sourceLabel, e);
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "远程下载读取超时: " + e.getMessage());
    } catch (IOException e) {
      deleteQuietly(tempFile);
      log.warn("[RemoteDatasetDownloader] 写入临时文件失败: source={}", sourceLabel, e);
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "读取数据集内容失败: " + e.getMessage());
    }
  }

  /**
   * 对白名单内的目标地址执行轻量连通性探测（优先 HEAD，遇 405 降级为 Range GET）。
   * 必须在数据库事务外调用。
   */
  public ConnectivityProbeResult probeConnectivity(String url, DownloadPolicy policy) {
    Set<String> normalizedHosts = normalizeAllowedHosts(policy.allowedHosts());
    long startedAt = System.nanoTime();
    boolean expectProxy = policy.proxy() != null;
    URI currentUri;
    try {
      currentUri = parseAndValidateUri(url, normalizedHosts);
    } catch (BusinessException e) {
      return new ConnectivityProbeResult(
          false, null, elapsedMillis(startedAt), expectProxy, url, e.getMessage());
    }

    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
      HttpURLConnection connection = null;
      try {
        connection = openConnection(currentUri, policy, "HEAD");
        int status = connection.getResponseCode();
        if (status == HttpURLConnection.HTTP_BAD_METHOD) {
          connection.disconnect();
          connection = openConnection(currentUri, policy, "GET");
          connection.setRequestProperty("Range", "bytes=0-0");
          status = connection.getResponseCode();
        }

        if (REDIRECT_STATUSES.contains(status)) {
          if (hop == MAX_REDIRECTS) {
            return new ConnectivityProbeResult(
                false,
                status,
                elapsedMillis(startedAt),
                connection.usingProxy() || expectProxy,
                currentUri.toString(),
                "重定向次数超过上限: " + MAX_REDIRECTS);
          }
          String location = connection.getHeaderField("Location");
          if (location == null || location.isBlank()) {
            return new ConnectivityProbeResult(
                false,
                status,
                elapsedMillis(startedAt),
                connection.usingProxy() || expectProxy,
                currentUri.toString(),
                "重定向响应缺少 Location 头");
          }
          URI nextUri = currentUri.resolve(location.trim());
          validateUri(nextUri, normalizedHosts);
          currentUri = nextUri;
          continue;
        }

        boolean ok = status >= 200 && status < 300;
        boolean usedProxy = connection.usingProxy() || expectProxy;
        String msg = ok
            ? (usedProxy ? "代理连接成功" : "直连成功")
            : "目标服务器返回异常状态码: HTTP " + status;
        return new ConnectivityProbeResult(
            ok, status, elapsedMillis(startedAt), usedProxy, currentUri.toString(), msg);
      } catch (BusinessException e) {
        return new ConnectivityProbeResult(
            false,
            null,
            elapsedMillis(startedAt),
            expectProxy,
            currentUri.toString(),
            e.getMessage());
      } catch (SocketTimeoutException e) {
        log.warn("[RemoteDatasetDownloader] 连通性测试超时: url={}", currentUri, e);
        return new ConnectivityProbeResult(
            false,
            null,
            elapsedMillis(startedAt),
            expectProxy,
            currentUri.toString(),
            "连接或读取超时: " + e.getMessage());
      } catch (IOException e) {
        log.warn("[RemoteDatasetDownloader] 连通性测试失败: url={}", currentUri, e);
        return new ConnectivityProbeResult(
            false,
            null,
            elapsedMillis(startedAt),
            expectProxy,
            currentUri.toString(),
            "网络连接失败: " + e.getMessage());
      } finally {
        if (connection != null) {
          connection.disconnect();
        }
      }
    }

    return new ConnectivityProbeResult(
        false,
        null,
        elapsedMillis(startedAt),
        expectProxy,
        currentUri.toString(),
        "连通性测试失败: 超过最大重定向次数");
  }

  private HttpURLConnection openConnection(URI uri, DownloadPolicy policy) throws IOException {
    return openConnection(uri, policy, "GET");
  }

  private HttpURLConnection openConnection(URI uri, DownloadPolicy policy, String method)
      throws IOException {
    Proxy javaProxy = policy.proxy() != null ? policy.proxy().toJavaProxy() : Proxy.NO_PROXY;
    HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection(javaProxy);
    connection.setRequestMethod(method);
    connection.setInstanceFollowRedirects(false);
    connection.setConnectTimeout(Math.toIntExact(policy.connectTimeout().toMillis()));
    connection.setReadTimeout(Math.toIntExact(policy.readTimeout().toMillis()));
    connection.setRequestProperty("Accept", "text/plain, application/json, */*");
    connection.setRequestProperty("User-Agent", "interview-guide-benchmark-downloader/1.0");
    return connection;
  }

  private long elapsedMillis(long startedAtNanos) {
    return Math.max(0L, (System.nanoTime() - startedAtNanos) / 1_000_000L);
  }

  private URI parseAndValidateUri(String url, Set<String> normalizedHosts) {
    if (url == null || url.isBlank()) {
      throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "下载地址不能为空");
    }
    URI uri;
    try {
      uri = new URI(url.trim());
    } catch (URISyntaxException e) {
      throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "下载地址格式非法: " + url);
    }
    validateUri(uri, normalizedHosts);
    return uri;
  }

  private void validateUri(URI uri, Set<String> normalizedHosts) {
    String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
    if (!ALLOWED_SCHEMES.contains(scheme)) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "不支持的下载协议: " + uri.getScheme());
    }
    String host = uri.getHost();
    if (host == null || host.isBlank()) {
      throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "下载地址缺少合法主机名");
    }
    if (!normalizedHosts.contains(host.toLowerCase(Locale.ROOT))) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "下载域名不在白名单内: " + host);
    }
  }

  private Set<String> normalizeAllowedHosts(List<String> allowedHosts) {
    return allowedHosts.stream()
        .filter(h -> h != null && !h.isBlank())
        .map(h -> h.trim().toLowerCase(Locale.ROOT))
        .collect(Collectors.toSet());
  }

  private MessageDigest createSha256Digest() {
    try {
      return MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 algorithm unavailable", e);
    }
  }

  private static void deleteQuietly(Path path) {
    if (path == null) {
      return;
    }
    try {
      Files.deleteIfExists(path);
    } catch (IOException e) {
      log.warn("[RemoteDatasetDownloader] 清理临时文件失败: {}", path, e);
    }
  }
}
