package interview.guide.modules.benchmark.repository;

import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import interview.guide.modules.benchmark.model.BenchmarkTrialSummaryDTO;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.sql.DataSource;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 基准题库浏览只读查询仓库。
 *
 * <p>基于 JdbcTemplate 封装带关键词/标签/是否作答筛选的分页查询、GIN 索引标签聚合以及批量最近作答查询，
 * 避免 N+1 问题并同时兼容 PostgreSQL 与 H2 测试环境。
 */
@Slf4j
@Repository
@RequiredArgsConstructor
public class BenchmarkItemQueryRepository {

  private static final int TRIAL_HISTORY_LIMIT = 50;

  private final JdbcTemplate jdbcTemplate;
  private final ObjectMapper objectMapper;

  private volatile Boolean postgresDialect;
  private volatile boolean trialTablesConfirmed;

  public record ItemSummaryRow(
      Long id,
      Long datasetId,
      String sourceId,
      Integer seqNo,
      String context,
      String question,
      int optionCount,
      List<String> tags) {
  }

  public record PagedItemRows(List<ItemSummaryRow> rows, long total) {
  }

  /**
   * 按数据集、关键字、标签、是否作答过分页查询题目摘要。
   */
  public PagedItemRows findPage(
      Long datasetId,
      String keyword,
      String tag,
      Boolean evaluated,
      int page,
      int size) {
    boolean pg = isPostgres();
    boolean hasTrials = pg || hasTrialTables();

    if (Boolean.TRUE.equals(evaluated) && !hasTrials) {
      return new PagedItemRows(List.of(), 0L);
    }

    String normalizedKeyword = normalizeBlank(keyword);
    String normalizedTag = normalizeBlank(tag);

    // H2 不支持 PostgreSQL jsonb @> 运算符：存在 tag 筛选时先按其他条件取出并在内存精确匹配标签再分页
    if (!pg && normalizedTag != null) {
      return findPageWithInMemoryTagFilter(
          datasetId, normalizedKeyword, normalizedTag, evaluated, hasTrials, page, size);
    }

    StringBuilder where = new StringBuilder(" WHERE i.dataset_id = ?");
    List<Object> params = new ArrayList<>();
    params.add(datasetId);

    appendKeywordPredicate(where, params, normalizedKeyword);
    if (pg && normalizedTag != null) {
      where.append(" AND i.tags @> CAST(? AS jsonb)");
      params.add(toJsonArrayLiteral(normalizedTag));
    }
    appendEvaluatedPredicate(where, evaluated, hasTrials);

    String countSql = "SELECT COUNT(*) FROM benchmark_item i" + where;
    Long totalObj = jdbcTemplate.queryForObject(countSql, Long.class, params.toArray());
    long total = totalObj == null ? 0L : totalObj;
    if (total == 0L) {
      return new PagedItemRows(List.of(), 0L);
    }

    List<Object> pageParams = new ArrayList<>(params);
    pageParams.add(size);
    pageParams.add((long) page * size);

    String dataSql = """
        SELECT i.id, i.dataset_id, i.source_id, i.seq_no, i.context, i.question, i.options, i.tags
        FROM benchmark_item i
        """
        + where
        + " ORDER BY i.seq_no ASC, i.id ASC LIMIT ? OFFSET ?";

    List<ItemSummaryRow> rows =
        jdbcTemplate.query(dataSql, (rs, rowNum) -> mapItemSummaryRow(rs), pageParams.toArray());
    return new PagedItemRows(rows, total);
  }

  /**
   * 统计数据集中各推理类型标签及其对应题目数量（按题数降序、标签名升序）。
   */
  public List<BenchmarkTagCountResponse> countTagsByDatasetId(Long datasetId) {
    if (isPostgres()) {
      String sql = """
          SELECT tag, COUNT(*) AS cnt
          FROM benchmark_item, jsonb_array_elements_text(tags) AS tag
          WHERE dataset_id = ?
          GROUP BY tag
          ORDER BY cnt DESC, tag ASC
          """;
      return jdbcTemplate.query(
          sql,
          (rs, rowNum) -> new BenchmarkTagCountResponse(rs.getString("tag"), rs.getLong("cnt")),
          datasetId);
    }

    String sql = "SELECT tags FROM benchmark_item WHERE dataset_id = ?";
    Map<String, Long> counts = new HashMap<>();
    jdbcTemplate.query(
        sql,
        rs -> {
          for (String tag : parseStringList(rs.getString("tags"))) {
            counts.merge(tag, 1L, Long::sum);
          }
        },
        datasetId);

    return counts.entrySet().stream()
        .sorted(
            Comparator.<Map.Entry<String, Long>>comparingLong(Map.Entry::getValue)
                .reversed()
                .thenComparing(Map.Entry::getKey))
        .map(entry -> new BenchmarkTagCountResponse(entry.getKey(), entry.getValue()))
        .toList();
  }

