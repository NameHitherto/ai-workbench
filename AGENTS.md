# AI Workbench

- 根仓库维护 benchmark、编排与部署工具。进入子项目时先读各自 AGENTS.md。
- interview-guide 是独立子模块。只在子模块内同步 upstream，先验证并推送子模块提交，再更新根指针。
- Docker 仅使用根目录两份 compose.*.yml，docker/dataset.yml 仅供 extends 复用。子项目 Compose 只声明依赖。
- 两项目禁止相互导入源码、依赖构建产物或调用对方业务 API。benchmark 只读题库，日志与实验数据落盘。
- 不提交私密配置、备份和实验记录。停止服务前检查运行中实验，保留已有数据卷。
