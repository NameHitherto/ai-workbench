package interview.guide.modules.benchmark.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.http.NetworkProxyResolver;
import interview.guide.infrastructure.http.NetworkProxyScope;
import interview.guide.infrastructure.http.ProxyConfig;
import interview.guide.infrastructure.http.RemoteDatasetDownloader;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadPolicy;
import interview.guide.infrastructure.http.RemoteDatasetDownloader.DownloadedFile;
import interview.guide.infrastructure.redis.RedisService;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapterRegistry;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import interview.guide.modules.benchmark.listener.BenchmarkImportStreamConsumer;
import interview.guide.modules.benchmark.listener.BenchmarkImportStreamProducer;
import interview.guide.modules.benchmark.logiqa2.LogiQa2Adapter;
import interview.guide.modules.benchmark.logiqa2.LogiQa2RecordParser;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.redisson.api.stream.StreamMessageId;
import tools.jackson.databind.ObjectMapper;

@DisplayName("基准数据集导入编排与消费者单元测试")
class BenchmarkImportServiceTest {

  private BenchmarkProperties properties;
  private BenchmarkAdapterRegistry adapterRegistry;
  private BenchmarkDatasetRepository datasetRepository;
  private BenchmarkItemPersistenceService persistenceService;
  private BenchmarkImportStreamProducer producer;
  private RemoteDatasetDownloader downloader;
  private NetworkProxyResolver proxyResolver;
  private BenchmarkImportService importService;

