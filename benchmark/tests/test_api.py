import asyncio
import base64
import json
import re
from types import SimpleNamespace

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient

from benchmark.adapters.logiqa2.direct import run_direct
from benchmark.adapters.logiqa2.items import Example, Item, Question
from benchmark.api.app import create_app
from benchmark.api.streaming import stream_events
from benchmark.config import Experiment
from benchmark.evaluation.task import evaluate
from benchmark.experiments.storage import ExperimentStore
from benchmark.models.ollama.client import Ollama
from benchmark.tracing.recorder import Recorder

BASE = "/engine/api/v1/benchmarks/logiqa2/experiments"
PREPARE = BASE + "/prepare"
URL = "http://127.0.0.1:11434"
TOOL = {"function": {"name": "demo", "arguments": {"param": "42"}}}


def chunk(**message):
    return (
        json.dumps({"message": {"role": "assistant", **message}, "done": False}) + "\n"
    ).encode()


FIRST = chunk(thinking="<think>开始\n\n还没结束")
LAST = (
    json.dumps(
        {
            "message": {"role": "assistant", "content": "答案：B"},
            "done": True,
            "done_reason": "stop",
            "eval_count": 3,
            "eval_duration": 100_000_000,
        }
    )
    + "\n"
).encode()


class Stream(httpx.AsyncByteStream):
    def __init__(self, env):
        self.env = env

    async def __aiter__(self):
        yield FIRST[:8]
        yield FIRST[8:]
        if self.env.pause:
            await self.env.release.wait()
        yield self.env.tail

    async def aclose(self):
        self.env.closed = True


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.delenv("BENCHMARK_CORS_ORIGINS", raising=False)
    monkeypatch.delenv("BENCHMARK_TEST_PLAYBACK", raising=False)
    path = tmp_path / "experiment.toml"
    path.write_text('[experiment]\nname="test"\nitem_ids=[7, 4]\ninference_config="direct.toml"\n')
    config = tmp_path / "direct.toml"
    config.write_text('[model]\nname="mock"\nthink=true\n')
    items = [
        Item(
            question=Question(
                id=i,
                task="MRC",
                language="zh",
                context=None,
                question="选哪个？",
                options=["甲", "乙"],
            ),
            dataset_id=1,
            split="dev",
            source_id="item",
            content_hash="itemHash",
            content_sha256="datasetHash",
        )
        for i in [7, 4]
    ]
    env = SimpleNamespace(
        config=config,
        path=path,
        requests=[],
        preload=httpx.Response(
            200, json={"model": "mock", "done": True, "done_reason": "load", "response": ""}
        ),
        calls=[],
        items=items,
        digest="hash",
        model="mock",
        tail=chunk(tool_calls=[TOOL]) + LAST,
        pause=False,
        release=asyncio.Event(),
        closed=False,
        root=tmp_path / "experiments",
    )

    def load_items(dsn, item_ids):
        env.calls.append("database")
        assert item_ids == [7, 4]
        return items

    def respond(request):
        path = request.url.path
        env.calls.append(path)
        if path == "/api/generate":
            assert request.method == "POST"
            assert json.loads(request.content) == {"model": "mock", "stream": False}
            assert (
                request.extensions["timeout"]["read"]
                == Experiment.load(config).runtime.timeout_seconds
            )
            return env.preload
        if path == "/api/chat":
            env.requests.append(request.content)
            return httpx.Response(200, stream=Stream(env))
        return httpx.Response(
            200,
            json={
                "/api/tags": {"models": [{"name": env.model, "digest": env.digest}]},
                "/api/show": {"thinking": {"values": [True]}},
                "/api/version": {"version": "test"},
            }[path],
        )

    monkeypatch.setattr("benchmark.adapters.logiqa2.adapter.load_items", load_items)
    monkeypatch.setattr(
        Ollama,
        "_client",
        lambda self: httpx.AsyncClient(base_url=self.url, transport=httpx.MockTransport(respond)),
    )
    env.app = create_app(path, Ollama(URL), "test", env.root)
    return env


def events(response):
    assert response.headers["content-type"].startswith("text/event-stream")
    return [
        json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")
    ]


def prepare(client):
    res = client.post(PREPARE, json={"participantId": "sub-01"})
    assert res.status_code == 200, res.text
    return res.json()["data"]


def start(client, run_id):
    prefix = f"{BASE}/{run_id}"
    response = client.post(prefix + "/start", json={"participantId": "  sub-01  "})
    assert response.status_code == 200, response.text
    assert response.json()["data"] == {"runId": run_id, "participantId": "sub-01"}
    return prefix


