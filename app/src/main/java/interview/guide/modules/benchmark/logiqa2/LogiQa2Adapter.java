package interview.guide.modules.benchmark.logiqa2;

import interview.guide.modules.benchmark.adapter.AnswerExtraction;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapter;
import interview.guide.modules.benchmark.adapter.DatasetDescriptor;
import interview.guide.modules.benchmark.adapter.NormalizedItem;
import interview.guide.modules.benchmark.adapter.PromptSpec;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** LogiQA2.0 基准适配器实现。 */
@Component
@RequiredArgsConstructor
public class LogiQa2Adapter implements BenchmarkAdapter {

  public static final String CODE = "LOGIQA2";
  public static final String LICENSE = "CC BY-NC-SA 4.0";

  private static final String PROMPT_VERSION = "v1";

  private static final List<DatasetDescriptor> MRC_DATASETS = List.of(
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "en",
          "test",
          "LogiQA 2.0 MRC (English · test)",
          "logiqa/DATA/LOGIQA/test.txt",
          LICENSE,
          true),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "zh",
          "test",
          "LogiQA 2.0 MRC (中文 · test)",
          "logiqa/DATA/LOGIQA/test_zh.txt",
          LICENSE,
          true),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "en",
          "dev",
          "LogiQA 2.0 MRC (English · dev)",
          "logiqa/DATA/LOGIQA/dev.txt",
          LICENSE,
          false),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "zh",
          "dev",
          "LogiQA 2.0 MRC (中文 · dev)",
          "logiqa/DATA/LOGIQA/dev_zh.txt",
          LICENSE,
          false),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "en",
          "train",
          "LogiQA 2.0 MRC (English · train)",
          "logiqa/DATA/LOGIQA/train.txt",
          LICENSE,
          false),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_MRC,
          "zh",
          "train",
          "LogiQA 2.0 MRC (中文 · train)",
          "logiqa/DATA/LOGIQA/train_zh.txt",
          LICENSE,
          false));

  private static final List<DatasetDescriptor> NLI_DATASETS = List.of(
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_NLI,
          "en",
          "test",
          "LogiQA 2.0 NLI (English · test)",
          "logiqa2nli/DATA/QA2NLI/test.txt",
          LICENSE,
          false),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_NLI,
          "en",
          "dev",
          "LogiQA 2.0 NLI (English · dev)",
          "logiqa2nli/DATA/QA2NLI/dev.txt",
          LICENSE,
          false),
      new DatasetDescriptor(
          CODE,
          LogiQa2RecordParser.TASK_NLI,
          "en",
          "train",
          "LogiQA 2.0 NLI (English · train)",
          "logiqa2nli/DATA/QA2NLI/train.txt",
          LICENSE,
          false));

  private final BenchmarkProperties properties;
  private final LogiQa2RecordParser recordParser;

  @Override
  public String code() {
    return CODE;
  }

  @Override
  public String displayName() {
    return "LogiQA 2.0";
  }

  @Override
  public String description() {
    return "开源逻辑推理问答基准（csitfun/LogiQA2.0，限非商业用途）";
  }

  @Override
  public String license() {
    return LICENSE;
  }

  @Override
  public List<DatasetDescriptor> datasets() {
    List<DatasetDescriptor> all = new ArrayList<>(MRC_DATASETS);
    if (properties.getLogiqa2().isEnableNli()) {
      all.addAll(NLI_DATASETS);
    }
    return List.copyOf(all);
  }

  @Override
  public String resolveSourceUrl(DatasetDescriptor descriptor) {
    String base = properties.getLogiqa2().getSourceBaseUrl().trim();
    while (base.endsWith("/")) {
      base = base.substring(0, base.length() - 1);
    }
    String relative = descriptor.relativePath();
    if (relative.startsWith("/")) {
      relative = relative.substring(1);
    }
    return base + "/" + relative;
  }

  @Override
  public NormalizedItem parse(DatasetDescriptor descriptor, int lineNo, JsonNode raw) {
    return recordParser.parse(descriptor, lineNo, raw);
  }

  @Override
  public PromptSpec prompt(DatasetDescriptor descriptor) {
    if (LogiQa2RecordParser.TASK_NLI.equals(descriptor.task())) {
      return new PromptSpec("benchmark/logiqa2-nli-en.st", PROMPT_VERSION);
    }
    if ("zh".equalsIgnoreCase(descriptor.language())) {
      return new PromptSpec("benchmark/logiqa2-mrc-zh.st", PROMPT_VERSION);
    }
    return new PromptSpec("benchmark/logiqa2-mrc-en.st", PROMPT_VERSION);
  }

  @Override
  public Map<String, Object> promptVariables(NormalizedItem item) {
    Map<String, Object> vars = new LinkedHashMap<>();
    vars.put("context", item.context() == null ? "" : item.context());
    vars.put("question", item.question());
    vars.put("options", formatOptions(item.options()));
    return vars;
  }

  @Override
  public AnswerExtraction extract(
      DatasetDescriptor descriptor, String modelOutput, int optionCount) {
    // 规则答案抽取器将在单题评测阶段（P2）接入 LogiQa2AnswerExtractor。
    return new AnswerExtraction(null, false, "UNIMPLEMENTED");
  }

  private String formatOptions(List<String> options) {
    StringBuilder builder = new StringBuilder();
    for (int i = 0; i < options.size(); i++) {
      if (i > 0) {
        builder.append('\n');
      }
      builder.append((char) ('A' + i)).append(". ").append(options.get(i));
    }
    return builder.toString();
  }
}
