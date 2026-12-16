package interview.guide.modules.benchmark.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.common.result.Result;
import interview.guide.infrastructure.file.FileValidationService;
import interview.guide.infrastructure.mapper.BenchmarkMapper;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapterRegistry;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import interview.guide.modules.benchmark.logiqa2.LogiQa2Adapter;
import interview.guide.modules.benchmark.logiqa2.LogiQa2RecordParser;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetResponse;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.model.BenchmarkInfoResponse;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import interview.guide.modules.benchmark.service.BenchmarkDatasetService;
import interview.guide.modules.benchmark.service.BenchmarkImportService;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mapstruct.factory.Mappers;
import org.springframework.mock.web.MockMultipartFile;

@DisplayName("基准数据集控制器与 MapStruct 映射单元测试")
class BenchmarkDatasetControllerTest {

  private BenchmarkDatasetRepository datasetRepository;
  private BenchmarkImportService importService;
  private BenchmarkDatasetController controller;

  @BeforeEach
  void setUp() {
    BenchmarkProperties properties = new BenchmarkProperties();
    LogiQa2Adapter adapter = new LogiQa2Adapter(properties, new LogiQa2RecordParser());
    BenchmarkAdapterRegistry registry = new BenchmarkAdapterRegistry(List.of(adapter));
    datasetRepository = mock(BenchmarkDatasetRepository.class);
    BenchmarkDatasetService datasetService =
        new BenchmarkDatasetService(registry, datasetRepository);
    importService = mock(BenchmarkImportService.class);
    BenchmarkMapper mapper = Mappers.getMapper(BenchmarkMapper.class);
    controller =
        new BenchmarkDatasetController(
            datasetService, importService, mapper, new FileValidationService(), properties);
  }

  private BenchmarkDatasetEntity entity(
      Long id, String split, BenchmarkDatasetStatus status, int itemCount) {
    return BenchmarkDatasetEntity.builder()
        .id(id)
        .benchmarkCode("LOGIQA2")
        .task("MRC")
        .language("en")
        .split(split)
        .displayName("LogiQA 2.0 MRC (English · " + split + ")")
        .license("CC BY-NC-SA 4.0")
        .status(status)
        .itemCount(itemCount)
        .importAttempt(1)
        .build();
  }

  @Nested
  @DisplayName("基准与数据集列表查询")
  class QueryTests {

    @Test
    @DisplayName("返回已注册基准信息及数据集数量")
    void listsRegisteredBenchmarks() {
      Result<List<BenchmarkInfoResponse>> result = controller.listBenchmarks();

      assertThat(result.isSuccess()).isTrue();
      assertThat(result.getData()).hasSize(1);
      BenchmarkInfoResponse info = result.getData().getFirst();
      assertThat(info.code()).isEqualTo("LOGIQA2");
      assertThat(info.license()).isEqualTo("CC BY-NC-SA 4.0");
      assertThat(info.datasetCount()).isEqualTo(6);
    }

    @Test
    @DisplayName("映射数据集响应并正确标注默认推荐项（test 为 true，train 为 false）")
    void mapsDatasetsWithDefaultRecommendation() {
      when(datasetRepository.findByBenchmarkCodeOrderByIdAsc("LOGIQA2"))
          .thenReturn(
              List.of(
                  entity(1L, "test", BenchmarkDatasetStatus.READY, 1572),
                  entity(2L, "train", BenchmarkDatasetStatus.NOT_IMPORTED, 0)));

      Result<List<BenchmarkDatasetResponse>> result = controller.listDatasets("LOGIQA2");

      assertThat(result.isSuccess()).isTrue();
      assertThat(result.getData()).hasSize(2);
      assertThat(result.getData().get(0).defaultRecommended()).isTrue();
      assertThat(result.getData().get(0).itemCount()).isEqualTo(1572);
      assertThat(result.getData().get(1).defaultRecommended()).isFalse();
    }
  }

  @Nested
  @DisplayName("远程导入与本地上传兜底")
  class ImportTests {

    @Test
    @DisplayName("触发远程导入委托给 ImportService 并返回 QUEUED 响应")
    void triggersRemoteImport() {
      when(importService.requestRemoteImport(1L))
          .thenReturn(entity(1L, "test", BenchmarkDatasetStatus.QUEUED, 0));

      Result<BenchmarkDatasetResponse> result = controller.triggerRemoteImport(1L);

      assertThat(result.isSuccess()).isTrue();
      assertThat(result.getData().status()).isEqualTo(BenchmarkDatasetStatus.QUEUED);
      verify(importService).requestRemoteImport(1L);
    }

    @Test
    @DisplayName("本地上传校验扩展名：拒绝非法后缀，合法 .txt 委托给 ImportService")
    void validatesUploadedFileExtensionAndDelegates() {
      MockMultipartFile invalidFile =
          new MockMultipartFile(
              "file",
              "malware.exe",
              "application/octet-stream",
              "abc".getBytes(StandardCharsets.UTF_8));

      assertThatThrownBy(() -> controller.importFromFile(1L, invalidFile))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex ->
                  assertThat(((BusinessException) ex).getCode())
                      .isEqualTo(ErrorCode.BAD_REQUEST.getCode()));
      verify(importService, never()).importFromUploadedStream(any(), any(), any());

      MockMultipartFile validFile =
          new MockMultipartFile(
              "file", "test.txt", "text/plain", "{\"id\":1}\n".getBytes(StandardCharsets.UTF_8));
      when(importService.importFromUploadedStream(eq(1L), any(), eq("test.txt")))
          .thenReturn(entity(1L, "test", BenchmarkDatasetStatus.READY, 1));

      Result<BenchmarkDatasetResponse> result = controller.importFromFile(1L, validFile);

      assertThat(result.isSuccess()).isTrue();
      assertThat(result.getData().status()).isEqualTo(BenchmarkDatasetStatus.READY);
      assertThat(result.getData().itemCount()).isEqualTo(1);
    }
  }
}
