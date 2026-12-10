package interview.guide.infrastructure.mapper;

import interview.guide.modules.benchmark.adapter.BenchmarkAdapter;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetResponse;
import interview.guide.modules.benchmark.model.BenchmarkInfoResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemDetailResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.model.BenchmarkTrialSummaryDTO;
import java.util.List;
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
  @Mapping(target = "trials", source = "trials")
  BenchmarkItemDetailResponse toItemDetailResponse(
      BenchmarkItemEntity item,
      BenchmarkDatasetEntity dataset,
      List<BenchmarkTrialSummaryDTO> trials);

  default BenchmarkInfoResponse toBenchmarkInfoResponse(BenchmarkAdapter adapter) {
    return new BenchmarkInfoResponse(
        adapter.code(),
        adapter.displayName(),
        adapter.description(),
        adapter.license(),
        adapter.datasets().size());
  }
}
