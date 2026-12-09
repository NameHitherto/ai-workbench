package interview.guide.modules.benchmark.adapter;

import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * 基准测试适配器接口。
 *
 * <p>新增基准（如 MMLU、GSM8K、C-Eval）只需实现该接口并注册为 Spring Bean，无需改动表结构与通用流程。
 */
public interface BenchmarkAdapter {

  String code();

  String displayName();

  String description();

  String license();

  List<DatasetDescriptor> datasets();

  String resolveSourceUrl(DatasetDescriptor descriptor);

  NormalizedItem parse(DatasetDescriptor descriptor, int lineNo, JsonNode raw);

  PromptSpec prompt(DatasetDescriptor descriptor);

  Map<String, Object> promptVariables(NormalizedItem item);

  AnswerExtraction extract(DatasetDescriptor descriptor, String modelOutput, int optionCount);
}
