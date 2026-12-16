package interview.guide.modules.benchmark.repository;

import static org.assertj.core.api.Assertions.assertThat;

import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkDatasetStatus;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration;
import org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(classes = BenchmarkItemBatchRepositoryTest.Config.class)
@ActiveProfiles("test")
@DisplayName("基准数据集与题目仓库测试（H2）")
class BenchmarkItemBatchRepositoryTest {

  @ImportAutoConfiguration({
    DataSourceAutoConfiguration.class,
    JdbcTemplateAutoConfiguration.class,
    HibernateJpaAutoConfiguration.class
  })
  @EnableTransactionManagement
  @EntityScan(basePackageClasses = {BenchmarkDatasetEntity.class, BenchmarkItemEntity.class})
  @EnableJpaRepositories(
      basePackageClasses = {BenchmarkDatasetRepository.class, BenchmarkItemRepository.class})
  @Import(BenchmarkItemBatchRepository.class)
  static class Config {}

  @Autowired private BenchmarkDatasetRepository datasetRepository;

  @Autowired private BenchmarkItemRepository itemRepository;

  @Autowired private BenchmarkItemBatchRepository batchRepository;

  private BenchmarkDatasetEntity dataset;

  @BeforeEach
  void setUp() {
    itemRepository.deleteAllInBatch();
    datasetRepository.deleteAllInBatch();
    dataset =
        datasetRepository.save(
            BenchmarkDatasetEntity.builder()
                .benchmarkCode("LOGIQA2")
                .task("MRC")
                .language("en")
                .split("test")
                .displayName("LogiQA 2.0 MRC (English · test)")
                .license("CC BY-NC-SA 4.0")
                .build());
  }

  @Nested
  @DisplayName("批量 upsert 与 JSON 字段映射")
  class BatchUpsertTests {

    @Test
    @DisplayName("首次批量插入后可通过 JPA 正确反序列化 JSON 字段")
    void insertsAndDeserializesJsonFields() {
      List<BatchUpsertRow> rows =
          List.of(
              new BatchUpsertRow(
                  "2920",
                  1,
                  "One seminar had 18 participants.",
                  "Which can be concluded?",
                  "[\"Opt A\",\"Opt B\",\"Opt C\",\"Opt D\"]",
                  "D",
                  "[\"Sufficient Conditional Reasoning\"]",
                  "{\"id\":2920,\"answer\":3}",
                  "hash-v1"));

      int affected = batchRepository.upsertBatch(dataset.getId(), rows);

      assertThat(affected).isEqualTo(1);
      List<BenchmarkItemEntity> items =
          itemRepository.findByDatasetIdOrderBySeqNoAsc(dataset.getId());
      assertThat(items).hasSize(1);
      BenchmarkItemEntity saved = items.getFirst();
      assertThat(saved.getSourceId()).isEqualTo("2920");
      assertThat(saved.getSeqNo()).isEqualTo(1);
      assertThat(saved.getGoldAnswer()).isEqualTo("D");
      assertThat(saved.getOptions()).containsExactly("Opt A", "Opt B", "Opt C", "Opt D");
      assertThat(saved.getTags()).containsExactly("Sufficient Conditional Reasoning");
      assertThat(saved.getRawPayload()).containsEntry("id", 2920).containsEntry("answer", 3);
    }

    @Test
    @DisplayName("内容哈希未变时幂等跳过；内容变更时原地更新且保留主键 ID")
    void skipsUnchangedAndUpdatesChangedInPlace() {
      BatchUpsertRow initial =
          new BatchUpsertRow(
              "100",
              1,
              "ctx-1",
              "q-1",
              "[\"A1\",\"B1\",\"C1\",\"D1\"]",
              "A",
              "[]",
              "{\"id\":100}",
              "hash-1");
      batchRepository.upsertBatch(dataset.getId(), List.of(initial));
      Long originalId =
          itemRepository.findByDatasetIdAndSourceId(dataset.getId(), "100").orElseThrow().getId();

      int unchangedAffected = batchRepository.upsertBatch(dataset.getId(), List.of(initial));
      assertThat(unchangedAffected).isZero();

      BatchUpsertRow modified =
          new BatchUpsertRow(
              "100",
              1,
              "ctx-2",
              "q-2",
              "[\"A2\",\"B2\",\"C2\",\"D2\"]",
              "B",
              "[\"Categorical Reasoning\"]",
              "{\"id\":100,\"answer\":1}",
              "hash-2");
      int updatedAffected = batchRepository.upsertBatch(dataset.getId(), List.of(modified));

      assertThat(updatedAffected).isEqualTo(1);
      BenchmarkItemEntity reloaded =
          itemRepository.findByDatasetIdAndSourceId(dataset.getId(), "100").orElseThrow();
      assertThat(reloaded.getId()).isEqualTo(originalId);
      assertThat(reloaded.getQuestion()).isEqualTo("q-2");
      assertThat(reloaded.getGoldAnswer()).isEqualTo("B");
      assertThat(reloaded.getTags()).containsExactly("Categorical Reasoning");
    }
  }

  @Nested
  @DisplayName("数据集导入状态 attempt fencing")
  class AttemptFencingTests {

    @Test
    @Transactional
    @DisplayName("attempt 匹配时允许状态推进，过期的旧 attempt 写入被忽略")
    void fencesStaleAttemptUpdates() {
      dataset.setStatus(BenchmarkDatasetStatus.QUEUED);
      dataset.setImportAttempt(2);
      datasetRepository.saveAndFlush(dataset);

      LocalDateTime now = LocalDateTime.now();
      int staleImporting =
          datasetRepository.markImportingIfAttemptMatches(
              dataset.getId(),
              1,
              BenchmarkDatasetStatus.IMPORTING,
              List.of(BenchmarkDatasetStatus.QUEUED),
              now);
      assertThat(staleImporting).isZero();

      int validImporting =
          datasetRepository.markImportingIfAttemptMatches(
              dataset.getId(),
              2,
              BenchmarkDatasetStatus.IMPORTING,
              List.of(BenchmarkDatasetStatus.QUEUED),
              now);
      assertThat(validImporting).isEqualTo(1);

      int staleReady =
          datasetRepository.markReadyIfAttemptMatches(
              dataset.getId(),
              1,
              BenchmarkDatasetStatus.READY,
              "old-sha",
              "https://example.test/old",
              10,
              0,
              now,
              now);
      assertThat(staleReady).isZero();

      int validReady =
          datasetRepository.markReadyIfAttemptMatches(
              dataset.getId(),
              2,
              BenchmarkDatasetStatus.READY,
              "new-sha",
              "https://example.test/new",
              1572,
              3,
              now,
              now);
      assertThat(validReady).isEqualTo(1);

      BenchmarkDatasetEntity updated = datasetRepository.findById(dataset.getId()).orElseThrow();
      assertThat(updated.getStatus()).isEqualTo(BenchmarkDatasetStatus.READY);
      assertThat(updated.getContentSha256()).isEqualTo("new-sha");
      assertThat(updated.getItemCount()).isEqualTo(1572);
      assertThat(updated.getSkippedCount()).isEqualTo(3);
    }
  }
}