def test_prepare_requires_safe_id_and_locks_it_per_run(env):
    with TestClient(env.app) as client:
        assert client.post(PREPARE).status_code == 422
        for body in [
            {},
            *[
                {"participantId": bad}
                for bad in ["../x", "a/b", "a\\b", "C:", "CON", "lPt1", "x.", "x" * 65]
            ],
            {"participantId": None},
            {"participantId": 5},
            {"participantId": ""},
            {"participantId": " \t　"},
        ]:
            response = client.post(PREPARE, json=body)
            assert response.status_code == 422
            assert "participantId" in response.json()["message"]
        assert not env.calls
        data = client.post(PREPARE, json={"participantId": "  sub-01  "}).json()["data"]
        assert data["participantId"] == "sub-01"
        run_id = data["runId"]
        prefix = f"{BASE}/{run_id}"
        assert client.post(prefix + "/start").status_code == 422
        assert client.post(prefix + "/start", json={"participantId": "sub-02"}).status_code == 409
        assert client.post(prefix + "/items/7/execute").status_code == 409
        assert not env.requests
        assert re.fullmatch(r"[0-9]{8}-[0-9]{6}-[a-f0-9]{8}", run_id)
        manifest = env.root / "logiqa2" / "sub-01" / run_id / "manifest.json"
        assert json.loads(manifest.read_bytes())["participantStartedAt"] is None
        start(client, run_id)
        started = json.loads(manifest.read_bytes())["participantStartedAt"]
        assert started
        start(client, run_id)
        assert json.loads(manifest.read_bytes())["participantStartedAt"] == started
        change = client.post(prefix + "/start", json={"participantId": "sub-02"})
        assert change.status_code == 409
        assert json.loads(manifest.read_bytes())["participantId"] == "sub-01"
        assert client.post(prefix + "/finish").json()["data"]["participantId"] == "sub-01"
        assert client.post(prefix + "/start", json={"participantId": "sub-01"}).status_code == 409
        start(client, prepare(client)["runId"])


def test_start_storage_failure_keeps_run_unstarted(env, monkeypatch):
    def fail_save(self, run):
        raise OSError("write failed")

    with TestClient(env.app) as client:
        run_id = prepare(client)["runId"]
        prefix = f"{BASE}/{run_id}"
        with monkeypatch.context() as patch:
            patch.setattr(ExperimentStore, "save_run", fail_save)
            res = client.post(prefix + "/start", json={"participantId": "sub-01"})
            assert res.status_code == 500
        assert client.post(prefix + "/items/7/execute").status_code == 409
        assert not env.requests
        start(client, run_id)


def test_cancel_before_start_keeps_participant_and_recovers(env):
    with TestClient(env.app) as client:
        run_id = prepare(client)["runId"]
        cancelled = client.post(f"{BASE}/{run_id}/finish").json()["data"]
        assert cancelled["participantId"] == "sub-01"
        assert cancelled["participantStartedAt"] is None
        assert cancelled["status"] == "STOPPED"
        assert cancelled["eeg"] is None
    with TestClient(env.app) as client:
        trace = client.get(BASE + "/latest/trace").json()["data"]
        assert trace["participantId"] == "sub-01"
        assert trace["participantStartedAt"] is None
        assert trace["eeg"] is None


def test_finish_persists_eeg_recording_path_in_manifest_and_trace(env):
    eeg_payload = {
        "installDir": r"C:\Program Files (x86)\Neuracle\Neusen W",
        "recordingEnabled": True,
        "recordingId": "a" * 32,
        "recordingStatus": "stopped",
        "fileVerified": True,
        "filePath": r"C:\NeusenData\sub-01\exam-1\data.bdf",
        "directory": r"C:\NeusenData\sub-01\exam-1",
        "recordingError": None,
        "calibrationId": "b" * 32,
        "analysisEnabled": True,
        "analysisId": "c" * 32,
        "analysisModels": ["classic", "labram"],
    }
    with TestClient(env.app) as client:
        run_id = prepare(client)["runId"]
        prefix = start(client, run_id)
        bad = client.post(prefix + "/finish", json={"eeg": {"recordingId": "invalid"}})
        assert bad.status_code == 422
        assert "脑电" in bad.json()["message"]
        finished = client.post(prefix + "/finish", json={"eeg": eeg_payload}).json()["data"]
        assert finished["eeg"] == eeg_payload
        manifest = env.root / "logiqa2" / "sub-01" / run_id / "manifest.json"
        assert json.loads(manifest.read_bytes())["eeg"] == eeg_payload
        trace = client.get(BASE + "/latest/trace").json()["data"]
        assert trace["eeg"] == eeg_payload


