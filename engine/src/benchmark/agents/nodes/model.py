import asyncio
import json
from dataclasses import dataclass
from time import perf_counter

import httpx
from langgraph.config import get_stream_writer
from langgraph.runtime import Runtime

from ...models.ollama.client import Ollama
from ...tracing.recorder import Recorder, write_bytes
from ..state import AgentState


@dataclass
class Run:
    client: Ollama
    recorder: Recorder
    request: httpx.Request | None = None
    expected_digest: str | None = None


def prepare_request(state: AgentState, runtime: Runtime[Run]) -> dict:
    model = state["config"].model
    request = runtime.context.client.prepare(model, state["messages"])
    runtime.context.request = request
    folder = runtime.context.recorder.path
    write_bytes(folder / "request.json", request.content)
    return {"request": json.loads(request.content)}


async def call_model(state: AgentState, runtime: Runtime[Run]) -> dict:
    run = runtime.context
    writer = get_stream_writer()
    config = state["config"]
    started = perf_counter()
    usage = {}
    metadata = {}
    parts = {"thinking": [], "content": []}
    tools = []
    error = None
    try:
        details = await run.client.describe(config.model)
        run.recorder.write("model.json", details)
        metadata = {key: details[key] for key in ("version", "name", "digest")}
        if run.expected_digest is not None and metadata["digest"] != run.expected_digest:
            raise ValueError("本地模型版本已变化，请结束当前实验并重新准备")
        request = run.request
        if request is None:
            raise ValueError("尚未构建请求")
        started = perf_counter()
        with (run.recorder.path / "response.ndjson").open("wb", buffering=0) as raw:
            if run.expected_digest is not None:
                writer({"type": "round_started"})
            async for chunk in run.client.chat(request, config.runtime.timeout_seconds, raw):
                usage.setdefault("first_chunk_ms", round((perf_counter() - started) * 1000, 2))
                for key, fragments in parts.items():
                    text = getattr(chunk.message, key)
                    if text:
                        fragments.append(text)
                        writer({"type": key, "text": text})
                for tool in chunk.message.tool_calls:
                    call = tool.model_dump()
                    tools.append(call)
                    writer({"type": "tool_calls", "tool_call": call})
                if chunk.done:
                    usage.update(chunk.model_dump(exclude={"message", "done"}, exclude_none=True))
    except asyncio.CancelledError:
        usage["elapsed_ms"] = round((perf_counter() - started) * 1000, 2)
        run.recorder.write(
            "response.json",
            {
                "thinking": "".join(parts["thinking"]),
                "content": "".join(parts["content"]),
                "tool_calls": tools,
                "usage": usage,
                "error": "推理已取消",
            },
        )
        raise
    except (TimeoutError, httpx.TimeoutException):
        error = "Ollama 请求超时"
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        error = f"{type(exc).__name__}: {exc}"
    usage["elapsed_ms"] = round((perf_counter() - started) * 1000, 2)
    return {
        "ollama": metadata,
        "thinking": "".join(parts["thinking"]),
        "content": "".join(parts["content"]),
        "tool_calls": tools,
        "usage": usage,
        "error": error,
    }


def save_response(state: AgentState, runtime: Runtime[Run]) -> dict:
    result = {key: state[key] for key in ("thinking", "content", "tool_calls", "usage", "error")}
    runtime.context.recorder.write("response.json", result)
    return {}