  /**
   * 批量查询一组题目各自最近一次作答摘要（单条窗口函数 SQL，避免 N+1）。
   */
  public Map<Long, BenchmarkTrialSummaryDTO> findLatestTrialsByItemIds(List<Long> itemIds) {
    if (itemIds == null || itemIds.isEmpty()) {
      return Map.of();
    }
    if (!isPostgres() && !hasTrialTables()) {
      return Map.of();
    }

    String placeholders = String.join(",", Collections.nCopies(itemIds.size(), "?"));
    String sql = """
        SELECT item_id, trial_id, run_id, status, predicted_answer,
               correct, parse_status, provider_id, model,
               latency_ms, created_at, completed_at
        FROM (
          SELECT t.item_id,
                 t.id AS trial_id,
                 t.run_id,
                 t.status,
                 t.predicted_answer,
                 t.correct,
                 t.parse_status,
                 r.provider_id,
                 r.model,
                 t.latency_ms,
                 t.created_at,
                 t.completed_at,
                 ROW_NUMBER() OVER (
                   PARTITION BY t.item_id
                   ORDER BY t.created_at DESC, t.id DESC
                 ) AS rn
          FROM benchmark_trial t
          JOIN benchmark_run r ON r.id = t.run_id
          WHERE t.item_id IN (%s)
        ) ranked
        WHERE rn = 1
        """.formatted(placeholders);

    Map<Long, BenchmarkTrialSummaryDTO> result = new LinkedHashMap<>(itemIds.size());
    jdbcTemplate.query(
        sql,
        rs -> {
          long itemId = rs.getLong("item_id");
          result.put(itemId, mapTrialSummary(rs));
        },
        itemIds.toArray());
    return result;
  }

  /**
   * 查询单道题的历史作答列表（按创建时间倒序，最多返回最近 50 条）。
   */
  public List<BenchmarkTrialSummaryDTO> findTrialsByItemId(Long itemId) {
    if (!isPostgres() && !hasTrialTables()) {
      return List.of();
    }

    String sql = """
        SELECT t.id AS trial_id,
               t.run_id,
               t.status,
               t.predicted_answer,
               t.correct,
               t.parse_status,
               r.provider_id,
               r.model,
               t.latency_ms,
               t.created_at,
               t.completed_at
        FROM benchmark_trial t
        JOIN benchmark_run r ON r.id = t.run_id
        WHERE t.item_id = ?
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ?
        """;

    return jdbcTemplate.query(sql, (rs, rowNum) -> mapTrialSummary(rs), itemId, TRIAL_HISTORY_LIMIT);
  }

  private PagedItemRows findPageWithInMemoryTagFilter(
      Long datasetId,
      String keyword,
      String tag,
      Boolean evaluated,
      boolean hasTrials,
      int page,
      int size) {
    StringBuilder where = new StringBuilder(" WHERE i.dataset_id = ?");
    List<Object> params = new ArrayList<>();
    params.add(datasetId);

    appendKeywordPredicate(where, params, keyword);
    appendEvaluatedPredicate(where, evaluated, hasTrials);

    String sql = """
        SELECT i.id, i.dataset_id, i.source_id, i.seq_no, i.context, i.question, i.options, i.tags
        FROM benchmark_item i
        """
        + where
        + " ORDER BY i.seq_no ASC, i.id ASC";

    List<ItemSummaryRow> candidates =
        jdbcTemplate.query(sql, (rs, rowNum) -> mapItemSummaryRow(rs), params.toArray());
    List<ItemSummaryRow> filtered =
        candidates.stream().filter(row -> row.tags().contains(tag)).toList();

    long total = filtered.size();
    int offset = page * size;
    if (offset >= filtered.size()) {
      return new PagedItemRows(List.of(), total);
    }
    int end = Math.min(offset + size, filtered.size());
    return new PagedItemRows(filtered.subList(offset, end), total);
  }

  private void appendKeywordPredicate(StringBuilder where, List<Object> params, String keyword) {
    if (keyword == null) {
      return;
    }
    String pattern = "%" + escapeLike(keyword.toLowerCase(Locale.ROOT)) + "%";
    where.append(
        " AND (LOWER(i.source_id) LIKE ? ESCAPE '!'"
            + " OR LOWER(i.question) LIKE ? ESCAPE '!'"
            + " OR LOWER(COALESCE(i.context, '')) LIKE ? ESCAPE '!')");
    params.add(pattern);
    params.add(pattern);
    params.add(pattern);
  }

  private void appendEvaluatedPredicate(StringBuilder where, Boolean evaluated, boolean hasTrials) {
    if (evaluated == null || !hasTrials) {
      return;
    }
    if (Boolean.TRUE.equals(evaluated)) {
      where.append(" AND EXISTS (SELECT 1 FROM benchmark_trial t WHERE t.item_id = i.id)");
    } else {
      where.append(" AND NOT EXISTS (SELECT 1 FROM benchmark_trial t WHERE t.item_id = i.id)");
    }
  }