def test_lifecycle_trace_and_request_parity(env, tmp_path):
    config = Experiment.load(env.config)
    with TestClient(env.app) as client:
        paths = client.get("/openapi.json").json()["paths"]
        assert sum(path.startswith(BASE + "/") for path in paths) == 6 and BASE not in paths
        assert paths[PREPARE]["post"]["summary"] == "实验准备"
        assert client.get(BASE + "/latest/trace").status_code == 404
        data = prepare(client)
        assert data["benchmark"] == "logiqa2"
        assert env.calls == ["database", "/api/tags", "/api/show", "/api/version", "/api/generate"]
        assert data["health"]["preload"] == "READY"
        assert data["model"]["preloadMs"] >= 0
        assert [i["itemId"] for i in data["items"]] == [7, 4]
        assert data["playback"] == {
            "questionSeconds": 10,
            "blockSeconds": 5,
            "intervalSeconds": 5,
            "tokensPerSecond": 20,
            "postStreamWaitSeconds": 2,
        }
        assert not env.requests
        prefix = start(client, data["runId"])
        assert (
            client.post(PREPARE, json={"participantId": "sub-01"}).json()["data"]["runId"]
            == data["runId"]
        )
        assert client.post(prefix + "/items/9/execute").status_code == 404
        env.config.write_text("invalid")
        stream = events(client.post(prefix + "/items/7/execute"))
        assert [e["type"] for e in stream] == [
            "task_started",
            "round_started",
            "block",
            "block",
            "block",
            "block",
            "round_completed",
            "task_completed",
        ]
        blocks = stream[2:6]
        assert [b["blockIndex"] for b in blocks] == [1, 2, 3, 4]
        assert [b["channel"] for b in blocks] == ["thinking", "thinking", "tool_calls", "content"]
        assert blocks[0]["text"] == "开始" and blocks[2]["toolCall"] == TOOL
        assert all("separatorBefore" not in b and "splitReason" not in b for b in blocks)
        assert stream[-2]["thinking"].startswith("<think>")
        assert stream[-2]["content"] == "答案：B"
        assert stream[-2]["toolCalls"] == [TOOL]
        assert stream[-2]["timing"]["tokensPerSecond"] == 30
        assert client.post(prefix + "/items/7/execute").status_code == 409
        assert client.get(BASE + "/latest/trace").status_code == 404
        finished = client.post(prefix + "/finish").json()["data"]
        assert finished["status"] == "STOPPED"
        assert finished["summary"]["skipped"] == 1
        assert client.post(prefix + "/finish").json()["data"] == finished
        assert client.post(prefix + "/items/4/execute").status_code == 409
        assert (
            client.post(PREPARE, json={"participantId": "sub-01"}).json()["data"]["stage"]
            == "config"
        )
        calls = env.calls.copy()
        trace = client.get(BASE + "/latest/trace").json()["data"]
        assert calls == env.calls
        assert trace["runId"] == data["runId"]
        assert trace["participantId"] == finished["participantId"] == "sub-01"
        assert trace["playback"] == {
            "questionSeconds": 10,
            "blockSeconds": 5,
            "intervalSeconds": 5,
            "tokensPerSecond": 20,
            "postStreamWaitSeconds": 2,
        }
        legacy_cfg = env.root / "logiqa2" / "sub-01" / data["runId"] / "config.json"
        saved_cfg = json.loads(legacy_cfg.read_bytes())
        saved_cfg["playback"] = {"questionSeconds": 10, "blockSeconds": 5}
        legacy_cfg.write_text(json.dumps(saved_cfg), encoding="utf-8")
        assert client.get(BASE + "/latest/trace").json()["data"]["playback"] == {
            "questionSeconds": 10,
            "blockSeconds": 5,
            "intervalSeconds": 5,
            "tokensPerSecond": 20,
            "postStreamWaitSeconds": 2,
        }
        assert trace["benchmark"] == finished["benchmark"] == "logiqa2"
        assert trace["items"][0]["options"] == data["items"][0]["options"] == ["甲", "乙"]
        assert trace["model"]["preloadMs"] == data["model"]["preloadMs"]
        assert env.calls.count("/api/generate") == 1
        assert "gold_answer" not in json.dumps(trace)
        assert trace["items"][1]["rounds"] == []
        round_ = trace["items"][0]["rounds"][0]
        assert round_["blocks"] == blocks
        assert round_["rawResponse"]["data"].encode() == FIRST + env.tail
        assert round_["request"] == json.loads(env.requests[0])
        assert round_["usage"]["doneReason"] == "stop"
        folder = legacy_cfg.parent / "items" / "7"
        assert {p.name for p in folder.iterdir()} == {
            "task.json",
            "requests.jsonl",
            "responses.jsonl",
            "response.raw",
            "blocks.jsonl",
        }
        assert env.requests[0] in (folder / "requests.jsonl").read_bytes()
        assert (folder / "response.raw").read_bytes() == FIRST + env.tail
        result = json.loads((folder / "responses.jsonl").read_bytes())
        assert result["digest"] == data["model"]["digest"]
        assert result["timing"] == round_["timing"]

    assert len(env.requests) == 1
    assert not list(tmp_path.rglob("*.eval"))
    example = Example(**env.items[0].model_dump(), target="B")
    asyncio.run(run_direct(example.question, config, Ollama(URL), Recorder.new_run(tmp_path)))
    log = evaluate(example, config, URL, tmp_path)
    assert log.status == "success"
    assert len(env.requests) == 3 and len(set(env.requests)) == 1
    assert env.calls.count("/api/generate") == 1


