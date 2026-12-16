package interview.guide.modules.benchmark.logiqa2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapterRegistry;
import interview.guide.modules.benchmark.adapter.DatasetDescriptor;
import interview.guide.modules.benchmark.adapter.NormalizedItem;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@DisplayName("LogiQA2.0 解析器与适配器单元测试")
class LogiQa2RecordParserTest {

  private final ObjectMapper objectMapper = new ObjectMapper();
  private final LogiQa2RecordParser parser = new LogiQa2RecordParser();

  private static final DatasetDescriptor MRC_EN =
      new DatasetDescriptor(
          "LOGIQA2",
          "MRC",
          "en",
          "test",
          "LogiQA 2.0 MRC (English · test)",
          "logiqa/DATA/LOGIQA/test.txt",
          "CC BY-NC-SA 4.0",
          true);

  private static final DatasetDescriptor MRC_ZH =
      new DatasetDescriptor(
          "LOGIQA2",
          "MRC",
          "zh",
          "test",
          "LogiQA 2.0 MRC (中文 · test)",
          "logiqa/DATA/LOGIQA/test_zh.txt",
          "CC BY-NC-SA 4.0",
          true);

  private static final DatasetDescriptor NLI_EN =
      new DatasetDescriptor(
          "LOGIQA2",
          "NLI",
          "en",
          "test",
          "LogiQA 2.0 NLI (English · test)",
          "logiqa2nli/DATA/QA2NLI/test.txt",
          "CC BY-NC-SA 4.0",
          false);

  @Nested
  @DisplayName("MRC 英文格式解析")
  class MrcEnglishTests {

    @Test
    @DisplayName("正常解析 id/text/question/options/answer 并按字典序提取 true 的推理标签")
    void parsesValidEnglishRecord() {
      String json =
          """
          {
            "id": 2920,
            "answer": 3,
            "text": "One seminar had 18 participants.",
            "question": "Which of the following can be concluded?",
            "options": ["Opt A", "Opt B", "Opt C", "Opt D"],
            "type": {
              "Sufficient Conditional Reasoning": true,
              "Categorical Reasoning": true,
              "Disjunctive Reasoning": false
            }
          }
          """;
      JsonNode node = objectMapper.readTree(json);

      NormalizedItem item = parser.parse(MRC_EN, 1, node);

      assertThat(item.sourceId()).isEqualTo("2920");
      assertThat(item.seqNo()).isEqualTo(1);
      assertThat(item.context()).isEqualTo("One seminar had 18 participants.");
      assertThat(item.question()).isEqualTo("Which of the following can be concluded?");
      assertThat(item.options()).containsExactly("Opt A", "Opt B", "Opt C", "Opt D");
      assertThat(item.goldAnswer()).isEqualTo("D");
      assertThat(item.tags())
          .containsExactly("Categorical Reasoning", "Sufficient Conditional Reasoning");
    }

    @Test
    @DisplayName("answer 越界或非整数时抛出 BENCHMARK_IMPORT_FAILED")
    void rejectsOutOfRangeAnswer() {
      JsonNode outOfRange =
          objectMapper.readTree(
              """
              {"id": 1, "answer": 4, "text": "t", "question": "q", "options": ["a","b","c","d"]}
              """);
      JsonNode negative =
          objectMapper.readTree(
              """
              {"id": 1, "answer": -1, "text": "t", "question": "q", "options": ["a","b","c","d"]}
              """);
      JsonNode nonInteger =
          objectMapper.readTree(
              """
              {"id": 1, "answer": "A", "text": "t", "question": "q", "options": ["a","b","c","d"]}
              """);

      assertImportFailed(() -> parser.parse(MRC_EN, 2, outOfRange), "越界");
      assertImportFailed(() -> parser.parse(MRC_EN, 3, negative), "越界");
      assertImportFailed(() -> parser.parse(MRC_EN, 4, nonInteger), "整数");
    }

    @Test
    @DisplayName("缺少 id 或 question 或 options 时抛出 BENCHMARK_IMPORT_FAILED")
    void rejectsMissingRequiredFields() {
      JsonNode missingId =
          objectMapper.readTree(
              """
              {"answer": 0, "text": "t", "question": "q", "options": ["a","b","c","d"]}
              """);
      JsonNode missingQuestion =
          objectMapper.readTree(
              """
              {"id": 1, "answer": 0, "text": "t", "options": ["a","b","c","d"]}
              """);
      JsonNode emptyOption =
          objectMapper.readTree(
              """
              {"id": 1, "answer": 0, "text": "t", "question": "q", "options": ["a"," ","c","d"]}
              """);

      assertImportFailed(() -> parser.parse(MRC_EN, 1, missingId), "ID");
      assertImportFailed(() -> parser.parse(MRC_EN, 2, missingQuestion), "question");
      assertImportFailed(() -> parser.parse(MRC_EN, 3, emptyOption), "options[1]");
    }
  }

