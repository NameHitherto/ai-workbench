package interview.guide.modules.networkproxy.controller;

import interview.guide.common.annotation.RateLimit;
import interview.guide.common.result.Result;
import interview.guide.modules.networkproxy.model.NetworkProxyConfigResponse;
import interview.guide.modules.networkproxy.model.NetworkProxyTestResponse;
import interview.guide.modules.networkproxy.model.TestNetworkProxyRequest;
import interview.guide.modules.networkproxy.model.UpdateNetworkProxyRequest;
import interview.guide.modules.networkproxy.service.NetworkProxyService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 系统网络代理设置控制器（支持直连/自定义代理、显式作用域区分与连通性测试）。 */
@RestController
@RequestMapping("/api/settings/network-proxy")
@RequiredArgsConstructor
@Tag(name = "系统网络代理设置", description = "管理本地/自定义网络代理、作用域开关及目标仓库连通性测试")
public class NetworkProxyController {

  private final NetworkProxyService networkProxyService;

  @GetMapping
  @Operation(summary = "获取当前网络代理配置及各作用域接入状态")
  @RateLimit(dimension = RateLimit.Dimension.GLOBAL, count = 30)
  public Result<NetworkProxyConfigResponse> getConfig() {
    return Result.success(networkProxyService.getConfig());
  }

  @PutMapping
  @Operation(summary = "更新网络代理配置")
  @RateLimit(dimension = RateLimit.Dimension.GLOBAL, count = 10)
  public Result<NetworkProxyConfigResponse> updateConfig(
      @RequestBody @Valid UpdateNetworkProxyRequest request) {
    return Result.success(networkProxyService.updateConfig(request));
  }

  @PostMapping("/test")
  @Operation(summary = "测试网络代理或直连访问 Google 的连通性")
  @RateLimit(dimension = RateLimit.Dimension.GLOBAL, count = 10)
  public Result<NetworkProxyTestResponse> testConnectivity(
      @RequestBody(required = false) TestNetworkProxyRequest request) {
    return Result.success(networkProxyService.testConnectivity(request));
  }
}