def test_only_registered_paths_are_routable(env):
    with TestClient(env.app) as client:
        paths = client.get("/openapi.json").json()["paths"]
        assert set(paths) == {
            "/engine/api/v1/eeg/check",
            "/engine/api/v1/eeg/launch",
            "/engine/api/v1/eeg/status",
            "/engine/api/v1/eeg/calibrations",
            "/engine/api/v1/eeg/recordings",
            "/engine/api/v1/eeg/recordings/{recordingId}/stop",
            "/engine/api/v1/eeg/analyses",
            "/engine/api/v1/eeg/analyses/{analysisId}/events",
            "/engine/api/v1/eeg/analyses/{analysisId}/stop",
            PREPARE,
            BASE + "/{runId}/start",
            BASE + "/{runId}/items/{itemId}/execute",
            BASE + "/{runId}/finish",
            BASE + "/{runId}/review",
            BASE + "/latest/trace",
        }
        assert set(env.app.state.services) == {"logiqa2"}
        for prefix in [
            "/api/v1/experiments",
            "/engine/api/v1/experiments",
            BASE.replace("logiqa2", "unknown"),
        ]:
            assert client.post(prefix + "/prepare").status_code == 404
            assert client.get(prefix + "/latest/trace").status_code == 404
        assert not env.calls and not env.root.exists()


def test_review_uses_finished_run_and_keeps_original_trace(env, monkeypatch):
    def targets(dsn, snapshots):
        assert [item.item_id for item in snapshots] == [7, 4]
        env.calls.append("targets")
        return {7: "B", 4: "A"}

    monkeypatch.setattr("benchmark.adapters.logiqa2.adapter.load_targets", targets)
    env.tail = chunk(content="综合来看，") + LAST
    with TestClient(env.app) as client:
        run = prepare(client)
        prefix = start(client, run["runId"])
        for item_id in [7, 4]:
            client.post(f"{prefix}/items/{item_id}/execute").raise_for_status()
        ratings = {
            "items": [
                {"itemId": 4, "participantCorrect": True},
                {"itemId": 7, "participantCorrect": False},
            ]
        }
        assert client.post(prefix + "/review", json=ratings).status_code == 409
        client.post(prefix + "/finish").raise_for_status()
        trace = client.get(BASE + "/latest/trace").json()
        assert "targets" not in env.calls

    # Restart and change the current config. Review must use the frozen run.
    env.path.write_text("invalid")
    app = create_app(env.path, Ollama(URL), "test", env.root)
    last = json.loads(LAST)
    last["message"]["content"] = '"B"}'
    env.tail = chunk(content='{"answer":') + json.dumps(last).encode()
    with TestClient(app) as client:
        res = client.post(prefix + "/review", json=ratings)
        assert res.status_code == 200, res.text
        data = res.json()["data"]
        assert data["runId"] == run["runId"]
        assert data["reviewedCount"] == 2 and not data["unresolved"]
        assert data["disagreements"] == [
            {
                "itemId": item_id,
                "context": None,
                "question": "选哪个？",
                "options": ["甲", "乙"],
                "goldAnswer": gold,
                "modelAnswer": "B",
                "modelCorrect": correct,
                "participantCorrect": not correct,
            }
            for item_id, gold, correct in [(7, "B", True), (4, "A", False)]
        ]
        assert len(env.requests) == 4 and env.calls.count("targets") == 1
        folder = env.root / "logiqa2" / "sub-01" / run["runId"] / "reviews" / data["reviewId"]
        assert json.loads((folder / "result.json").read_bytes()) == data
        assert (folder / "7/request.json").read_bytes() == env.requests[2]
        assert (folder / "7/response.ndjson").read_bytes() == FIRST + env.tail
        for raw in env.requests[2:]:
            request = json.loads(raw)
            assert request["format"]["properties"]["answer"]["enum"] == ["A", "B", "UNKNOWN"]
            assert [m["role"] for m in request["messages"]] == ["system", "user"]
            assert json.loads(request["messages"][1]["content"]) == {
                "options": {"A": "甲", "B": "乙"},
                "response": "综合来看，答案：B",
            }
        for item in ratings["items"]:
            item["participantCorrect"] = not item["participantCorrect"]
        second = client.post(prefix + "/review", json=ratings).json()["data"]
        assert second["reviewId"] != data["reviewId"]
        assert second["reviewedCount"] == 2 and second["disagreements"] == []
        assert client.get(BASE + "/latest/trace").json() == trace


