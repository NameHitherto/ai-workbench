package interview.guide.modules.benchmark.model;

import java.time.LocalDateTime;
import java.util.List;

/** 基准数据集状态与元信息响应（禁止直接暴露 Entity）。 */
public record BenchmarkDatasetResponse(
    Long id,
    String benchmarkCode,
    String task,
    String language,
    String split,
    String displayName,
    String license,
    String sourceUrl,
    String contentSha256,
    Integer itemCount,
    Integer skippedCount,
    List<String> importWarnings,
    BenchmarkDatasetStatus status,
    String lastError,
    Integer importAttempt,
    LocalDateTime importedAt,
    LocalDateTime createdAt,
    LocalDateTime updatedAt,
    boolean defaultRecommended) {
}
