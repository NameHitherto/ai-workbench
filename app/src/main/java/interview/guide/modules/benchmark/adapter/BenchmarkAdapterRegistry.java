package interview.guide.modules.benchmark.adapter;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** 基准适配器注册表，按基准编码统一索引所有已接入的基准实现。 */
@Component
public class BenchmarkAdapterRegistry {

  private final Map<String, BenchmarkAdapter> adaptersByCode;

  public BenchmarkAdapterRegistry(List<BenchmarkAdapter> adapters) {
    Map<String, BenchmarkAdapter> map = new LinkedHashMap<>();
    if (adapters != null) {
      for (BenchmarkAdapter adapter : adapters) {
        String code = adapter.code();
        if (map.containsKey(code)) {
          throw new IllegalStateException("Duplicate BenchmarkAdapter code: " + code);
        }
        map.put(code, adapter);
      }
    }
    this.adaptersByCode = Collections.unmodifiableMap(map);
  }

  public List<BenchmarkAdapter> listAll() {
    return new ArrayList<>(adaptersByCode.values());
  }

  public BenchmarkAdapter getRequired(String benchmarkCode) {
    BenchmarkAdapter adapter = adaptersByCode.get(benchmarkCode);
    if (adapter == null) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_DATASET_NOT_FOUND, "未注册的基准测试类型: " + benchmarkCode);
    }
    return adapter;
  }

  public DatasetDescriptor getRequiredDataset(
      String benchmarkCode, String task, String language, String split) {
    BenchmarkAdapter adapter = getRequired(benchmarkCode);
    return adapter.datasets().stream()
        .filter(
            d ->
                d.task().equals(task)
                    && d.language().equals(language)
                    && d.split().equals(split))
        .findFirst()
        .orElseThrow(
            () ->
                new BusinessException(
                    ErrorCode.BENCHMARK_DATASET_NOT_FOUND,
                    "未找到基准数据集定义: "
                        + benchmarkCode
                        + "/"
                        + task
                        + "/"
                        + language
                        + "/"
                        + split));
  }
}
