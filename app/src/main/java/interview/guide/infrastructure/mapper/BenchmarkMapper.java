package interview.guide.infrastructure.mapper;

import interview.guide.modules.benchmark.adapter.BenchmarkAdapter;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetResponse;
import interview.guide.modules.benchmark.model.BenchmarkInfoResponse;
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

  default BenchmarkInfoResponse toBenchmarkInfoResponse(BenchmarkAdapter adapter) {
    return new BenchmarkInfoResponse(
        adapter.code(),
        adapter.displayName(),
        adapter.description(),
        adapter.license(),
        adapter.datasets().size());
  }
}
