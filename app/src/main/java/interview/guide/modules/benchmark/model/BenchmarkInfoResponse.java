package interview.guide.modules.benchmark.model;

/** 已注册基准测试概览响应。 */
public record BenchmarkInfoResponse(
    String code,
    String displayName,
    String description,
    String license,
    int datasetCount) {
}
