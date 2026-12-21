from datetime import UTC, datetime
from uuid import UUID

from benchmark.experiments.storage import ExperimentStore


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
