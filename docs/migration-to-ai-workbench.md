# 将已有部署迁移至 AI Workbench

新部署可直接按[项目说明](../README.md)启动。已有部署先停止应用、实验任务和队列消费者，再备份数据及配置。仅修改目录名或环境变量不会迁移数据库和对象。

| 资源 | 原名称 | 新名称 |
| --- | --- | --- |
| 仓库目录和 Compose 项目 | `interview-guide` | `ai-workbench` |
| Java 根包、Gradle group | `interview.guide`、`com.interview` | `ai.workbench` |
| 容器前缀 | `interview-` | `ai-workbench-` |
| 默认卷前缀 | `interview-guide_` | `ai-workbench_` |
| PostgreSQL 库 | `interview_guide` | `ai_workbench` |
| RustFS 桶 | `interview-guide` | `ai-workbench` |
| 模型配置目录 | `~/.interview-guide/` | `~/.ai-workbench/` |

## 备份和恢复

1. 核对实际挂载、环境变量和端口。备份根目录及引擎各自的 `.env`、模型配置和所有数据。将备份存放在仓库外，保留旧卷。不要用 `docker compose down -v`。
2. 停止旧容器，释放占用后更改根目录名。更新 IDE、启动项及测试过滤器。检查 PostgreSQL 初始化脚本的绑定路径，在新路径下重新执行 `uv sync --locked`（在 `engine/` 内）。
3. 在隔离的新卷中恢复 PostgreSQL。使用已停止服务的物理备份时，保持 PostgreSQL 主版本、扩展和文件权限一致。从管理库连接，在没有活动连接的情况下将副本中的旧库改名。核对 pgvector、Flyway 记录、表行数和[题库只读权限](../engine/README.md#题库契约)。如果原引擎使用管理员连接，请按题库契约创建专用只读角色。根目录 `POSTGRES_DB` 与引擎 `BENCHMARK_DATABASE_URL` 指向同一新库。
4. 从备份恢复 Redis，检查键、过期时间、Stream 消费组和待处理消息。旧会话缓存可能包含旧 Java 类名，先验证会话能从持久层恢复。不要清空整库。
5. 通过 S3 接口将旧桶对象按原键复制至新桶。比对对象数、大小、内容和元数据。仅将新库中 `resumes`、`knowledge_bases` 指向旧端点及旧桶的 `storage_url` 前缀替换为新地址，保留外部链接和 `storage_key`。同步调整 `APP_STORAGE_BUCKET`。
6. 保留原 `APP_AI_CONFIG_ENCRYPTION_KEY` 和其他凭据。仅迁移存在的模型配置文件，保留显式路径覆盖。历史开发环境的兼容常量继续用于读取原有配置。请勿提交本机配置、备份或实验记录。

## 验收和回退

在同一时间只启动一份编排。运行 `docker compose -f docker-compose.dev.yml config --quiet` 核对开发配置。检查历史文件下载、会话恢复、模型配置和题库浏览。在引擎目录使用现有题目 ID 执行 `uv run benchmark run --item-id <ID> --dry-run` 验证只读连接。

私有桶的匿名直链可能返回 403。请使用知识库下载接口或已授权的 S3 客户端核对文件内容，保留原有访问权限。

验证通过后再恢复写入。切换前失败时，停用新环境，恢复旧路径、原版本和配置，重新挂载保留的旧卷。若已产生新写入，先停写并备份增量，核对差异后再回退。

原项目链接、已执行的数据库迁移和历史评测证据保留原始名称及内容。面试业务路由和接口继续使用原有语义。
