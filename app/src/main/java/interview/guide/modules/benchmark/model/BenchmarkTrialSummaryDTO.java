package interview.guide.modules.benchmark.model;

import java.time.LocalDateTime;

/** 题目关联的单次作答摘要（用于题库列表最近作答与题目详情历史作答）。 */
public record BenchmarkTrialSummaryDTO(
    Long trialId,
    Long runId,
    String status,
    String predictedAnswer,
    Boolean correct,
    String parseStatus,
    String providerId,
    String model,
    Long latencyMs,
    LocalDateTime createdAt,
    LocalDateTime completedAt) {
}