def test_experiment_store_and_recovery_are_scoped_to_the_benchmark(env):
    other = ExperimentStore(env.root, "unregistered")
    foreign = other.create("other", {"playback": {}}, {}, {}, [])
    with TestClient(env.app) as client:
        assert client.get(BASE + "/latest/trace").status_code == 404
        assert client.post(f"{BASE}/{foreign.run_id}/finish").status_code == 404
        assert not (other.root / "latest.json").exists()
        run_id = prepare(client)["runId"]
        client.post(f"{BASE}/{run_id}/finish").raise_for_status()
        other.finish(foreign)
        assert other.latest_trace()["runId"] == foreign.run_id
        assert client.get(BASE + "/latest/trace").json()["data"]["runId"] == run_id
        assert not (env.root / "latest.json").exists()
        pointer = json.loads((env.root / "logiqa2/latest.json").read_bytes())
        assert pointer == {"benchmark": "logiqa2", "participantId": "sub-01", "runId": run_id}


def test_default_configuration_belongs_to_logiqa2(env):
    app = create_app(None, Ollama(URL), "test", env.root)
    service = app.state.services["logiqa2"]
    assert service.path.parts[-3:] == ("configs", "logiqa2", "experiment.toml")
    assert service.store.root == env.root / "logiqa2"


@pytest.mark.parametrize("stage", ["config", "database", "dataset", "ollama", "model"])
def test_failures_stop_preparation_and_do_not_expose_credentials(env, stage, monkeypatch):
    def fail(*args):
        if stage == "database":
            raise psycopg.OperationalError("secret")
        raise ValueError("缺少题目")

    if stage == "config":
        env.path.write_text(env.path.read_text().replace("[7, 4]", "[7, 7]"))
    if stage in ("database", "dataset"):
        monkeypatch.setattr("benchmark.adapters.logiqa2.adapter.load_items", fail)
    if stage == "ollama":

        async def offline(self):
            raise httpx.ConnectError("offline")

        monkeypatch.setattr(Ollama, "models", offline)
    if stage == "model":
        env.model = "other"
    with TestClient(env.app) as client:
        response = client.post(PREPARE, json={"participantId": "sub-01"})
        assert response.status_code in (422, 503)
        assert response.json()["data"]["stage"] == stage
        assert "secret" not in response.text
        assert "/api/generate" not in env.calls
        assert not env.requests
        assert not env.root.exists()
        if stage in ("config", "database", "dataset"):
            assert not env.calls


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(503, text="server unavailable"),
        httpx.Response(200, content=b"not json"),
        httpx.Response(200, json={"error": "insufficient memory"}),
        httpx.Response(200, json={"model": "mock", "done": False}),
        httpx.Response(200, json={"model": "mock", "done": True, "done_reason": "unload"}),
        httpx.Response(200, json={"model": "other", "done": True}),
    ],
)
def test_preload_failure_does_not_publish_an_experiment(env, response):
    with TestClient(env.app) as client:
        previous = prepare(client)["runId"]
        client.post(f"{BASE}/{previous}/finish").raise_for_status()
        env.preload = response
        failed = client.post(PREPARE, json={"participantId": "sub-01"})
        assert failed.status_code == 503
        data = failed.json()["data"]
        assert data["stage"] == "preload"
        assert data["health"] == {
            "database": "UP",
            "dataset": "READY",
            "ollama": "UP",
            "model": "AVAILABLE",
            "preload": "FAILED",
        }
        assert not env.requests and env.app.state.services["logiqa2"].active is None
        assert list((env.root / "logiqa2").glob("*/*/manifest.json")) == [
            env.root / "logiqa2" / "sub-01" / previous / "manifest.json"
        ]
        assert client.get(BASE + "/latest/trace").json()["data"]["runId"] == previous
        env.preload = httpx.Response(200, json={"model": "mock", "done": True, "response": ""})
        assert prepare(client)["runId"] != previous


def test_preload_timeout(env, monkeypatch):
    async def timeout(self, name, timeout):
        raise httpx.ReadTimeout("timeout")

    monkeypatch.setattr(Ollama, "preload", timeout)
    with TestClient(env.app) as client:
        response = client.post(PREPARE, json={"participantId": "sub-01"})
        assert response.status_code == 503
        assert "超时" in response.json()["message"]
        assert response.json()["data"]["stage"] == "preload"
        assert not env.root.exists()


