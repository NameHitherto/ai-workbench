import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

import httpx
import psycopg
from dotenv import load_dotenv

from .benchmarks.logiqa2.repository import load_example
from .config import ROOT, Experiment
from .models.ollama.capabilities import thinking_values
from .models.ollama.client import Ollama


async def models(client: Ollama) -> None:
    for model in await client.models():
        details = await client.show(model["name"])
        values = json.dumps(thinking_values(details), ensure_ascii=False)
        print(f"{model['name']}  {model['digest'][:12]}  think={values}")


def main() -> int:
    parser = argparse.ArgumentParser(description="本地 Benchmark 实验引擎")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("models", help="列出本地模型和可用思考档位")
    serve = commands.add_parser("serve", help="启动实验 API 服务")
    serve.add_argument("--config", type=Path, help="覆盖 LogiQA2 实验配置路径")
    serve.add_argument("--host", default="127.0.0.1", help="监听地址，默认仅本机访问")
    serve.add_argument("--port", type=int, default=8001)
    run = commands.add_parser("run", help="运行 LogiQA2 单题实验")
    run.add_argument("--item-id", type=int, required=True)
    run.add_argument("--config", type=Path, default=ROOT / "configs/direct.toml")
    modes = run.add_mutually_exclusive_group()
    modes.add_argument("--dry-run", action="store_true", help="只预览请求，不连接 Ollama")
    modes.add_argument(
        "--standalone", action="store_true", help="单独运行 LangGraph，不加载 Inspect 或评分"
    )
    args = parser.parse_args()
    load_dotenv(ROOT / ".env")
    os.environ["LANGSMITH_TRACING"] = "false"
    os.environ["LANGCHAIN_TRACING_V2"] = "false"
    try:
        client = Ollama(os.getenv("BENCHMARK_OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
        if args.command == "models":
            asyncio.run(models(client))
            return 0

        dsn = os.getenv("BENCHMARK_DATABASE_URL")
        if args.command == "serve":
            import uvicorn

            from .api.app import create_app

            app = create_app(args.config, client, dsn, ROOT / "logs" / "experiments")
            uvicorn.run(app, host=args.host, port=args.port)
            return 0

        if not dsn:
            parser.error("请在 engine/.env 设置 BENCHMARK_DATABASE_URL")
        config = Experiment.load(args.config)
        example = load_example(dsn, args.item_id)
        logs = ROOT / "logs"
        if args.dry_run or args.standalone:
            from .benchmarks.logiqa2.direct import run_direct
            from .tracing.console import Console
            from .tracing.recorder import Recorder

            state, folder = asyncio.run(
                run_direct(
                    example.question,
                    config,
                    client,
                    Recorder.new_run(logs),
                    dry_run=args.dry_run,
                    emit=Console() if args.standalone else None,
                )
            )
            if args.dry_run:
                print(json.dumps(state["request"], indent=2, ensure_ascii=False))
            else:
                print(f"原始记录 {folder}")
                if state["error"]:
                    print(state["error"], file=sys.stderr)
                    return 1
            return 0

        from .evaluation.task import evaluate

        log = evaluate(example, config, client.url, logs)
        print(f"\nInspect: {log.location}")
        if log.status != "success" or not log.samples or log.samples[0].error:
            print(
                log.error.message if log.error else "实验失败，详见 Inspect 日志", file=sys.stderr
            )
            return 1
        sample = log.samples[0]
        score = sample.scores["exact_choice"]
        print(f"{score.explanation} · 得分 {score.value}")
        print(f"原始记录 {sample.metadata['trace']}")
        return 0
    except (ValueError, OSError, httpx.HTTPError, psycopg.Error) as exc:
        print(f"实验无法完成，{exc}", file=sys.stderr)
        return 1
