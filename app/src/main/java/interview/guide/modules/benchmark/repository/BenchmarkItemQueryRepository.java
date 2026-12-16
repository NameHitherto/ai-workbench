package interview.guide.modules.benchmark.repository;

import interview.guide.modules.benchmark.model.BenchmarkTagCountResponse;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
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

/** 基准题库的分页查询与标签统计，兼容 PostgreSQL 与 H2。 */
@Slf4j
@Repository
@RequiredArgsConstructor
public class BenchmarkItemQueryRepository {

  private final JdbcTemplate jdbcTemplate;
  private final ObjectMapper objectMapper;

  private volatile Boolean postgresDialect;

  public record ItemSummaryRow(
      Long id,
      Long datasetId,
      String sourceId,
      Integer seqNo,
      String context,
      String question,
      int optionCount,
      List<String> tags) {}

  public record PagedItemRows(List<ItemSummaryRow> rows, long total) {}

  public PagedItemRows findPage(Long datasetId, String keyword, String tag, int page, int size) {
    boolean pg = isPostgres();

    String normalizedKeyword = normalizeBlank(keyword);
    String normalizedTag = normalizeBlank(tag);

    // H2 不支持 PostgreSQL jsonb @> 运算符：存在 tag 筛选时先按其他条件取出并在内存精确匹配标签再分页
    if (!pg && normalizedTag != null) {
      return findPageWithInMemoryTagFilter(datasetId, normalizedKeyword, normalizedTag, page, size);
    }

    StringBuilder where = new StringBuilder(" WHERE i.dataset_id = ?");
    List<Object> params = new ArrayList<>();
    params.add(datasetId);

    appendKeywordPredicate(where, params, normalizedKeyword);
    if (pg && normalizedTag != null) {
      where.append(" AND i.tags @> CAST(? AS jsonb)");
      params.add(toJsonArrayLiteral(normalizedTag));
    }

    String countSql = "SELECT COUNT(*) FROM benchmark_item i" + where;
    Long totalObj = jdbcTemplate.queryForObject(countSql, Long.class, params.toArray());
    long total = totalObj == null ? 0L : totalObj;
    if (total == 0L) {
      return new PagedItemRows(List.of(), 0L);
    }

    List<Object> pageParams = new ArrayList<>(params);
    pageParams.add(size);
    pageParams.add((long) page * size);

    String dataSql =
        """
        SELECT i.id, i.dataset_id, i.source_id, i.seq_no, i.context, i.question, i.options, i.tags
        FROM benchmark_item i
        """
            + where
            + " ORDER BY i.seq_no ASC, i.id ASC LIMIT ? OFFSET ?";

    List<ItemSummaryRow> rows =
        jdbcTemplate.query(dataSql, (rs, rowNum) -> mapItemSummaryRow(rs), pageParams.toArray());
    return new PagedItemRows(rows, total);
  }

  public List<BenchmarkTagCountResponse> countTagsByDatasetId(Long datasetId) {
    if (isPostgres()) {
      String sql =
          """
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

  private PagedItemRows findPageWithInMemoryTagFilter(
      Long datasetId, String keyword, String tag, int page, int size) {
    StringBuilder where = new StringBuilder(" WHERE i.dataset_id = ?");
    List<Object> params = new ArrayList<>();
    params.add(datasetId);

    appendKeywordPredicate(where, params, keyword);

    String sql =
        """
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
      boolean pg =
          productName != null && productName.toLowerCase(Locale.ROOT).contains("postgresql");
      postgresDialect = pg;
      return pg;
    } catch (SQLException e) {
      log.warn("[BenchmarkItemQuery] 检测数据库方言失败，按非 PostgreSQL 处理", e);
      postgresDialect = false;
      return false;
    }
  }
}
