package ai.workbench.modules.benchmark.repository;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers(disabledWithoutDocker = true)
class BenchmarkMigrationTest {
  @Container
  static final GenericContainer<?> POSTGRES =
      new GenericContainer<>("pgvector/pgvector:pg16")
          .withEnv("POSTGRES_PASSWORD", "test-only")
          .withExposedPorts(5432)
          .waitingFor(Wait.forLogMessage(".*database system is ready to accept connections.*", 2));

  @Test
  @DisplayName("升级清除所有评测表并保留题库")
  void upgrade() {
    var source =
        new DriverManagerDataSource(
            "jdbc:postgresql://"
                + POSTGRES.getHost()
                + ":"
                + POSTGRES.getMappedPort(5432)
                + "/postgres",
            "postgres",
            "test-only");
    Flyway.configure().dataSource(source).target("20261212").load().migrate();
    var sql = new JdbcTemplate(source);
    sql.execute(
        """
        INSERT INTO benchmark_dataset(benchmark_code,task,language,split,display_name,created_at,updated_at)
        VALUES ('LOGIQA2','MRC','en','test','demo',now(),now());
        INSERT INTO benchmark_item(dataset_id,source_id,seq_no,question,options,gold_answer,raw_payload,content_hash,created_at,updated_at)
        VALUES (1,'q',1,'demo','[]','A','{}','test',now(),now());
        INSERT INTO benchmark_run(request_id,dataset_id,mode,provider_id,model,prompt_template,prompt_version,created_at,updated_at)
        SELECT kind,1,kind,'local','model','demo','v1',now(),now() FROM unnest(ARRAY['SINGLE','SEQUENTIAL','RANDOM']) AS kind;
        INSERT INTO benchmark_trial(run_id,item_id,order_no,created_at,updated_at)
        SELECT id,1,1,now(),now() FROM benchmark_run;
        INSERT INTO benchmark_trace_event(trial_id,seq,event_type,created_at)
        SELECT id,1,'TRIAL_STARTED',now() FROM benchmark_trial;
        """);
    Flyway.configure().dataSource(source).target("20261218.2").load().migrate();
    sql.update("""
        INSERT INTO resumes (file_hash, original_filename, uploaded_at)
        VALUES ('before-auth', 'demo.pdf', now())
        """);
    var flyway = Flyway.configure().dataSource(source).load();
    flyway.migrate();
    flyway.validate();
    assertThat(sql.queryForObject(
            "SELECT user_id FROM resumes WHERE file_hash = 'before-auth'", Long.class))
        .isEqualTo(1L);
    assertDatasetOnly(sql, "public");
    assertThat(sql.queryForObject("SELECT source_id FROM benchmark_item", String.class))
        .isEqualTo("q");
    assertThat(sql.queryForObject("SELECT item_count FROM benchmark_dataset", Integer.class))
        .isZero();
  }

  @Test
  @DisplayName("空库迁移后基准模块只有数据集和题目两张表")
  void freshInstall() {
    var source =
        new DriverManagerDataSource(
            "jdbc:postgresql://"
                + POSTGRES.getHost()
                + ":"
                + POSTGRES.getMappedPort(5432)
                + "/postgres",
            "postgres",
            "test-only");
    var flyway = Flyway.configure().dataSource(source).schemas("fresh").load();
    flyway.migrate();
    flyway.validate();
    assertDatasetOnly(new JdbcTemplate(source), "fresh");
  }

  private void assertDatasetOnly(JdbcTemplate sql, String schema) {
    assertThat(
            sql.queryForList(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND"
                    + " table_name LIKE 'benchmark_%'",
                String.class, schema))
        .containsExactlyInAnyOrder("benchmark_dataset", "benchmark_item");
  }
}
