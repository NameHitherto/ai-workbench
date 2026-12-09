package interview.guide.modules.benchmark.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** 归一化基准题目实体，映射 benchmark_item 表。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Entity
@Table(
    name = "benchmark_item",
    uniqueConstraints = {
      @UniqueConstraint(
          name = "uk_benchmark_item_dataset_source",
          columnNames = {"dataset_id", "source_id"})
    },
    indexes = {
      @Index(name = "idx_benchmark_item_dataset_seq", columnList = "dataset_id,seq_no")
    })
public class BenchmarkItemEntity {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "dataset_id", nullable = false)
  private BenchmarkDatasetEntity dataset;

  @Column(name = "dataset_id", insertable = false, updatable = false)
  private Long datasetId;

  @Column(name = "source_id", nullable = false, length = 128)
  private String sourceId;

  @Column(name = "seq_no", nullable = false)
  private Integer seqNo;

  @Column(name = "context", columnDefinition = "TEXT")
  private String context;

  @Column(name = "question", nullable = false, columnDefinition = "TEXT")
  private String question;

  @Builder.Default
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "options", nullable = false)
  private List<String> options = new ArrayList<>();

  @Column(name = "gold_answer", nullable = false, length = 32)
  private String goldAnswer;

  @Builder.Default
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "tags", nullable = false)
  private List<String> tags = new ArrayList<>();

  @Builder.Default
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "raw_payload", nullable = false)
  private Map<String, Object> rawPayload = new LinkedHashMap<>();

  @Column(name = "content_hash", nullable = false, length = 64)
  private String contentHash;

  @Column(name = "created_at", nullable = false)
  private LocalDateTime createdAt;

  @Column(name = "updated_at", nullable = false)
  private LocalDateTime updatedAt;

  @PrePersist
  void prePersist() {
    LocalDateTime now = LocalDateTime.now();
    if (createdAt == null) {
      createdAt = now;
    }
    updatedAt = now;
    if (options == null) {
      options = new ArrayList<>();
    }
    if (tags == null) {
      tags = new ArrayList<>();
    }
    if (rawPayload == null) {
      rawPayload = new LinkedHashMap<>();
    }
  }

  @PreUpdate
  void preUpdate() {
    updatedAt = LocalDateTime.now();
  }
}
