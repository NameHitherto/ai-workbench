package interview.guide.modules.benchmark.controller;

import interview.guide.common.result.Result;
import interview.guide.modules.benchmark.model.BenchmarkItemDetailResponse;
import interview.guide.modules.benchmark.model.BenchmarkItemPageResponse;
import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.service.BenchmarkItemQueryService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 基准题库浏览控制器（分页列表、推理类型标签统计、题目详情与历史作答）。 */
@RestController
@RequestMapping("/api/benchmark")
@RequiredArgsConstructor
@Tag(name = "基准题库浏览", description = "分页筛选题库、统计推理类型标签、查看题目详情与历史作答")
public class BenchmarkItemController {

  private final BenchmarkItemQueryService itemQueryService;

  @GetMapping("/datasets/{id}/items")
  @Operation(summary = "分页浏览数据集题目摘要")
  public Result<BenchmarkItemPageResponse> listItems(
      @PathVariable("id") Long datasetId,
      @RequestParam(value = "page", defaultValue = "0") int page,
      @RequestParam(value = "size", defaultValue = "20") int size,
      @RequestParam(value = "keyword", required = false) String keyword,
      @RequestParam(value = "tag", required = false) String tag,
      @RequestParam(value = "evaluated", required = false) Boolean evaluated) {
    return Result.success(
        itemQueryService.listItems(datasetId, page, size, keyword, tag, evaluated));
  }

  @GetMapping("/datasets/{id}/tags")
  @Operation(summary = "获取数据集推理类型标签与各标签题目数")
  public Result<List<BenchmarkTagCountResponse>> listTags(@PathVariable("id") Long datasetId) {
    return Result.success(itemQueryService.listTags(datasetId));
  }

  @GetMapping("/items/{itemId}")
  @Operation(summary = "获取基准题目详情及历史作答摘要")
  public Result<BenchmarkItemDetailResponse> getItemDetail(@PathVariable("itemId") Long itemId) {
    return Result.success(itemQueryService.getItemDetail(itemId));
  }
}
