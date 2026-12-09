package interview.guide.modules.benchmark.model;

/** 基准数据集导入状态。 */
public enum BenchmarkDatasetStatus {
  NOT_IMPORTED,
  QUEUED,
  IMPORTING,
  READY,
  FAILED
}
