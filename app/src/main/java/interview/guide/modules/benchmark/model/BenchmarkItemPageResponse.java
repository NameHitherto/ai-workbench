package interview.guide.modules.benchmark.model;

import java.util.List;

/** 题库分页查询响应。 */
public record BenchmarkItemPageResponse(
    List<BenchmarkItemSummaryResponse> items,
    int page,
    int size,
    long total,
    int totalPages) {
}
