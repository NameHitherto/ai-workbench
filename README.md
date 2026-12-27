<div align="center">

**AI Workbench** · 个人 AI 学习与科研实验工作台

[![Java](https://img.shields.io/badge/Java-25-orange?logo=openjdk)](https://openjdk.org/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1-green?logo=springboot)](https://spring.io/projects/spring-boot)
[![React](https://img.shields.io/badge/React-18.3-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-blue?logo=typescript)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-336791?logo=postgresql)](https://www.postgresql.org/)

</div>

---

## 项目介绍

AI Workbench 用于学习 AI 应用开发和开展可复现的模型实验。当前包含面试平台和独立的 Python 实验引擎。平台支持简历分析、文字与语音模拟面试、日程管理、知识库问答和专项面试。想用本地模型做逻辑推理实验，可以在平台导入 LogiQA 2.0 题库，再用引擎运行单题评分或题组实验。

## 仓库结构

本仓库采用 Monorepo 组织方式，两个项目各自管理依赖、构建和运行，互不引用源码。

| 项目 | 目录 | 职责 |
| --- | --- | --- |
| AI 面试平台 | [app/](app/) 和 [frontend/](frontend/) | 提供面试服务，导入和维护 Benchmark 题库 |
| [Benchmark 实验引擎](engine/README.md) | [engine/](engine/) | 使用 Python 和 uv 运行单题实验、评分、复盘及题组实验 API |

两个项目通过 [PostgreSQL 题库契约](engine/README.md#题库契约)共享数据。题库就绪后，命令行实验可以独立运行。通过网页运行题组实验时，请保留前端和 Python 引擎，Java 后端可关闭。

## 系统架构

[![AI Workbench 系统架构图](assets/architecture/system.png)](assets/architecture/system.png)

[查看高清图](assets/architecture/system.png) · [下载可编辑的 draw.io 源文件](assets/architecture/system.drawio)

## 配套教程

本项目基于 [Snailclimb/interview-guide](https://github.com/Snailclimb/interview-guide) 开发，沿用 [AGPL-3.0](LICENSE)。默认分支 `research` 用于学习与实验，`master` 保留迁移时的上游版本。已有部署请先阅读[迁移指南](docs/migration-to-ai-workbench.md)。

[原项目配套教程《SpringAI 智能面试平台+RAG 知识库》](https://javaguide.cn/zhuanlan/interview-guide.html)（付费）。本仓库的实验引擎有独立的[使用说明](engine/README.md)。

## 技术栈

### 后端技术

| 技术                  | 版本  | 说明                          |
| --------------------- | ----- | ----------------------------- |
| Spring Boot           | 4.1.0 | 应用框架                      |
| Java                  | 25    | 开发语言（虚拟线程）          |
| Spring AI             | 2.0.0 | AI 集成框架、OpenAI 兼容模型接入 |
| Spring AI Agent Utils | 0.10.0 | Skill 资源加载、Advisor 能力扩展 |
| PostgreSQL + pgvector | PG 16 | 关系数据库与向量存储（Compose） |
| Redis + Redisson | 7 / 4.0.0 | 缓存与 Redis Stream 异步任务 |
| Apache Tika           | 2.9.2 | 文档解析                      |
| iText 8               | 8.0.5 | PDF 导出                      |
| MapStruct             | 1.6.3 | 对象映射                      |
| SpringDoc OpenAPI     | 3.0.2 | API 接口文档                  |
| DashScope SDK         | 2.22.7 | 语音识别/合成（Qwen3 ASR/TTS）|
| AWS S3 SDK            | 2.29.51 | RustFS / S3 兼容对象存储 |
| WebSocket             | -     | 语音面试实时双向通信          |
| Gradle                | 9.6.1 | 构建工具                      |

### 前端技术

| 技术              | 版本  | 说明           |
| ----------------- | ----- | -------------- |
| React             | 18.3  | UI 框架        |
| TypeScript        | 5.6   | 开发语言       |
| Vite              | 5.4   | 构建工具       |
| Tailwind CSS      | 4.1   | 样式框架       |
| React Router      | 7.11  | 路由管理       |
| Framer Motion     | 12.23 | 动画库         |
| Recharts          | 3.6   | 图表库         |
| Lucide React      | 0.468 | 图标库         |
| React Big Calendar| 1.19  | 面试日历组件   |
| React Virtuoso    | 4.18  | RAG 聊天虚拟列表 |
| pnpm              | 10.26 | 前端包管理器   |

## 功能特性

### 简历管理模块

- **多格式解析**：支持 PDF、DOCX、DOC、TXT 等多种简历格式。
- **异步处理流**：基于 Redis Stream 实现异步简历分析，支持实时查看处理进度（待分析/分析中/已完成/失败）。
- **批量上传**：支持一次提交多份简历，按文件查看处理结果，并通过内容哈希检测重复文件。
- **分析报告导出**：支持将 AI 分析结果一键导出为结构化的 PDF 简历分析报告。

### 模拟面试模块

- **Skill 驱动出题**：内置 10+ 面试方向（Java 后端、阿里/字节/腾讯专项、前端、Python、算法、系统设计、测开、AI Agent 等），每个方向由 `SKILL.md` 定义考察范围、难度分布和参考知识库。
- **历史题目去重**：出题时自动排除已有会话中问过的题目，避免重复考察。
- **面试阶段时长联动**：总时长滑块拖动后，各阶段（自我介绍、技术考察、项目深挖、反问环节）按时比自动分配。
- **智能追问流**：支持配置多轮智能追问（默认 1 条），模拟多轮问答场景。
- **统一评估架构**：文字面试和语音面试共用同一套评估引擎（分批评估 + 结构化输出 + 二次汇总 + 降级兜底），评估结果可对比。
- **报告一键导出**：支持异步生成并导出详细的 PDF 模拟面试评估报告。
- **面试中心入口**：面试中心页整合文字面试和语音面试入口，支持继续面试和重新面试。

### 面试安排模块

- **邀请解析**：规则 + AI 双引擎，支持飞书/腾讯会议/Zoom 格式，自动提取公司、岗位、时间、会议链接
- **日历管理**：日/周/月视图 + 拖拽调整 + 列表视图
- **状态流转**：定时任务自动过期，手动标记待面试/已完成/已取消
- **面试提醒**：可配置提醒，避免错过面试

### 语音面试模块

语音面试通过 WebSocket 传输音频和字幕。百炼负责实时识别，语音合成可选百炼或 DeepSeek，聊天模型可单独配置。

- **流式对话**：按句合成语音，边生成边播放。
- **服务端 VAD**：自动断句，实时字幕（含中间结果）
- **回声防护 + 手动提交**：避免 AI 语音被误录入
- **多轮上下文记忆 + 暂停/恢复**：超时自动暂停
- **Micrometer 埋点**：TTS/ASR 延迟、会话时长等指标

> 弱网可能导致音频断续。使用外放时若出现回声，可佩戴耳机或切换到手动提交。

### 知识库管理模块

- **文档智能处理**：支持 PDF、DOCX、Markdown 等多种格式文档的自动上传、分块与异步向量化。
- **RAG 检索增强**：集成 pgvector，通过查询改写、相似度阈值和 TopK 策略提升 AI 问答的准确性与专业度。
- **流式响应交互**：基于 SSE（Server-Sent Events）技术实现打字机式流式响应。
- **智能问答对话**：支持会话管理、置顶、多知识库关联、Markdown 展示和虚拟列表渲染。
- **知识库运维**：支持分类管理、下载、重新向量化、搜索和统计信息展示。

### 知识库题库与面试模块

- **基于知识库生成题目**：从已向量化文档生成主问题、参考答案、关键点、评分标准和追问，并按方向与难度组织题库。
- **异步生成与质量提示**：题目生成任务通过 Redis Stream 异步执行；生成不足时保留草稿，并展示实际追问数与目标追问数，避免静默丢失题目。
- **完整题库维护**：支持题目搜索、筛选、分页、手动新增、编辑、删除，以及草稿、已启用、已归档状态的单题或批量管理。
- **严格面试容量校验**：开始面试前按方向、难度、主问题数和每题追问数实时计算可用容量；追问数量是硬约束，容量不足的选项会直接禁用，后端同时进行兜底校验。
- **知识库专项面试**：从已启用题目中抽取主问题和追问，完整记录作答过程，并复用统一评估引擎异步生成总分、逐题评价、优势和改进建议。
- **评估与记录闭环**：交卷后展示评估进度，完成后自动进入本次面试详情；支持方向、时间、完成状态筛选、表现趋势统计和 PDF 报告导出。

### 多模型与系统设置模块

- **多 Provider 管理**：内置 DashScope、LM Studio、Kimi、DeepSeek、GLM 等 OpenAI 兼容 Provider 配置。
- **默认模型切换**：支持在设置页切换默认聊天模型和默认向量模型，不需要频繁修改源码配置。
- **语音服务配置**：实时识别使用百炼，可选百炼或 DeepSeek 合成面试官语音。设置页展示实际合成服务、音色和采样率。
- **配置存储**：聊天与向量 Provider 使用 PostgreSQL 持久化，API Key 加密存储。

聊天预设与设置页共用 `application.yml` 中的模型目录。百炼默认使用 `qwen3.8-flash`，可用 `AI_BAILIAN_BASE_URL` 指定工作空间的兼容地址。LM Studio 的模型 ID 须与已加载的模型一致。

仅使用 DeepSeek 文字面试时，首次安装可设置 `APP_AI_DEFAULT_PROVIDER=deepseek`、`PROVIDER_DEEPSEEK_API_KEY` 和 `APP_AI_CONFIG_ENCRYPTION_KEY`。已安装实例在设置页选择默认聊天服务。语音识别与知识库向量化分别需要相应服务的凭据。

默认向量模型为 `qwen3.7-text-embedding`（1024 维）。切换向量服务时，后台重建索引，查询继续使用现有索引，全部就绪后再切换。失败可在设置页重试。更换正在使用的模型或端点时，请先用新的 Provider ID 添加目标配置。

使用 DeepSeek 合成语音时，设置 `APP_VOICE_TTS_PROVIDER=deepseek` 和 `PROVIDER_DEEPSEEK_API_KEY` 后重启后端。`APP_VOICE_DEEPSEEK_VOICE` 可选 `stella` 或 `tide`。实时字幕仍需百炼 ASR。

### LogiQA 2.0 基准实验

平台支持导入数据集、浏览题库、全屏逐题查看推理过程和复盘最近一次实验。单题评分与题组运行方式见[题库与实验](#logiqa-20-题库与实验)。

## 效果展示

### 简历与面试

面试中心：

![面试中心](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-interview-hub.png)

Skill 出题 + JD 解析：

![Skill 出题 + JD 解析](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-skill-jd-parse.png)

简历库：

![简历库](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-resume-history.png)

简历上传分析：

![简历上传分析](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-resume-upload-analysis.png)

简历分析详情：

![简历分析详情](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-resume-analysis-detail.png)

面试记录：

![面试记录](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-interview-history.png)

面试详情：

![面试详情](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-interview-detail.png)

模拟面试：

![模拟面试](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-mock-interview.png)

面试安排

![面试安排](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-interview-schedule-list.png)

多模型切换 + 语音服务设置：

![管理聊天模型、向量模型和模块配置](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/llm-settings.png)

### 知识库

知识库管理：

![知识库管理](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-knowledge-base-management.png)

问答助手：

![问答助手](https://oss.javaguide.cn/xingqiu/pratical-project/interview-guide/page-qa-assistant.png)

## 项目结构

| 路径 | 内容 |
| --- | --- |
| [app/src/main/java/ai/workbench/](app/src/main/java/ai/workbench/) | `common/` 提供模型调用、评估和异步模板，`infrastructure/` 提供文件、导出、HTTP 和 Redis 等能力 |
| [modules/](app/src/main/java/ai/workbench/modules/) | 简历、面试、日程、语音、知识库、模型配置、网络代理及 Benchmark 题库 |
| [app/src/main/resources/](app/src/main/resources/) | 应用配置、Flyway 迁移、提示词、面试 Skill 和字体 |
| [frontend/src/](frontend/src/) | 页面、组件、API 客户端和类型定义 |
| [engine/src/benchmark/](engine/src/benchmark/) | Python CLI、实验 API、执行引擎和基准适配器 |
| [engine/configs/](engine/configs/) | 模型与题组实验配置 |
| [docker-compose.dev.yml](docker-compose.dev.yml) | 开发环境的 PostgreSQL、Redis 和 RustFS |
| [docker-compose.yml](docker-compose.yml) | 上述依赖、Java 后端和 Nginx 前端 |

## 快速开始

本地开发使用 JDK 25、Gradle Wrapper、Node.js（前端 Dockerfile 使用 20）和 pnpm 10.26.2。只想启动面试平台可直接按 [Docker 快速部署](#docker-快速部署)操作。Python 和 Ollama 仅在运行基准实验时需要。

### 1. 克隆项目

```bash
git clone https://github.com/NameHitherto/ai-workbench.git
cd ai-workbench
```

### 2. 配置环境变量

在仓库根目录执行以下命令。已有 `.env` 时直接编辑，避免覆盖现有凭据。

```bash
cp .env.example .env
```

`bootRun` 会读取根目录的 `.env`。首次配置时请替换以下值。

| 变量 | 用途 |
| --- | --- |
| `APP_AI_CONFIG_ENCRYPTION_KEY` | 加密数据库中的模型服务密钥。生成后请妥善保存，重启时沿用原值 |
| `RUSTFS_RPC_SECRET` | 使用自带 RustFS 时必填，留空会导致 Compose 配置解析失败 |
| `AI_BAILIAN_API_KEY` | 默认聊天、向量化和实时语音服务使用的[百炼密钥](https://bailian.console.aliyun.com/) |

前两项可分别运行一次 `openssl rand -hex 32` 生成独立随机值。其他模型配置见[多模型与系统设置模块](#多模型与系统设置模块)。

### 3. 启动依赖服务

```bash
docker compose -f docker-compose.dev.yml up -d
docker compose -f docker-compose.dev.yml ps
```

以下是复制 [`.env.example`](.env.example) 后的开发环境配置。

| 服务 | 本机地址 | 连接信息 |
| --- | --- | --- |
| PostgreSQL | `localhost:5432` | 数据库 `ai_workbench`，用户 `postgres`，密码 `password` |
| Redis | `localhost:6379` | 默认无密码 |
| RustFS | API `localhost:9000`，控制台 [localhost:9001](http://localhost:9001) | 用户和密码均为 `rustfsadmin` |

开发编排和本地后端在未设置 `POSTGRES_PASSWORD` 时回退到 `123456`。已有数据库卷请沿用初始化时的密码。修改 RustFS 账号时，同步更新 `APP_STORAGE_ACCESS_KEY` 和 `APP_STORAGE_SECRET_KEY`。后端默认自动创建 `ai-workbench` 桶。

使用自备服务时，可跳过启动命令，在 `.env` 中配置 PostgreSQL（含 pgvector）、Redis 和 S3 兼容存储的连接信息。开发结束后运行 `docker compose -f docker-compose.dev.yml stop` 可停止依赖并保留数据。

### 4. 启动应用

在仓库根目录启动后端。Windows PowerShell 可使用 `.\gradlew.bat :app:bootRun`。

```bash
./gradlew :app:bootRun
```

后端服务启动于 `http://localhost:8080`

另开终端，从仓库根目录启动前端。

```bash
cd frontend
corepack enable
pnpm install
pnpm dev
```

前端服务启动于 `http://localhost:5173`

## Docker 快速部署

安装 Docker 和 Compose 后，可一次启动面试平台的五个服务。Python 引擎和 Ollama 在宿主机单独运行。两份编排共用容器名和数据卷，请选择一种方式启动。

### 1. 准备配置

按[配置环境变量](#2-配置环境变量)准备根目录 `.env`。完整部署中，后端与 RustFS 共用 `RUSTFS_ACCESS_KEY` 和 `RUSTFS_SECRET_KEY`。Compose 只将 [app.environment](docker-compose.yml) 中声明的变量传给 Java 容器，额外配置需在该处显式传入。

### 2. 快速启动

在仓库根目录构建并启动面试平台，然后检查服务状态。

```bash
docker compose up -d --build
docker compose ps
```

### 3. 服务访问

启动完成后，您可以通过以下地址访问各个服务：

| 服务             | 地址                                           | 默认账号     | 默认密码     | 说明                   |
| ---------------- | ---------------------------------------------- | ------------ | ------------ | ---------------------- |
| **前端应用**     | [http://localhost](http://localhost)           | -            | -            | 用户访问入口           |
| **后端 API**     | [http://localhost:8080](http://localhost:8080) | -            | -            | RESTful API            |
| **接口文档**     | [http://localhost:8080/swagger-ui.html](http://localhost:8080/swagger-ui.html) | - | - | SpringDoc/Swagger UI |
| **RustFS 控制台** | [http://localhost:9001](http://localhost:9001) | `rustfsadmin` | `rustfsadmin` | 对象存储管理，可通过 `.env` 修改凭证 |
| **RustFS API**    | `localhost:9000`                               | -            | -            | S3 兼容接口            |
| **PostgreSQL**   | `localhost:5432`                               | `postgres`   | `password`   | 数据库 (包含 pgvector) |
| **Redis**        | `localhost:6379`                               | -            | -            | 缓存与消息队列         |

### 4. 常用运维命令

```bash
# 查看后端日志
docker compose logs -f app

# 更新代码后重新构建部署
docker compose up -d --build

# 停止并移除容器，保留命名卷
docker compose down
```

请勿在需要保留数据库和上传文件时使用 `down -v`，该选项会删除编排管理的命名卷。

## 使用场景

| 用户角色        | 使用场景                               |
| --------------- | -------------------------------------- |
| **求职者**      | 上传简历获取分析建议，进行模拟面试练习 |
| **HR/招聘人员** | 批量分析简历，评估候选人能力           |
| **培训机构**    | 提供面试培训服务，管理知识库资源       |

## 常见问题

### 数据库需要手动建表吗？

后端启动时由 Flyway 执行 [db/migration/](app/src/main/resources/db/migration/) 中尚未应用的脚本，执行记录保存在 `flyway_schema_history`。Hibernate 默认使用 `ddl-auto: validate` 校验表结构。启动失败时先查看日志中第一条迁移错误，并确认连接的是预期数据库和数据卷。测试环境默认使用 H2，关闭 Flyway。

### 知识库向量化失败怎么办？

在设置页检查当前向量服务的密钥、模型和端点，确认模型输出为 1024 维。再查看后端日志中的向量化任务错误。向量表由 Flyway 管理，保持 `spring.ai.vectorstore.pgvector.initialize-schema=false`。

### 启动时报 `Connection to localhost:5432 refused` 怎么办？

这通常不是 Flyway 脚本错误，而是后端从宿主机访问不到 PostgreSQL。先确认依赖容器已启动：

```bash
docker compose -f docker-compose.dev.yml up -d
docker ps --format '{{.Names}} {{.Ports}}'
```

检查 `docker compose -f docker-compose.dev.yml ps` 的端口映射。若只显示 `5432/tcp` 或 `6379/tcp`，说明端口未发布到宿主机，可重建对应容器。

```bash
docker compose -f docker-compose.dev.yml up -d --force-recreate postgres redis
```

如果你的本机 `5432` 或 `6379` 已被其他项目占用，可以修改 `.env` 中的 `POSTGRES_PORT` / `REDIS_PORT`，并同步调整 `docker-compose.dev.yml` 里的端口映射，确保应用配置和容器发布端口一致。

### 简历分析失败

在设置页检查当前默认聊天服务的模型、端点和凭据。使用百炼时请确认已配置有效的 `AI_BAILIAN_API_KEY`。

### 设置页新增/切换模型后不生效？

聊天和向量 Provider 首次从应用配置写入 PostgreSQL，后续通过设置页修改。手动重载会清理模型客户端缓存。设置页展示的可选模型来自应用配置。

### 语音面试提示“连接已断开，请刷新页面重试”？

先在浏览器开发者工具的 Network → WS 中检查 `/ws/voice-interview/{sessionId}` 的连接，正常握手状态为 `101`。语音连接与 REST API 使用同一服务入口，HTTPS 页面使用 `wss://`；不要把远程部署的连接地址写成 `ws://localhost:8080`，这里的 localhost 指的是访问者的电脑。

- 本地开发：Vite 已配置 `/ws` 代理，与 `/api` 共用 `VITE_API_PROXY_TARGET`，默认后端为 `http://localhost:8080`。修改代理配置后重启前端。
- Docker / Nginx：使用更新后的 `frontend/nginx.conf`，重新构建前端镜像。自行配置反向代理时，需要转发 `/ws/`，并保留 `Upgrade`、`Connection` 和包含外部端口的 `Host` 请求头；长连接需配置足够的读取超时。
- 握手返回 `403`：检查 `CORS_ALLOWED_ORIGINS` 是否包含实际前端来源（协议、域名、端口均须匹配），尤其是 HTTPS 反向代理或显式配置 `VITE_API_BASE_URL` 的跨域部署。不要通过允许所有来源来绕过检查。
- 握手成功但语音识别未就绪：检查后端与 DashScope 的握手、API Key 和模型配置。当前设置页的 ASR 连接测试仅检查 TCP 端口连通性，通过不代表语音鉴权和识别已成功。

### 语音面试无法识别或没有声音？

语音面试的 ASR/TTS 默认也使用 `AI_BAILIAN_API_KEY`。请检查浏览器麦克风权限、后端日志中的 DashScope WebSocket 连接状态，以及设置页里的 ASR/TTS 测试结果。无耳机时可能触发回声录入，建议先使用手动提交模式或佩戴耳机测试。

### 简历分析一直显示"分析中"？

检查 Redis 连接和 Stream Consumer 是否正常运行。查看后端日志确认是否有错误。

### PDF 导出失败或中文显示异常？

报告使用内置的[朱雀仿宋与 Noto Sans Symbols](app/src/main/resources/fonts/README.md)。请检查字体资源是否打包，并查看后端日志中的字体加载或 PDF 导出错误。

### Windows PowerShell 下后端日志中文乱码？

**原因简述**：后端与 Logback 按 **UTF-8** 输出日志；中文 Windows 下控制台默认多为 **GBK（代码页 936）**，且 PowerShell 的 `$OutputEncoding`、控制台编码若未统一为 UTF-8，显示时就会把同一串字节解释错，出现乱码。

`app/build.gradle` 为 `bootRun` 设置了 UTF-8 编码，控制台日志配置见 [logback-spring.xml](app/src/main/resources/logback-spring.xml)。

**仍乱码时（PowerShell 侧）**：在启动 `.\gradlew.bat :app:bootRun` 的同一终端先执行下面一段；或写入 **PowerShell 配置文件**（`$PROFILE`）以便每次自动生效：

```powershell
chcp 65001 | Out-Null
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
```

Windows 下可在同一终端运行 `.\gradlew.bat :app:bootRun`。

## LogiQA 2.0 题库与实验

在「基准 → LogiQA2.0」的「数据集」页下载或上传 JSON Lines 文件，在「题库浏览」查看题目 ID。数据来自 [csitfun/LogiQA2.0](https://github.com/csitfun/LogiQA2.0)，按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 使用。仓库不包含题库原文。

- 默认推荐中英文 MRC test，设置 `LOGIQA2_ENABLE_NLI=true` 可启用 NLI。GitHub 直连受限时可在系统设置中启用下载代理，或配置 `LOGIQA2_SOURCE_BASE_URL` 和 `BENCHMARK_DOWNLOAD_ALLOWED_HOSTS`。
- 导入按 SHA-256 跳过相同内容，用行号区分重复来源 ID。增量导入不会删除既有题目。

### 准备实验环境

安装 Python 3.12、uv 和本机 Ollama。按[引擎说明](engine/README.md#连接题库和本地模型)在 `engine/.env` 中配置只读连接 `BENCHMARK_DATABASE_URL`。以下命令从仓库根目录执行。

```bash
uv sync --directory engine --locked
uv run --directory engine benchmark models
```

将本地模型的完整名称填入 [direct.toml](engine/configs/direct.toml)。运行实验时使用「题库浏览」中的数字 ID，对应 `benchmark_item.id`。

### 网页题组实验

已有题库时可独立运行实验。启动下方第 2 步的 Python 引擎后，在 `frontend/` 执行 `pnpm run dev:experiment`，打开终端显示的地址即可进入实验控制台。此模式默认仅监听 `127.0.0.1`，只代理 `/engine/`，无需启动 Java 服务。题库读取仍需 PostgreSQL。

使用完整平台时运行 `pnpm run dev`，需要 Java 服务提供登录配置。默认单人模式可直接访问基准页面，开启多账号后仅管理员可访问该页面。平台登录不保护独立引擎接口。

1. 在 [experiment.toml](engine/configs/logiqa2/experiment.toml) 中将示例 ID 替换为已就绪题目的 ID。
2. 运行 `uv run --directory engine benchmark serve`，打开[引擎接口文档](http://127.0.0.1:8001/docs)检查服务。
3. 在「基准 → LogiQA2.0 → 实验入口」点击「实验准备」，完成预检和模型预加载后开始实验。可全屏查看逐题推理过程，结束后点击「查询上次运行轨迹」按题复盘。

题组轨迹保存在 `engine/logs/experiments/logiqa2/`。Vite 默认将 `/engine/` 转发到 `127.0.0.1:8001`，Compose 中的 Nginx 转发到 `host.docker.internal:8001`。`/api` 和 `/ws` 仍由 Java 处理。引擎无用户鉴权，请仅向可信网络开放，详见[同源代理配置](engine/docs/api.md#前端同源代理)。

### 命令行单题评分

将 `123` 换成实际题目 ID。单题命令直接运行 LangGraph 和本机 Ollama，无需启动前端或实验 API。

```bash
uv run --directory engine benchmark run --item-id 123 --config configs/direct.toml
uv run --directory engine inspect view --host 127.0.0.1 --port 7575
```

打开 [Inspect View](http://127.0.0.1:7575/) 查看 Inspect AI 的评分和 `engine/logs/*.eval` 记录。

## 贡献

欢迎提交 Issue 和 Pull Request！

## 许可证

[AGPL-3.0](LICENSE)
