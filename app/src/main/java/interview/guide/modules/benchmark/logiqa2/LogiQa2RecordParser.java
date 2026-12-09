package interview.guide.modules.benchmark.logiqa2;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.modules.benchmark.adapter.DatasetDescriptor;
import interview.guide.modules.benchmark.adapter.NormalizedItem;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * LogiQA2.0 单行记录解析器，统一归一化 MRC（英文/中文）与 NLI 三种数据格式。
 */
@Component
public class LogiQa2RecordParser {

  public static final String TASK_MRC = "MRC";
  public static final String TASK_NLI = "NLI";

  private static final List<String> NLI_OPTIONS = List.of("entailed", "not entailed");
  private static final Set<String> VALID_NLI_LABELS = Set.of("entailed", "not entailed");
  private static final int MAX_MRC_OPTIONS = 26;

  /** 剥离 UTF-8 BOM 并去掉首尾空白；返回空字符串表示空行可跳过。 */
  public static String sanitizeJsonLine(String rawLine) {
    if (rawLine == null) {
      return "";
    }
    String cleaned = rawLine;
    if (!cleaned.isEmpty() && cleaned.charAt(0) == '\uFEFF') {
      cleaned = cleaned.substring(1);
    }
    return cleaned.trim();
  }

  public NormalizedItem parse(DatasetDescriptor descriptor, int lineNo, JsonNode raw) {
    if (raw == null || !raw.isObject()) {
      throw parseFailed(lineNo, "记录必须为 JSON 对象");
    }
    return switch (descriptor.task()) {
      case TASK_MRC -> parseMrc(descriptor, lineNo, raw);
      case TASK_NLI -> parseNli(lineNo, raw);
      default -> throw parseFailed(lineNo, "不支持的 LogiQA2 子任务类型: " + descriptor.task());
    };
  }

  private NormalizedItem parseMrc(DatasetDescriptor descriptor, int lineNo, JsonNode raw) {
    String sourceId = extractMrcSourceId(descriptor.language(), raw);
    if (sourceId == null) {
      throw parseFailed(lineNo, "缺少题目 ID（id 或 example_id）");
    }

    String context = readOptionalText(raw.get("text"));
    String question = readRequiredText(raw.get("question"), lineNo, "question");

    JsonNode optionsNode = raw.get("options");
    if (optionsNode == null || !optionsNode.isArray()) {
      throw parseFailed(lineNo, "缺少合法的 options 数组");
    }
    List<String> options = new ArrayList<>(optionsNode.size());
    for (int i = 0; i < optionsNode.size(); i++) {
      JsonNode optionNode = optionsNode.get(i);
      if (optionNode == null || !optionNode.isString() || optionNode.asString().isBlank()) {
        throw parseFailed(lineNo, "options[" + i + "] 必须为非空字符串");
      }
      options.add(optionNode.asString().trim());
    }
    if (options.size() < 2 || options.size() > MAX_MRC_OPTIONS) {
      throw parseFailed(lineNo, "options 数量不合法: " + options.size());
    }

    JsonNode answerNode = raw.get("answer");
    if (answerNode == null || !answerNode.isIntegralNumber()) {
      throw parseFailed(lineNo, "answer 必须为整数索引");
    }
    int answerIndex = answerNode.asInt();
    if (answerIndex < 0 || answerIndex >= options.size()) {
      throw parseFailed(
          lineNo, "answer 索引越界: " + answerIndex + "（选项数=" + options.size() + "）");
    }
    String goldAnswer = String.valueOf((char) ('A' + answerIndex));
    List<String> tags = extractTags(raw.get("type"));

    return new NormalizedItem(
        sourceId,
        lineNo,
        context,
        question,
        List.copyOf(options),
        goldAnswer,
        tags,
        raw);
  }

