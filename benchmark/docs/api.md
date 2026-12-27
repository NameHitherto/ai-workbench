# LogiQA2 实验 API

服务运行在本机。前端按「填写被试 ID → 实验准备 → 确认开始 → 逐题执行与播放 → 结束实验」调用，结束后可查询轨迹或[复核结果](#结果复核)。准备阶段预加载本地模型，每道题只发起一次答题推理。HTTP 服务不运行 Inspect，也不执行工具。仅显式调用复核接口时才会额外请求模型提取答案。

## 准备和启动

在 `benchmark/` 下执行 `uv sync --locked`。按 [README](../README.md#连接题库和本地模型) 设置本目录的 `.env`，提供只读 `BENCHMARK_DATABASE_URL` 和本机 `BENCHMARK_OLLAMA_BASE_URL`。可用 `uv run benchmark models` 核对 [direct.toml](../configs/direct.toml) 中的模型名和 `think` 档位。

将 [experiment.toml](../configs/logiqa2/experiment.toml) 的示例 ID 换成本机题库详情中的数字 ID，再启动服务。

```powershell
uv run benchmark serve --config configs/logiqa2/experiment.toml
```

- 基址为 `http://127.0.0.1:8001`，可用 `--port` 改端口。参见 [Swagger UI](http://127.0.0.1:8001/docs) 和 [OpenAPI](http://127.0.0.1:8001/openapi.json)。
- 仅在本机运行一个服务进程。请勿启动多个 worker 共享日志目录。服务无用户鉴权，日志含完整题目、提示词及模型输出。
- 从浏览器直接跨域访问时，默认允许 `http://localhost:5173` 和 `http://127.0.0.1:5173`。用环境变量 `BENCHMARK_CORS_ORIGINS` 设置逗号分隔的完整来源，修改后重启服务。
- 服务可在数据库和 Ollama 离线时启动并查询已有记录。启动服务不会自动创建实验。

### 前端同源代理

页面使用相对路径 `/engine/api/v1/benchmarks/logiqa2/experiments/prepare` 等调用引擎，无需拼接 Java 的 `VITE_API_BASE_URL`。两个代理均保留完整路径和浏览器的 Host。`/api` 和 `/ws` 仍转发给 Java。

| 环境 | `/benchmark/` 目标 | 配置 |
| --- | --- | --- |
| Vite 开发服务器 | `http://127.0.0.1:8001` | 可用 `VITE_ENGINE_PROXY_TARGET` 覆盖，值只含协议、主机和端口 |
| Compose 的 Nginx | `http://host.docker.internal:8001` | 引擎在宿主机单独启动，Nginx 关闭代理缓冲以实时发送 SSE |

使用 Docker Desktop 时先保持引擎默认监听地址。Linux 上 Compose 将 `host.docker.internal` 映射到宿主机网关，如容器无法访问回环地址，可用 `uv run benchmark serve --host <宿主机网关地址>` 监听对应接口。引擎没有用户鉴权，前端代理也可访问题目和轨迹，请仅向可信网络开放。

### 实验配置

```toml
[experiment]
name = "logiqa2-direct"
inference_config = "../direct.toml"
item_ids = [101, 102, 103]

[review]
# model = "qwen3.5:9b"

[response]
channels = ["thinking", "content", "tool_calls"]
mode = "incremental"
strategy = "bounded_paragraph"
min_chars = 30
max_chars = 160
hide_control_tokens = true

[playback]
question_seconds = 10
block_seconds = 5
interval_seconds = 5
tokens_per_second = 20
post_stream_wait_seconds = 2
```

- `inference_config` 相对实验 TOML 所在目录解析。`item_ids` 使用 `benchmark_item.id`，必须为非空、互不重复的正整数列表。顺序决定题组顺序。每次准备实验时重新加载配置，准备完成后使用冻结的题组、提示词及推理参数。
- `review.model` 可指定独立的本机提取模型，省略时使用实验快照里的答题模型名。旧实验没有 `review` 配置时也使用该默认值。复核时检查本机模型并记录实际 digest，模型支持关闭思考时发送 `think=false`。
- `channels` 只控制展示块。`round_completed` 和原始轨迹仍包含所有通道。`thinking` 是 Ollama 明确返回的字段，缺失时不会从正文推断。默认提示词未指定回答格式。
- `incremental` 在边界确定后立即发块。`after_completion` 在整轮成功后统一切分并连续发出。两者都按原始流记录 Ollama 响应，复用相同段落规则。
- 两种策略都按空行识别段落，兼容 LF、CRLF 和仅含空格或制表符的空行。保留段内单换行，去除段首尾空白。切换通道或成功结束时发送剩余非空文本，失败和取消时不补发缓冲内容。
- 示例配置启用 [`bounded_paragraph`](response-segmentation.md)。`min_chars` 和 `max_chars` 同时省略时取 30 和 160，自定义时必须成对提供正整数，满足 `max_chars >= 2 * min_chars - 1`。不符合要求时，准备接口返回 422，`data.stage` 为 `config`。
- `bounded_paragraph` 合并短段时保留一个空行，优先在段落、句末、单换行、分句标点或词间切分。没有合适位置时按字符切开，确保文本块不超过上限。整段通道太短或空白分隔导致上下限不能同时满足时允许短块。为避免短尾，首块可能需要等待更多文字。
- `paragraph` 每遇到空行即发出完整段落，超长段落不切分，不接受长度参数。省略 `strategy` 时使用该策略以兼容已有配置。
- `hide_control_tokens` 仅隐藏展示文本中的[已知控制标记](../src/responses/filters.py)，如 `<think>`、`</think>` 和 `<|im_end|>`。工具调用按完整对象展示，参数保留原值。
- 各项展示时间与输出速率均为正数（时间单位为秒，`tokens_per_second` 单位为 token/秒；`interval_seconds` 为每道任务展示前的静默休息准备秒数，包含点击开始实验后的首题前准备与题间过渡；`tokens_per_second` 与 `post_stream_wait_seconds` 供前端流式输出范式控制逐 token 打印速率与打印完成后的停留秒数）。服务只返回配置并按整块停留基准计算单题内时间指标，具体播放范式与静默准备由前端控制。

## HTTP 契约

引擎前缀为 `/engine/api/v1`。每个基准独立注册 `/benchmarks/{benchmark}/experiments` 下的六个接口。目前仅支持小写 `logiqa2`，未注册的基准返回 404。题目字段 `datasetId` 区分基准内部的数据集，题组可以跨语言和数据划分。准备、结束和轨迹结果均包含 `benchmark`。

以下路径均相对基址。准备、开始和复核接口需要 JSON 请求体。普通 JSON 使用 `{code, message, data}`，成功时 HTTP 和 `code` 均为 200。`runId` 使用本机创建时间和 8 位随机小写十六进制后缀，格式为 `YYYYMMDD-HHmmss-xxxxxxxx`。清单的时间字段统一使用 UTC。原始模型数据保留 Ollama 自己的字段名和单位。

### 1. 实验准备 POST /engine/api/v1/benchmarks/logiqa2/experiments/prepare

准备前填写匿名被试编号，提交 `{"participantId":"sub-01"}`。编号去除首尾空白后须为 1–64 位英文字母、数字、下划线或短横线，以字母或数字开头，不能使用 Windows 设备保留名。保留前导零和大小写，在 Windows 上请始终使用相同的大小写。无效请求返回 422。编号只用于本机归档，不写入题库或传给模型。

先检查配置，再用一次 PostgreSQL 只读查询加载指定的 READY 题目。任一题不可用则整组失败。释放数据库连接后检查 Ollama、本地模型、digest 及思考档位。

检查通过后向本机 Ollama 的 `/api/generate` 发送[空提示预加载请求](https://docs.ollama.com/faq#how-can-i-preload-a-model-into-ollama-to-get-faster-response-times)。请求只包含模型名和 `stream=false`。每次实验准备只预加载一次，不发送题目和模板，不生成答题轮次。模型驻留时间沿用 Ollama 的配置。若长时间未执行或模型被移出内存，首次执行仍可能需要加载。

前端收到 `READY` 后锁定被试编号。预加载使用 `runtime.timeout_seconds` 作为超时上限，前端应为准备请求留出额外的检查时间。`model.preloadMs` 为服务端实测的预加载请求耗时，单位为毫秒，保存在模型快照中，不计入单题推理和播放时间。以下为单题示例。

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "benchmark": "logiqa2",
    "runId": "20261216-180000-01234567",
    "participantId": "sub-01",
    "status": "READY",
    "health": {"database":"UP","dataset":"READY","ollama":"UP","model":"AVAILABLE","preload":"READY"},
    "model": {"name":"qwen3.5:9b","digest":"sample-digest","preloadMs":10236.5},
    "playback": {"questionSeconds":10,"blockSeconds":5,"intervalSeconds":5,"tokensPerSecond":20,"postStreamWaitSeconds":2},
    "items": [{
      "itemId":101,"task":"MRC","language":"zh","context":"材料",
      "question":"选择一项","options":["甲","乙"],"status":"PENDING",
      "datasetId":1,"split":"dev","sourceId":"q1","itemHash":"ih","datasetHash":"dh"
    }]
  }
}
```

每个基准同一时刻只允许一个活动实验。正在准备时重复请求返回 409，已有活动实验时还会返回可用于结束实验的 `data.runId`。所有题目执行后仍需显式结束。

### 2. 开始实验 POST /engine/api/v1/benchmarks/logiqa2/experiments/{runId}/start

提交与准备时一致的 `{"participantId":"sub-01"}`。首次成功后在清单记录 `participantStartedAt`，重试不会覆盖该时间。

```json
{
  "code": 200,
  "message": "success",
  "data": {"runId": "20261216-180000-01234567", "participantId": "sub-01"}
}
```

收到成功响应后才启动播放和计时。活动实验用相同编号重试返回原结果，换号返回 409。若录入有误，请结束本轮并重新准备。同一编号可以用于不同轮次。写入失败时返回 500，可重试。

### 3. POST /engine/api/v1/benchmarks/logiqa2/experiments/{runId}/items/{itemId}/execute

所有客户端都必须先完成本轮 `start`。未开始时直接执行返回 HTTP 409，不建立事件流，也不发起推理。题目执行后恢复为 `READY`，本轮剩余题目无需重复开始。

响应为 `text/event-stream`。前端使用 POST fetch 或现有 `streamSse`，将每条 `data:` 解析成单个 JSON 对象。数据采用 UTF-8，每个事件以空行结束。10 秒无业务数据时发送 `: heartbeat` 注释，忽略即可。处理 HTTP 错误后再开始读流。

```text
data: {"type":"task_started","itemId":101}

data: {"type":"round_started","itemId":101,"round":1}

data: {"type":"block","itemId":101,"round":1,"blockIndex":1,"channel":"content","text":"答案：B","charCount":4,"separatorBefore":"","splitReason":"short_channel","readyMs":850,"intervalMs":null}

data: {"type":"round_completed","itemId":101,"round":1,"thinking":"","content":"答案：B","toolCalls":[],"usage":{"doneReason":"stop","firstChunkMs":600,"elapsedMs":800,"evalCount":4,"evalDuration":200000000},"timing":{"elapsedMs":850,"firstChunkMs":600,"firstBlockMs":850,"blockCount":1,"waitCount":0,"waitMs":0,"tokensPerSecond":20}}

data: {"type":"task_completed","itemId":101,"status":"SUCCEEDED"}

```

| 事件 | 处理建议 |
| --- | --- |
| `task_started` | 已接受本题，状态为 RUNNING |
| `round_started` | 即将请求模型。`round` 从 1 开始，当前 direct 图只有一轮 |
| `block` | 将 `text` 入队，按单题内从 1 开始的 `blockIndex` 播放。`channel` 区分思考、正文和工具调用 |
| `round_completed` | 保存整轮聚合文本、工具调用、用量和时间指标，避免重复入队 |
| `task_completed` | 正常终止，继续播放队列中尚未展示的块 |
| `error` | 失败终止，读取 `message`，不会再收到完成事件 |

`charCount` 为 `text` 的 Unicode 码点数，包含块内换行和空格，不含块间分隔。仅 `bounded_paragraph` 文本块在 SSE 和轨迹中附带以下字段。

| 字段 | 含义 |
| --- | --- |
| `separatorBefore` | 与前一块之间的分隔符。首块和直接续接为空串，段间为 `\n\n`，其余空白按原样保留。对同一连续通道按序拼接 `separatorBefore + text` 可还原规范化展示文本 |
| `splitReason` | 本块结束原因。自然边界为 `paragraph`、`sentence`、`line`、`clause`、`space`，字符强切为 `hard_cut`，正常收尾为 `end`，整段通道不足下限为 `short_channel`，空白分隔冲突为 `separator_conflict` |

工具块不受长度限制，同时提供 `text` 和 `toolCall`，后者形如 `{"function":{"name":"lookup","arguments":{"key":"x"}}}`。引擎不会调用该函数。仅将模型返回的内容当作数据展示。

执行前重新核对模型 digest。版本变化会导致任务失败，避免使用不同版本继续同一实验。题组内可按 ID 选择待执行题，同一时间只允许一题运行。断开 SSE 将终止尚在进行的推理，该题标记为 FAILED 并保留部分轨迹。连接中断时前端可能收不到终止事件。禁止自动重试或重连同一题，可执行下一题或结束实验。

#### 播放时序与指标

前端收到开始成功响应后，每道任务展示前先进行 `intervalSeconds` 秒的静默休息准备（含首题前准备与题间过渡），结束后再发起单题执行请求。发起执行请求即展示题目，按 `questionSeconds` 计时。计时结束后每次取一个块，展示完整的 `blockSeconds`。尚未收到下一块且推理仍在进行时单独显示等待状态，到块后重新计满一块时间。收到终止事件且队列为空时结束本题播放。

默认理想播放时间依次为第 10、15、20 秒。实际就绪时间若为第 12、16、24 秒，首块等待 2 秒，第二块在第 17 秒播放，第三块在第 22 秒开始等待 2 秒，共等待 2 次、4 秒。

- `readyMs`、`timing.firstBlockMs`、`timing.elapsedMs` 从服务端接受本题起算，`intervalMs` 为相邻块就绪间隔，第一块为 null。
- `usage.firstChunkMs` 和 `usage.elapsedMs` 从模型聊天请求起算。`usage` 中的 `evalDuration` 等 Ollama 原生时长单位为纳秒。`tokensPerSecond` 按生成 Token 和 `evalDuration` 计算，数据不足时为 null。
- `timing.waitCount` 和 `waitMs` 模拟按序播放，包含前面等待造成的顺延，不含网络和浏览器渲染时间。冷启动或无空行的长文本仍可能触发等待。

#### 用真实 Ollama 检验播放时序

先在 `benchmark/.env` 配置只读题库连接和本机 Ollama 地址，确认配置中的每个 ID 都可以用于推理。在 `benchmark/` 目录运行以下 PowerShell 命令。普通 `pytest` 默认跳过该测试。

```powershell
$env:BENCHMARK_LIVE = "1"
try {
    uv run pytest -q -s tests/test_live_api.py
} finally {
    Remove-Item Env:BENCHMARK_LIVE
}
```

默认读取 `configs/logiqa2/experiment.toml`，可用环境变量 `BENCHMARK_LIVE_CONFIG` 指向另一个实验配置。测试在本机临时端口启动服务，通过 `/api/ps` 记录准备前的驻留状态并核对准备后已加载的模型 digest，打印预加载耗时。随后按配置顺序对每道题真实推理一次，核对 SSE 顺序、展示块和持久化记录，并按 HTTP 客户端的到达时间模拟播放。测试不会主动卸载模型。

终端打印本次目录，位于 `logs/live/` 下，与常规 API 的历史记录隔离。`client-timing.json` 记录各块到达时间、整题耗时、每次额外等待秒数、最长块字符数、结束原因和正文是否非空。对照各轮 `timing.json` 可区分服务端就绪时间与客户端收到时间。

测试通过表示链路和记录一致。若 `doneReason` 为 `length` 或没有正文，测试会给出警告。即使收到 `task_completed`，也应检查结束原因及正文后再判断是否有答案。测试不读取标准答案，不测正确率。

开启思考时，Ollama 的 `num_predict` 同时限制思考和正文的生成总量。若模型在输出选项前达到上限，可提高 [direct.toml](../configs/direct.toml) 中的 `num_predict` 并重新准备实验。该文件也用于 CLI 和 Inspect，复现实验时请核对原轨迹中的生成上限。

### 4. POST /engine/api/v1/benchmarks/logiqa2/experiments/{runId}/finish

未开始的实验可直接结束，清单保留被试编号，`participantStartedAt` 为 `null`。`startedAt` 是准备阶段创建清单的时间，`elapsedMs` 包含等待开始的时间。

结束时会取消运行中的题目并记为 FAILED，未执行题记为 SKIPPED。全部题目已尝试且结束时无在途推理则为 COMPLETED，否则为 STOPPED。重复结束返回相同结果。

```json
{
  "code":200,"message":"success",
  "data":{
    "benchmark":"logiqa2","runId":"20261216-180000-01234567","status":"COMPLETED",
    "participantId":"sub-01","participantStartedAt":"2026-12-16T10:00:00.500Z",
    "startedAt":"2026-12-16T10:00:00Z","finishedAt":"2026-12-16T10:00:20Z",
    "elapsedMs":20000,
    "summary":{"total":1,"pending":0,"running":0,"succeeded":1,"failed":0,"skipped":0}
  }
}
```

### 5. GET /engine/api/v1/benchmarks/logiqa2/experiments/latest/trace

返回 LogiQA2 最近结束的一组，包括 STOPPED 和服务中断恢复的 INTERRUPTED 实验。正在运行的实验和初始化失败均不会覆盖该记录。无需数据库或模型在线。以下为单题轨迹示例，模型元数据及模板内容已简化。

```json
{
  "code":200,"message":"success",
  "data":{
    "benchmark":"logiqa2","runId":"20261216-180000-01234567","status":"COMPLETED",
    "participantId":"sub-01","participantStartedAt":"2026-12-16T10:00:00.500Z",
    "startedAt":"2026-12-16T10:00:00Z","finishedAt":"2026-12-16T10:00:20Z","elapsedMs":20000,
    "summary":{"total":1,"pending":0,"running":0,"succeeded":1,"failed":0,"skipped":0},
    "config":{
      "experiment":{"name":"demo","itemIds":[101],"inferenceConfig":"../direct.toml"},
      "response":{"mode":"incremental","channels":["thinking","content","tool_calls"],"strategy":"bounded_paragraph","minChars":30,"maxChars":160,"hideControlTokens":true},
      "playback":{"questionSeconds":10,"blockSeconds":5,"intervalSeconds":5,"tokensPerSecond":20,"postStreamWaitSeconds":2},
      "agent":{"name":"direct","prompt":"logiqa2"},
      "model":{"name":"qwen3.5:9b","temperature":0,"seed":42,"numPredict":12288,"think":null},
      "runtime":{"timeoutSeconds":300,"stream":true,"maxRetries":0},
      "trace":{"saveRequest":true,"saveRawStream":true}
    },
    "model":{"name":"qwen3.5:9b","digest":"sample-digest","version":"test","url":"http://127.0.0.1:11434","preloadMs":10236.5,"show":{}},
    "templates":{"MRC_zh":{"system":"选择一项","user":"{context}\n{question}\n{options}"}},
    "playback":{"questionSeconds":10,"blockSeconds":5,"intervalSeconds":5,"tokensPerSecond":20,"postStreamWaitSeconds":2},
    "items":[{
      "itemId":101,"status":"SUCCEEDED","task":"MRC","language":"zh",
      "startedAt":"2026-12-16T10:00:01Z","finishedAt":"2026-12-16T10:00:01.850Z","error":null,
      "context":"材料","question":"选择一项","options":["甲","乙"],
      "datasetId":1,"split":"dev","sourceId":"q1","itemHash":"ih","datasetHash":"dh",
      "rounds":[{
        "round":1,
        "request":{"model":"qwen3.5:9b","messages":[{"role":"system","content":"选择一项"},{"role":"user","content":"材料\n选择一项\nA. 甲\nB. 乙"}],"stream":true,"options":{"temperature":0,"seed":42,"num_predict":12288}},
        "rawResponse":{"encoding":"utf-8","data":"{\"message\":{\"role\":\"assistant\",\"content\":\"答案：B\"},\"done\":true,\"done_reason\":\"stop\",\"eval_count\":4,\"eval_duration\":200000000}\n"},
        "response":{"thinking":"","content":"答案：B","toolCalls":[]},
        "blocks":[{"type":"block","itemId":101,"round":1,"blockIndex":1,"channel":"content","text":"答案：B","charCount":4,"separatorBefore":"","splitReason":"short_channel","readyMs":850,"intervalMs":null}],
        "usage":{"doneReason":"stop","firstChunkMs":600,"elapsedMs":800,"evalCount":4,"evalDuration":200000000},
        "timing":{"elapsedMs":850,"firstChunkMs":600,"firstBlockMs":850,"blockCount":1,"waitCount":0,"waitMs":0,"tokensPerSecond":20},
        "error":null
      }]
    }]
  }
}
```

轨迹按配置顺序包含全部题目。未发起聊天请求的题目返回空 `rounds`。失败时检查题目和轮次的 `error`。`rawResponse.data` 是原始 NDJSON 字符串，遇到非法 UTF-8 则 `encoding` 为 `base64`，对整个字段解码即可还原原始字节。异常退出时部分聚合数据可能缺失，优先查看已落盘的原始流。

#### 实验日志

实验目录为 `logs/experiments/logiqa2/<participantId>/<runId>/`。`manifest.json` 保存被试、状态、起止时间和统计。`config.json`、`model.json`、`templates.json`、`items.json` 各保存一份实验快照。`items/<itemId>/` 下按需写入以下文件。

| 文件 | 内容 |
| --- | --- |
| `task.json` | 当前单题状态和时间，更新时以临时文件替换 |
| `requests.jsonl` | 每轮一行，记录 `round`、`rawStart` 和请求体 `request` |
| `response.raw` | 按接收顺序追加原始响应字节，含错误响应和不完整分片 |
| `responses.jsonl` | 每轮一行，记录 `round`、`rawEnd`、`streamStarted`、实际模型摘要、聚合响应、用量、计时和错误 |
| `blocks.jsonl` | 每个展示块一行，含 `round`、`blockIndex`、内容与就绪时间 |

轮次从 1 开始。字节区间采用左闭右开 `[rawStart, rawEnd)`。异常退出后忽略 JSONL 末尾未换行的残缺行，缺失结束位置时读至下一轮起点或文件末尾。轨迹接口仍按 `rounds` 数组返回。复核读取最后一轮聚合正文。

服务启动时按基准扫描被试目录下的清单，重建 `runId` 到目录的索引，收尾未结束实验，并修复基准目录下的 `latest.json`。该文件记录最近结束实验的 `benchmark`、`participantId` 和 `runId`。日志不自动清理。旧版单层目录不参与扫描。

### 结果复核

`POST /engine/api/v1/benchmarks/logiqa2/experiments/{runId}/review`

调用 `finish` 后，使用同一次实验的 `runId` 和 `Content-Type: application/json` 提交评价。每道 `SUCCEEDED` 题目必须出现一次，顺序任意。`participantCorrect` 表示被试认为模型是否答对，只接受 JSON 布尔值。不要提交 `FAILED` 或 `SKIPPED` 题目。

```json
{
  "items": [
    {"itemId": 101, "participantCorrect": false},
    {"itemId": 102, "participantCorrect": true}
  ]
}
```

服务按实验快照顺序复核，全部处理完毕后一次返回 JSON。下例中两题均完成比对，被试对第 101 题的判断与模型实际正误不一致。

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "runId": "20261216-180000-01234567",
    "reviewId": "abcdef0123456789abcdef0123456789",
    "reviewedCount": 2,
    "disagreements": [
      {
        "itemId": 101,
        "context": "甲和乙中只有乙到场。",
        "question": "谁到场了？",
        "options": ["甲", "乙"],
        "goldAnswer": "B",
        "modelAnswer": "B",
        "modelCorrect": true,
        "participantCorrect": false
      }
    ],
    "unresolved": []
  }
}
```

服务从 PostgreSQL 批量只读查询标准答案，核对数据集 ID、数据集哈希与题目哈希。提取时只发送原题选项和 `responses.jsonl` 最后一轮的 `content`，不发送标准答案、评价、`thinking` 或工具调用。每题独立使用[提取提示词](../prompts/extract_choice.txt)和限定选项的 JSON Schema。MRC 使用大写字母比较，NLI 先将字母映射为 `entailed` 或 `not entailed`。模型提取仍可能出错，排查异议时可对照原始正文。

`reviewedCount` 只统计成功比对的题目。`disagreements` 仅包含 `modelCorrect != participantCorrect` 的项。还需检查 `unresolved`，其中每项形如 `{"itemId":102,"reason":"UNKNOWN"}`，不计为答错。未执行的 `SKIPPED` 题目不参与复核。

| reason | 含义 |
| --- | --- |
| `TASK_FAILED` | 原始推理失败或被取消 |
| `INVALID_RECORD` | 原始回答文件缺失或损坏 |
| `EMPTY_CONTENT` | 回答正文为空 |
| `UNKNOWN` | 提取模型无法确定唯一选项 |
| `EXTRACTION_FAILED` | 单题请求超时、流异常、格式不合法或选项越界 |

题目集合不符返回 422，`data.missingItemIds` 和 `data.unexpectedItemIds` 列出差异。实验未结束、无成功题目、题库版本不符或本基准正在复核时返回 409。题库读取失败或提取模型无法初始化返回 503。请确认只读账号有 `gold_answer` 列的查询权限。

客户端应为整组串行提取留出时间，每题超时沿用实验快照的 `runtime.timeoutSeconds`。重复提交会重新提取，生成独立的 `reviews/<reviewId>/` 目录，保存评价、提取模型信息、各题请求和原始响应以及 `result.json`。复核记录保存在对应实验目录内，不修改原始轨迹和最近实验索引。

## 错误处理

流建立前按 HTTP 状态码处理 JSON 错误。403 表示来源不允许，404 表示实验、题目或历史记录不存在，409 表示状态冲突，422 表示参数、配置、题组或模型不可用，503 表示依赖服务不可用，500 表示存储异常。

实验准备失败时 `data.stage` 指出阶段，`health` 只包含已检查的组件。预加载失败或超时会返回 503，不创建活动实验，不覆盖上次已结束的轨迹。修复后可重新准备。

```json
{"code":503,"message":"Ollama 模型预加载超时","data":{"stage":"preload","health":{"database":"UP","dataset":"READY","ollama":"UP","model":"AVAILABLE","preload":"FAILED"}}}
```

流建立后的错误通过 SSE 发出，此时 HTTP 状态仍为 200。

```text
data: {"type":"error","itemId":101,"round":1,"message":"Ollama 请求超时"}

```
