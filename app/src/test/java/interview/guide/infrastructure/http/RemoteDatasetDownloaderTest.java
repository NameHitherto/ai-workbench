package interview.guide.infrastructure.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.ConnectivityProbeResult;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadPolicy;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadedFile;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

@DisplayName("受限远程数据集下载器单元测试")
class RemoteDatasetDownloaderTest {

  private static HttpServer server;
  private static ThreadPoolExecutor serverExecutor;
  private static String baseUrl;

  private final RemoteDatasetDownloader downloader = new RemoteDatasetDownloader();

  @BeforeAll
  static void startServer() throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    serverExecutor = new ThreadPoolExecutor(
        2, 4, 10, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
    server.setExecutor(serverExecutor);

    server.createContext("/ok.jsonl", exchange -> {
      byte[] body = "{\"id\":1}\n{\"id\":2}\n".getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, body.length);
      try (OutputStream out = exchange.getResponseBody()) {
        out.write(body);
      }
    });

    server.createContext("/redirect-ok", exchange -> {
      exchange.getResponseHeaders().set("Location", "/ok.jsonl");
      exchange.sendResponseHeaders(302, -1);
      exchange.close();
    });

    server.createContext("/redirect-evil", exchange -> {
      exchange.getResponseHeaders().set("Location", "http://evil.example.invalid/payload");
      exchange.sendResponseHeaders(302, -1);
      exchange.close();
    });

    server.createContext("/chunked-oversize", exchange -> {
      byte[] chunk = "0123456789abcdef".getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(200, 0); // chunked encoding，无 Content-Length
      try (OutputStream out = exchange.getResponseBody()) {
        for (int i = 0; i < 8; i++) {
          out.write(chunk);
        }
      }
    });

    server.createContext("/slow-body", exchange -> {
      exchange.sendResponseHeaders(200, 0);
      try (OutputStream out = exchange.getResponseBody()) {
        out.write("{\"id\":1}\n".getBytes(StandardCharsets.UTF_8));
        out.flush();
        try {
          Thread.sleep(1500);
        } catch (InterruptedException ignored) {
          Thread.currentThread().interrupt();
        }
      } catch (IOException ignored) {
        // 客户端超时关闭连接后忽略服务端写入异常
      }
    });

    server.createContext("/not-found", exchange -> {
      exchange.sendResponseHeaders(404, -1);
      exchange.close();
    });

