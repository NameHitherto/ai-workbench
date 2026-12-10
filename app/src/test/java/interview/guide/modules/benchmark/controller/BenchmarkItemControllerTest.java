package interview.guide.modules.benchmark.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.common.result.Result;
import interview.guide.infrastructure.mapper.BenchmarkMapper;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemDetailResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemPageResponse;
import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.model.BenchmarkTrialSummaryDTO;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.ItemSummaryRow;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.PagedItemRows;
import interview.guide.modules.benchmark.repository.BenchmarkItemRepository;
import interview.guide.modules.benchmark.service.BenchmarkDatasetService;
import interview.guide.modules.benchmark.service.BenchmarkItemQueryService;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mapstruct.factory.Mappers;

@DisplayName("基准题库浏览控制器与服务单元测试")
class BenchmarkItemControllerTest {

  private BenchmarkDatasetService datasetService;
  private BenchmarkItemRepository itemRepository;
  private BenchmarkItemQueryRepository itemQueryRepository;
  private BenchmarkItemController controller;

  @BeforeEach
  void setUp() {
    datasetService = mock(BenchmarkDatasetService.class);
    itemRepository = mock(BenchmarkItemRepository.class);
    itemQueryRepository = mock(BenchmarkItemQueryRepository.class);
    BenchmarkMapper mapper = Mappers.getMapper(BenchmarkMapper.class);
    BenchmarkItemQueryService queryService = new BenchmarkItemQueryService(
        datasetService, itemRepository, itemQueryRepository, mapper);
    controller = new BenchmarkItemController(queryService);
  }

  private BenchmarkDatasetEntity sampleDataset() {
    return BenchmarkDatasetEntity.builder()
        .id(10L)
        .benchmarkCode("LOGIQA2")
        .task("MRC")
        .language("en")
        .split("test")
        .displayName("LogiQA 2.0 MRC (English · test)")
        .build();
  }

  @Nested
  @DisplayName("题目分页列表与摘要截断")
  class ListItemsTests {

    @Test
    @DisplayName("分页返回题干 80 字摘要并批量拼接最近一次作答")
    void returnsPagedSummariesWithTruncatedQuestionAndLatestTrial() {
      when(datasetService.getDatasetOrThrow(10L)).thenReturn(sampleDataset());
      String longQuestion = "A".repeat(95);
      ItemSummaryRow row = new ItemSummaryRow(
          101L,
          10L,
          "2920",
          1,
          "Some\n  multiline\tcontext",
          longQuestion,
          4,
          List.of("Categorical Reasoning"));
      when(itemQueryRepository.findPage(10L, "logic", "Categorical Reasoning", true, 0, 20))
          .thenReturn(new PagedItemRows(List.of(row), 41L));

      BenchmarkTrialSummaryDTO latestTrial = new BenchmarkTrialSummaryDTO(
          501L,
          60L,
          "SUCCEEDED",
          "D",
          true,
          "PARSED",
          "deepseek",
          "deepseek-reasoner",
          1850L,
          LocalDateTime.of(2026, 12, 10, 10, 0),
          LocalDateTime.of(2026, 12, 10, 10, 0, 2));
      when(itemQueryRepository.findLatestTrialsByItemIds(List.of(101L)))
          .thenReturn(Map.of(101L, latestTrial));

      Result<BenchmarkItemPageResponse> result =
          controller.listItems(10L, 0, 20, "logic", "Categorical Reasoning", true);

      assertThat(result.isSuccess()).isTrue();
      BenchmarkItemPageResponse page = result.getData();
      assertThat(page.total()).isEqualTo(41L);
      assertThat(page.totalPages()).isEqualTo(3);
      assertThat(page.items()).hasSize(1);
      assertThat(page.items().getFirst().questionPreview()).isEqualTo("A".repeat(80) + "...");
      assertThat(page.items().getFirst().contextPreview()).isEqualTo("Some multiline context");
      assertThat(page.items().getFirst().latestTrial()).isEqualTo(latestTrial);
    }

    @Test
    @DisplayName("非法分页参数抛出 BAD_REQUEST 业务异常")
    void rejectsInvalidPagination() {
      assertThatThrownBy(() -> controller.listItems(10L, -1, 20, null, null, null))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex ->
                  assertThat(((BusinessException) ex).getCode())
                      .isEqualTo(ErrorCode.BAD_REQUEST.getCode()));

      assertThatThrownBy(() -> controller.listItems(10L, 0, 101, null, null, null))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex ->
                  assertThat(((BusinessException) ex).getCode())
                      .isEqualTo(ErrorCode.BAD_REQUEST.getCode()));
    }
  }

  @Nested
  @DisplayName("标签统计与题目详情")
  class TagAndDetailTests {

    @Test
    @DisplayName("标签统计先校验数据集存在再返回各标签题数")
    void listsTagCounts() {
      when(datasetService.getDatasetOrThrow(10L)).thenReturn(sampleDataset());
      when(itemQueryRepository.countTagsByDatasetId(10L))
          .thenReturn(List.of(new BenchmarkTagCountResponse("Categorical Reasoning", 42L)));

      Result<List<BenchmarkTagCountResponse>> result = controller.listTags(10L);

      assertThat(result.isSuccess()).isTrue();
      assertThat(result.getData())
          .containsExactly(new BenchmarkTagCountResponse("Categorical Reasoning", 42L));
      verify(datasetService).getDatasetOrThrow(10L);
    }

    @Test
    @DisplayName("返回题目详情并携带数据集元信息与历史作答")
    void returnsItemDetailWithTrials() {
      BenchmarkDatasetEntity dataset = sampleDataset();
      BenchmarkItemEntity entity = BenchmarkItemEntity.builder()
          .id(101L)
          .dataset(dataset)
          .datasetId(10L)
          .sourceId("2920")
          .seqNo(1)
          .context("Premise text")
          .question("Which option follows?")
          .options(List.of("Opt A", "Opt B", "Opt C", "Opt D"))
          .goldAnswer("D")
          .tags(List.of("Categorical Reasoning"))
          .createdAt(LocalDateTime.of(2026, 12, 10, 9, 0))
          .updatedAt(LocalDateTime.of(2026, 12, 10, 9, 0))
          .build();
      when(itemRepository.findById(101L)).thenReturn(Optional.of(entity));
      when(datasetService.getDatasetOrThrow(10L)).thenReturn(dataset);
      when(itemQueryRepository.findTrialsByItemId(101L)).thenReturn(List.of());

      Result<BenchmarkItemDetailResponse> result = controller.getItemDetail(101L);

      assertThat(result.isSuccess()).isTrue();
      BenchmarkItemDetailResponse detail = result.getData();
      assertThat(detail.id()).isEqualTo(101L);
      assertThat(detail.datasetDisplayName()).isEqualTo("LogiQA 2.0 MRC (English · test)");
      assertThat(detail.options()).containsExactly("Opt A", "Opt B", "Opt C", "Opt D");
      assertThat(detail.goldAnswer()).isEqualTo("D");
      assertThat(detail.trials()).isEmpty();
    }

    @Test
    @DisplayName("题目不存在时抛出 BENCHMARK_ITEM_NOT_FOUND")
    void throwsWhenItemMissing() {
      when(itemRepository.findById(999L)).thenReturn(Optional.empty());

      assertThatThrownBy(() -> controller.getItemDetail(999L))
          .isInstanceOf(BusinessException.class)
          .satisfies(
              ex ->
                  assertThat(((BusinessException) ex).getCode())
                      .isEqualTo(ErrorCode.BENCHMARK_ITEM_NOT_FOUND.getCode()));
    }
  }
}