  @Nested
  @DisplayName("MRC 中文格式与行清洗")
  class MrcChineseTests {

    @Test
    @DisplayName("使用 example_id 作为主键，无 type 字段时标签为空列表")
    void parsesChineseRecordWithExampleId() {
      String rawLine =
          "\uFEFF{\"example_id\": \"zh-101\", \"answer\": 0, "
              + "\"text\": \"某高校今年继续实施海外资助计划。\", "
              + "\"question\": \"以下哪项最能支持上述结论？\", "
              + "\"options\": [\"选项一\", \"选项二\", \"选项三\", \"选项四\"]}";
      String cleaned = LogiQa2RecordParser.sanitizeJsonLine(rawLine);
      JsonNode node = objectMapper.readTree(cleaned);

      NormalizedItem item = parser.parse(MRC_ZH, 5, node);

      assertThat(item.sourceId()).isEqualTo("zh-101");
      assertThat(item.seqNo()).isEqualTo(5);
      assertThat(item.goldAnswer()).isEqualTo("A");
      assertThat(item.tags()).isEmpty();
    }

    @Test
    @DisplayName("空行与仅含 BOM/空白的行清洗后为空字符串")
    void sanitizesBlankAndBomLines() {
      assertThat(LogiQa2RecordParser.sanitizeJsonLine(null)).isEmpty();
      assertThat(LogiQa2RecordParser.sanitizeJsonLine("   \t ")).isEmpty();
      assertThat(LogiQa2RecordParser.sanitizeJsonLine("\uFEFF  ")).isEmpty();
    }
  }

  @Nested
  @DisplayName("NLI 格式解析")
  class NliTests {

    @Test
    @DisplayName("NLI 允许仅有小前提，缺少所有前提时拒绝导入")
    void acceptsMinorPremiseOnly() {
      var node =
          objectMapper.readTree(
              """
              {"major_premise":[],"minor_premise":"P","conclusion":"Q","label":"not entailed"}
              """);
      assertThat(parser.parse(NLI_EN, 1, node).context()).isEqualTo("P");
      var empty =
          objectMapper.readTree(
              """
              {"major_premise":[],"conclusion":"Q","label":"not entailed"}
              """);
      assertImportFailed(() -> parser.parse(NLI_EN, 2, empty), "前提");
    }

    @Test
    @DisplayName("拼接 major_premise 数组与 minor_premise，缺 id 时回退为 line-N")
    void parsesNliRecord() {
      JsonNode node =
          objectMapper.readTree(
              """
              {
                "label": "Entailed",
                "major_premise": ["Premise 1.", "Premise 2."],
                "minor_premise": "Minor premise.",
                "conclusion": "Therefore conclusion."
              }
              """);

      NormalizedItem item = parser.parse(NLI_EN, 7, node);

      assertThat(item.sourceId()).isEqualTo("line-7");
      assertThat(item.context()).isEqualTo("Premise 1.\nPremise 2.\nMinor premise.");
      assertThat(item.question()).isEqualTo("Therefore conclusion.");
      assertThat(item.options()).containsExactly("entailed", "not entailed");
      assertThat(item.goldAnswer()).isEqualTo("entailed");
    }

    @Test
    @DisplayName("NLI label 非法时抛出 BENCHMARK_IMPORT_FAILED")
    void rejectsInvalidNliLabel() {
      JsonNode node =
          objectMapper.readTree(
              """
              {
                "label": "contradiction",
                "major_premise": "Premise 1.",
                "conclusion": "Conclusion."
              }
              """);

      assertImportFailed(() -> parser.parse(NLI_EN, 8, node), "label");
    }
  }

  @Nested
  @DisplayName("LogiQa2Adapter 与注册表")
  class AdapterTests {

    @Test
    @DisplayName("默认仅开放 6 个 MRC 数据集；开启 enableNli 后返回 9 个并正确解析镜像地址")
    void exposesDatasetsByConfigAndResolvesMirrorUrl() {
      BenchmarkProperties properties = new BenchmarkProperties();
      properties.getLogiqa2().setSourceBaseUrl("https://mirror.example.com/LogiQA2.0/main/");
      LogiQa2Adapter adapter = new LogiQa2Adapter(properties, parser);
      BenchmarkAdapterRegistry registry = new BenchmarkAdapterRegistry(List.of(adapter));

      assertThat(registry.getRequired("LOGIQA2").datasets()).hasSize(6);
      assertThat(adapter.resolveSourceUrl(MRC_EN))
          .isEqualTo("https://mirror.example.com/LogiQA2.0/main/logiqa/DATA/LOGIQA/test.txt");

      properties.getLogiqa2().setEnableNli(true);
      assertThat(adapter.datasets()).hasSize(9);
      assertThat(registry.getRequiredDataset("LOGIQA2", "NLI", "en", "test").relativePath())
          .isEqualTo("logiqa2nli/DATA/QA2NLI/test.txt");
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
