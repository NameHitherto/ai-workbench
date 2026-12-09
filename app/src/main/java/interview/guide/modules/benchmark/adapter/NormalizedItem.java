package interview.guide.modules.benchmark.adapter;

import java.util.List;
import tools.jackson.databind.JsonNode;

/** 归一化后的单道基准题目（与具体基准格式解耦）。 */
public record NormalizedItem(
    String sourceId,
    int seqNo,
    String context,
    String question,
    List<String> options,
    String goldAnswer,
    List<String> tags,
    JsonNode rawPayload) {
}
