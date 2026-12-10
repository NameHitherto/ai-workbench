package interview.guide.modules.benchmark.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** 基准数据集实体，映射 benchmark_dataset 表。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Entity
@Table(
    name = "benchmark_dataset",
    uniqueConstraints = {
      @UniqueConstraint(
          name = "uk_benchmark_dataset_identity",
          columnNames = {"benchmark_code", "task", "language", "split"})
    },
    indexes = {
      @Index(name = "idx_benchmark_dataset_code_status", columnList = "benchmark_code,status")
    })
public class BenchmarkDatasetEntity {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "benchmark_code", nullable = false, length = 64)
  private String benchmarkCode;

  @Column(name = "task", nullable = false, length = 32)
  private String task;

  @Column(name = "language", nullable = false, length = 16)
  private String language;

  @Column(name = "split", nullable = false, length = 32)
  private String split;

  @Column(name = "display_name", nullable = false, length = 128)
  private String displayName;

  @Column(name = "license", length = 64)
  private String license;

  @Column(name = "source_url", length = 1000)
  private String sourceUrl;

  @Column(name = "content_sha256", length = 64)
  private String contentSha256;

  @Builder.Default
  @Column(name = "item_count", nullable = false)
  private Integer itemCount = 0;

  @Builder.Default
  @Column(name = "skipped_count", nullable = false)
  private Integer skippedCount = 0;

  @Builder.Default
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "import_warnings", nullable = false)
  private List<String> importWarnings = new ArrayList<>();

  @Builder.Default
  @Enumerated(EnumType.STRING)
  @Column(name = "status", nullable = false, length = 20)
  private BenchmarkDatasetStatus status = BenchmarkDatasetStatus.NOT_IMPORTED;

  @Column(name = "last_error", columnDefinition = "TEXT")
  private String lastError;

  @Builder.Default
  @Column(name = "import_attempt", nullable = false)
  private Integer importAttempt = 0;

  @Column(name = "imported_at")
  private LocalDateTime importedAt;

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
    if (itemCount == null) {
      itemCount = 0;
    }
    if (skippedCount == null) {
      skippedCount = 0;
    }
    if (importWarnings == null) {
      importWarnings = new ArrayList<>();
    }
    if (status == null) {
      status = BenchmarkDatasetStatus.NOT_IMPORTED;
    }
    if (importAttempt == null) {
      importAttempt = 0;
    }
  }

  @PreUpdate
  void preUpdate() {
    updatedAt = LocalDateTime.now();
  }
}
