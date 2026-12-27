# 从原 AI Workbench 迁移

以下工具适用于原库最后一条迁移为 V20261218.2 的版本。它们只用于一次性迁移，日常运行无需调用。所有命令在独立副本上演练。新库切换前保持旧服务停写。

## 保存可回退基线

1. 记录 Git 提交、远程、挂载、镜像与端口。用 git bundle create 和 git bundle verify 保存分支，另行保存工作区改动、两份 .env、模型配置、加密密钥、日志。备份放在仓库外，限制访问权限。
2. 确认实验终态和 Redis Stream 待处理量。停写后关闭消费者和服务。用只读挂载归档 PostgreSQL、Redis、RustFS 的完整卷并比对归档。不要把旧卷挂给新应用。
3. 在隔离卷中恢复原 PostgreSQL 16 + pgvector 和 RustFS，分别启动为 awb-source（无网络）和仅本机端口 19000 的 S3。保留原密钥。Redis 的 dump.rdb 在新 Redis 首次启动前复制到空卷。模型配置若存在，复制到新应用挂载的 /root/.interview-guide，保留路径覆盖及密钥。

## 构建目标库

先配置根 .env。只启动新 PostgreSQL，暂不运行面试后端。使用 JDK 25 在 interview-guide 构建 :app:bootJar。在独立临时目录解压 jar 的 BOOT-INF/classes 和 BOOT-INF/lib，用这两处作为类路径。从安全配置注入 POSTGRES_PASSWORD 和 DEST_JDBC_URL，后者指向全新的 jdbc:postgresql://127.0.0.1:5432/interview_guide。

~~~powershell
docker compose -f compose.interview-guide.yml up -d --wait postgres
java -cp "$temp/BOOT-INF/classes;$temp/BOOT-INF/lib/*" scripts/PrepareDatabase.java
uv run --no-project scripts/copy_database.py awb-source awb-guide-postgres-1
uv run --no-project scripts/copy_database.py awb-source awb-guide-postgres-1 --verify-only
~~~

先恢复上游至 V20261212，再运行独立扩展。复制工具拒绝非空业务库，保留目标库自己的迁移记录。导入冻结向量时只在单个事务中暂挂 vector_store 用户触发器，保留外键约束，核对所有业务行内容与序列。若失败，保留旧卷，换用全新目标卷重试，禁止在原库执行初始化。

## 对象与日志

启动新 RustFS 后执行下列命令。脚本需要新旧实例使用相同的 RustFS 凭据。确认旧地址和代理确实对应本机部署，再运行 storage.sql。该脚本改写本地桶前缀和代理回环主机名，保留外部链接、键及端口。

~~~powershell
uv run --with boto3 --with python-dotenv scripts/copy_objects.py
Get-Content scripts/storage.sql -Raw | docker compose -f compose.interview-guide.yml exec -T postgres psql -U postgres -d interview_guide -v ON_ERROR_STOP=1
uv run --no-project --python 3.12 scripts/verify_files.py $archivedLogs benchmark/logs
docker compose -f compose.interview-guide.yml up -d --wait
uv run --project benchmark scripts/verify_history.py
~~~

首次启动自动完成剩余账号和简历隔离迁移。核对默认账号归属、向量数、数据集及题目哈希、代理连通性、历史附件下载、模型配置、队列积压和播放轨迹。任一校验失败时停止切换。

## 回退

停用新实验服务和面试服务，再停止新 PostgreSQL。用独立目录恢复原 Git 版本和原始 .env、模型配置、日志及原来三份卷，按该版本的入口启动。复查表计数、附件和历史记录后再恢复写入。若切换后已发生业务写入，先冻结并备份增量，逐项对账，不能直接用旧卷覆盖。
