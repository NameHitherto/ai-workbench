import asyncio
import json
from pathlib import Path

import httpx
import pytest
from inspect_ai.log import read_eval_log
from pydantic import ValidationError

from benchmark.adapters.logiqa2.direct import run_direct
from benchmark.adapters.logiqa2.items import Example, Question
from benchmark.config import Experiment, Model, Runtime
from benchmark.evaluation.scorer import extract
from benchmark.evaluation.task import evaluate
from benchmark.models.ollama.client import Ollama
from benchmark.tracing.recorder import Recorder

URL = "http://127.0.0.1:11434"
CONFIG = Experiment(model=Model(name="test", think=False))
QUESTION = Question(
    id=7, language="zh", task="MRC", context="材料", question="选哪个？", options=["甲", "乙"]
)
FIRST = '{"message":{"role":"assistant","content":"","thinking":"思考"},"done":false}\n'.encode()
LAST = '{"message":{"role":"assistant","content":"答案：B"},"done":true,"eval_count":3}'.encode()


class Stream(httpx.AsyncByteStream):
    def __init__(self, tail):
        self.tail = tail

    async def __aiter__(self):
        yield FIRST[:-6]
        yield FIRST[-6:]
        if self.tail is None:
            await asyncio.sleep(5)
        else:
            yield self.tail


@pytest.fixture
def server(monkeypatch):
    class Server:
        def __init__(self):
            self.responses = {
                "/api/tags": {
                    "models": [
                        {"name": "test", "digest": "hash"},
                        {"name": "remote", "remote_host": "cloud"},
                        {"name": "other", "remote_model": "cloud"},
                        {"name": "model:cloud"},
                    ]
                },
                "/api/version": {"version": "test-version"},
                "/api/show": {"thinking": {"values": [False, True]}, "template": "original"},
            }
            self.tail = LAST
            self.requests = []

        def respond(self, request):
            if request.url.path == "/api/chat":
                self.requests.append(request.content)
                return httpx.Response(200, stream=Stream(self.tail))
            return httpx.Response(200, json=self.responses[request.url.path])

    server = Server()
    monkeypatch.setattr(
        Ollama,
        "_client",
        lambda self: httpx.AsyncClient(
            base_url=self.url, transport=httpx.MockTransport(server.respond)
        ),
    )
    return server


def test_inspect_calls_same_graph_once_and_records_inputs(server, tmp_path):
    events = []
    state, path = asyncio.run(
        run_direct(QUESTION, CONFIG, Ollama(URL), Recorder.new_run(tmp_path), emit=events.append)
    )
    assert state["error"] is None
    assert [e["type"] for e in events if e["type"] != "node"] == ["thinking", "content"]
    assert (path / "response.ndjson").read_bytes() == FIRST + LAST
    assert (path / "request.json").read_bytes() == server.requests[0]
    assert json.loads((path / "model.json").read_text())["show"]["template"] == "original"
    assert state["request"]["think"] is False
    assert state["usage"]["eval_count"] == 3
    assert state["content"] == "答案：B"
    assert state["thinking"] == "思考"
    assert "target" not in state and "gold_answer" not in state["sample"].model_dump()

    example = Example(
        question=QUESTION,
        target="B",
        dataset_id=1,
        split="test",
        source_id="src",
        content_hash="item",
        content_sha256="dataset",
    )
    log = evaluate(example, CONFIG, URL, tmp_path)
    assert log.status == "success", log.error
    sample = read_eval_log(log.location).samples[0]
    assert sample.scores["exact_choice"].value == 1
    assert sample.metadata["content_sha256"] == "dataset"
    assert sample.metadata["ollama"]["digest"] == "hash"
    assert len(server.requests) == 2
    assert server.requests[0] == server.requests[1]
    assert (Path(sample.metadata["trace"]) / "request.json").read_bytes() == server.requests[1]
    nodes = [e.data for e in sample.events if e.event == "info" and e.source == "langgraph"]
    assert [e["node"] for e in nodes] == ["context", "request", "model", "aggregate"]
    assert nodes[1]["data"]["request"] == json.loads(server.requests[0])
    assert sample.messages[-1].text == "答案：B"
    assert len(sample.messages) == 3


def test_ollama_sampling_options_keep_explicit_zero_and_omit_unset_fields():
    client = Ollama(URL)
    sampling = {"temperature": 0.6, "top_p": 0.95, "top_k": 20, "min_p": 0.0}
    model = Model(name="test", **sampling)
    options = json.loads(client.prepare(model, []).content)["options"]
    assert options == {**sampling, "seed": 42, "num_predict": 4096}
    legacy = json.loads(client.prepare(Model(name="test"), []).content)["options"]
    assert legacy == {"temperature": 0, "seed": 42, "num_predict": 4096}


