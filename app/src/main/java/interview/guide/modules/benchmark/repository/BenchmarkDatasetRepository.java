package interview.guide.modules.benchmark.repository;

import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import jakarta.persistence.LockModeType;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

/** 基准数据集持久化仓库。 */
@Repository
public interface BenchmarkDatasetRepository extends JpaRepository<BenchmarkDatasetEntity, Long> {

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select d from BenchmarkDatasetEntity d where d.id = :id")
  Optional<BenchmarkDatasetEntity> lockById(Long id);

  Optional<BenchmarkDatasetEntity> findByBenchmarkCodeAndTaskAndLanguageAndSplit(
      String benchmarkCode, String task, String language, String split);

  List<BenchmarkDatasetEntity> findByBenchmarkCodeOrderByIdAsc(String benchmarkCode);

  List<BenchmarkDatasetEntity> findAllByOrderByIdAsc();

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      """
      UPDATE BenchmarkDatasetEntity d
         SET d.status = :importingStatus,
             d.lastError = null,
             d.updatedAt = :now
       WHERE d.id = :id
         AND d.importAttempt = :attempt
         AND d.status IN (:allowedStatuses)
      """)
  int markImportingIfAttemptMatches(
      @Param("id") Long id,
      @Param("attempt") int attempt,
      @Param("importingStatus") BenchmarkDatasetStatus importingStatus,
      @Param("allowedStatuses") Collection<BenchmarkDatasetStatus> allowedStatuses,
      @Param("now") LocalDateTime now);

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      """
      UPDATE BenchmarkDatasetEntity d
         SET d.status = :readyStatus,
             d.contentSha256 = :sha256,
             d.sourceUrl = :sourceUrl,
             d.itemCount = :itemCount,
             d.skippedCount = :skippedCount,
             d.lastError = null,
             d.importedAt = :importedAt,
             d.updatedAt = :now
       WHERE d.id = :id
         AND d.importAttempt = :attempt
      """)
  int markReadyIfAttemptMatches(
      @Param("id") Long id,
      @Param("attempt") int attempt,
      @Param("readyStatus") BenchmarkDatasetStatus readyStatus,
      @Param("sha256") String sha256,
      @Param("sourceUrl") String sourceUrl,
      @Param("itemCount") int itemCount,
      @Param("skippedCount") int skippedCount,
      @Param("importedAt") LocalDateTime importedAt,
      @Param("now") LocalDateTime now);

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      """
      UPDATE BenchmarkDatasetEntity d
         SET d.status = :failedStatus,
             d.lastError = :error,
             d.updatedAt = :now
       WHERE d.id = :id
         AND d.importAttempt = :attempt
      """)
  int markFailedIfAttemptMatches(
      @Param("id") Long id,
      @Param("attempt") int attempt,
      @Param("failedStatus") BenchmarkDatasetStatus failedStatus,
      @Param("error") String error,
      @Param("now") LocalDateTime now);
}
