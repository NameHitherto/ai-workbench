package interview.guide.modules.networkproxy.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.LocalDateTime;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** 系统网络代理配置实体（单行配置 id=1，按作用域显式控制生效范围）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@Entity
@Table(name = "network_proxy_setting")
public class NetworkProxySettingEntity {

  public static final Long SINGLETON_ID = 1L;

  @Id
  private Long id;

  @Builder.Default
  @Enumerated(EnumType.STRING)
  @Column(name = "mode", nullable = false, length = 16)
  private NetworkProxyMode mode = NetworkProxyMode.DIRECT;

  @Column(name = "proxy_url", length = 512)
  private String proxyUrl;

  @Builder.Default
  @Column(name = "benchmark_download_enabled", nullable = false)
  private boolean benchmarkDownloadEnabled = false;

  @Column(name = "created_at", nullable = false)
  private LocalDateTime createdAt;

  @Column(name = "updated_at", nullable = false)
  private LocalDateTime updatedAt;

  @PrePersist
  void prePersist() {
    LocalDateTime now = LocalDateTime.now();
    if (id == null) {
      id = SINGLETON_ID;
    }
    if (mode == null) {
      mode = NetworkProxyMode.DIRECT;
    }
    if (createdAt == null) {
      createdAt = now;
    }
    updatedAt = now;
  }

  @PreUpdate
  void preUpdate() {
    updatedAt = LocalDateTime.now();
  }
}
