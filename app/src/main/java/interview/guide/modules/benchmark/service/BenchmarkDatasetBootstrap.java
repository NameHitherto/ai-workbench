package interview.guide.modules.benchmark.service;

import lombok.RequiredArgsConstructor;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 应用就绪后登记所有基准适配器声明的数据集元信息。 */
@Component
@RequiredArgsConstructor
public class BenchmarkDatasetBootstrap {

  private final BenchmarkDatasetService datasetService;

  @EventListener(ApplicationReadyEvent.class)
  public void onApplicationReady() {
    datasetService.syncAdapterDatasets();
  }
}
