package interview.guide.modules.benchmark.repository;

import static org.assertj.core.api.Assertions.assertThat;

import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.model.BenchmarkTrialSummaryDTO;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.PagedItemRows;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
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
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(classes = BenchmarkItemQueryRepositoryTest.Config.class)
@ActiveProfiles("test")
@DisplayName("基准题库浏览查询仓库测试（H2）")
class BenchmarkItemQueryRepositoryTest {

  @ImportAutoConfiguration({
    DataSourceAutoConfiguration.class,
    JdbcTemplateAutoConfiguration.class,
    HibernateJpaAutoConfiguration.class
  })
  @EnableTransactionManagement
  @EntityScan(basePackageClasses = {BenchmarkDatasetEntity.class, BenchmarkItemEntity.class})
  @EnableJpaRepositories(
      basePackageClasses = {BenchmarkDatasetRepository.class, BenchmarkItemRepository.class})
  @Import({BenchmarkItemBatchRepository.class, BenchmarkItemQueryRepository.class})
  static class Config {

    @Bean
    ObjectMapper objectMapper() {
      return new ObjectMapper();
    }
  }

  @Autowired
  private BenchmarkDatasetRepository datasetRepository;

  @Autowired
  private BenchmarkItemRepository itemRepository;

  @Autowired
  private BenchmarkItemBatchRepository batchRepository;

  @Autowired
  private BenchmarkItemQueryRepository queryRepository;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  private BenchmarkDatasetEntity dataset;
  private Long item1Id;
  private Long item2Id;
  private Long item3Id;

  @BeforeEach
  void setUp() {
    ensureTrialTables();
    jdbcTemplate.execute("DELETE FROM benchmark_trial");
    jdbcTemplate.execute("DELETE FROM benchmark_run");
    itemRepository.deleteAllInBatch();
    datasetRepository.deleteAllInBatch();

    dataset = datasetRepository.save(BenchmarkDatasetEntity.builder()
        .benchmarkCode("LOGIQA2")
        .task("MRC")
        .language("en")
        .split("test")
        .displayName("LogiQA 2.0 MRC (English · test)")
        .license("CC BY-NC-SA 4.0")
        .build());

    batchRepository.upsertBatch(
        dataset.getId(),
        List.of(
            new BatchUpsertRow(
                "2920",
                1,
                "One seminar had 18 participants with 100% attendance.",
                "Which conclusion follows from the seminar?",
                "[\"Opt A\",\"Opt B\",\"Opt C\",\"Opt D\"]",
                "D",
                "[\"Sufficient Conditional Reasoning\",\"Categorical Reasoning\"]",
                "{\"id\":2920}",
                "h1"),
            new BatchUpsertRow(
                "2921",
                2,
                "Jupiter has more than 70 moons.",
                "Which best supports the water statement?",
                "[\"A\",\"B\",\"C\",\"D\"]",
                "C",
                "[\"Categorical Reasoning\"]",
                "{\"id\":2921}",
                "h2"),
            new BatchUpsertRow(
                "2922",
                3,
                "A university selects teachers for funding.",
                "Who must be selected?",
                "[\"A\",\"B\",\"C\",\"D\"]",
                "A",
                "[]",
                "{\"id\":2922}",
                "h3")));

    item1Id = itemRepository.findByDatasetIdAndSourceId(dataset.getId(), "2920").orElseThrow().getId();
    item2Id = itemRepository.findByDatasetIdAndSourceId(dataset.getId(), "2921").orElseThrow().getId();
    item3Id = itemRepository.findByDatasetIdAndSourceId(dataset.getId(), "2922").orElseThrow().getId();
  }

  private void ensureTrialTables() {
    jdbcTemplate.execute("""
        CREATE TABLE IF NOT EXISTS benchmark_run (
          id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
          request_id VARCHAR(64) NOT NULL,
          dataset_id BIGINT NOT NULL,
          mode VARCHAR(20) NOT NULL,
          provider_id VARCHAR(64) NOT NULL,
          model VARCHAR(128) NOT NULL,
          status VARCHAR(20) NOT NULL,
          created_at TIMESTAMP NOT NULL,
          updated_at TIMESTAMP NOT NULL
        )
        """);
    jdbcTemplate.execute("""
        CREATE TABLE IF NOT EXISTS benchmark_trial (
          id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
          run_id BIGINT NOT NULL,
          item_id BIGINT NOT NULL,
          order_no INTEGER NOT NULL,
          status VARCHAR(20) NOT NULL,
          predicted_answer VARCHAR(32),
          correct BOOLEAN,
          parse_status VARCHAR(20),
          latency_ms BIGINT,
          created_at TIMESTAMP NOT NULL,
          completed_at TIMESTAMP
        )
        """);
  }

  private long insertRun(String requestId, String providerId, String model) {
    Timestamp now = Timestamp.valueOf(LocalDateTime.now());
    jdbcTemplate.update(
        """
        INSERT INTO benchmark_run
          (request_id, dataset_id, mode, provider_id, model, status, created_at, updated_at)
        VALUES (?, ?, 'SINGLE', ?, ?, 'COMPLETED', ?, ?)
        """,
        requestId,
        dataset.getId(),
        providerId,
        model,
        now,
        now);
    Long id = jdbcTemplate.queryForObject(
        "SELECT id FROM benchmark_run WHERE request_id = ?", Long.class, requestId);
    return id == null ? 0L : id;
  }