  @BeforeEach
  void setUp() {
    properties = new BenchmarkProperties();
    properties.setImportBatchSize(2);
    LogiQa2Adapter logiQa2Adapter = new LogiQa2Adapter(properties, new LogiQa2RecordParser());
    adapterRegistry = new BenchmarkAdapterRegistry(List.of(logiQa2Adapter));
    datasetRepository = mock(BenchmarkDatasetRepository.class);
    persistenceService = mock(BenchmarkItemPersistenceService.class);
    producer = mock(BenchmarkImportStreamProducer.class);
    downloader = mock(RemoteDatasetDownloader.class);
    proxyResolver = mock(NetworkProxyResolver.class);
    when(proxyResolver.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD)).thenReturn(null);
    importService =
        new BenchmarkImportService(
            properties,
            adapterRegistry,
            datasetRepository,
            persistenceService,
            producer,
            downloader,
            proxyResolver,
            new ObjectMapper());
  }

  private BenchmarkDatasetEntity sampleDataset(
      Long id, BenchmarkDatasetStatus status, int attempt, String sha256) {
    return BenchmarkDatasetEntity.builder()
        .id(id)
        .benchmarkCode("LOGIQA2")
        .task("MRC")
        .language("en")
        .split("test")
        .displayName("LogiQA 2.0 MRC (English · test)")
        .status(status)
        .importAttempt(attempt)
        .contentSha256(sha256)
        .build();
  }

  private Path writeTempJsonl(String content) throws IOException {
    Path file = Files.createTempFile("logiqa2-test-", ".jsonl");
    Files.writeString(file, content, StandardCharsets.UTF_8);
    return file;
  }

  @Nested
  @DisplayName("远程异步导入入队")
  class RequestRemoteImportTests {

    @Test
    @DisplayName("入队成功时推进 QUEUED 并发送 Stream 消息")
    void enqueuesImportTask() {
      BenchmarkDatasetEntity queued = sampleDataset(1L, BenchmarkDatasetStatus.QUEUED, 1, null);
      when(persistenceService.prepareQueuedImport(1L)).thenReturn(queued);
      when(producer.sendImportTask(1L, 1)).thenReturn(true);

      BenchmarkDatasetEntity result = importService.requestRemoteImport(1L);

      assertThat(result.getStatus()).isEqualTo(BenchmarkDatasetStatus.QUEUED);
      verify(producer).sendImportTask(1L, 1);
    }

    @Test
    @DisplayName("Redis 投递失败时抛出 BENCHMARK_IMPORT_FAILED")
    void throwsWhenStreamSendFails() {
      BenchmarkDatasetEntity queued = sampleDataset(1L, BenchmarkDatasetStatus.QUEUED, 1, null);
      when(persistenceService.prepareQueuedImport(1L)).thenReturn(queued);
      when(producer.sendImportTask(1L, 1)).thenReturn(false);

      assertThatThrownBy(() -> importService.requestRemoteImport(1L))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex ->
                  assertThat(((BusinessException) ex).getCode())
                      .isEqualTo(ErrorCode.BENCHMARK_IMPORT_FAILED.getCode()));
    }
  }

  @Nested
  @DisplayName("远程下载、SHA-256 幂等与分批 upsert")
  class ExecuteRemoteImportTests {

    @Test
    @DisplayName("同一文件跨批次出现重复来源 ID 时保留不同题目和原始 ID")
    void preservesDuplicateSourceIds() throws IOException {
      var dataset = sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 1, null);
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));
      String text =
          """
          {"id":42,"answer":0,"text":"t","question":"q1","options":["a","b","c","d"]}
          {"id":7,"answer":1,"text":"t","question":"q2","options":["a","b","c","d"]}
          {"id":42,"answer":1,"text":"t","question":"q3","options":["a","b","c","d"]}
          """;
      when(downloader.download(anyString(), any()))
          .thenReturn(
              new DownloadedFile(
                  writeTempJsonl(text), "hash", text.length(), "https://example.test/dev"));
      when(persistenceService.countItems(1L)).thenReturn(3L);
      List<BatchUpsertRow> rows = new ArrayList<>();
      when(persistenceService.upsertBatch(eq(1L), anyList()))
          .thenAnswer(
              call -> {
                List<BatchUpsertRow> batch = call.getArgument(1);
                rows.addAll(batch);
                return batch.size();
              });
      importService.executeRemoteImport(1L, 1);
      assertThat(rows).extracting(BatchUpsertRow::sourceId).containsExactly("42", "7", "42#line-3");
      assertThat(rows.getLast().rawPayloadJson()).contains("\"id\":42");
    }

    @Test
    @DisplayName("按 importBatchSize 分批短事务 upsert 并最终标记 READY")
    void downloadsAndUpsertsInBatches() throws IOException {
      BenchmarkDatasetEntity dataset = sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 2, null);
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));

      String jsonl =
          """
          {"id":1,"answer":0,"text":"t1","question":"q1","options":["a","b","c","d"]}
          {"id":2,"answer":1,"text":"t2","question":"q2","options":["a","b","c","d"]}
          {"id":3,"answer":2,"text":"t3","question":"q3","options":["a","b","c","d"]}
          """;
      Path tempFile = writeTempJsonl(jsonl);
      DownloadedFile downloaded =
          new DownloadedFile(
              tempFile,
              "sha-new",
              jsonl.length(),
              "https://raw.githubusercontent.com/csitfun/LogiQA2.0/main/logiqa/DATA/LOGIQA/test.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);
      when(persistenceService.upsertBatch(eq(1L), anyList())).thenReturn(2, 1);
      when(persistenceService.countItems(1L)).thenReturn(3L);
      when(persistenceService.markReady(
              eq(1L), eq(2), eq("sha-new"), anyString(), eq(3), eq(0), eq(List.of())))
          .thenReturn(true);

      importService.executeRemoteImport(1L, 2);

      // batchSize=2，3 条记录拆成 2 批（2 条 + 1 条）
      verify(persistenceService, times(2)).upsertBatch(eq(1L), anyList());
      verify(persistenceService)
          .markReady(eq(1L), eq(2), eq("sha-new"), anyString(), eq(3), eq(0), eq(List.of()));
      assertThat(Files.exists(tempFile)).isFalse();
    }

    @Test
    @DisplayName("下载内容 SHA-256 与上次一致且库中已有题目时跳过解析和 upsert")
    void skipsParsingWhenSha256Unchanged() throws IOException {
      BenchmarkDatasetEntity dataset =
          sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 3, "same-sha");
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));

      Path tempFile = writeTempJsonl("not-even-parsed");
      DownloadedFile downloaded =
          new DownloadedFile(tempFile, "same-sha", 15, "https://example.test/test.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);
      when(persistenceService.countItems(1L)).thenReturn(1572L);

      importService.executeRemoteImport(1L, 3);

      verify(persistenceService, never()).upsertBatch(anyLong(), anyList());
      verify(persistenceService)
          .markReady(eq(1L), eq(3), eq("same-sha"), anyString(), eq(1572), eq(0), eq(List.of()));
    }

    @Test
    @DisplayName("遇到非法 JSON 行时抛出 BENCHMARK_IMPORT_FAILED 且不标记 READY")
    void failsOnMalformedJsonLine() throws IOException {
      BenchmarkDatasetEntity dataset = sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 1, null);
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));

      Path tempFile = writeTempJsonl("{invalid-json}\n");
      DownloadedFile downloaded =
          new DownloadedFile(tempFile, "sha-bad", 15, "https://example.test/test.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);

      assertThatThrownBy(() -> importService.executeRemoteImport(1L, 1))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex -> {
                BusinessException be = (BusinessException) ex;
                assertThat(be.getCode()).isEqualTo(ErrorCode.BENCHMARK_IMPORT_FAILED.getCode());
                assertThat(be.getMessage()).contains("第 1 行");
              });
      verify(persistenceService, never())
          .markReady(anyLong(), anyInt(), anyString(), anyString(), anyInt(), anyInt(), anyList());
    }

    @Test
    @DisplayName("少量源数据异常行（如空选项）行级跳过并记录审计警告，保留原始行号入库其余题目")
    void skipsIsolatedDirtyRowsAndRecordsAuditWarnings() throws IOException {
      BenchmarkDatasetEntity dataset =
          BenchmarkDatasetEntity.builder()
              .id(2L)
              .benchmarkCode("LOGIQA2")
              .task("MRC")
              .language("zh")
              .split("dev")
              .displayName("LogiQA 2.0 MRC (中文 · dev)")
              .status(BenchmarkDatasetStatus.IMPORTING)
              .importAttempt(1)
              .build();
      when(datasetRepository.findById(2L)).thenReturn(Optional.of(dataset));

      // 5 行中 1 行空选项（20% <= 20% 上限），应跳过第 2 行（example_id=11214）并正常入库其余 4 条
      String jsonl =
          """
          {"example_id":1,"answer":0,"text":"材料1","question":"问题1","options":["甲","乙","丙","丁"]}
          {"example_id":11214,"answer":1,"text":"残缺材料","question":"以下哪一项最合乎逻辑？","options":["选项A","","","记录"]}
          {"example_id":3,"answer":2,"text":"材料3","question":"问题3","options":["甲","乙","丙","丁"]}
          {"example_id":4,"answer":3,"text":"材料4","question":"问题4","options":["甲","乙","丙","丁"]}
          {"example_id":5,"answer":0,"text":"材料5","question":"问题5","options":["甲","乙","丙","丁"]}
          """;
      Path tempFile = writeTempJsonl(jsonl);
      DownloadedFile downloaded =
          new DownloadedFile(tempFile, "sha-zh", jsonl.length(), "https://example.test/dev_zh.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);
      when(persistenceService.upsertBatch(eq(2L), anyList())).thenReturn(2);
      when(persistenceService.countItems(2L)).thenReturn(4L);
      when(persistenceService.markReady(
              eq(2L), eq(1), eq("sha-zh"), anyString(), eq(4), eq(1), anyList()))
          .thenReturn(true);

      importService.executeRemoteImport(2L, 1);

      @SuppressWarnings("unchecked")
      ArgumentCaptor<List<String>> warningsCaptor = ArgumentCaptor.forClass(List.class);
      verify(persistenceService)
          .markReady(
              eq(2L), eq(1), eq("sha-zh"), anyString(), eq(4), eq(1), warningsCaptor.capture());
      assertThat(warningsCaptor.getValue()).hasSize(1);
      assertThat(warningsCaptor.getValue().getFirst())
          .contains("ID=11214")
          .contains("第 2 行")
          .contains("options[1]");
    }

    @Test
    @DisplayName("异常行占比超过 maxSkipRatio 时触发熔断并抛出 BENCHMARK_IMPORT_FAILED")
    void abortsWhenSkippedRowRatioExceedsThreshold() throws IOException {
      BenchmarkDatasetEntity dataset = sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 1, null);
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));

      // 3 行里 2 行损坏（66.7% > 20%）
      String jsonl =
          """
          {"id":1,"answer":0,"text":"t1","question":"q1","options":["a","b","c","d"]}
          {"id":2,"answer":1,"text":"t2","question":"q2","options":["a","","","d"]}
          {not-valid-json}
          """;
      Path tempFile = writeTempJsonl(jsonl);
      DownloadedFile downloaded =
          new DownloadedFile(
              tempFile, "sha-corrupt", jsonl.length(), "https://example.test/corrupt.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);

      assertThatThrownBy(() -> importService.executeRemoteImport(1L, 1))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex -> {
                BusinessException be = (BusinessException) ex;
                assertThat(be.getCode()).isEqualTo(ErrorCode.BENCHMARK_IMPORT_FAILED.getCode());
                assertThat(be.getMessage()).contains("异常行比例过高");
              });
      verify(persistenceService, never())
          .markReady(anyLong(), anyInt(), anyString(), anyString(), anyInt(), anyInt(), anyList());
    }

    @Test
    @DisplayName("Benchmark 作用域启用代理时，将代理配置透传至 RemoteDatasetDownloader")
    void passesResolvedBenchmarkProxyToDownloader() throws IOException {
      BenchmarkDatasetEntity dataset =
          sampleDataset(1L, BenchmarkDatasetStatus.IMPORTING, 2, "same-sha");
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(dataset));

      ProxyConfig expectedProxy = ProxyConfig.parse("http://127.0.0.1:7890");
      when(proxyResolver.resolveForScope(NetworkProxyScope.BENCHMARK_DOWNLOAD))
          .thenReturn(expectedProxy);

      Path tempFile = writeTempJsonl("ignored");
      DownloadedFile downloaded =
          new DownloadedFile(tempFile, "same-sha", 7, "https://example.test/test.txt");
      when(downloader.download(anyString(), any())).thenReturn(downloaded);
      when(persistenceService.countItems(1L)).thenReturn(10L);

      importService.executeRemoteImport(1L, 2);

      ArgumentCaptor<DownloadPolicy> captor = ArgumentCaptor.forClass(DownloadPolicy.class);
      verify(downloader).download(anyString(), captor.capture());
      assertThat(captor.getValue().proxy()).isEqualTo(expectedProxy);
    }
  }

  @Nested
  @DisplayName("消费者实体存在性与 attempt fencing 校验")
  class ConsumerGuardTests {

    @Test
    @DisplayName("实体已删除或 attempt 过期时消费者直接跳过（ACK 丢弃）")
    void skipsDeletedOrStaleDataset() {
      TestBenchmarkImportConsumer consumer =
          new TestBenchmarkImportConsumer(
              mock(RedisService.class), datasetRepository, persistenceService, importService);

      when(datasetRepository.findById(99L)).thenReturn(Optional.empty());
      assertThat(consumer.checkShouldSkip(99L, 1)).isTrue();

      BenchmarkDatasetEntity newerAttempt =
          sampleDataset(1L, BenchmarkDatasetStatus.QUEUED, 5, null);
      when(datasetRepository.findById(1L)).thenReturn(Optional.of(newerAttempt));
      assertThat(consumer.checkShouldSkip(1L, 4)).isTrue();
      assertThat(consumer.checkShouldSkip(1L, 5)).isFalse();
    }
  }

  private static class TestBenchmarkImportConsumer extends BenchmarkImportStreamConsumer {

    TestBenchmarkImportConsumer(
        RedisService redisService,
        BenchmarkDatasetRepository datasetRepository,
        BenchmarkItemPersistenceService persistenceService,
        BenchmarkImportService importService) {
      super(redisService, datasetRepository, persistenceService, importService);
    }

    boolean checkShouldSkip(Long datasetId, int attempt) {
      var payload =
          parsePayload(
              StreamMessageId.NEWEST,
              Map.of(
                  "datasetId", datasetId.toString(), "importAttempt", Integer.toString(attempt)));
      return shouldSkip(payload);
    }
  }
}
