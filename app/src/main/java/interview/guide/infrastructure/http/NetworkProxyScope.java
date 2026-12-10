package interview.guide.infrastructure.http;

/** 网络代理作用域定义（显式区分生效范围，避免误影响其他外部调用）。 */
public enum NetworkProxyScope {
  /** 基准测试远程数据集下载（如从 GitHub 拉取 LogiQA2.0）。 */
  BENCHMARK_DOWNLOAD
}
