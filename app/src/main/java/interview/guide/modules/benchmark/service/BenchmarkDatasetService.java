package interview.guide.modules.benchmark.service;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapter;
import interview.guide.modules.benchmark.adapter.BenchmarkAdapterRegistry;
import interview.guide.modules.benchmark.adapter.DatasetDescriptor;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.repository.BenchmarkDatasetRepository;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 基准数据集元数据管理与查询服务。 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BenchmarkDatasetService {

  private final BenchmarkAdapterRegistry adapterRegistry;
  private final BenchmarkDatasetRepository datasetRepository;

  public List<BenchmarkAdapter> listBenchmarks() {
    return adapterRegistry.listAll();
  }

  @Transactional(readOnly = true)
  public List<BenchmarkDatasetEntity> listDatasets(String benchmarkCode) {
    if (benchmarkCode == null || benchmarkCode.isBlank()) {
      return datasetRepository.findAllByOrderByIdAsc();
    }
    String normalized = benchmarkCode.trim();
    adapterRegistry.getRequired(normalized);
    return datasetRepository.findByBenchmarkCodeOrderByIdAsc(normalized);
  }

  @Transactional(readOnly = true)
  public BenchmarkDatasetEntity getDatasetOrThrow(Long datasetId) {
    return datasetRepository
        .findById(datasetId)
        .orElseThrow(
            () ->
                new BusinessException(
                    ErrorCode.BENCHMARK_DATASET_NOT_FOUND, "基准数据集不存在: " + datasetId));
  }

  public boolean isDefaultRecommended(BenchmarkDatasetEntity entity) {
    try {
      return adapterRegistry
          .getRequiredDataset(
              entity.getBenchmarkCode(), entity.getTask(), entity.getLanguage(), entity.getSplit())
          .defaultRecommended();
    } catch (BusinessException e) {
      return false;
    }
  }

  /** 启动时将各 BenchmarkAdapter 声明的数据集登记到 benchmark_dataset（缺省为 NOT_IMPORTED）。 */
  @Transactional
  public void syncAdapterDatasets() {
    for (BenchmarkAdapter adapter : adapterRegistry.listAll()) {
      for (DatasetDescriptor descriptor : adapter.datasets()) {
        upsertDescriptorMetadata(adapter, descriptor);
      }
    }
  }

  private void upsertDescriptorMetadata(BenchmarkAdapter adapter, DatasetDescriptor descriptor) {
    String resolvedUrl = adapter.resolveSourceUrl(descriptor);
    datasetRepository
        .findByBenchmarkCodeAndTaskAndLanguageAndSplit(
            descriptor.benchmarkCode(),
            descriptor.task(),
            descriptor.language(),
            descriptor.split())
        .ifPresentOrElse(
            existing -> updateMetadataIfChanged(existing, descriptor, resolvedUrl),
            () -> insertNotImported(descriptor, resolvedUrl));
  }

  private void updateMetadataIfChanged(
      BenchmarkDatasetEntity existing, DatasetDescriptor descriptor, String resolvedUrl) {
    boolean changed = false;
    if (!Objects.equals(existing.getDisplayName(), descriptor.displayName())) {
      existing.setDisplayName(descriptor.displayName());
      changed = true;
    }
    if (!Objects.equals(existing.getLicense(), descriptor.license())) {
      existing.setLicense(descriptor.license());
      changed = true;
    }
    if (existing.getSourceUrl() == null || existing.getSourceUrl().isBlank()) {
      existing.setSourceUrl(resolvedUrl);
      changed = true;
    }
    if (changed) {
      datasetRepository.save(existing);
    }
  }

  private void insertNotImported(DatasetDescriptor descriptor, String resolvedUrl) {
    BenchmarkDatasetEntity entity =
        BenchmarkDatasetEntity.builder()
            .benchmarkCode(descriptor.benchmarkCode())
            .task(descriptor.task())
            .language(descriptor.language())
            .split(descriptor.split())
            .displayName(descriptor.displayName())
            .license(descriptor.license())
            .sourceUrl(resolvedUrl)
            .status(BenchmarkDatasetStatus.NOT_IMPORTED)
            .itemCount(0)
            .importAttempt(0)
            .build();
    try {
      datasetRepository.saveAndFlush(entity);
      log.info(
          "[Benchmark] 已登记基准数据集: {}/{}/{}/{}",
          descriptor.benchmarkCode(),
          descriptor.task(),
          descriptor.language(),
          descriptor.split());
    } catch (DataIntegrityViolationException e) {
      // 多实例并发启动时唯一索引兜底，忽略并发插入冲突
      log.debug(
          "[Benchmark] 基准数据集已由其他实例登记: {}/{}/{}/{}",
          descriptor.benchmarkCode(),
          descriptor.task(),
          descriptor.language(),
          descriptor.split(),
          e);
    }
  }
}