    server.start();
    baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
  }

  @AfterAll
  static void stopServer() {
    if (server != null) {
      server.stop(0);
    }
    if (serverExecutor != null) {
      serverExecutor.shutdownNow();
    }
  }

  @Nested
  @DisplayName("正常流式下载与临时文件生命周期")
  class SuccessTests {

    @Test
    @DisplayName("命中白名单时流式落盘、准确计算 SHA-256，且 close 后清理临时文件")
    void downloadsComputesSha256AndCleansUp() throws Exception {
      DownloadPolicy policy = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofSeconds(2), 1024);
      String expected = "{\"id\":1}\n{\"id\":2}\n";
      String expectedSha = HexFormat.of().formatHex(
          MessageDigest.getInstance("SHA-256").digest(expected.getBytes(StandardCharsets.UTF_8)));

      Path tempPath;
      try (DownloadedFile downloaded = downloader.download(baseUrl + "/ok.jsonl", policy)) {
        tempPath = downloaded.file();
        assertThat(Files.exists(tempPath)).isTrue();
        assertThat(Files.readString(tempPath, StandardCharsets.UTF_8)).isEqualTo(expected);
        assertThat(downloaded.sha256()).isEqualTo(expectedSha);
        assertThat(downloaded.sizeBytes()).isEqualTo(expected.length());
      }
      assertThat(Files.exists(tempPath)).isFalse();
    }

    @Test
    @DisplayName("允许同白名单域名内的 302 重定向")
    void followsAllowlistedRedirect() {
      DownloadPolicy policy = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofSeconds(2), 1024);

      try (DownloadedFile downloaded = downloader.download(baseUrl + "/redirect-ok", policy)) {
        assertThat(downloaded.resolvedUrl()).endsWith("/ok.jsonl");
        assertThat(downloaded.sizeBytes()).isGreaterThan(0);
      }
    }
  }

  @Nested
  @DisplayName("SSRF 白名单、大小上限与超时护栏")
  class GuardrailTests {

    @Test
    @DisplayName("拒绝非白名单域名、非 http(s) 协议及跨白名单重定向")
    void rejectsDisallowedHostsAndRedirects() {
      DownloadPolicy policy = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofSeconds(2), 1024);

      assertImportFailed(
          () -> downloader.download("https://evil.example.invalid/data.txt", policy), "白名单");
      assertImportFailed(
          () -> downloader.download("file:///etc/passwd", policy), "协议");
      assertImportFailed(
          () -> downloader.download(baseUrl + "/redirect-evil", policy), "白名单");
    }

    @Test
    @DisplayName("超过 maxBytes（即使 chunked 无 Content-Length）时中断下载并报错")
    void rejectsOversizeChunkedStream() {
      DownloadPolicy smallLimit = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofSeconds(2), 32);

      assertImportFailed(
          () -> downloader.download(baseUrl + "/chunked-oversize", smallLimit), "大小上限");
    }

    @Test
    @DisplayName("读取响应体超时或 HTTP 404 时抛出 BENCHMARK_IMPORT_FAILED")
    void failsOnReadTimeoutAndHttpError() {
      DownloadPolicy shortTimeout = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofMillis(200), 1024);

      assertImportFailed(
          () -> downloader.download(baseUrl + "/slow-body", shortTimeout), "超时");
      assertImportFailed(
          () -> downloader.download(baseUrl + "/not-found", shortTimeout), "404");
    }
  }

  @Nested
  @DisplayName("显式代理转发与连通性探测")
  class ProxyAndProbeTests {

    @Test
    @DisplayName("配置 HTTP 代理时通过代理服务器完成白名单域名下载与连通性探测")
    void downloadsAndProbesThroughExplicitHttpProxy() throws Exception {
      ProxyConfig localProxy = ProxyConfig.parse("http://127.0.0.1:" + server.getAddress().getPort());
      DownloadPolicy policy = new DownloadPolicy(
          List.of("proxy-target.example"),
          Duration.ofSeconds(2),
          Duration.ofSeconds(2),
          1024,
          localProxy);

      try (DownloadedFile downloaded =
          downloader.download("http://proxy-target.example/ok.jsonl", policy)) {
        assertThat(downloaded.sizeBytes()).isGreaterThan(0);
      }

      ConnectivityProbeResult probe =
          downloader.probeConnectivity("http://proxy-target.example/ok.jsonl", policy);
      assertThat(probe.success()).isTrue();
      assertThat(probe.httpStatus()).isEqualTo(200);
      assertThat(probe.usedProxy()).isTrue();
    }

    @Test
    @DisplayName("直连连通性探测返回 HTTP 状态与耗时，且遵循白名单拦截")
    void probesDirectConnectivityAndEnforcesWhitelist() {
      DownloadPolicy directPolicy = new DownloadPolicy(
          List.of("127.0.0.1"), Duration.ofSeconds(2), Duration.ofSeconds(2), 1024);

      ConnectivityProbeResult ok = downloader.probeConnectivity(baseUrl + "/ok.jsonl", directPolicy);
      assertThat(ok.success()).isTrue();
      assertThat(ok.httpStatus()).isEqualTo(200);
      assertThat(ok.usedProxy()).isFalse();

      ConnectivityProbeResult blocked =
          downloader.probeConnectivity("https://evil.example.invalid/README.md", directPolicy);
      assertThat(blocked.success()).isFalse();
      assertThat(blocked.message()).contains("白名单");
    }
  }

  private void assertImportFailed(Runnable action, String expectedKeyword) {
    assertThatThrownBy(action::run)
        .isInstanceOf(BusinessException.class)
        .satisfies(
            ex -> {
              BusinessException be = (BusinessException) ex;
              assertThat(be.getCode()).isEqualTo(ErrorCode.BENCHMARK_IMPORT_FAILED.getCode());
              assertThat(be.getMessage()).contains(expectedKeyword);
            });
  }
}
