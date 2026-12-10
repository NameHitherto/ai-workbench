package interview.guide.modules.benchmark.model;

import java.time.LocalDateTime;
import java.util.List;

/** 基准题目详情响应（含历史作答摘要）。 */
public record BenchmarkItemDetailResponse(
    Long id,
    Long datasetId,
    String datasetDisplayName,
    String benchmarkCode,
    String task,
    String language,
    String split,
    String sourceId,
    Integer seqNo,
    String context,
    String question,
    List<String> options,
    String goldAnswer,
    List<String> tags,
    LocalDateTime createdAt,
    LocalDateTime updatedAt,
    List<BenchmarkTrialSummaryDTO> trials) {
}
