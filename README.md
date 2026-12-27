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

仅根目录的 compose.interview-guide.yml 和 compose.benchmark.yml 用于启动。子项目 Compose 只作声明。使用 PowerShell 7，在根目录执行。首次构建和代码变更后指定 -Build。

~~~powershell
./scripts/services.ps1 interview-guide -Build
./scripts/services.ps1 benchmark -Build
~~~

- [面试平台](http://127.0.0.1/) 提供面试、网络代理设置、LogiQA2 数据集下载与题库浏览。前端通过 Nginx 访问 Java。容器中的本机代理地址使用 host.docker.internal 加原端口。
- [实验前端](http://127.0.0.1:5174/) 通过同源 /engine/api/v1 访问 Python。设置 benchmark/configs/logiqa2/experiment.toml 的题目 ID 和 benchmark/configs/direct.toml 的本机模型。请保持单进程运行，不对公网开放。
- 可直接启动 benchmark。脚本仅拉起或复用面试侧 PostgreSQL 并授权。缺少题库时可查看历史记录，启动面试平台并导入数据后重试。若手动执行过迁移，运行 ./scripts/services.ps1 benchmark grant 补齐授权。
- 执行 ./scripts/services.ps1 benchmark stop 或 ./scripts/services.ps1 interview-guide stop 分别停用应用。均保留题库。两边都停用后可执行 docker compose -f compose.interview-guide.yml stop postgres。禁止在停用应用时删除数据卷。

## 验证

在 interview-guide 使用 JDK 25、Redis 和 Docker 运行 ./gradlew :app:test --no-daemon。两套前端分别执行 pnpm install --frozen-lockfile 和 pnpm run build。实验侧测试见 [benchmark/AGENTS.md](benchmark/AGENTS.md)。根目录执行 uv run --project benchmark scripts/verify_history.py 验证历史题组与题库的一致性。

## 手动同步上游

1. 确认子模块与根工作树干净。进入 interview-guide，执行 git fetch origin 和 git fetch upstream，在 origin/extensions 基础上创建临时同步分支，合并 upstream/master。
2. 保持上游 db/migration 原样。题库和代理脚本在 db/extensions，由单独的 flyway_extension_history 管理。检查认证、路由、下载代理、数据契约和部署差异。独立版本历史无法规避同表或同文件冲突。
3. 在测试卷验证空库、升级、再次启动、题库导入及实验只读查询。更新根目录 Compose 与上游声明的差异。确认子模块提交已在独立远程 extensions 可拉取后，再在根仓库单独提交 interview-guide 引用。
4. 在全新目录递归克隆验证。CI 分别在两个仓库运行，根仓库不需要子模块密钥即可测试 benchmark。