def test_ready_waits_for_one_preload(env, monkeypatch):
    async def check():
        entered, release = asyncio.Event(), asyncio.Event()

        async def wait_for_load(self, name, timeout):
            entered.set()
            await release.wait()

        monkeypatch.setattr(Ollama, "preload", wait_for_load)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=env.app), base_url="http://test"
        ) as client:
            preparing = asyncio.create_task(client.post(PREPARE, json={"participantId": "sub-01"}))
            await asyncio.wait_for(entered.wait(), timeout=3)
            assert not preparing.done() and not env.root.exists()
            assert env.app.state.services["logiqa2"].active is None
            assert (await client.post(PREPARE, json={"participantId": "sub-01"})).status_code == 409
            release.set()
            result = await preparing
            assert result.json()["data"]["status"] == "READY"
            assert not env.requests

    asyncio.run(check())


@pytest.mark.parametrize("mode", [None, "incremental", "after_completion"])
def test_failed_response_preserves_bytes_without_flushing_tail(env, mode):
    if mode:
        with env.path.open("a") as file:
            file.write(f'[response]\nstrategy="bounded_paragraph"\nmode="{mode}"\n')
    env.tail = b"\xff"
    with TestClient(env.app) as client:
        run = prepare(client)
        prefix = start(client, run["runId"])
        stream = events(client.post(prefix + "/items/7/execute"))
        assert [e["text"] for e in stream if e["type"] == "block"] == ([] if mode else ["开始"])
        assert stream[-1]["type"] == "error"
        env.digest = "different"
        assert events(client.post(prefix + "/items/4/execute"))[-1]["type"] == "error"
        assert len(env.requests) == 1
        data = client.post(prefix + "/finish").json()["data"]
        assert data["status"] == "COMPLETED" and data["summary"]["failed"] == 2
        old = client.get(BASE + "/latest/trace").json()["data"]
        assert not old["items"][1]["rounds"]
        raw = old["items"][0]["rounds"][0]["rawResponse"]
        assert raw["encoding"] == "base64" and base64.b64decode(raw["data"]) == FIRST + b"\xff"
        prepare(client)
        assert client.get(BASE + "/latest/trace").json()["data"] == old


def test_cors_and_validation(env):
    with TestClient(env.app) as client:
        res = client.post(
            PREPARE, json={"participantId": "sub-01"}, headers={"Origin": "https://example.org"}
        )
        assert res.status_code == 403 and not env.calls
        origin = "http://localhost:5174"
        res = client.post(PREPARE, json={"participantId": "sub-01"}, headers={"Origin": origin})
        assert res.headers["access-control-allow-origin"] == origin
        assert client.post(BASE + "/invalid/finish").status_code == 422


def test_startup_recovers_abandoned_run(env):
    service = env.app.state.services["logiqa2"]
    data = asyncio.run(service.prepare("sub-01"))
    asyncio.run(service.start(data["runId"], "sub-01"))
    run = service.active.run
    task = service.store.load_task(run, 7)
    task.status = "RUNNING"
    service.store.save_task(run, task)
    run.status = "RUNNING"
    service.store.save_run(run)
    folder = service.store.item_dir(run, 7)
    (folder / "requests.jsonl").write_bytes(b'{"round":1,"rawStart":0,"request":{}}\n')
    (folder / "response.raw").write_bytes(FIRST)
    store = ExperimentStore(env.root, "logiqa2")
    store.recover()
    trace = store.latest_trace()
    assert trace["status"] == "INTERRUPTED" and trace["runId"] == data["runId"]
    assert trace["participantId"] == "sub-01"
    assert [t["status"] for t in trace["items"]] == ["FAILED", "SKIPPED"]
    assert trace["items"][0]["rounds"][0]["rawResponse"]["data"].encode() == FIRST
    (store.root / "latest.json").unlink()
    store.recover()
    assert store.latest_trace() == trace


