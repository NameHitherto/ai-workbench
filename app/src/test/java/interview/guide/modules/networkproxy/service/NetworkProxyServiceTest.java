package interview.guide.modules.networkproxy.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.http.NetworkProxyScope;
import interview.guide.infrastructure.http.ProxyConfig;
import interview.guide.infrastructure.http.RemoteDatasetDownloader;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.ConnectivityProbeResult;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadPolicy;
import interview.guide.modules.networkproxy.model.NetworkProxyConfigResponse;
import interview.guide.modules.networkproxy.model.NetworkProxyMode;
import interview.guide.modules.networkproxy.model.NetworkProxySettingEntity;
import interview.guide.modules.networkproxy.model.NetworkProxyTestResponse;
import interview.guide.modules.networkproxy.model.TestNetworkProxyRequest;
import interview.guide.modules.networkproxy.model.UpdateNetworkProxyRequest;
import interview.guide.modules.networkproxy.repository.NetworkProxySettingRepository;
import java.net.Proxy;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

@DisplayName("网络代理配置与解析服务单元测试")
class NetworkProxyServiceTest {

  private NetworkProxySettingRepository repository;
  private RemoteDatasetDownloader downloader;
  private NetworkProxyService service;

  @BeforeEach
  void setUp() {
    repository = mock(NetworkProxySettingRepository.class);
    downloader = mock(RemoteDatasetDownloader.class);
    service = new NetworkProxyService(repository, downloader);
  }

  @Nested
  @DisplayName("代理地址校验（ProxyConfig）")
  class ProxyConfigValidationTests {

    @Test
    @DisplayName("合法的 http 与 socks5 本地代理地址解析并规范化成功")
    void parsesValidHttpAndSocksProxyUrls() {
      ProxyConfig http = ProxyConfig.parse(" http://127.0.0.1:7890 ");
      assertThat(http.type()).isEqualTo(Proxy.Type.HTTP);
      assertThat(http.host()).isEqualTo("127.0.0.1");
      assertThat(http.port()).isEqualTo(7890);
      assertThat(http.normalizedUrl()).isEqualTo("http://127.0.0.1:7890");

      ProxyConfig socks = ProxyConfig.parse("socks://localhost:7891");
      assertThat(socks.type()).isEqualTo(Proxy.Type.SOCKS);
      assertThat(socks.normalizedUrl()).isEqualTo("socks5://localhost:7891");
    }

    @Test
    @DisplayName("拒绝不支持的协议、缺少端口、含路径或明文账号密码的代理地址")
    void rejectsInvalidProxyUrls() {
      for (String invalid : new String[] {
        "",
        "ftp://127.0.0.1:7890",
        "http://127.0.0.1",
        "http://127.0.0.1:99999",
        "http://user:pass@127.0.0.1:7890",
        "http://127.0.0.1:7890/extra"
      }) {
        assertThatThrownBy(() -> ProxyConfig.parse(invalid))
            .isInstanceOf(BusinessException.class)
            .satisfies(
                ex ->
                    assertThat(((BusinessException) ex).getCode())
                        .isEqualTo(ErrorCode.BAD_REQUEST.getCode()));
      }
    }
  }

  @Nested
  @DisplayName("作用域隔离与配置保存")
  class ConfigAndScopeTests {

    @Test
    @DisplayName("未配置时默认直连，返回明确的作用域清单且仅 Benchmark 标记为已接入")
    void defaultsToDirectWithExplicitScopes() {
      when(repository.findById(NetworkProxySettingEntity.SINGLETON_ID))
          .thenReturn(Optional.empty());

      NetworkProxyConfigResponse config = service.getConfig();

      assertThat(config.mode()).isEqualTo(NetworkProxyMode.DIRECT);
      assertThat(config.benchmarkDownloadEnabled()).isFalse();
      assertThat(config.scopes()).hasSize(3);
      assertThat(config.scopes().get(0).code()).isEqualTo("BENCHMARK_DOWNLOAD");
      assertThat(config.scopes().get(0).supported()).isTrue();
      assertThat(config.scopes().get(0).enabled()).isFalse();
      assertThat(config.scopes().get(1).supported()).isFalse();
      assertThat(config.scopes().get(2).supported()).isFalse();
      assertThat(service.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD)).isNull();
    }

    @Test
    @DisplayName("手动代理模式且勾选 Benchmark 作用域时解析出代理，取消勾选或直连时返回 null")
    void resolvesProxyOnlyWhenManualAndScopeEnabled() {
      NetworkProxySettingEntity manualEnabled = NetworkProxySettingEntity.builder()
          .id(NetworkProxySettingEntity.SINGLETON_ID)
          .mode(NetworkProxyMode.MANUAL)
          .proxyUrl("http://127.0.0.1:7890")
          .benchmarkDownloadEnabled(true)
          .build();
      when(repository.findById(NetworkProxySettingEntity.SINGLETON_ID))
          .thenReturn(Optional.of(manualEnabled));

      ProxyConfig resolved = service.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD);
      assertThat(resolved).isNotNull();
      assertThat(resolved.normalizedUrl()).isEqualTo("http://127.0.0.1:7890");

      manualEnabled.setBenchmarkDownloadEnabled(false);
      assertThat(service.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD)).isNull();

      manualEnabled.setBenchmarkDownloadEnabled(true);
      manualEnabled.setMode(NetworkProxyMode.DIRECT);
      assertThat(service.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD)).isNull();
    }

    @Test
    @DisplayName("更新配置为 MANUAL 时校验并保存规范化代理地址")
    void updatesConfigAndNormalizesProxyUrl() {
      when(repository.findById(NetworkProxySettingEntity.SINGLETON_ID))
          .thenReturn(Optional.empty());
      when(repository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

      NetworkProxyConfigResponse updated = service.updateConfig(
          new UpdateNetworkProxyRequest(NetworkProxyMode.MANUAL, " http://127.0.0.1:7890 ", true));

      assertThat(updated.mode()).isEqualTo(NetworkProxyMode.MANUAL);
      assertThat(updated.proxyUrl()).isEqualTo("http://127.0.0.1:7890");
      assertThat(updated.benchmarkDownloadEnabled()).isTrue();
      assertThat(updated.scopes().get(0).enabled()).isTrue();
    }
  }

  @Nested
  @DisplayName("连通性测试")
  class ConnectivityTestTests {

    @Test
    @DisplayName("测试未保存的候选代理配置时将代理传入下载器探测 Google 连通性")
    void testsCandidateProxyBeforeSaving() {
      String expectedUrl = "https://www.google.com";
      when(downloader.probeConnectivity(eq(expectedUrl), any(DownloadPolicy.class)))
          .thenReturn(
              new ConnectivityProbeResult(true, 200, 128L, true, expectedUrl, "代理连接成功"));

      NetworkProxyTestResponse result = service.testConnectivity(
          new TestNetworkProxyRequest(NetworkProxyMode.MANUAL, "http://127.0.0.1:7890"));

      assertThat(result.success()).isTrue();
      assertThat(result.usedProxy()).isTrue();
      assertThat(result.httpStatus()).isEqualTo(200);
      assertThat(result.proxyEndpoint()).isEqualTo("http://127.0.0.1:7890");

      ArgumentCaptor<DownloadPolicy> policyCaptor = ArgumentCaptor.forClass(DownloadPolicy.class);
      verify(downloader).probeConnectivity(eq(expectedUrl), policyCaptor.capture());
      assertThat(policyCaptor.getValue().proxy()).isNotNull();
      assertThat(policyCaptor.getValue().proxy().normalizedUrl()).isEqualTo("http://127.0.0.1:7890");
    }
  }
}