  private void insertTrial(
      long runId,
      long itemId,
      int orderNo,
      String predictedAnswer,
      Boolean correct,
      LocalDateTime createdAt) {
    Timestamp ts = Timestamp.valueOf(createdAt);
    jdbcTemplate.update(
        """
        INSERT INTO benchmark_trial
          (run_id, item_id, order_no, status, predicted_answer, correct, parse_status,
           latency_ms, created_at, completed_at)
        VALUES (?, ?, ?, 'SUCCEEDED', ?, ?, 'PARSED', 1200, ?, ?)
        """,
        runId,
        itemId,
        orderNo,
        predictedAnswer,
        correct,
        ts,
        ts);
  }

  @Nested
  @DisplayName("分页、关键词与标签筛选")
  class FilterTests {

    @Test
    @DisplayName("按 seq_no 升序分页返回摘要与选项数")
    void paginatesOrderedBySeqNo() {
      PagedItemRows page0 = queryRepository.findPage(dataset.getId(), null, null, null, 0, 2);
      PagedItemRows page1 = queryRepository.findPage(dataset.getId(), null, null, null, 1, 2);

      assertThat(page0.total()).isEqualTo(3);
      assertThat(page0.rows()).extracting("sourceId").containsExactly("2920", "2921");
      assertThat(page0.rows().getFirst().optionCount()).isEqualTo(4);
      assertThat(page1.total()).isEqualTo(3);
      assertThat(page1.rows()).extracting("sourceId").containsExactly("2922");
    }

    @Test
    @DisplayName("关键词支持忽略大小写匹配 sourceId、question 和 context，并正确转义百分号")
    void filtersByKeywordWithEscaping() {
      PagedItemRows byContext = queryRepository.findPage(dataset.getId(), "100%", null, null, 0, 10);
      PagedItemRows bySourceId = queryRepository.findPage(dataset.getId(), "2921", null, null, 0, 10);
      PagedItemRows byQuestion = queryRepository.findPage(dataset.getId(), "SELECTED", null, null, 0, 10);

      assertThat(byContext.rows()).extracting("sourceId").containsExactly("2920");
      assertThat(bySourceId.rows()).extracting("sourceId").containsExactly("2921");
      assertThat(byQuestion.rows()).extracting("sourceId").containsExactly("2922");
    }

    @Test
    @DisplayName("按标签筛选并统计各推理类型标签题数")
    void filtersByTagAndCountsTags() {
      PagedItemRows categorical = queryRepository.findPage(
          dataset.getId(), null, "Categorical Reasoning", null, 0, 10);
      List<BenchmarkTagCountResponse> tagCounts =
          queryRepository.countTagsByDatasetId(dataset.getId());

      assertThat(categorical.total()).isEqualTo(2);
      assertThat(categorical.rows()).extracting("sourceId").containsExactly("2920", "2921");
      assertThat(tagCounts)
          .containsExactly(
              new BenchmarkTagCountResponse("Categorical Reasoning", 2),
              new BenchmarkTagCountResponse("Sufficient Conditional Reasoning", 1));
    }
  }

  @Nested
  @DisplayName("作答状态筛选与批量最近作答查询")
  class TrialQueryTests {

    @Test
    @DisplayName("evaluated 筛选与批量最近作答正确返回最新一次记录，历史列表按时间倒序")
    void queriesEvaluatedAndLatestTrials() {
      long run1 = insertRun("req-1", "deepseek", "deepseek-chat");
      long run2 = insertRun("req-2", "deepseek", "deepseek-reasoner");

      LocalDateTime t1 = LocalDateTime.of(2026, 12, 10, 10, 0);
      LocalDateTime t2 = LocalDateTime.of(2026, 12, 10, 11, 0);
      insertTrial(run1, item1Id, 1, "B", false, t1);
      insertTrial(run2, item1Id, 1, "D", true, t2);
      insertTrial(run1, item2Id, 2, "C", true, t1);

      PagedItemRows evaluatedItems =
          queryRepository.findPage(dataset.getId(), null, null, true, 0, 10);
      PagedItemRows unevaluatedItems =
          queryRepository.findPage(dataset.getId(), null, null, false, 0, 10);

      assertThat(evaluatedItems.rows()).extracting("sourceId").containsExactly("2920", "2921");
      assertThat(unevaluatedItems.rows()).extracting("sourceId").containsExactly("2922");

      Map<Long, BenchmarkTrialSummaryDTO> latest =
          queryRepository.findLatestTrialsByItemIds(List.of(item1Id, item2Id, item3Id));
      assertThat(latest).containsOnlyKeys(item1Id, item2Id);
      assertThat(latest.get(item1Id).predictedAnswer()).isEqualTo("D");
      assertThat(latest.get(item1Id).correct()).isTrue();
      assertThat(latest.get(item1Id).model()).isEqualTo("deepseek-reasoner");
      assertThat(latest.get(item2Id).predictedAnswer()).isEqualTo("C");

      List<BenchmarkTrialSummaryDTO> history = queryRepository.findTrialsByItemId(item1Id);
      assertThat(history).hasSize(2);
      assertThat(history.get(0).model()).isEqualTo("deepseek-reasoner");
      assertThat(history.get(1).model()).isEqualTo("deepseek-chat");
    }
  }
}
