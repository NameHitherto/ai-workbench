package interview.guide.modules.benchmark.model;

import java.util.List;

/** 题库分页列表中的题目摘要响应。 */
public record BenchmarkItemSummaryResponse(
    Long id,
    Long datasetId,
    String sourceId,
    Integer seqNo,
    String questionPreview,
    String contextPreview,
    int optionCount,
    List<String> tags,
    BenchmarkTrialSummaryDTO latestTrial) {
}
