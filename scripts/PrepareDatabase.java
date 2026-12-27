import java.sql.DriverManager;
import org.flywaydb.core.Flyway;

// Run against an empty destination using the platform bootJar classpath.
class PrepareDatabase {
  public static void main(String[] args) throws Exception {
    String url = System.getenv("DEST_JDBC_URL");
    String password = System.getenv("POSTGRES_PASSWORD");
    try (var db = DriverManager.getConnection(url, "postgres", password);
         var query = db.createStatement();
         var tables = query.executeQuery("SELECT count(*) FROM pg_tables WHERE schemaname='public'")) {
      tables.next();
      if (tables.getInt(1) != 0) {
        throw new IllegalStateException("Destination must be empty");
      }
    }
    Flyway.configure().dataSource(url, "postgres", password)
        .target("20261212").load().migrate();
    Flyway.configure().dataSource(url, "postgres", password)
        .locations("classpath:db/extensions").table("flyway_extension_history")
        .baselineOnMigrate(true).baselineVersion("0").load().migrate();
  }
}
