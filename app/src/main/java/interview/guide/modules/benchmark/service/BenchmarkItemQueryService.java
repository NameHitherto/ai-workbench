package interview.guide.modules.benchmark.service;

import interview.guide.common.exception.BusinessException;
import interview.guide.common.exception.ErrorCode;
import interview.guide.infrastructure.mapper.BenchmarkMapper;
import interview.guide.modules.benchmark.model.BenchmarkDatasetEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemDetailResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemEntity;
import interview.guide.modules.benchmark.model.BenchmarkItemPageResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemSummaryResponse;
import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.model.BenchmarkTrialSummaryDTO;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.ItemSummaryRow;
import interview.guide.modules.benchmark.repository.BenchmarkItemQueryRepository.PagedItemRows;
import interview.guide.modules.benchmark.repository.BenchmarkItemRepository;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 基准题库只读浏览服务（分页筛选、标签统计、题目详情与历史作答）。 */
@Service
@RequiredArgsConstructor
public class BenchmarkItemQueryService {

  public static final int DEFAULT_PAGE_SIZE = 20;
  public static final int MAX_PAGE_SIZE = 100;
  private static final int QUESTION_PREVIEW_MAX_LENGTH = 80;
  private static final int CONTEXT_PREVIEW_MAX_LENGTH = 100;

  private final BenchmarkDatasetService datasetService;
  private final BenchmarkItemRepository itemRepository;
  private final BenchmarkItemQueryRepository itemQueryRepository;
  private final BenchmarkMapper benchmarkMapper;

  /**
   * 分页查询指定数据集下的题目摘要，批量关联每题最近一次作答结果。
   */
  @Transactional(readOnly = true)
  public BenchmarkItemPageResponse listItems(
      Long datasetId,
      int page,
      int size,
      String keyword,
      String tag,
      Boolean evaluated) {
    validatePagination(page, size);
    datasetService.getDatasetOrThrow(datasetId);

    PagedItemRows paged =
        itemQueryRepository.findPage(datasetId, keyword, tag, evaluated, page, size);
    if (paged.rows().isEmpty()) {
      int totalPages = calculateTotalPages(paged.total(), size);
      return new BenchmarkItemPageResponse(List.of(), page, size, paged.total(), totalPages);
    }

    List<Long> itemIds = paged.rows().stream().map(ItemSummaryRow::id).toList();
    Map<Long, BenchmarkTrialSummaryDTO> latestTrialMap =
        itemQueryRepository.findLatestTrialsByItemIds(itemIds);

    List<BenchmarkItemSummaryResponse> items = paged.rows().stream()
        .map(row -> toSummaryResponse(row, latestTrialMap.get(row.id())))
        .toList();

    int totalPages = calculateTotalPages(paged.total(), size);
    return new BenchmarkItemPageResponse(items, page, size, paged.total(), totalPages);
  }

  /**
   * 查询单道题详情及其历史作答列表。
   */
  @Transactional(readOnly = true)
  public BenchmarkItemDetailResponse getItemDetail(Long itemId) {
    BenchmarkItemEntity item = itemRepository
        .findById(itemId)
        .orElseThrow(
            () ->
                new BusinessException(
                    ErrorCode.BENCHMARK_ITEM_NOT_FOUND, "基准题目不存在: " + itemId));

    Long datasetId = item.getDatasetId() != null
        ? item.getDatasetId()
        : (item.getDataset() != null ? item.getDataset().getId() : null);
    BenchmarkDatasetEntity dataset = datasetId != null
        ? datasetService.getDatasetOrThrow(datasetId)
        : item.getDataset();
    if (dataset == null) {
      throw new BusinessException(ErrorCode.BENCHMARK_DATASET_NOT_FOUND, "题目所属基准数据集不存在");
    }

    List<BenchmarkTrialSummaryDTO> trials = itemQueryRepository.findTrialsByItemId(itemId);
    return benchmarkMapper.toItemDetailResponse(item, dataset, trials);
  }

  /**
   * 查询指定数据集的推理类型标签与各标签题目数。
   */
  @Transactional(readOnly = true)
  public List<BenchmarkTagCountResponse> listTags(Long datasetId) {
    datasetService.getDatasetOrThrow(datasetId);
    return itemQueryRepository.countTagsByDatasetId(datasetId);
  }

  private void validatePagination(int page, int size) {
    if (page < 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, "页码 page 不能小于 0");
    }
    if (size < 1 || size > MAX_PAGE_SIZE) {
      throw new BusinessException(
          ErrorCode.BAD_REQUEST, "每页条数 size 必须在 1 到 " + MAX_PAGE_SIZE + " 之间");
    }
  }

  private BenchmarkItemSummaryResponse toSummaryResponse(
      ItemSummaryRow row, BenchmarkTrialSummaryDTO latestTrial) {
    return new BenchmarkItemSummaryResponse(
        row.id(),
        row.datasetId(),
        row.sourceId(),
        row.seqNo(),
        truncatePreview(row.question(), QUESTION_PREVIEW_MAX_LENGTH),
        truncatePreview(row.context(), CONTEXT_PREVIEW_MAX_LENGTH),
        row.optionCount(),
        row.tags(),
        latestTrial);
  }

  private int calculateTotalPages(long total, int size) {
    if (total <= 0) {
      return 0;
    }
    return (int) ((total + size - 1) / size);
  }

  static String truncatePreview(String raw, int maxLength) {
    if (raw == null || raw.isBlank()) {
      return "";
    }
    String normalized = raw.trim().replaceAll("\\s+", " ");
    if (normalized.length() <= maxLength) {
      return normalized;
    }
    return normalized.substring(0, maxLength) + "...";
  }
}
