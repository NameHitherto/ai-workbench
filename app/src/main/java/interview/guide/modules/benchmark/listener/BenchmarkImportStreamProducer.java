package interview.guide.modules.benchmark.listener;

import interview.guide.common.async.AbstractStreamProducer;
import interview.guide.common.constant.AsyncTaskStreamConstants;
import interview.guide.infrastructure.redis.RedisService;
import interview.guide.modules.benchmark.service.BenchmarkItemPersistenceService;
import java.util.Map;
import org.springframework.stereotype.Component;

/** 基准数据集异步导入任务生产者（投递至 Redis Stream）。 */
@Component
public class BenchmarkImportStreamProducer
    extends AbstractStreamProducer<BenchmarkImportStreamProducer.ImportTaskPayload> {

  private final BenchmarkItemPersistenceService persistenceService;

  public record ImportTaskPayload(Long datasetId, int importAttempt) {
  }

  public BenchmarkImportStreamProducer(
      RedisService redisService, BenchmarkItemPersistenceService persistenceService) {
    super(redisService);
    this.persistenceService = persistenceService;
  }

  public boolean sendImportTask(Long datasetId, int importAttempt) {
    return sendTask(new ImportTaskPayload(datasetId, importAttempt));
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
  protected Map<String, String> buildMessage(ImportTaskPayload payload) {
    return Map.of(
        AsyncTaskStreamConstants.FIELD_BENCHMARK_DATASET_ID,
        payload.datasetId().toString(),
        AsyncTaskStreamConstants.FIELD_BENCHMARK_IMPORT_ATTEMPT,
        Integer.toString(payload.importAttempt()),
        AsyncTaskStreamConstants.FIELD_RETRY_COUNT,
        "0");
  }

  @Override
  protected String payloadIdentifier(ImportTaskPayload payload) {
    return "datasetId=" + payload.datasetId() + ", attempt=" + payload.importAttempt();
  }

  @Override
  protected void onSendFailed(ImportTaskPayload payload, String error) {
    persistenceService.markFailed(
        payload.datasetId(), payload.importAttempt(), truncateError(error));
  }
}
