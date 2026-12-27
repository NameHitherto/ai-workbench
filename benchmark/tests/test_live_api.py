"""Opt-in HTTP integration test against an existing read-only question bank and local Ollama."""

import asyncio
import json
import os
import socket
import warnings
from contextlib import asynccontextmanager
from pathlib import Path
from time import perf_counter
from uuid import uuid4

import httpx
import pytest
import uvicorn
from dotenv import load_dotenv

from benchmark.api.app import create_app
from benchmark.config import ROOT
from benchmark.experiments.config import ExperimentSettings
from benchmark.models.ollama.client import Ollama

BASE = "/engine/api/v1/benchmarks/logiqa2/experiments"


@asynccontextmanager
async def serve(app):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", ws="none"))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    if task.done():
                        await task
                        pytest.fail("实验服务启动失败")
                    await asyncio.sleep(0.02)
            yield f"http://127.0.0.1:{sock.getsockname()[1]}"
        finally:
            server.should_exit = True
            await task


async def execute(client, prefix, item_id, playback):
    started = perf_counter()
    deadline = playback.question_seconds
    waits = []
    arrivals = []
    blocks = []
    events = []
    async with client.stream("POST", f"{prefix}/items/{item_id}/execute") as response:
        response.raise_for_status()
        async for line in response.aiter_lines():
            if not line.startswith("data:"):
                continue
            seconds = perf_counter() - started
            event = json.loads(line[5:])
            assert event["itemId"] == item_id
            assert event["type"] != "error", event.get("message")
            events.append(event["type"])
            if event["type"] != "block":
                continue
            assert event["blockIndex"] == len(blocks) + 1 and event["text"].strip()
            if not blocks:
                print(f"item {item_id} first block {seconds:.3f}s", flush=True)
            arrivals.append(round(seconds, 3))
            if seconds > deadline:
                waits.append(round(seconds - deadline, 3))
            deadline = max(deadline, seconds) + playback.block_seconds
            blocks.append(event)
    elapsed = perf_counter() - started
    assert events == [
        "task_started",
        "round_started",
        *(["block"] * len(blocks)),
        "round_completed",
        "task_completed",
    ]
    assert blocks
    print(f"item {item_id} total {elapsed:.3f}s, {len(blocks)} blocks, waits {waits}", flush=True)
    return blocks, {
        "arrivalsSeconds": arrivals,
        "elapsedSeconds": round(elapsed, 3),
        "waitsSeconds": waits,
    }


async def run_live(path: Path, root: Path):
    settings, inference = ExperimentSettings.load(path)
    ollama = Ollama(os.getenv("BENCHMARK_OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
    app = create_app(path, ollama, os.environ["BENCHMARK_DATABASE_URL"], root)
    async with (
        serve(app) as url,
        httpx.AsyncClient(
            base_url=url, timeout=inference.runtime.timeout_seconds + 30, trust_env=False
        ) as client,
        httpx.AsyncClient(base_url=ollama.url, trust_env=False, timeout=10) as provider,
    ):
        before = (await provider.get("/api/ps")).raise_for_status().json()["models"]
        prepared = await client.post(BASE + "/prepare", json={"participantId": "live-test"})
        assert prepared.is_success, prepared.text
        data = prepared.json()["data"]
        assert data["benchmark"] == "logiqa2"
        assert data["status"] == "READY" and data["health"]["preload"] == "READY"
        assert data["model"]["name"] == inference.model.name
        digest = data["model"]["digest"]
        after = (await provider.get("/api/ps")).raise_for_status().json()["models"]
        assert any(m["digest"] == digest for m in after)
        resident = any(m["digest"] == digest for m in before)
        print(f"Previously loaded: {resident}, preload: {data['model']['preloadMs']}ms", flush=True)
        assert [item["itemId"] for item in data["items"]] == settings.experiment.item_ids
        prefix = f"{BASE}/{data['runId']}"
        started = await client.post(prefix + "/start", json={"participantId": "live-test"})
        started.raise_for_status()
        print("Live trace:", root / "logiqa2" / "live-test" / data["runId"], flush=True)
        streamed = {}
        timings = {}
        for item_id in settings.experiment.item_ids:
            streamed[item_id], timings[item_id] = await execute(
                client, prefix, item_id, settings.playback
            )
        finished = (await client.post(prefix + "/finish")).raise_for_status().json()["data"]
        assert finished["summary"]["succeeded"] == len(streamed)
        trace = (await client.get(BASE + "/latest/trace")).raise_for_status().json()["data"]
        assert trace["runId"] == data["runId"]
        assert trace["participantId"] == finished["participantId"] == "live-test"
        assert trace["benchmark"] == finished["benchmark"] == data["benchmark"]
        assert trace["model"]["preloadMs"] == data["model"]["preloadMs"]
        assert [item["itemId"] for item in trace["items"]] == settings.experiment.item_ids
        for item in trace["items"]:
            (record,) = item["rounds"]
            assert record["blocks"] == streamed[item["itemId"]]
            for block in record["blocks"]:
                assert block["charCount"] == len(block["text"])
                if settings.response.strategy == "bounded_paragraph" and "toolCall" not in block:
                    assert block["charCount"] <= settings.response.max_chars
                    assert not block["separatorBefore"].strip()
                    if block["charCount"] < settings.response.min_chars:
                        assert block["splitReason"] in ("short_channel", "separator_conflict")
            assert record["request"]["model"] == inference.model.name
            raw = record["rawResponse"]
            assert raw["encoding"] == "utf-8"
            chunks = [json.loads(line) for line in raw["data"].splitlines() if line.strip()]
            assert chunks[-1]["done"] and not record["error"]
            assert record["timing"]["blockCount"] == len(record["blocks"])
            assert record["timing"]["firstBlockMs"] == record["blocks"][0]["readyMs"]
            for key in ("thinking", "content"):
                assert record["response"][key] == "".join(c["message"].get(key, "") for c in chunks)
            reason = chunks[-1].get("done_reason")
            has_content = bool(record["response"]["content"].strip())
            timings[item["itemId"]].update(
                doneReason=reason,
                hasContent=has_content,
                maxBlockChars=max(block["charCount"] for block in record["blocks"]),
            )
            if reason == "length" or not has_content:
                warnings.warn(
                    f"题目 {item['itemId']} 结束原因 {reason}，有正文 {has_content}", stacklevel=2
                )
        (root / "logiqa2" / "live-test" / data["runId"] / "client-timing.json").write_text(
            json.dumps(timings, indent=2), encoding="utf-8"
        )


@pytest.mark.skipif(os.getenv("BENCHMARK_LIVE") != "1", reason="需要显式启用真实推理")
def test_live_experiment(monkeypatch):
    load_dotenv(ROOT / ".env")
    monkeypatch.setenv("LANGSMITH_TRACING", "false")
    monkeypatch.setenv("LANGCHAIN_TRACING_V2", "false")
    if not os.getenv("BENCHMARK_DATABASE_URL"):
        pytest.fail("请先设置 BENCHMARK_DATABASE_URL")
    path = Path(os.getenv("BENCHMARK_LIVE_CONFIG", ROOT / "configs/logiqa2/experiment.toml"))
    asyncio.run(run_live(path, ROOT / "logs" / "live" / uuid4().hex))
