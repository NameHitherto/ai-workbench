package interview.guide.modules.benchmark.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.util.unit.DataSize;
import org.springframework.validation.annotation.Validated;

/** 基准测试模块配置（统一收敛在 app.benchmark 下）。 */
@Data
@Component
@Validated
@ConfigurationProperties(prefix = "app.benchmark")
public class BenchmarkProperties {

  @Valid
  @NotNull
  private DownloadProperties download = new DownloadProperties();

  @Min(1)
  private int importBatchSize = 500;

  /** 单次导入允许跳过的异常行最大占比（超过则判定文件格式不匹配并整批失败）。 */
  @DecimalMin("0.0")
  @DecimalMax("1.0")
  private double maxSkipRatio = 0.20;

  /** 落库并展示给前端的异常行警告最大采样条数。 */
  @Min(1)
  private int maxRecordedWarnings = 20;

  @Valid
  @NotNull
  private LogiQa2Properties logiqa2 = new LogiQa2Properties();

  @Data
  public static class DownloadProperties {

    @NotEmpty
    private List<String> allowedHosts = new ArrayList<>(List.of("raw.githubusercontent.com"));

    @NotNull
    private Duration connectTimeout = Duration.ofSeconds(10);

    @NotNull
    private Duration readTimeout = Duration.ofSeconds(30);

    @NotNull
    private DataSize maxBytes = DataSize.ofMegabytes(64);
  }

  @Data
  public static class LogiQa2Properties {

    @NotBlank
    private String sourceBaseUrl = "https://raw.githubusercontent.com/csitfun/LogiQA2.0/main";

    /** 本轮默认仅开放 MRC（en + zh），NLI 待后续阶段开启。 */
    private boolean enableNli = false;
  }
}
