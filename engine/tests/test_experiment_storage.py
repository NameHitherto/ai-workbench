import base64
import json
from datetime import UTC, datetime
from uuid import UUID

from benchmark.experiments.rounds import RoundRecorder, append_record, records, round_traces
from benchmark.experiments.state import TaskRecord
from benchmark.experiments.storage import ExperimentStore


def test_round_offsets_survive_partial_utf8_and_uncommitted_final_lines(tmp_path):
    folder = tmp_path / "7"
    folder.mkdir()
    first = "第一轮\n".encode()
    second = b"partial\xe4\xb8"
    for number, data in enumerate([first, second], 1):
        recorder = RoundRecorder(folder, number)
        recorder.request(json.dumps({"n": number}).encode())
        recorder.model({"digest": f"d{number}"})
        with recorder.open_raw() as raw:
            raw.write(data)
        append_record(folder / "blocks.jsonl", {"round": number, "blockIndex": 1})
        if number == 1:
            recorder.response({"content": "A"})
            recorder.finish({"elapsedMs": 20}, None)

    for name in ("blocks", "responses", "requests"):
        with (folder / f"{name}.jsonl").open("ab") as file:
            file.write(b'{"round":')
    assert (folder / "response.raw").read_bytes() == first + second
    requests = list(records(folder / "requests.jsonl"))
    assert [row["rawStart"] for row in requests] == [0, len(first)]
    assert next(records(folder / "responses.jsonl"))["rawEnd"] == len(first)
    task = TaskRecord(item_id=7, status="FAILED", error="服务中断")
    a, b = round_traces(folder, task)
    assert a["request"] == {"n": 1} and a["response"]["content"] == "A"
    assert a["rawResponse"]["data"].encode() == first
    assert a["timing"] == {"elapsedMs": 20} and a["error"] is None
    assert b["request"] == {"n": 2} and b["error"] == task.error
    assert b["rawResponse"]["encoding"] == "base64"
    assert base64.b64decode(b["rawResponse"]["data"]) == second
    assert [a["blocks"], b["blocks"]] == [
        [{"round": 1, "blockIndex": 1}],
        [{"round": 2, "blockIndex": 1}],
    ]


def test_cross_participant_collision_and_recovery(tmp_path, monkeypatch):
    created = datetime(2026, 12, 21, 12, 34, 56, tzinfo=UTC)
    monkeypatch.setattr("benchmark.experiments.storage.now", lambda: created)
    ids = iter(UUID(hex=char * 32) for char in "aabc")
    monkeypatch.setattr("benchmark.experiments.storage.uuid4", lambda: next(ids))
    store = ExperimentStore(tmp_path, "logiqa2")
    runs = []
    for participant in ("sub-01", "sub-02", "sub-01"):
        run = store.create(participant, {"playback": {}}, {}, {}, [])
        store.finish(run)
        runs.append(run)
    stamp = created.astimezone().strftime("%Y%m%d-%H%M%S")
    assert [run.run_id for run in runs] == [f"{stamp}-{c * 8}" for c in "abc"]
    (store.root / "latest.json").unlink()
    restored = ExperimentStore(tmp_path, "logiqa2")
    restored.recover()
    assert restored.latest_trace()["runId"] == runs[-1].run_id
    for run in runs:
        assert restored.finished(run.run_id) == run
        assert (store.root / run.participant_id / run.run_id / "manifest.json").is_file()
