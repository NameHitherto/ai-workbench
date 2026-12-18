package ai.workbench.infrastructure.mapper;

import ai.workbench.modules.benchmark.adapter.BenchmarkAdapter;
import ai.workbench.modules.benchmark.model.BenchmarkDatasetEntity;
import ai.workbench.modules.benchmark.model.BenchmarkDatasetResponse;
import ai.workbench.modules.benchmark.model.BenchmarkInfoResponse;
import ai.workbench.modules.benchmark.model.BenchmarkItemDetailResponse;
import ai.workbench.modules.benchmark.model.BenchmarkItemEntity;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;
import org.mapstruct.ReportingPolicy;

/** 基准测试模块 Entity/Adapter 到 Response 的 MapStruct 映射器。 */
@Mapper(
    componentModel = MappingConstants.ComponentModel.SPRING,
    unmappedTargetPolicy = ReportingPolicy.IGNORE)
public interface BenchmarkMapper {

  @Mapping(target = "defaultRecommended", source = "defaultRecommended")
  BenchmarkDatasetResponse toDatasetResponse(
      BenchmarkDatasetEntity entity, boolean defaultRecommended);

  @Mapping(target = "id", source = "item.id")
  @Mapping(target = "datasetId", source = "dataset.id")
  @Mapping(target = "datasetDisplayName", source = "dataset.displayName")
  @Mapping(target = "benchmarkCode", source = "dataset.benchmarkCode")
  @Mapping(target = "task", source = "dataset.task")
  @Mapping(target = "language", source = "dataset.language")
  @Mapping(target = "split", source = "dataset.split")
  @Mapping(target = "createdAt", source = "item.createdAt")
  @Mapping(target = "updatedAt", source = "item.updatedAt")
  BenchmarkItemDetailResponse toItemDetailResponse(
      BenchmarkItemEntity item, BenchmarkDatasetEntity dataset);

  default BenchmarkInfoResponse toBenchmarkInfoResponse(BenchmarkAdapter adapter) {
    return new BenchmarkInfoResponse(
        adapter.code(),
        adapter.displayName(),
        adapter.description(),
        adapter.license(),
        adapter.datasets().size());
  }
}
