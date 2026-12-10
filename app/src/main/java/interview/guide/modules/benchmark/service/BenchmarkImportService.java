package interview.guide.modules.benchmark.service;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.http.NetworkProxyResolver;
import interview.guide.infrastructure.http.NetworkProxyScope;
import interview.guide.infrastructure.http.ProxyConfig;
import interview.guide.infrastructure.http.RemoteDatasetDownloader;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadPolicy;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadedFile;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapter;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapterRegistry;
import interview.guide.modules.benchmark.adapter.DatasetDescriptor;
import interview.guide.modules.benchmark.adapter.NormalizedItem;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import interview.guide.modules.benchmark.listener.BenchmarkImportStreamProducer;
import interview.guide.modules.benchmark.logiqa2.LogiQa2RecordParser;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 基准数据集导入编排服务。
 *
 * <p>严格遵守事务边界：远程 HTTP 下载与 JSONL 流式解析均在数据库事务外执行，
 * 仅在状态流转与每批 500 条题目 upsert 时委托 {@link BenchmarkItemPersistenceService} 开启短事务。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BenchmarkImportService {

  private final BenchmarkProperties properties;
  private final BenchmarkAdapterRegistry adapterRegistry;
  private final BenchmarkDatasetRepository datasetRepository;
  private final BenchmarkItemPersistenceService persistenceService;
  private final BenchmarkImportStreamProducer importStreamProducer;
  private final RemoteDatasetDownloader remoteDatasetDownloader;
  private final NetworkProxyResolver networkProxyResolver;
  private final ObjectMapper objectMapper;

  /**
   * 触发异步远程下载导入（先短事务置为 QUEUED 并自增 attempt，事务外投递 Redis Stream）。
   */
  public BenchmarkDatasetEntity requestRemoteImport(Long datasetId) {
    BenchmarkDatasetEntity queued = persistenceService.prepareQueuedImport(datasetId);
    boolean sent = importStreamProducer.sendImportTask(queued.getId(), queued.getImportAttempt());
    if (!sent) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "数据集导入任务入队失败，请检查 Redis 连接后重试");
    }
    return queued;
  }

  /**
   * 消费者实际执行远程下载与分批入库（事务外执行）。
   */
  public void executeRemoteImport(Long datasetId, int attempt) {
    BenchmarkDatasetEntity dataset = datasetRepository.findById(datasetId).orElse(null);
    if (dataset == null || !Objects.equals(dataset.getImportAttempt(), attempt)) {
      log.info(
          "[BenchmarkImport] 跳过已删除或过期的导入任务: datasetId={}, attempt={}",
          datasetId,
          attempt);
      return;
    }

    BenchmarkAdapter adapter = adapterRegistry.getRequired(dataset.getBenchmarkCode());
    DatasetDescriptor descriptor = adapterRegistry.getRequiredDataset(
        dataset.getBenchmarkCode(), dataset.getTask(), dataset.getLanguage(), dataset.getSplit());
    String sourceUrl = adapter.resolveSourceUrl(descriptor);

    ProxyConfig proxy =
        networkProxyResolver.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD);
    DownloadPolicy policy = new DownloadPolicy(
        properties.getDownload().getAllowedHosts(),
        properties.getDownload().getConnectTimeout(),
        properties.getDownload().getReadTimeout(),
        properties.getDownload().getMaxBytes().toBytes(),
        proxy);

    log.info(
        "[BenchmarkImport] 开始下载远程数据集: datasetId={}, attempt={}, url={}, proxy={}",
        datasetId,
        attempt,
        sourceUrl,
        proxy != null ? proxy.displayEndpoint() : "DIRECT");
    try (DownloadedFile downloaded = remoteDatasetDownloader.download(sourceUrl, policy)) {
      ingestDownloadedFile(dataset, attempt, adapter, descriptor, downloaded, sourceUrl);
    }
  }

  /**
   * 本地上传 JSONL 文件兜底导入（离线或内网环境使用，事务外解析，分批短事务入库）。
   */
  public BenchmarkDatasetEntity importFromUploadedStream(
      Long datasetId, InputStream inputStream, String filename) {
    BenchmarkDatasetEntity importing = persistenceService.prepareDirectImport(datasetId);
    int attempt = importing.getImportAttempt();
    String sourceLabel = "upload://" + sanitizeFilename(filename);

    try {
      BenchmarkAdapter adapter = adapterRegistry.getRequired(importing.getBenchmarkCode());
      DatasetDescriptor descriptor = adapterRegistry.getRequiredDataset(
          importing.getBenchmarkCode(),
          importing.getTask(),
          importing.getLanguage(),
          importing.getSplit());

      long maxBytes = properties.getDownload().getMaxBytes().toBytes();
      try (DownloadedFile staged =
          remoteDatasetDownloader.stageStream(inputStream, maxBytes, sourceLabel)) {
        ingestDownloadedFile(importing, attempt, adapter, descriptor, staged, sourceLabel);
      }

      return datasetRepository
          .findById(datasetId)
          .orElseThrow(
              () ->
                  new BusinessException(
                      ErrorCode.BENCHMARK_DATASET_NOT_FOUND, "基准数据集不存在: " + datasetId));
    } catch (BusinessException e) {
      persistenceService.markFailed(datasetId, attempt, e.getMessage());
      throw e;
    } catch (Exception e) {
      log.error("[BenchmarkImport] 本地上传导入失败: datasetId={}", datasetId, e);
      persistenceService.markFailed(datasetId, attempt, "本地文件导入失败: " + e.getMessage());
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "本地文件导入失败: " + e.getMessage());
    }
  }

  private void ingestDownloadedFile(
      BenchmarkDatasetEntity dataset,
      int attempt,
      BenchmarkAdapter adapter,
      DatasetDescriptor descriptor,
      DownloadedFile downloaded,
      String sourceLabel) {
    Long datasetId = dataset.getId();

    // SHA-256 与上次一致且库中已有题目时直接幂等就绪，避免重复解析与写入
    if (Objects.equals(downloaded.sha256(), dataset.getContentSha256())) {
      long existingCount = persistenceService.countItems(datasetId);
      if (existingCount > 0) {
        log.info(
            "[BenchmarkImport] 数据集内容 SHA-256 未变化，跳过重复写入: datasetId={}, items={}",
            datasetId,
            existingCount);
        persistenceService.markReady(
            datasetId, attempt, downloaded.sha256(), sourceLabel, (int) existingCount);
        return;
      }
    }

    int batchSize = Math.max(1, properties.getImportBatchSize());
    List<BatchUpsertRow> batch = new ArrayList<>(batchSize);
    int parsedCount = 0;
    int affectedCount = 0;

    try (BufferedReader reader =
        Files.newBufferedReader(downloaded.file(), StandardCharsets.UTF_8)) {
      String rawLine;
      int lineNo = 0;
      while ((rawLine = reader.readLine()) != null) {
        lineNo++;
        String cleaned = LogiQa2RecordParser.sanitizeJsonLine(rawLine);
        if (cleaned.isEmpty()) {
          continue;
        }
        JsonNode node = parseJsonObject(cleaned, lineNo);
        NormalizedItem normalized = adapter.parse(descriptor, lineNo, node);
        batch.add(toBatchRow(normalized));
        parsedCount++;

        if (batch.size() >= batchSize) {
          affectedCount += persistenceService.upsertBatch(datasetId, batch);
          batch.clear();
        }
      }
    } catch (BusinessException e) {
      throw e;
    } catch (IOException e) {
      log.error("[BenchmarkImport] 读取临时数据集文件失败: datasetId={}", datasetId, e);
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "读取数据集文件失败: " + e.getMessage());
    }

    if (parsedCount == 0) {
      throw new BusinessException(ErrorCode.BENCHMARK_IMPORT_FAILED, "数据集文件中没有有效题目记录");
    }
    if (!batch.isEmpty()) {
      affectedCount += persistenceService.upsertBatch(datasetId, batch);
      batch.clear();
    }

    int totalItems = Math.toIntExact(persistenceService.countItems(datasetId));
    boolean updated =
        persistenceService.markReady(
            datasetId, attempt, downloaded.sha256(), sourceLabel, totalItems);
    log.info(
        "[BenchmarkImport] 数据集入库完成: datasetId={}, attempt={}, parsed={}, affected={}, total={}, markedReady={}",
        datasetId,
        attempt,
        parsedCount,
        affectedCount,
        totalItems,
        updated);
  }

  private JsonNode parseJsonObject(String line, int lineNo) {
    try {
      return objectMapper.readTree(line);
    } catch (JacksonException e) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "第 " + lineNo + " 行 JSON 格式非法: " + e.getMessage());
    }
  }

  private BatchUpsertRow toBatchRow(NormalizedItem item) {
    String optionsJson = writeJson(item.options());
    String tagsJson = writeJson(item.tags());
    String rawPayloadJson = writeJson(item.rawPayload());
    String contentHash = computeContentHash(item, optionsJson, tagsJson);
    return new BatchUpsertRow(
        item.sourceId(),
        item.seqNo(),
        item.context(),
        item.question(),
        optionsJson,
        item.goldAnswer(),
        tagsJson,
        rawPayloadJson,
        contentHash);
  }

  private String writeJson(Object value) {
    try {
      return objectMapper.writeValueAsString(value);
    } catch (JacksonException e) {
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "序列化题目字段失败: " + e.getMessage());
    }
  }

  private String computeContentHash(NormalizedItem item, String optionsJson, String tagsJson) {
    String canonical =
        item.sourceId()
            + '\u0000'
            + item.seqNo()
            + '\u0000'
            + (item.context() == null ? "" : item.context())
            + '\u0000'
            + item.question()
            + '\u0000'
            + optionsJson
            + '\u0000'
            + item.goldAnswer()
            + '\u0000'
            + tagsJson;
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(canonical.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 algorithm unavailable", e);
    }
  }

  private String sanitizeFilename(String filename) {
    if (filename == null || filename.isBlank()) {
      return "local.jsonl";
    }
    return filename.replaceAll("[^a-zA-Z0-9._-]", "_");
  }
}
