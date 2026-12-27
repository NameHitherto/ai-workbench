# Benchmark 实验引擎开发规则

本文件适用于 `benchmark/`。使用 Python 3.12 和 uv，以下路径和命令均相对于本目录。

## 开发与验证

- 核心包位于 `src/`，命令入口为 `benchmark.cli:main`。依赖由 `pyproject.toml` 和 `uv.lock` 管理。
- 实验配置放在 `configs/`，提示词放在 `prompts/`。本地连接信息使用本目录的 `.env`，不要提交凭据或 `logs/` 下的实验记录。
- 修改 Python 代码后运行以下检查。测试使用模拟数据和响应，无需启动面试平台、PostgreSQL 或 Ollama。

```powershell
uv sync --locked
uv run pytest -q
uv run ruff check
uv run ruff format --check
```

## 数据与推理

- 按[题库契约](README.md#题库契约)只读查询题目。数据库迁移和题库写入由面试平台负责。
- 将标准答案与题目分离。只将答题所需的题目内容传入图，禁止把标准答案或原始数据行传入图或模型请求。
- LangGraph 负责编排推理。独立模式和 Inspect 模式共用同一张图和本机 Ollama 原生客户端。相同输入和配置应产生相同的请求体。
- Inspect 负责样本适配、评分和复盘，不改写模型上下文，不额外调用模型。保留实际请求和原始流式响应，便于核对实验结果。

## 独立前端

- frontend/ 使用 React、TypeScript 和 Vite。仅调用 Python 的 /engine/api/v1 接口。
- 修改后在 frontend/ 运行 pnpm run build、pnpm run test:benchmark-experiment 和 pnpm run test:e2e。
- 实验数据与原始日志只保存在 logs/。容器仅经根目录 compose.benchmark.yml 启停。