@pytest.mark.parametrize("action", ["disconnect", "finish", "complete"])
@pytest.mark.parametrize("bounded", [True, False])
def test_live_stream_stops_upstream_and_never_replays(env, action, bounded):
    if bounded:
        with env.path.open("a") as file:
            file.write('[response]\nstrategy="bounded_paragraph"\nmin_chars=2\nmax_chars=6\n')

    async def test():
        env.pause = True
        app = env.app
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            run = (await client.post(PREPARE, json={"participantId": "sub-01"})).json()["data"]
            prefix = BASE + "/" + run["runId"]
            (
                await client.post(prefix + "/start", json={"participantId": "sub-01"})
            ).raise_for_status()
            path = prefix + "/items/7/execute"
            disconnect = asyncio.Event()
            first_block = asyncio.Event()
            received = []

            async def receive():
                await disconnect.wait()
                return {"type": "http.disconnect"}

            async def send(message):
                body = message.get("body", b"")
                if body.startswith(b"data: "):
                    event = json.loads(body[6:])
                    received.append(event)
                    if event["type"] == "block":
                        first_block.set()

            scope = {
                "type": "http",
                "asgi": {"version": "3.0", "spec_version": "2.4"},
                "method": "POST",
                "scheme": "http",
                "path": path,
                "query_string": b"",
                "headers": [],
                "http_version": "1.1",
            }
            stream = asyncio.create_task(app(scope, receive, send))
            await asyncio.wait_for(first_block.wait(), timeout=3)
            assert received[-1]["text"] == "开始" and not env.closed
            assert (await client.post(prefix + "/items/4/execute")).status_code == 409
            if action == "disconnect":
                disconnect.set()
            elif action == "finish":
                await client.post(prefix + "/finish")
            else:
                env.release.set()
            await asyncio.wait_for(stream, timeout=3)
            assert env.closed
            assert (await client.post(path)).status_code == 409
            assert len(env.requests) == 1
            if action == "complete":
                assert received[-1]["type"] == "task_completed"
                await client.post(prefix + "/items/4/execute")
            if action == "finish":
                assert received[-1]["type"] == "error"
            await client.post(prefix + "/finish")
            trace = (await client.get(BASE + "/latest/trace")).json()["data"]
            item = trace["items"][0]
            if action == "complete":
                assert trace["status"] == "COMPLETED" and item["status"] == "SUCCEEDED"
            else:
                assert trace["status"] == "STOPPED" and item["status"] == "FAILED"
                assert item["rounds"][0]["rawResponse"]["data"].encode() == FIRST
                assert item["rounds"][0]["response"]["thinking"].endswith("还没结束")
                assert item["rounds"][0]["timing"]["firstChunkMs"] is not None
                assert len(item["rounds"][0]["blocks"]) == 1

    asyncio.run(test())


def test_timeout(env):
    env.pause = True
    with env.config.open("a") as file:
        file.write("[runtime]\ntimeout_seconds=0.1\n")
    with TestClient(env.app) as client:
        prefix = start(client, prepare(client)["runId"])
        stream = events(client.post(prefix + "/items/7/execute"))
        assert stream[-1]["type"] == "error" and "超时" in stream[-1]["message"]
        assert env.closed and len(env.requests) == 1


def test_heartbeat_is_a_comment_and_does_not_end_stream():
    async def check():
        producer = SimpleNamespace(events=asyncio.Queue())
        stream = stream_events(producer, heartbeat=0.01)
        assert await anext(stream) == ": heartbeat\n\n"
        producer.events.put_nowait({"type": "task_completed"})
        assert await anext(stream) == 'data: {"type":"task_completed"}\n\n'
        with pytest.raises(StopAsyncIteration):
            await anext(stream)

    asyncio.run(check())


def test_immediate_finish_before_worker_start(env):
    async def check():
        service = env.app.state.services["logiqa2"]
        run_id = (await service.prepare("sub-01"))["runId"]
        await service.start(run_id, "sub-01")
        execution = service.execute(run_id, 7)
        finished = await service.finish(run_id)
        assert finished["status"] == "STOPPED"
        assert execution.worker.done() and not env.requests
        item = service.store.latest_trace()["items"][0]
        assert item["status"] == "FAILED" and not item["rounds"]

    asyncio.run(check())


def test_after_completion_and_frozen_prompt(env, monkeypatch):
    with env.path.open("a") as file:
        file.write('[response]\nmode="after_completion"\nchannels=["content"]\n')
    with TestClient(env.app) as client:
        prefix = start(client, prepare(client)["runId"])
        monkeypatch.setattr(
            "benchmark.adapters.logiqa2.context.load_templates", lambda *a: pytest.fail()
        )
        stream = events(client.post(prefix + "/items/7/execute"))
        assert [e["channel"] for e in stream if e["type"] == "block"] == ["content"]
        assert stream[-2]["thinking"].startswith("<think>")
        assert stream[-2]["toolCalls"] == [TOOL]


@pytest.mark.parametrize("mode", ["incremental", "after_completion"])
def test_bounded_blocks_match_trace_and_leave_original_response_intact(env, mode):
    with env.path.open("a") as file:
        file.write(f'[response]\nstrategy="bounded_paragraph"\nmode="{mode}"\n')
    extra = "甲" * 50 + "\r\n \t\r\n" + "乙" * 161
    env.tail = chunk(thinking=extra) + env.tail
    with TestClient(env.app) as client:
        prefix = start(client, prepare(client)["runId"])
        env.path.write_text("invalid")
        stream = events(client.post(prefix + "/items/7/execute"))
        blocks = [e for e in stream if e["type"] == "block"]
        assert [b["blockIndex"] for b in blocks] == [1, 2, 3, 4, 5]
        assert [b.get("splitReason") for b in blocks] == [
            "paragraph",
            "hard_cut",
            "end",
            None,
            "short_channel",
        ]
        assert [b.get("separatorBefore") for b in blocks] == ["", "\n\n", "", None, ""]
        assert [b["charCount"] for b in blocks] == [58, 131, 30, len(blocks[3]["text"]), 4]
        assert blocks[3]["toolCall"] == TOOL
        assert stream[-2]["thinking"] == "<think>开始\n\n还没结束" + extra
        assert stream[-2]["timing"]["blockCount"] == len(blocks)
        client.post(prefix + "/finish").raise_for_status()
        trace = client.get(BASE + "/latest/trace").json()["data"]
        assert trace["config"]["response"]["minChars"] == 30
        assert trace["config"]["response"]["maxChars"] == 160
        record = trace["items"][0]["rounds"][0]
        assert record["blocks"] == blocks
        assert record["rawResponse"]["data"].encode() == FIRST + env.tail


