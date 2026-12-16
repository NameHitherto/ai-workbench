package interview.guide.modules.benchmark.repository;

import static org.assertj.core.api.Assertions.assertThat;

import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.repository.BenchmarkItemBatchRepository.BatchUpsertRow;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.PagedItemRows;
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
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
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

  @Autowired private BenchmarkDatasetRepository datasetRepository;

  @Autowired private BenchmarkItemRepository itemRepository;

  @Autowired private BenchmarkItemBatchRepository batchRepository;

  @Autowired private BenchmarkItemQueryRepository queryRepository;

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
  }

  @Nested
  @DisplayName("分页、关键词与标签筛选")
  class FilterTests {

    @Test
    @DisplayName("按 seq_no 升序分页返回摘要与选项数")
    void paginatesOrderedBySeqNo() {
      PagedItemRows page0 = queryRepository.findPage(dataset.getId(), null, null, 0, 2);
      PagedItemRows page1 = queryRepository.findPage(dataset.getId(), null, null, 1, 2);

      assertThat(page0.total()).isEqualTo(3);
      assertThat(page0.rows()).extracting("sourceId").containsExactly("2920", "2921");
      assertThat(page0.rows().getFirst().optionCount()).isEqualTo(4);
      assertThat(page1.total()).isEqualTo(3);
      assertThat(page1.rows()).extracting("sourceId").containsExactly("2922");
    }

    @Test
    @DisplayName("关键词支持忽略大小写匹配 sourceId、question 和 context，并正确转义百分号")
    void filtersByKeywordWithEscaping() {
      PagedItemRows byContext = queryRepository.findPage(dataset.getId(), "100%", null, 0, 10);
      PagedItemRows bySourceId = queryRepository.findPage(dataset.getId(), "2921", null, 0, 10);
      PagedItemRows byQuestion = queryRepository.findPage(dataset.getId(), "SELECTED", null, 0, 10);

      assertThat(byContext.rows()).extracting("sourceId").containsExactly("2920");
      assertThat(bySourceId.rows()).extracting("sourceId").containsExactly("2921");
      assertThat(byQuestion.rows()).extracting("sourceId").containsExactly("2922");
    }

    @Test
    @DisplayName("按标签筛选并统计各推理类型标签题数")
    void filtersByTagAndCountsTags() {
      PagedItemRows categorical =
          queryRepository.findPage(dataset.getId(), null, "Categorical Reasoning", 0, 10);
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
}
