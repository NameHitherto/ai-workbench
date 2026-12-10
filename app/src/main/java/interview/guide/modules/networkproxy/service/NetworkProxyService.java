package interview.guide.modules.networkproxy.service;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.http.NetworkProxyResolver;
import interview.guide.infrastructure.http.NetworkProxyScope;
import interview.guide.infrastructure.http.ProxyConfig;
import interview.guide.infrastructure.http.RemoteDatasetDownloader;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.ConnectivityProbeResult;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadPolicy;
import interview.guide.modules.networkproxy.model.NetworkProxyConfigResponse;
import interview.guide.modules.networkproxy.model.NetworkProxyMode;
import interview.guide.modules.networkproxy.model.NetworkProxyScopeStatusDTO;
import interview.guide.modules.networkproxy.model.NetworkProxySettingEntity;
import interview.guide.modules.networkproxy.model.NetworkProxyTestResponse;
import interview.guide.modules.networkproxy.model.TestNetworkProxyRequest;
import interview.guide.modules.networkproxy.model.UpdateNetworkProxyRequest;
import interview.guide.modules.networkproxy.repository.NetworkProxySettingRepository;
import java.time.Duration;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 系统网络代理配置与解析服务。
 *
 * <p>严格区分作用域：当前仅接入 {@link NetworkProxyScope#BENCHMARK_DOWNLOAD}（Benchmark 远程数据集下载），
 * 不会隐式影响 LLM API 或语音服务的网络连接。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NetworkProxyService implements NetworkProxyResolver {

  private static final Duration PROBE_CONNECT_TIMEOUT = Duration.ofSeconds(8);
  private static final Duration PROBE_READ_TIMEOUT = Duration.ofSeconds(10);
  private static final long PROBE_MAX_BYTES = 1024L * 1024L;
  private static final String PROBE_TARGET_URL = "https://www.google.com";
  private static final List<String> PROBE_ALLOWED_HOSTS = List.of("www.google.com", "google.com");

  private final NetworkProxySettingRepository repository;
  private final RemoteDatasetDownloader remoteDatasetDownloader;

  @Transactional(readOnly = true)
  public NetworkProxyConfigResponse getConfig() {
    NetworkProxySettingEntity entity = loadOrDefaultEntity();
    return toResponse(entity);
  }

  @Transactional
  public NetworkProxyConfigResponse updateConfig(UpdateNetworkProxyRequest request) {
    if (request == null || request.mode() == null) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, "代理配置不能为空");
    }

    String normalizedProxyUrl = null;
    if (request.mode() == NetworkProxyMode.MANUAL) {
      normalizedProxyUrl = ProxyConfig.parse(request.proxyUrl()).normalizedUrl();
    } else if (request.proxyUrl() != null && !request.proxyUrl().isBlank()) {
      normalizedProxyUrl = ProxyConfig.parse(request.proxyUrl()).normalizedUrl();
    }

    NetworkProxySettingEntity entity = repository
        .findById(NetworkProxySettingEntity.SINGLETON_ID)
        .orElseGet(
            () ->
                NetworkProxySettingEntity.builder()
                    .id(NetworkProxySettingEntity.SINGLETON_ID)
                    .build());

    entity.setMode(request.mode());
    entity.setProxyUrl(normalizedProxyUrl);
    entity.setBenchmarkDownloadEnabled(request.benchmarkDownloadEnabled());

    NetworkProxySettingEntity saved = repository.save(entity);
    log.info(
        "[NetworkProxy] 已更新网络代理配置: mode={}, benchmarkDownloadEnabled={}, endpoint={}",
        saved.getMode(),
        saved.isBenchmarkDownloadEnabled(),
        saved.getProxyUrl() == null ? "NONE" : saved.getProxyUrl());
    return toResponse(saved);
  }

  /**
   * 测试指定（或已保存）网络代理配置访问 Google 的连通性。
   * 外部 HTTP 探测严格在数据库事务外执行。
   */
  public NetworkProxyTestResponse testConnectivity(TestNetworkProxyRequest request) {
    NetworkProxyMode mode;
    String rawProxyUrl;

    if (request != null && request.mode() != null) {
      mode = request.mode();
      rawProxyUrl = request.proxyUrl();
    } else {
      NetworkProxySettingEntity saved = loadOrDefaultEntity();
      mode = saved.getMode();
      rawProxyUrl = saved.getProxyUrl();
    }

    ProxyConfig proxy = mode == NetworkProxyMode.MANUAL ? ProxyConfig.parse(rawProxyUrl) : null;
    DownloadPolicy probePolicy = new DownloadPolicy(
        PROBE_ALLOWED_HOSTS,
        PROBE_CONNECT_TIMEOUT,
        PROBE_READ_TIMEOUT,
        PROBE_MAX_BYTES,
        proxy);

    ConnectivityProbeResult result =
        remoteDatasetDownloader.probeConnectivity(PROBE_TARGET_URL, probePolicy);

    return new NetworkProxyTestResponse(
        result.success(),
        result.message(),
        result.latencyMs(),
        result.httpStatus(),
        result.usedProxy(),
        proxy != null ? proxy.displayEndpoint() : null,
        result.resolvedUrl());
  }

  @Override
  @Transactional(readOnly = true)
  public ProxyConfig resolveForScope(NetworkProxyScope scope) {
    if (scope == null) {
      return null;
    }
    NetworkProxySettingEntity entity = loadOrDefaultEntity();
    if (entity.getMode() != NetworkProxyMode.MANUAL) {
      return null;
    }
    boolean scopeEnabled = switch (scope) {
      case BENCHMARK_DOWNLOAD -> entity.isBenchmarkDownloadEnabled();
    };
    if (!scopeEnabled || entity.getProxyUrl() == null || entity.getProxyUrl().isBlank()) {
      return null;
    }
    try {
      return ProxyConfig.parse(entity.getProxyUrl());
    } catch (BusinessException e) {
      log.warn("[NetworkProxy] 已保存的代理地址无效，降级为直连: {}", e.getMessage());
      return null;
    }
  }

  private NetworkProxySettingEntity loadOrDefaultEntity() {
    return repository
        .findById(NetworkProxySettingEntity.SINGLETON_ID)
        .orElseGet(
            () ->
                NetworkProxySettingEntity.builder()
                    .id(NetworkProxySettingEntity.SINGLETON_ID)
                    .mode(NetworkProxyMode.DIRECT)
                    .proxyUrl(null)
                    .benchmarkDownloadEnabled(false)
                    .build());
  }

  private NetworkProxyConfigResponse toResponse(NetworkProxySettingEntity entity) {
    boolean manual = entity.getMode() == NetworkProxyMode.MANUAL;
    List<NetworkProxyScopeStatusDTO> scopes = List.of(
        new NetworkProxyScopeStatusDTO(
            NetworkProxyScope.BENCHMARK_DOWNLOAD.name(),
            "Benchmark 远程数据集下载",
            "从 GitHub 或镜像仓库拉取 LogiQA2.0 等基准测试集时使用",
            true,
            manual && entity.isBenchmarkDownloadEnabled()),
        new NetworkProxyScopeStatusDTO(
            "LLM_API",
            "LLM 模型服务调用",
            "文字面试、简历分析与问答模型请求（当前保持直连，暂未接入代理）",
            false,
            false),
        new NetworkProxyScopeStatusDTO(
            "VOICE_SERVICE",
            "语音服务（ASR / TTS）",
            "实时语音识别与语音合成连接（当前保持直连，暂未接入代理）",
            false,
            false));

    return new NetworkProxyConfigResponse(
        entity.getMode(),
        entity.getProxyUrl(),
        entity.isBenchmarkDownloadEnabled(),
        scopes,
        PROBE_TARGET_URL,
        entity.getUpdatedAt());
  }
}
