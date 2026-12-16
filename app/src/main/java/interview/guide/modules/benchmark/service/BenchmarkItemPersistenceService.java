package interview.guide.modules.benchmark.service;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import interview.guide.modules.benchmark.repository.BenchmarkItemRepository;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 基准数据集导入短事务持久化服务。
 *
 * <p>将数据库短事务边界与耗时的远程下载/文件解析隔离，避免事务内持有外部 HTTP I/O。
 */
@Service
@RequiredArgsConstructor
public class BenchmarkItemPersistenceService {

  private static final int MAX_ERROR_LENGTH = 1000;

  private final BenchmarkDatasetRepository datasetRepository;
  private final BenchmarkItemRepository itemRepository;
  private final BenchmarkItemBatchRepository itemBatchRepository;

  @Transactional
  public BenchmarkDatasetEntity prepareQueuedImport(Long datasetId) {
    BenchmarkDatasetEntity dataset = loadDatasetOrThrow(datasetId);
    ensureNotInProgress(dataset);
    dataset.setImportAttempt(dataset.getImportAttempt() + 1);
    dataset.setStatus(BenchmarkDatasetStatus.QUEUED);
    dataset.setLastError(null);
    return datasetRepository.save(dataset);
  }

  @Transactional
  public BenchmarkDatasetEntity prepareDirectImport(Long datasetId) {
    BenchmarkDatasetEntity dataset = loadDatasetOrThrow(datasetId);
    ensureNotInProgress(dataset);
    dataset.setImportAttempt(dataset.getImportAttempt() + 1);
    dataset.setStatus(BenchmarkDatasetStatus.IMPORTING);
    dataset.setLastError(null);
    return datasetRepository.save(dataset);
  }

  @Transactional
  public boolean tryMarkImporting(Long datasetId, int attempt) {
    return datasetRepository.markImportingIfAttemptMatches(
            datasetId,
            attempt,
            BenchmarkDatasetStatus.IMPORTING,
            List.of(BenchmarkDatasetStatus.QUEUED, BenchmarkDatasetStatus.IMPORTING),
            LocalDateTime.now())
        == 1;
  }

  @Transactional
  public int upsertBatch(Long datasetId, List<BatchUpsertRow> rows) {
    return itemBatchRepository.upsertBatch(datasetId, rows);
  }

  @Transactional(readOnly = true)
  public long countItems(Long datasetId) {
    return itemRepository.countByDatasetId(datasetId);
  }

  @Transactional
  public boolean markReady(
      Long datasetId,
      int attempt,
      String sha256,
      String sourceUrl,
      int itemCount,
      int skippedCount,
      List<String> importWarnings) {
    LocalDateTime now = LocalDateTime.now();
    int updated =
        datasetRepository.markReadyIfAttemptMatches(
            datasetId,
            attempt,
            BenchmarkDatasetStatus.READY,
            sha256,
            sourceUrl,
            itemCount,
            Math.max(0, skippedCount),
            now,
            now);
    if (updated != 1) {
      return false;
    }
    datasetRepository
        .lockById(datasetId)
        .ifPresent(
            entity -> {
              if (Objects.equals(entity.getImportAttempt(), attempt)) {
                entity.setImportWarnings(
                    importWarnings == null ? new ArrayList<>() : new ArrayList<>(importWarnings));
                datasetRepository.save(entity);
              }
            });
    return true;
  }

  @Transactional
  public boolean markFailed(Long datasetId, int attempt, String error) {
    return datasetRepository.markFailedIfAttemptMatches(
            datasetId,
            attempt,
            BenchmarkDatasetStatus.FAILED,
            truncateError(error),
            LocalDateTime.now())
        == 1;
  }

  private BenchmarkDatasetEntity loadDatasetOrThrow(Long datasetId) {
    return datasetRepository
        .lockById(datasetId)
        .orElseThrow(
            () ->
                new BusinessException(
                    ErrorCode.BENCHMARK_DATASET_NOT_FOUND, "基准数据集不存在: " + datasetId));
  }

  private void ensureNotInProgress(BenchmarkDatasetEntity dataset) {
    BenchmarkDatasetStatus status = dataset.getStatus();
    if (status == BenchmarkDatasetStatus.QUEUED || status == BenchmarkDatasetStatus.IMPORTING) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_IN_PROGRESS, "数据集正在导入中（状态: " + status + "），请稍后再试");
    }
  }

  private String truncateError(String error) {
    if (error == null || error.isBlank()) {
      return "导入失败";
    }
    return error.length() > MAX_ERROR_LENGTH ? error.substring(0, MAX_ERROR_LENGTH) : error;
  }
}