  private NormalizedItem parseNli(int lineNo, JsonNode raw) {
    String sourceId = extractOptionalId(raw, "id", "example_id");
    if (sourceId == null) {
      sourceId = "line-" + lineNo;
    }

    String majorPremise = extractMajorPremise(raw.get("major_premise"), lineNo);
    String minorPremise = readOptionalText(raw.get("minor_premise"));
    String context = minorPremise.isEmpty() ? majorPremise : majorPremise + "\n" + minorPremise;

    String conclusion = readRequiredText(raw.get("conclusion"), lineNo, "conclusion");
    String rawLabel = readRequiredText(raw.get("label"), lineNo, "label");
    String normalizedLabel = rawLabel.toLowerCase(Locale.ROOT);
    if (!VALID_NLI_LABELS.contains(normalizedLabel)) {
      throw parseFailed(lineNo, "NLI label 非法: " + rawLabel);
    }

    List<String> tags = extractTags(raw.get("type"));

    return new NormalizedItem(
        sourceId,
        lineNo,
        context,
        conclusion,
        NLI_OPTIONS,
        normalizedLabel,
        tags,
        raw);
  }

  private String extractMrcSourceId(String language, JsonNode raw) {
    if ("zh".equalsIgnoreCase(language)) {
      return extractOptionalId(raw, "example_id", "id");
    }
    return extractOptionalId(raw, "id", "example_id");
  }

  private String extractOptionalId(JsonNode raw, String primaryKey, String fallbackKey) {
    String primary = readScalarId(raw.get(primaryKey));
    if (primary != null) {
      return primary;
    }
    return readScalarId(raw.get(fallbackKey));
  }

  private String readScalarId(JsonNode node) {
    if (node == null || node.isNull() || node.isObject() || node.isArray()) {
      return null;
    }
    String value = node.asString().trim();
    return value.isEmpty() ? null : value;
  }

  private String extractMajorPremise(JsonNode node, int lineNo) {
    if (node == null || node.isNull()) {
      throw parseFailed(lineNo, "缺少 major_premise 字段");
    }
    if (node.isString()) {
      String text = node.asString().trim();
      if (text.isEmpty()) {
        throw parseFailed(lineNo, "major_premise 不能为空");
      }
      return text;
    }
    if (node.isArray()) {
      List<String> parts = new ArrayList<>();
      for (JsonNode part : node) {
        if (part != null && part.isString()) {
          String trimmed = part.asString().trim();
          if (!trimmed.isEmpty()) {
            parts.add(trimmed);
          }
        }
      }
      if (parts.isEmpty()) {
        throw parseFailed(lineNo, "major_premise 数组不能为空");
      }
      return String.join("\n", parts);
    }
    throw parseFailed(lineNo, "major_premise 必须为字符串或字符串数组");
  }

  private String readRequiredText(JsonNode node, int lineNo, String fieldName) {
    if (node == null || !node.isString() || node.asString().isBlank()) {
      throw parseFailed(lineNo, "缺少非空字段 " + fieldName);
    }
    return node.asString().trim();
  }

  private String readOptionalText(JsonNode node) {
    if (node == null || node.isNull() || !node.isString()) {
      return "";
    }
    return node.asString().trim();
  }

  private List<String> extractTags(JsonNode typeNode) {
    if (typeNode == null || !typeNode.isObject()) {
      return List.of();
    }
    List<String> tags = new ArrayList<>();
    for (Map.Entry<String, JsonNode> entry : typeNode.properties()) {
      JsonNode value = entry.getValue();
      if (value != null && value.isBoolean() && value.asBoolean()) {
        String key = entry.getKey().trim();
        if (!key.isEmpty()) {
          tags.add(key);
        }
      }
    }
    tags.sort(Comparator.naturalOrder());
    return List.copyOf(tags);
  }

  private BusinessException parseFailed(int lineNo, String reason) {
    return new BusinessException(
        ErrorCode.BENCHMARK_IMPORT_FAILED, "LogiQA2.0 第 " + lineNo + " 行解析失败: " + reason);
  }
}