@pytest.mark.parametrize("invalid", [{"top_p": 1.1}, {"top_k": -1}, {"min_p": -0.1}])
def test_invalid_sampling_options(invalid):
    with pytest.raises(ValidationError):
        Model(name="test", **invalid)


def test_dry_run_is_offline_and_no_history(server, tmp_path):
    server.responses.clear()
    config = Experiment(model=Model(name="test"))
    first, _ = asyncio.run(
        run_direct(QUESTION, config, Ollama(URL), Recorder.new_run(tmp_path), dry_run=True)
    )
    other = QUESTION.model_copy(update={"context": "another", "language": "en"})
    second, _ = asyncio.run(
        run_direct(other, config, Ollama(URL), Recorder.new_run(tmp_path), dry_run=True)
    )
    assert not server.requests
    assert "think" not in first["request"]
    assert "材料" in first["messages"][1]["content"]
    assert "材料" not in str(second["messages"])
    assert [m["role"] for m in second["messages"]] == ["system", "user"]
    with pytest.raises(ValidationError):
        Question(**QUESTION.model_dump(), gold_answer="A")


@pytest.mark.parametrize(
    "tail", [b"", b"bad-json\n", b'{"error":"invalid"}\n', b'{"done":true}\n', b'{"bad":', None]
)
def test_incomplete_response_is_never_scored_or_retried(server, tmp_path, tail):
    server.tail = tail
    config = Experiment(model=CONFIG.model, runtime=Runtime(timeout_seconds=0.2))
    state, path = asyncio.run(run_direct(QUESTION, config, Ollama(URL), Recorder.new_run(tmp_path)))
    assert state["error"]
    assert state["thinking"] == "思考"
    assert len(server.requests) == 1
    assert (path / "response.ndjson").read_bytes() == FIRST + (tail or b"")
    assert json.loads((path / "response.json").read_text("utf-8"))["error"] == state["error"]


def test_inspect_keeps_failure_trace(server, tmp_path):
    server.tail = b"broken"
    example = Example(
        question=QUESTION,
        target="B",
        dataset_id=1,
        split="test",
        source_id="src",
        content_hash="item",
        content_sha256="dataset",
    )
    log = evaluate(example, CONFIG, URL, tmp_path)
    assert log.status == "error"
    assert len(server.requests) == 1
    assert next(tmp_path.glob("raw/*/response.ndjson")).read_bytes() == FIRST + server.tail


def test_capabilities_and_local_models(server):
    client = Ollama(URL)
    assert [m["name"] for m in asyncio.run(client.models())] == ["test"]
    with pytest.raises(ValueError, match="think"):
        asyncio.run(client.describe(Model(name="test", think="high")))
    with pytest.raises(ValueError, match="未安装"):
        asyncio.run(client.describe(Model(name="remote")))
    server.responses["/api/show"] = {"thinking": {"values": ["low", "high"]}}
    assert asyncio.run(client.describe(Model(name="test", think="low")))["digest"] == "hash"
    for url in ("https://ollama.com", URL + "/v1", "http://127.0.0.1@example.com"):
        with pytest.raises(ValueError):
            Ollama(url)


@pytest.mark.parametrize(
    ("response", "expected"),
    [
        ("答案：B", "B"),
        ("answer: a", "A"),
        ("Answer: A\n答案：B", None),
        ("A or B", None),
        ("Answer: C", None),
        ("", None),
        ("A\nA", "A"),
        ("not a choice", None),
        (r"\boxed{B}", "B"),
        ("Answer: A/B", None),
    ],
)
def test_choices(response, expected):
    assert extract(response, QUESTION.options, "MRC") == expected


def test_nli_labels():
    options = ["entailed", "not entailed"]
    assert extract("Answer: B", options, "NLI") == "not entailed"
    assert extract("entailed", options, "NLI") == "entailed"
    assert extract("A\nnot entailed", options, "NLI") is None


def test_container_ollama_gateway_is_opt_in(monkeypatch):
    gateway = "http://host.docker.internal:11434"
    monkeypatch.delenv("BENCHMARK_DOCKER", raising=False)
    with pytest.raises(ValueError):
        Ollama(gateway)
    monkeypatch.setenv("BENCHMARK_DOCKER", "1")
    assert Ollama(gateway).url == gateway
    with pytest.raises(ValueError):
        Ollama("http://host.docker.internal.example.com:11434")
