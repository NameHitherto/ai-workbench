# LogiQA2 单题实验

这是独立的 Python 命令行项目。核心包 `src/benchmark/` 每次读取一道题，通过 LangGraph 调用本机 Ollama，并用 Inspect AI 评分。引擎无需构建或启动面试平台。

## 运行环境

安装 Python 3.12 和 uv，进入本项目根目录（仓库中的 `engine/`），执行 `uv sync --locked` 安装锁定的依赖。下文命令均在该目录执行。

| 操作 | 需要的外部服务 |
| --- | --- |
| 测试、查看已有实验记录 | 无 |
| 列出本地模型 | 本机 Ollama |
| 预览单题请求 | PostgreSQL |
| 运行单题推理 | PostgreSQL 和本机 Ollama |

## 题库契约

面试平台负责导入和维护题库。引擎通过本目录 `.env` 中的 `BENCHMARK_DATABASE_URL` 只读连接 PostgreSQL，按以下条件[读取题目](src/benchmark/datasets/repository.py)。

- `--item-id` 对应 `public.benchmark_item.id`。通过 `dataset_id` 关联 `public.benchmark_dataset.id`。
- 数据集须满足 `benchmark_code = 'LOGIQA2'`、`status = 'READY'` 且 `content_sha256 IS NOT NULL`。
- 下方授权示例列出了查询所需的全部字段。标准答案 `gold_answer` 用于评分，不进入模型请求。

## 启动复盘页面

查看已有实验记录时，执行以下命令。

```powershell
uv run inspect view --host 127.0.0.1 --port 7575
```

打开 [Inspect View](http://127.0.0.1:7575/) 查看 `logs/*.eval`。保持终端运行，按 Ctrl+C 停止。页面只用于复盘，运行新实验请在另一个终端进入 `engine/`。

## 连接题库和本地模型

1. 如果题库尚未就绪，在面试平台的「基准 → LogiQA2.0」导入数据，等待状态变为「已就绪」。在题库详情找到数字 **ID**，它对应 `benchmark_item.id`，与来源 ID 和题序不同。此后可以关闭平台。
2. 为引擎准备只读账户。以下示例在目标数据库的 psql 会话中执行一次，使用有授权权限的管理员账户。密码通过交互提示设置。

```sql
CREATE ROLE benchmark_reader LOGIN;
\password benchmark_reader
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

确认 PostgreSQL 正在运行，且 `engine/.env` 已设置 `BENCHMARK_DATABASE_URL`。把 123 替换为真实题目 ID，按需选择一条命令。要生成可复盘的评分记录，请运行第三条。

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

测试使用模拟响应，无需运行 Ollama 或数据库。图定义在 [agents/direct.py](src/benchmark/agents/direct.py)，单次实验使用新状态。`evaluation/` 仅负责样本适配、日志与评分。
