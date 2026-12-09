package interview.guide.modules.benchmark.controller;

import interview.guide.common.annotation.RateLimit;
import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.common.result.Result;
import interview.guide.infrastructure.file.FileValidationService;
import interview.guide.infrastructure.mapper.BenchmarkMapper;
import interview.guide.modules.benchmark.config.BenchmarkProperties;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetResponse;
import interview.guide.modules.benchmark.model.BenchmarkInfoResponse;
import interview.guide.modules.benchmark.service.BenchmarkDatasetService;
import interview.guide.modules.benchmark.service.BenchmarkImportService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 基准测试数据集查询与导入控制器。 */
@Slf4j
@RestController
@RequestMapping("/api/benchmark")
@RequiredArgsConstructor
@Tag(name = "基准测试数据集", description = "已注册基准列表、数据集状态查询、远程异步导入与本地文件兜底导入")
public class BenchmarkDatasetController {

  private static final Set<String> ALLOWED_EXTENSIONS = Set.of(".txt", ".jsonl", ".json");

  private final BenchmarkDatasetService datasetService;
  private final BenchmarkImportService importService;
  private final BenchmarkMapper benchmarkMapper;
  private final FileValidationService fileValidationService;
  private final BenchmarkProperties properties;

  @GetMapping("/benchmarks")
  @Operation(summary = "获取已注册的基准测试列表")
  public Result<List<BenchmarkInfoResponse>> listBenchmarks() {
    List<BenchmarkInfoResponse> list = datasetService.listBenchmarks().stream()
        .map(benchmarkMapper::toBenchmarkInfoResponse)
        .toList();
    return Result.success(list);
  }

  @GetMapping("/datasets")
  @Operation(summary = "获取基准数据集及导入状态列表")
  public Result<List<BenchmarkDatasetResponse>> listDatasets(
      @RequestParam(value = "benchmark", required = false) String benchmarkCode) {
    List<BenchmarkDatasetResponse> list = datasetService.listDatasets(benchmarkCode).stream()
        .map(this::toDatasetResponse)
        .toList();
    return Result.success(list);
  }

  @PostMapping("/datasets/{id}/import")
  @Operation(summary = "从配置的开源仓库异步下载并导入数据集")
  @RateLimit(
      dimension = RateLimit.Dimension.GLOBAL,
      count = 10,
      interval = 1,
      timeUnit = RateLimit.TimeUnit.MINUTES)
  @RateLimit(
      dimension = RateLimit.Dimension.IP,
      count = 5,
      interval = 1,
      timeUnit = RateLimit.TimeUnit.MINUTES)
  public Result<BenchmarkDatasetResponse> triggerRemoteImport(@PathVariable("id") Long id) {
    BenchmarkDatasetEntity entity = importService.requestRemoteImport(id);
    return Result.success(toDatasetResponse(entity));
  }

  @PostMapping(
      value = "/datasets/{id}/import-file",
      consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  @Operation(summary = "上传本地 JSONL/TXT 数据集文件进行兜底导入")
  @RateLimit(
      dimension = RateLimit.Dimension.GLOBAL,
      count = 10,
      interval = 1,
      timeUnit = RateLimit.TimeUnit.MINUTES)
  @RateLimit(
      dimension = RateLimit.Dimension.IP,
      count = 5,
      interval = 1,
      timeUnit = RateLimit.TimeUnit.MINUTES)
  public Result<BenchmarkDatasetResponse> importFromFile(
      @PathVariable("id") Long id, @RequestParam("file") MultipartFile file) {
    long maxBytes = properties.getDownload().getMaxBytes().toBytes();
    fileValidationService.validateFile(file, maxBytes, "基准数据集");
    validateExtension(file.getOriginalFilename());

    try (InputStream in = file.getInputStream()) {
      BenchmarkDatasetEntity entity =
          importService.importFromUploadedStream(id, in, file.getOriginalFilename());
      return Result.success(toDatasetResponse(entity));
    } catch (IOException e) {
      log.error("[BenchmarkDatasetController] 读取上传文件流失败: datasetId={}", id, e);
      throw new BusinessException(
          ErrorCode.BENCHMARK_IMPORT_FAILED, "读取上传文件失败: " + e.getMessage());
    }
  }

  private BenchmarkDatasetResponse toDatasetResponse(BenchmarkDatasetEntity entity) {
    return benchmarkMapper.toDatasetResponse(entity, datasetService.isDefaultRecommended(entity));
  }

  private void validateExtension(String filename) {
    if (filename == null || filename.isBlank()) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, "上传文件名不能为空");
    }
    String lower = filename.trim().toLowerCase(Locale.ROOT);
    boolean allowed = ALLOWED_EXTENSIONS.stream().anyMatch(lower::endsWith);
    if (!allowed) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "仅支持上传 .txt / .jsonl / .json 格式的基准数据集文件");
    }
  }
}
