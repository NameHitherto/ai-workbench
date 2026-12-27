# AI Workbench

根仓库只使用 origin，直接维护 [benchmark](benchmark/README.md) 和部署工具。[interview-guide](interview-guide/) 是独立 Git 子模块。两边分别维护前端、依赖和构建。唯一业务依赖是 Python 用受限账号读取 PostgreSQL 的两张题库表。实验记录保存在 benchmark/logs/，没有实验数据库。

## 获取与配置

访问私有子模块需要其仓库读取权限。已克隆的工作区执行以下命令。首次克隆也可使用 git clone --recurse-submodules。

~~~powershell
git submodule update --init --recursive
git -C interview-guide remote add upstream https://github.com/Snailclimb/interview-guide.git
~~~

第二行只在子模块没有 upstream 时执行。子模块默认处于固定提交，开发前先切换到自己的分支。

首次配置从 .env.example 创建根 .env。填入 PostgreSQL、RustFS、模型配置加密密钥和独立随机的 BENCHMARK_READER_PASSWORD（32 至 128 位十六进制）。已有部署保留原密钥，先阅读[迁移与回退](scripts/MIGRATION.md)。不要提交本地配置。原生 Python 开发另按 benchmark/.env.example 创建 benchmark/.env，凭据与只读角色保持一致。

## Docker

在根目录任选一条命令启动。首次运行自动构建，代码变更后加 `--build`。两份配置均可直接用 Docker Compose 执行。

~~~sh
docker compose -f compose.interview-guide.yml up -d --wait
docker compose -f compose.benchmark.yml up -d --wait
~~~

- [面试平台](http://127.0.0.1/) 提供面试、网络代理设置、LogiQA2 数据集下载与题库浏览。容器访问宿主机代理时使用 host.docker.internal 加原端口。
- [实验前端](http://127.0.0.1:5174/) 通过同源 /engine/api/v1 访问 Python。在 benchmark/configs/logiqa2/experiment.toml 设置题目 ID，在 benchmark/configs/direct.toml 设置本机模型。请保持单进程运行，不对公网开放。
- 先启动 benchmark 只会启动 PostgreSQL、一次性授权任务和实验前后端。空库也能查看历史记录。启动面试平台后，Flyway 建表，授权任务自动补齐只读权限。导入数据集后可重试实验。授权容器以状态码 0 退出属正常现象。

两个入口通过 [共享服务定义](docker/dataset.yml) 复用同一 `awb-guide` 项目中的 `postgres` 和原有数据卷。子项目 Compose 只作声明。请使用相同项目名，避免单独传入不同的 `-p`。Compose 可能将另一份文件的服务提示为 orphan，请勿使用 `--remove-orphans`。

**单独停止应用时指定服务名**，直接执行整份配置的 `stop` 或 `down` 会影响另一侧正在使用的数据库。确认实验已结束后按需执行以下命令。

~~~sh
docker compose -f compose.benchmark.yml stop benchmark-frontend engine
docker compose -f compose.interview-guide.yml stop frontend app redis rustfs
# 两边都停用后再停库
docker compose -f compose.interview-guide.yml stop postgres
~~~

## 验证

在 interview-guide 使用 JDK 25、Redis 和 Docker 运行 ./gradlew :app:test --no-daemon。两套前端分别执行 pnpm install --frozen-lockfile 和 pnpm run build。实验侧测试见 [benchmark/AGENTS.md](benchmark/AGENTS.md)。根目录执行 uv run --project benchmark scripts/verify_history.py 验证历史题组与题库的一致性。

## 手动同步上游

1. 确认子模块与根工作树干净。进入 interview-guide，执行 git fetch origin 和 git fetch upstream，在 origin/extensions 基础上创建临时同步分支，合并 upstream/master。
2. 保持上游 db/migration 原样。题库和代理脚本在 db/extensions，由单独的 flyway_extension_history 管理。检查认证、路由、下载代理、数据契约和部署差异。独立版本历史无法规避同表或同文件冲突。
3. 在测试卷验证空库、升级、再次启动、题库导入及实验只读查询。更新根目录 Compose 与上游声明的差异。确认子模块提交已在独立远程 extensions 可拉取后，再在根仓库单独提交 interview-guide 引用。
4. 在全新目录递归克隆验证。CI 分别在两个仓库运行，根仓库不需要子模块密钥即可测试 benchmark。
