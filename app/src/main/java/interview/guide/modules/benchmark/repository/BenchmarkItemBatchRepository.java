package interview.guide.modules.benchmark.repository;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 基准题目批量 upsert 仓库。
 *
 * <p>PostgreSQL 使用单条 INSERT ... ON CONFLICT DO UPDATE (仅 content_hash 变更时更新)， 规避 IDENTITY 主键下 JPA
 * 无法批处理的问题；H2 测试环境自动降级为批量查询 + 批量写，保持语义一致。
 */
@Repository
@RequiredArgsConstructor
public class BenchmarkItemBatchRepository {

  private static final String POSTGRES_UPSERT_SQL =
      """
      INSERT INTO benchmark_item (
        dataset_id, source_id, seq_no, context, question,
        options, gold_answer, tags, raw_payload, content_hash,
        created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?,
        CAST(? AS jsonb), ?, CAST(? AS jsonb), CAST(? AS jsonb), ?,
        ?, ?
      )
      ON CONFLICT (dataset_id, source_id) DO UPDATE SET
        seq_no = EXCLUDED.seq_no,
        context = EXCLUDED.context,
        question = EXCLUDED.question,
        options = EXCLUDED.options,
        gold_answer = EXCLUDED.gold_answer,
        tags = EXCLUDED.tags,
        raw_payload = EXCLUDED.raw_payload,
        content_hash = EXCLUDED.content_hash,
        updated_at = EXCLUDED.updated_at
      WHERE benchmark_item.content_hash <> EXCLUDED.content_hash
      """;

  private static final String H2_INSERT_SQL =
      """
      INSERT INTO benchmark_item (
        dataset_id, source_id, seq_no, context, question,
        options, gold_answer, tags, raw_payload, content_hash,
        created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?,
        ? FORMAT JSON, ?, ? FORMAT JSON, ? FORMAT JSON, ?,
        ?, ?
      )
      """;

  private static final String H2_UPDATE_SQL =
      """
      UPDATE benchmark_item
         SET seq_no = ?,
             context = ?,
             question = ?,
             options = ? FORMAT JSON,
             gold_answer = ?,
             tags = ? FORMAT JSON,
             raw_payload = ? FORMAT JSON,
             content_hash = ?,
             updated_at = ?
       WHERE dataset_id = ?
         AND source_id = ?
      """;

  private final JdbcTemplate jdbcTemplate;

  private volatile Boolean postgresDialect;

  public record BatchUpsertRow(
      String sourceId,
      int seqNo,
      String context,
      String question,
      String optionsJson,
      String goldAnswer,
      String tagsJson,
      String rawPayloadJson,
      String contentHash) {}

  /** 批量写入或按 content_hash 幂等更新题目，返回实际插入或更新的行数。 */
  public int upsertBatch(Long datasetId, List<BatchUpsertRow> rows) {
    if (rows == null || rows.isEmpty()) {
      return 0;
    }
    Timestamp now = Timestamp.valueOf(LocalDateTime.now());
    if (isPostgres()) {
      return upsertBatchPostgres(datasetId, rows, now);
    }
    return upsertBatchH2(datasetId, rows, now);
  }

  private int upsertBatchPostgres(Long datasetId, List<BatchUpsertRow> rows, Timestamp now) {
    List<Object[]> args = new ArrayList<>(rows.size());
    for (BatchUpsertRow row : rows) {
      args.add(toInsertParams(datasetId, row, now));
    }
    int[] counts = jdbcTemplate.batchUpdate(POSTGRES_UPSERT_SQL, args);
    return sumAffected(counts);
  }

  private int upsertBatchH2(Long datasetId, List<BatchUpsertRow> rows, Timestamp now) {
    Map<String, String> existingHashes = findExistingHashes(datasetId, rows);
    List<Object[]> inserts = new ArrayList<>();
    List<Object[]> updates = new ArrayList<>();

    for (BatchUpsertRow row : rows) {
      String existingHash = existingHashes.get(row.sourceId());
      if (existingHash == null) {
        inserts.add(toInsertParams(datasetId, row, now));
      } else if (!existingHash.equals(row.contentHash())) {
        updates.add(
            new Object[] {
              row.seqNo(),
              row.context(),
              row.question(),
              row.optionsJson(),
              row.goldAnswer(),
              row.tagsJson(),
              row.rawPayloadJson(),
              row.contentHash(),
              now,
              datasetId,
              row.sourceId()
            });
      }
    }

    int affected = 0;
    if (!inserts.isEmpty()) {
      affected += sumAffected(jdbcTemplate.batchUpdate(H2_INSERT_SQL, inserts));
    }
    if (!updates.isEmpty()) {
      affected += sumAffected(jdbcTemplate.batchUpdate(H2_UPDATE_SQL, updates));
    }
    return affected;
  }

  private Map<String, String> findExistingHashes(Long datasetId, List<BatchUpsertRow> rows) {
    String placeholders = String.join(",", Collections.nCopies(rows.size(), "?"));
    String sql =
        "SELECT source_id, content_hash FROM benchmark_item "
            + "WHERE dataset_id = ? AND source_id IN ("
            + placeholders
            + ")";
    Object[] params = new Object[rows.size() + 1];
    params[0] = datasetId;
    for (int i = 0; i < rows.size(); i++) {
      params[i + 1] = rows.get(i).sourceId();
    }
    Map<String, String> hashes = new HashMap<>(rows.size());
    jdbcTemplate.query(
        sql,
        rs -> {
          hashes.put(rs.getString("source_id"), rs.getString("content_hash"));
        },
        params);
    return hashes;
  }

  private Object[] toInsertParams(Long datasetId, BatchUpsertRow row, Timestamp now) {
    return new Object[] {
      datasetId,
      row.sourceId(),
      row.seqNo(),
      row.context(),
      row.question(),
      row.optionsJson(),
      row.goldAnswer(),
      row.tagsJson(),
      row.rawPayloadJson(),
      row.contentHash(),
      now,
      now
    };
  }

  private int sumAffected(int[] counts) {
    int total = 0;
    for (int count : counts) {
      if (count > 0) {
        total += count;
      }
    }
    return total;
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
      boolean pg = productName != null && productName.toLowerCase().contains("postgresql");
      postgresDialect = pg;
      return pg;
    } catch (SQLException e) {
      postgresDialect = false;
      return false;
    }
  }
}