  private ItemSummaryRow mapItemSummaryRow(ResultSet rs) throws SQLException {
    List<String> options = parseStringList(rs.getString("options"));
    List<String> tags = parseStringList(rs.getString("tags"));
    return new ItemSummaryRow(
        rs.getLong("id"),
        rs.getLong("dataset_id"),
        rs.getString("source_id"),
        rs.getInt("seq_no"),
        rs.getString("context"),
        rs.getString("question"),
        options.size(),
        tags);
  }

  private BenchmarkTrialSummaryDTO mapTrialSummary(ResultSet rs) throws SQLException {
    Object correctObj = rs.getObject("correct");
    Boolean correct = correctObj instanceof Boolean b ? b : null;
    long latencyVal = rs.getLong("latency_ms");
    Long latencyMs = rs.wasNull() ? null : latencyVal;
    return new BenchmarkTrialSummaryDTO(
        rs.getLong("trial_id"),
        rs.getLong("run_id"),
        rs.getString("status"),
        rs.getString("predicted_answer"),
        correct,
        rs.getString("parse_status"),
        rs.getString("provider_id"),
        rs.getString("model"),
        latencyMs,
        toLocalDateTime(rs.getTimestamp("created_at")),
        toLocalDateTime(rs.getTimestamp("completed_at")));
  }

  private LocalDateTime toLocalDateTime(Timestamp timestamp) {
    return timestamp == null ? null : timestamp.toLocalDateTime();
  }

  private List<String> parseStringList(String rawJson) {
    if (rawJson == null || rawJson.isBlank()) {
      return List.of();
    }
    try {
      JsonNode node = objectMapper.readTree(rawJson);
      if (node.isString()) {
        node = objectMapper.readTree(node.asString());
      }
      if (!node.isArray()) {
        return List.of();
      }
      List<String> items = new ArrayList<>(node.size());
      for (JsonNode child : node) {
        if (child != null && !child.isNull()) {
          items.add(child.asString());
        }
      }
      return List.copyOf(items);
    } catch (JacksonException e) {
      log.warn("[BenchmarkItemQuery] 解析 JSON 字符串数组失败: raw={}", rawJson, e);
      return List.of();
    }
  }

  private String toJsonArrayLiteral(String singleValue) {
    try {
      return objectMapper.writeValueAsString(List.of(singleValue));
    } catch (JacksonException e) {
      throw new IllegalStateException("序列化标签筛选条件失败", e);
    }
  }

  private String escapeLike(String value) {
    return value.replace("!", "!!").replace("%", "!%").replace("_", "!_");
  }

  private String normalizeBlank(String value) {
    if (value == null) {
      return null;
    }
    String trimmed = value.trim();
    return trimmed.isEmpty() ? null : trimmed;
  }

  private boolean isPostgres() {
    Boolean cached = postgresDialect;
    if (cached != null) {
      return cached;
    }
    DataSource dataSource = jdbcTemplate.getDataSource();
    if (dataSource == null) {
      postgresDialect = false;
      return false;
    }
    try (Connection connection = dataSource.getConnection()) {
      String productName = connection.getMetaData().getDatabaseProductName();
      boolean pg = productName != null && productName.toLowerCase(Locale.ROOT).contains("postgresql");
      postgresDialect = pg;
      return pg;
    } catch (SQLException e) {
      log.warn("[BenchmarkItemQuery] 检测数据库方言失败，按非 PostgreSQL 处理", e);
      postgresDialect = false;
      return false;
    }
  }

  private boolean hasTrialTables() {
    if (trialTablesConfirmed) {
      return true;
    }
    DataSource dataSource = jdbcTemplate.getDataSource();
    if (dataSource == null) {
      return false;
    }
    try (Connection connection = dataSource.getConnection()) {
      DatabaseMetaData meta = connection.getMetaData();
      boolean hasTrial = tableExists(meta, "benchmark_trial");
      boolean hasRun = tableExists(meta, "benchmark_run");
      if (hasTrial && hasRun) {
        trialTablesConfirmed = true;
        return true;
      }
      return false;
    } catch (SQLException e) {
      log.warn("[BenchmarkItemQuery] 检查 benchmark_trial/benchmark_run 表存在性失败", e);
      return false;
    }
  }

  private boolean tableExists(DatabaseMetaData meta, String tableName) throws SQLException {
    String[] candidates = {tableName, tableName.toUpperCase(Locale.ROOT)};
    for (String candidate : candidates) {
      try (ResultSet rs = meta.getTables(null, null, candidate, new String[] {"TABLE"})) {
        if (rs.next()) {
          return true;
        }
      }
    }
    return false;
  }
}