def test_invalid_bounded_limits_fail_before_database_or_model_access(env):
    with env.path.open("a") as file:
        file.write('[response]\nstrategy="bounded_paragraph"\nmin_chars=30\nmax_chars=58\n')
    with TestClient(env.app) as client:
        res = client.post(PREPARE, json={"participantId": "sub-01"})
        assert res.status_code == 422
        assert res.json()["data"]["stage"] == "config"
        assert not env.calls


def test_fast_playback_shortens_only_display_times_and_freezes_them_per_run(env, monkeypatch):
    with env.path.open("a") as file:
        file.write("[playback]\ntokens_per_second=35.5\npost_stream_wait_seconds=1.5\n")
    with TestClient(env.app) as client:
        monkeypatch.setenv("BENCHMARK_TEST_PLAYBACK", "1")
        prepared = prepare(client)
        assert prepared["playback"] == {
            "questionSeconds": 2,
            "blockSeconds": 1,
            "intervalSeconds": 1,
            "tokensPerSecond": 35.5,
            "postStreamWaitSeconds": 1.5,
        }
        monkeypatch.setenv("BENCHMARK_TEST_PLAYBACK", "0")
        client.post(f"{BASE}/{prepared['runId']}/finish").raise_for_status()
        trace = client.get(BASE + "/latest/trace").json()["data"]
        assert trace["config"]["playback"] == trace["playback"] == prepared["playback"]
        assert prepare(client)["playback"] == {
            **prepared["playback"],
            "questionSeconds": 10,
            "blockSeconds": 5,
            "intervalSeconds": 5,
        }


def test_shorter_custom_playback_is_preserved_in_test_mode(env, monkeypatch):
    monkeypatch.setenv("BENCHMARK_TEST_PLAYBACK", "1")
    with env.path.open("a") as file:
        file.write("[playback]\nquestion_seconds=1\nblock_seconds=0.5\ninterval_seconds=0.25\n")
    with TestClient(env.app) as client:
        playback = prepare(client)["playback"]
        assert playback["questionSeconds"] == 1
        assert playback["blockSeconds"] == 0.5
        assert playback["intervalSeconds"] == 0.25


def test_custom_and_invalid_streaming_playback_settings(env):
    base_toml = env.path.read_text()
    env.path.write_text(
        base_toml
        + "[playback]\nquestion_seconds=8\nblock_seconds=4\ninterval_seconds=3\n"
        + "tokens_per_second=35.5\npost_stream_wait_seconds=1.5\n"
    )
    with TestClient(env.app) as client:
        prepared = prepare(client)
        assert prepared["playback"] == {
            "questionSeconds": 8,
            "blockSeconds": 4,
            "intervalSeconds": 3,
            "tokensPerSecond": 35.5,
            "postStreamWaitSeconds": 1.5,
        }
        client.post(f"{BASE}/{prepared['runId']}/finish").raise_for_status()

        for invalid_field in ("tokens_per_second=0", "post_stream_wait_seconds=-1"):
            env.path.write_text(base_toml + f"[playback]\n{invalid_field}\n")
            res = client.post(PREPARE, json={"participantId": "sub-01"})
            assert res.status_code == 422
            assert res.json()["data"]["stage"] == "config"


@pytest.mark.parametrize(
    "error", [psycopg.errors.UndefinedTable, psycopg.errors.InsufficientPrivilege]
)
def test_uninitialized_dataset_allows_retry(env, monkeypatch, error):
    def fail(*args):
        raise error("secret")

    with TestClient(env.app) as client:
        with monkeypatch.context() as patch:
            patch.setattr("benchmark.adapters.logiqa2.adapter.load_items", fail)
            response = client.post(PREPARE, json={"participantId": "sub-01"})
            assert response.status_code == 503
            assert "题库" in response.text and "secret" not in response.text
            assert response.json()["data"]["stage"] == "dataset"
        assert client.post(PREPARE, json={"participantId": "sub-01"}).status_code == 200
