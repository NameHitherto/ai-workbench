package interview.guide.modules.benchmark.repository;

import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** 基准题目持久化仓库。 */
@Repository
public interface BenchmarkItemRepository extends JpaRepository<BenchmarkItemEntity, Long> {

  long countByDatasetId(Long datasetId);

  Optional<BenchmarkItemEntity> findByDatasetIdAndSourceId(Long datasetId, String sourceId);

  List<BenchmarkItemEntity> findByDatasetIdOrderBySeqNoAsc(Long datasetId);
}
