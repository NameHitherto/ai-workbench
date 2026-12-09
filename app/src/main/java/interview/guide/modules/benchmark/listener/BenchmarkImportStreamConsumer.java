package interview.guide.modules.benchmark.listener;

import interview.guide.common.async.AbstractStreamConsumer;
import interview.guide.common.constant.AsyncTaskStreamConstants;
import interview.guide.infrastructure.redis.RedisService;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import interview.guide.modules.benchmark.service.BenchmarkImportService;
import interview.guide.modules.benchmark.service.BenchmarkItemPersistenceService;
import java.util.Map;
import java.util.Objects;
import lombok.extern.slf4j.Slf4j;
import org.redisson.api.stream.StreamMessageId;
import org.springframework.stereotype.Component;

/** 基准数据集异步导入 Redis Stream 消费者。 */
@Slf4j
@Component
public class BenchmarkImportStreamConsumer
    extends AbstractStreamConsumer<BenchmarkImportStreamConsumer.ImportPayload> {

  private final BenchmarkDatasetRepository datasetRepository;
  private final BenchmarkItemPersistenceService persistenceService;
  private final BenchmarkImportService importService;

  public BenchmarkImportStreamConsumer(
      RedisService redisService,
      BenchmarkDatasetRepository datasetRepository,
      BenchmarkItemPersistenceService persistenceService,
      BenchmarkImportService importService) {
    super(redisService);
    this.datasetRepository = datasetRepository;
    this.persistenceService = persistenceService;
    this.importService = importService;
  }

  protected static final class ImportPayload {

    private final Long datasetId;
    private final int importAttempt;
    private String lastError;

    ImportPayload(Long datasetId, int importAttempt) {
      this.datasetId = datasetId;
      this.importAttempt = importAttempt;
    }

    Long datasetId() {
      return datasetId;
    }

    int importAttempt() {
      return importAttempt;
    }

    String lastError() {
      return lastError;
    }

    void setLastError(String lastError) {
      this.lastError = lastError;
    }
  }

  @Override
  protected String taskDisplayName() {
    return "基准数据集导入";
  }

  @Override
  protected String streamKey() {
    return AsyncTaskStreamConstants.BENCHMARK_IMPORT_STREAM_KEY;
  }

  @Override
  protected String groupName() {
    return AsyncTaskStreamConstants.BENCHMARK_IMPORT_GROUP_NAME;
  }

  @Override
  protected String consumerPrefix() {
    return AsyncTaskStreamConstants.BENCHMARK_IMPORT_CONSUMER_PREFIX;
  }

  @Override
  protected String threadName() {
    return "benchmark-import-consumer";
  }

  @Override
  protected ImportPayload parsePayload(StreamMessageId messageId, Map<String, String> data) {
    if (data == null) {
      return null;
    }
    String datasetIdRaw = data.get(AsyncTaskStreamConstants.FIELD_BENCHMARK_DATASET_ID);
    String attemptRaw = data.get(AsyncTaskStreamConstants.FIELD_BENCHMARK_IMPORT_ATTEMPT);
    if (datasetIdRaw == null || attemptRaw == null) {
      log.warn("[BenchmarkImportConsumer] 消息缺少必要字段，丢弃: messageId={}", messageId);
      return null;
    }
    return new ImportPayload(Long.parseLong(datasetIdRaw), Integer.parseInt(attemptRaw));
  }

  @Override
  protected String payloadIdentifier(ImportPayload payload) {
    return "datasetId=" + payload.datasetId() + ", attempt=" + payload.importAttempt();
  }

  @Override
  protected boolean shouldSkip(ImportPayload payload) {
    return datasetRepository
        .findById(payload.datasetId())
        .map(
            dataset ->
                !Objects.equals(dataset.getImportAttempt(), payload.importAttempt())
                    || dataset.getStatus() == BenchmarkDatasetStatus.READY)
        .orElse(true);
  }

  @Override
  protected void markProcessing(ImportPayload payload) {
    // 使用 tryMarkProcessing 按 attempt 条件领取
  }

  @Override
  protected boolean tryMarkProcessing(ImportPayload payload) {
    return persistenceService.tryMarkImporting(payload.datasetId(), payload.importAttempt());
  }

  @Override
  protected void processBusiness(ImportPayload payload) {
    try {
      importService.executeRemoteImport(payload.datasetId(), payload.importAttempt());
    } catch (Exception e) {
      payload.setLastError(e.getMessage());
      throw e;
    }
  }

  @Override
  protected void markCompleted(ImportPayload payload) {
    // 终态 READY 连同 sha256 与 itemCount 已在 executeRemoteImport 中原子落库
  }

  @Override
  protected void markFailed(ImportPayload payload, String error) {
    String finalError =
        payload.lastError() != null && !payload.lastError().isBlank() ? payload.lastError() : error;
    persistenceService.markFailed(
        payload.datasetId(), payload.importAttempt(), truncateError(finalError));
  }

  @Override
  protected void retryMessage(ImportPayload payload, int retryCount) {
    redisService()
        .streamAdd(
            streamKey(),
            Map.of(
                AsyncTaskStreamConstants.FIELD_BENCHMARK_DATASET_ID,
                payload.datasetId().toString(),
                AsyncTaskStreamConstants.FIELD_BENCHMARK_IMPORT_ATTEMPT,
                Integer.toString(payload.importAttempt()),
                AsyncTaskStreamConstants.FIELD_RETRY_COUNT,
                Integer.toString(retryCount)),
            AsyncTaskStreamConstants.STREAM_MAX_LEN);
  }
}
