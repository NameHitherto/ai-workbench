import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient

from benchmark.adapters.logiqa2.items import LogiQA2Snapshot
from benchmark.api.app import create_app
from benchmark.experiments.rounds import append_record
from benchmark.models.ollama.client import Ollama
from benchmark.tracing.recorder import write_json

BASE = "/engine/api/v1/benchmarks/logiqa2/experiments"
RATINGS = [
    {"itemId": 1, "participantCorrect": True},
    {"itemId": 2, "participantCorrect": False},
]


@pytest.fixture
def review(tmp_path, monkeypatch):
    rows = [
        {
            "id": i,
            "dataset_id": i,
            "content_hash": f"item-{i}",
            "content_sha256": f"dataset-{i}",
            "gold_answer": target,
        }
        for i, target in [(2, "not entailed"), (1, "B")]
    ]
    db = MagicMock()
    db.__enter__.return_value = db
    db.execute.return_value.fetchall.return_value = rows
    monkeypatch.setattr(psycopg, "connect", lambda *a, **kw: db)
    calls = []
    outputs = ['{"answer":"A"}', '{"answer":"B"}']

    def respond(request):
        if request.url.path == "/api/chat":
            calls.append(json.loads(request.content))
            text = outputs.pop(0)
            if text == "timeout":
                raise httpx.ReadTimeout("secret")
            return httpx.Response(
                200, json={"message": {"role": "assistant", "content": text}, "done": True}
            )
        return httpx.Response(
            200,
            json={
                "/api/tags": {"models": [{"name": "extractor", "digest": "version"}]},
                "/api/show": {"thinking": {"values": [False, True]}},
                "/api/version": {"version": "test"},
            }[request.url.path],
        )

    client = Ollama("http://localhost:11434", transport=httpx.MockTransport(respond))
    app = create_app(None, client, "test", tmp_path)
    store = app.state.services["logiqa2"].store
    items = [
        LogiQA2Snapshot(
            item_id=i,
            task=task,
            language="en",
            context="original material",
            question="Which one?",
            options=options,
            dataset_id=i,
            split="test",
            source_id=str(i),
            item_hash=f"item-{i}",
            dataset_hash=f"dataset-{i}",
        )
        for i, task, options in [
            (1, "MRC", ["one", "two"]),
            (2, "NLI", ["entailed", "not entailed"]),
        ]
    ]
    config = {
        "experiment": {"itemIds": [1, 2]},
        "model": {"name": "original"},
        "runtime": {"timeoutSeconds": 60},
        "review": {"model": "extractor"},
    }
    run = store.create("sub-01", config, {}, {}, items)
    paths = {}
    for i, text in [(1, "I pick the first option."), (2, "It is not entailed.")]:
        task = store.load_task(run, i)
        task.complete(None)
        store.save_task(run, task)
        paths[i] = store.item_dir(run, i) / "responses.jsonl"
        append_record(paths[i].with_name("requests.jsonl"), {"round": 1})
        append_record(paths[i], {"round": 1, "content": text, "thinking": "secret"})
    store.finish(run)
    with TestClient(app) as api:
        yield SimpleNamespace(
            api=api,
            url=f"{BASE}/{run.run_id}/review",
            db=db,
            rows=rows,
            calls=calls,
            outputs=outputs,
            paths=paths,
            store=store,
            run=run,
        )


def test_batch_read_and_nli_labels(review):
    data = review.api.post(review.url, json={"items": RATINGS}).raise_for_status().json()["data"]
    assert review.db.read_only is True
    review.db.execute.assert_called_once()
    sql, params = review.db.execute.call_args.args
    assert params == ([1, 2],) and "gold_answer" in sql and "raw_payload" not in sql
    assert "d.benchmark_code = 'LOGIQA2'" in sql and "d.status = 'READY'" in sql
    assert len(review.calls) == 2
    for request in review.calls:
        assert request["model"] == "extractor" and request["think"] is False
        assert "secret" not in str(request) and "original material" not in str(request)
    first, second = data["disagreements"]
    assert first["modelAnswer"] == "A" and first["goldAnswer"] == "B"
    assert second["modelAnswer"] == second["goldAnswer"] == "not entailed"
    assert second["modelCorrect"] and not second["participantCorrect"]
    assert second["context"] == "original material"


