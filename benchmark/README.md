# Benchmark 实验引擎

[Neusen W 脑电采集与 ROAMM 实时分析](docs/eeg.md) 使用根目录 `compose.benchmark.yml` 中的引擎。采集、校准和分析接口独立于题组实验，使用说明和验收方法见链接。

这是独立的 Python 项目。CLI 支持单题推理和 Inspect AI 评分，HTTP 服务支持题组实验、按题执行、段落级 SSE、历史轨迹查询和结果复核。两者共用 LangGraph 和本机 Ollama 原生客户端，无需构建或启动面试平台。

## Windows 一键启动

先按[根目录说明](../README.md#获取与配置)配置根 `.env`，启动 Docker Desktop，安装 uv 和 Neusen W。在仓库根目录运行 `.\benchmark\start.ps1`，也可以在资源管理器中右键脚本，选择“使用 PowerShell 运行”。

| 输入 | 操作 |
| --- | --- |
| 回车或 `1` | 执行 `docker compose -f compose.benchmark.yml up -d`，在后台运行 Neusen 控制工具 |
| `2` | 执行 `docker compose -f compose.benchmark.yml up`，在当前终端显示日志。控制工具上线后启动模拟器，使用 `eeg_preset` 预设 |
| `3` | 一键停止本次启动的 Docker 容器、Neusen 控制工具和脑电模拟器，保留数据卷和实验记录 |
| `0` | 退出菜单 |

选项 `2` 会把题目中心展示（N）、单块响应停留（M）、题前休息准备（O）分别从默认的 10、5、5 秒缩短至 2、1、1 秒。配置值更短时沿用原值。流式输出速率和打印后等待时间保持不变。选项 `1` 使用原始配置。请先结束当前实验再切换模式，重新准备实验后生效。

打开[实验页面](http://127.0.0.1:5174/)。脚本默认使用 `C:\Program Files (x86)\Neuracle\Neusen W` 和微伏，可用 `-InstallDir` 和 `-Unit` 指定实际路径和单位。测试模式还需要带 NumPy 的 Python 3，模拟器目录默认为 `D:\Research\neusenw_simulator`，可用 `-SimulatorDir` 修改。已有工具会沿用原启动参数。工具日志在 `benchmark/logs/` 下。

按[采集机说明](docs/eeg.md#采集机)连接设备并开启 DataService。模型推理需要另行提供本机 Ollama。

**停止服务**时重新运行 `.\benchmark\start.ps1`，选择 `3`。测试模式下请在另一个终端操作，直接在前台按 Ctrl+C 可能停止共用的 PostgreSQL。若有待开始或进行中的实验，或脑电录制、校准、分析尚未结束，先在实验页面结束对应任务，再重试。

脚本将本次启动的实例记录在 `benchmark/logs/launcher.json`。重复启动会保留已有记录。选项 `3` 会跳过启动前已运行的服务、后来被替换或重启的实例，以及其他服务仍在使用的共享 PostgreSQL。没有启动记录时不会停止任何服务。

## 独立前端

在 frontend/ 下执行 pnpm install --frozen-lockfile 和 pnpm run dev。打开 http://127.0.0.1:5174 。开发代理直接访问本机 Python API。生产部署走根目录的 compose.benchmark.yml，项目内 Docker Compose 仅用于声明。

Python 源码位于 src/，安装后仍使用 benchmark 包名。uv 开发环境从源码目录定位资源。独立安装 wheel 后，在包含 configs/、prompts/ 和 logs/ 的目录运行，或提前设置 BENCHMARK_HOME。请勿同时运行两份服务写入同一日志目录。

## 启动实验 API

按下文准备环境和题库，修改 [LogiQA2 实验配置](configs/logiqa2/experiment.toml) 中的示例题目 ID，在 [direct.toml](configs/direct.toml) 中填写本地模型名。运行 `uv run benchmark serve`，打开 [Swagger UI](http://127.0.0.1:8001/docs)。详见[前端接入与 API 文档](docs/api.md)。

服务以 `/engine/api/v1/benchmarks/{benchmark}/experiments` 为实验入口，目前仅注册 `logiqa2`。默认读取 `configs/logiqa2/experiment.toml`，可用 `--config` 指定另一份 LogiQA2 配置。前端通过 Vite 或 Nginx 同源代理访问，配置和启动方式见[同源代理](docs/api.md#前端同源代理)。

准备实验前填写匿名被试 ID。调用 `POST /prepare` 时提交 `participantId`，准备成功后编号即固定。调用 `POST /{runId}/start` 时提交相同编号，成功后才能逐题执行。同一被试可以参加多轮实验。题库仍为只读，CLI 单题推理和 Inspect 评分无需提供被试 ID。

结束实验后可调用[结果复核接口](docs/api.md#结果复核)，提交每道成功执行的题目 ID 和被试对模型正误的判断。引擎会另起本机 Ollama 对话提取回答中的选项，按标准答案判分，返回异议和无法判定的题目。原始答题提示词、播放过程和 CLI 的 Inspect 评分均不受影响。

## 模型输出分块

[默认实验配置](configs/logiqa2/experiment.toml) 使用 `bounded_paragraph`，按 30～160 个字符生成展示块。短段合并时保留空行，长段优先在句末切开。160 是硬上限，完整短答可以不足 30 字。思考和正文独立切分，工具调用始终完整保留。限长只影响实验 API 的展示块，不改变模型输入、原始输出或评分。

在 `[response]` 中成对修改 `min_chars` 和 `max_chars`，或同时省略以使用 30 和 160。要沿用原有空行分段行为，改为 `strategy = "paragraph"` 并删除两个长度参数。省略策略名的旧配置仍使用 `paragraph`。详见[分块规则与离线验证](docs/response-segmentation.md)和 [SSE 契约](docs/api.md)。

## 基准适配

[LogiQA2 适配器](src/adapters/logiqa2/adapter.py) 负责只读加载题组、冻结提示词和选择推理图。HTTP、CLI、Inspect 共用同一个 [LangGraph 图](src/adapters/logiqa2/direct.py)。引擎统一负责预加载、实验生命周期、流式分块和轨迹存储。

接入新基准时实现[适配器与题组协议](src/adapters/base.py)，提供自己的题目结构、读取逻辑、提示词和推理策略。在 [API 入口](src/api/app.py) 注册适配器和两种题目响应类型，按基准标识配置 `configs/<基准>/experiment.toml`。只有注册过的基准会生成路由和 OpenAPI 文档。数据库中的 `dataset_id` 表示该基准下的一份数据集。

## 运行环境

安装 Python 3.12 和 uv，进入本项目根目录（仓库中的 `benchmark/`），执行 `uv sync --locked` 安装锁定的依赖。下文命令均在该目录执行。

| 操作 | 需要的外部服务 |
| --- | --- |
| 测试、查看已有实验记录 | 无 |
| 列出本地模型 | 本机 Ollama |
| 预览单题请求 | PostgreSQL |
| 运行单题推理 | PostgreSQL 和本机 Ollama |
| API 实验准备（含模型预加载） | PostgreSQL 和本机 Ollama |
| API 执行已准备的题目 | 本机 Ollama |
| API 复核被试评价 | PostgreSQL 和本机 Ollama |
| API 读取历史轨迹 | 无 |

## 题库契约

interview-guide 负责导入和维护题库。默认数据库名为 `interview_guide`。已有部署请在数据迁移后同步更新 `benchmark/.env` 中的连接地址，保留只读账号。引擎通过本目录 `.env` 中的 `BENCHMARK_DATABASE_URL` 只读连接 PostgreSQL，按以下条件[读取 LogiQA2 题目](src/adapters/logiqa2/repository.py)。

- `--item-id` 对应 `public.benchmark_item.id`。通过 `dataset_id` 关联 `public.benchmark_dataset.id`。
- 数据集须满足 `benchmark_code = 'LOGIQA2'`、`status = 'READY'` 且 `content_sha256 IS NOT NULL`。
- 下方授权示例列出了查询所需的全部字段。标准答案 `gold_answer` 用于评分，不进入模型请求。
- API 准备题组时不读取标准答案。复核和 CLI 单题评分需要 `gold_answer` 列的只读权限。引擎将本基准的实验快照、轨迹、复核记录和最近实验索引保存在 `logs/experiments/logiqa2/`，不会写入题库。实验目录按 `<participantId>/<runId>/` 组织，单题记录使用 [JSONL 和原始响应字节流](docs/api.md#实验日志)。

## 启动复盘页面

查看已有实验记录时，执行以下命令。

```powershell
uv run inspect view --host 127.0.0.1 --port 7575
```

打开 [Inspect View](http://127.0.0.1:7575/) 查看 `logs/*.eval`。保持终端运行，按 Ctrl+C 停止。页面只用于复盘，运行新实验请在另一个终端进入 `benchmark/`。

## 连接题库和本地模型

1. 如果题库尚未就绪，在面试平台的「基准 → LogiQA2.0」导入数据，等待状态变为「已就绪」。在题库详情找到数字 **ID**，它对应 `benchmark_item.id`，与来源 ID 和题序不同。此后可以关闭平台。
2. 为引擎准备只读账户。以下示例在目标数据库的 psql 会话中执行一次，使用有授权权限的管理员账户。密码通过交互提示设置。

```sql
CREATE ROLE benchmark_reader LOGIN;
\password benchmark_reader
ALTER ROLE benchmark_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE interview_guide TO benchmark_reader;
GRANT USAGE ON SCHEMA public TO benchmark_reader;
GRANT SELECT (id, task, language, split, content_sha256, benchmark_code, status)
  ON public.benchmark_dataset TO benchmark_reader;
GRANT SELECT (id, dataset_id, source_id, content_hash, context, question, options, gold_answer)
  ON public.benchmark_item TO benchmark_reader;
```

3. 进入本目录后初始化环境。将 `.env` 的数据库名、端口和登录信息改成本机配置。连接 URI 中的特殊字符需百分号编码，也可用 PostgreSQL 的密码文件。引擎额外开启只读事务。

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

4. 运行 `uv run benchmark models` 检查本机 Ollama。若服务尚未运行，在单独的终端执行 `ollama serve`，再重试。将本地模型的完整名称填入 [configs/direct.toml](configs/direct.toml)。仅访问本机 HTTP 根地址，不要加 `/v1`。模型列表过滤远程模型，客户端不使用系统代理。

## 单题与复盘

确认 PostgreSQL 正在运行，且 `benchmark/.env` 已设置 `BENCHMARK_DATABASE_URL`。把 123 替换为真实题目 ID，按需选择一条命令。要生成可复盘的评分记录，请运行第三条。

```powershell
uv run benchmark run --item-id 123 --dry-run
uv run benchmark run --item-id 123 --standalone
uv run benchmark run --item-id 123 --config configs/direct.toml
```

- `--dry-run` 只读题库并构造请求，不连接 Ollama。模型能力在实际执行前校验。
- `--standalone` 运行一次完整的 LangGraph 图，输出原始记录路径，跳过 Inspect 与评分。
- 默认模式也只推理一次。Inspect View 中打开任务，选择 **Sample → Transcript** 查看四个图节点和评分，**Messages** 查看实际对话。模型栏的 `none/` 前缀表示 Inspect 没有推理提供者，实际模型名、digest 和 Token 用量在样本元数据中。
- `think` 省略时使用模型默认值。有些模型只接受布尔值，有些接受指定字符串。以 `benchmark models` 的结果为准。
- 提示词放在 [prompts/logiqa2](prompts/logiqa2)。可复制目录并修改配置的 `agent.prompt` 选择不同版本。用户模板使用 `{context}`、`{question}`、`{options}`，字面花括号写成 `{{` 与 `}}`。原始样本和标准答案不会传入图。
- 首版固定启用流式响应和请求留档，关闭重试，不提供工具、跨题记忆或自动摘要。只解析正文里的明确选项，冲突、越界、空回答记作 `UNPARSEABLE` 并得 0 分。超时、非法分片和断流标为执行失败，保留已接收内容。

## 实验记录与测试

`logs/*.eval` 保存样本、标准答案、来源 ID、题库与题目哈希、节点事件和判分。通过样本的 `trace` 路径查看 `logs/raw/<运行目录>/` 中的文件。

| 文件 | 用途 |
| --- | --- |
| `config.json`、`templates.json` | 生效配置与提示词模板 |
| `request.json` | HTTPX 实际请求体，预览模式也会生成 |
| `model.json` | Ollama 版本、模型摘要及原生 show 返回的模板和能力 |
| `response.ndjson` | 解析前的流式响应体，包含错误时已接收的分片 |
| `response.json` | 合并后的 thinking、content、耗时、Token 与错误 |

记录边界是 Ollama HTTP 接口。模型内部模板渲染和最终 Token 序列不在记录范围内。预览和独立模式只生成对应阶段的原始文件。日志含题目和模型输出，默认不提交 Git。数据来源及许可见[仓库说明](../README.md)。

```powershell
uv run pytest -q
uv run ruff check
uv run ruff format --check
```

默认测试使用模拟响应，无需运行 Ollama 或数据库。可单独启用[真实 Ollama 播放时序测试](docs/api.md#用真实-ollama-检验播放时序)。单次实验使用新状态。`evaluation/` 仅负责样本适配、日志与评分。