@pytest.mark.parametrize(
    "items",
    [
        [],
        RATINGS[:1],
        RATINGS + RATINGS[:1],
        RATINGS + [{"itemId": 3, "participantCorrect": True}],
        [RATINGS[0], {"itemId": 2, "participantCorrect": "false"}],
        [RATINGS[0], {"itemId": 2, "participantCorrect": 0}],
        [RATINGS[0], {"itemId": "2", "participantCorrect": True}],
    ],
)
def test_review_rejects_invalid_ratings_before_database_or_model_access(review, items):
    response = review.api.post(review.url, json={"items": items})
    assert response.status_code == 422
    assert not review.calls and not review.db.execute.called


@pytest.mark.parametrize(
    "change", ["dataset_id", "content_hash", "content_sha256", "gold_answer", "missing"]
)
def test_invalid_or_changed_dataset_never_grades(review, change):
    if change == "missing":
        review.rows.pop()
    else:
        review.rows[0][change] = "changed"
    assert review.api.post(review.url, json={"items": RATINGS}).status_code == 409
    assert not review.calls


def test_review_database_error_does_not_leak_details(review):
    review.db.execute.side_effect = psycopg.OperationalError("secret")
    response = review.api.post(review.url, json={"items": RATINGS})
    assert response.status_code == 503 and "secret" not in response.text
    assert not review.calls


@pytest.mark.parametrize(
    "output",
    ['{"answer":"UNKNOWN"}', '{"answer":"Z"}', '{"answer":"B","answer":"A"}', "invalid", "timeout"],
)
def test_uncertain_or_failed_extraction_never_counts_as_wrong_and_continues(review, output):
    review.outputs[0] = output
    response = review.api.post(review.url, json={"items": RATINGS}).raise_for_status()
    data = response.json()["data"]
    reason = "UNKNOWN" if "UNKNOWN" in output else "EXTRACTION_FAILED"
    assert data["unresolved"] == [{"itemId": 1, "reason": reason}]
    assert data["reviewedCount"] == 1
    assert [d["itemId"] for d in data["disagreements"]] == [2]
    assert len(review.calls) == 2 and "secret" not in response.text


def test_missing_or_empty_content_never_uses_thinking(review):
    review.paths[1].unlink()
    append_record(review.paths[2].with_name("requests.jsonl"), {"round": 2})
    append_record(review.paths[2], {"round": 2, "content": "  ", "thinking": "B"})
    data = review.api.post(review.url, json={"items": RATINGS}).json()["data"]
    assert data["unresolved"] == [
        {"itemId": 1, "reason": "INVALID_RECORD"},
        {"itemId": 2, "reason": "EMPTY_CONTENT"},
    ]
    assert data["reviewedCount"] == 0 and data["disagreements"] == []
    assert not review.calls


def test_legacy_run_uses_its_model_even_when_another_run_is_latest(review):
    path = review.store.run_dir(review.run) / "config.json"
    config = json.loads(path.read_bytes())
    config.pop("review")
    config["model"]["name"] = "extractor"
    write_json(path, config)
    later = review.store.create("other", {}, {}, {}, [])
    review.store.finish(later)
    data = review.api.post(review.url, json={"items": RATINGS}).raise_for_status().json()["data"]
    assert data["runId"] == review.run.run_id and data["reviewedCount"] == 2
    assert json.loads((review.store.root / "latest.json").read_bytes())["runId"] == later.run_id


def test_corrupt_snapshot_is_a_storage_error(review):
    path = review.store.run_dir(review.run) / "items.json"
    path.write_bytes(b"broken")
    response = review.api.post(review.url, json={"items": RATINGS})
    assert response.status_code == 500 and not review.db.execute.called and not review.calls


@pytest.mark.parametrize("status", ["FAILED", "SKIPPED"])
def test_only_successful_answers_require_ratings(review, status):
    task = review.store.load_task(review.run, 2)
    task.status = status
    review.store.save_task(review.run, task)
    review.store.finish(review.run)
    assert review.api.post(review.url, json={"items": RATINGS}).status_code == 422
    data = review.api.post(review.url, json={"items": RATINGS[:1]}).json()["data"]
    assert data["reviewedCount"] == 1 and len(review.calls) == 1
    expected = [{"itemId": 2, "reason": "TASK_FAILED"}] if status == "FAILED" else []
    assert data["unresolved"] == expected


def test_review_does_not_fall_back_to_a_previous_round(review):
    for path in review.paths.values():
        append_record(path.with_name("requests.jsonl"), {"round": 2})
    with review.paths[1].open("ab") as file:
        file.write(b'{"round":2,"content":"B"')
    data = review.api.post(review.url, json={"items": RATINGS}).json()["data"]
    assert data["unresolved"] == [
        {"itemId": 1, "reason": "INVALID_RECORD"},
        {"itemId": 2, "reason": "INVALID_RECORD"},
    ]
    assert not review.calls
