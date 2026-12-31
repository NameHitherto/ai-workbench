import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from benchmark.api.app import create_app
from benchmark.eeg.control import Control
from benchmark.eeg.jobs import Job
from benchmark.eeg.layout import AUX, COMMON
from benchmark.experiments.state import ExperimentError

BASE = "/engine/api/v1/eeg"
CHECK = {"installDir": r"C:\Neusen"}
SUBJECT = {"participantId": "s-01"}
PROFILE = {
    "channels": [*COMMON, *AUX, "PO5", "PO6"],
    "port": 8712,
    "rate": 1000,
    "device": "fake",
    "raw": True,
    "unit": "uV",
    "reference": "device",
    "cap": "EEGCap64-V3.0",
}


@pytest.fixture
def api(tmp_path):
    app = create_app(None, None, None, tmp_path / "experiments")
    service = app.state.eeg
    service.archive = tmp_path / "bundle"
    service.archive.touch()
    service.control = Control(tmp_path)
    service.probe = AsyncMock(return_value=True)
    with TestClient(app) as client:
        yield client, service


def mock_controller(service, **profile):
    class Fake:
        online = True

        def __init__(self):
            self.calls = []

        async def call(self, action, **data):
            self.calls.append(action)
            if action == "inspect":
                return dict(PROFILE, recordingReady=True, **profile)
            if action == "launch":
                return {"launched": True, "alreadyRunning": False, "pid": 1234}
            if action == "start":
                assert data["participantId"] == "s-01"
                return {"status": "recording"}
            return {"status": "stopped", "fileVerified": True, "filePath": r"C:\test\data.bdf"}

    service.control = Fake()
    return service.control


def test_offline_check_and_auth(api):
    client, service = api
    assert client.post(BASE + "/internal/poll").status_code == 403
    assert client.post(BASE + "/check", json={}).status_code == 422
    assert client.post(BASE + "/launch", json=CHECK).status_code == 503
    assert client.post(BASE + "/launch", json={"installDir": "../bad"}).status_code == 422
    assert not client.post(BASE + "/check", json=CHECK).json()["data"]["recordingReady"]
    assert client.post(BASE + "/recordings", json=SUBJECT).status_code == 503
    assert client.post(BASE + "/calibrations", json=SUBJECT).status_code == 409
    assert (
        client.get(BASE + "/status", headers={"Origin": "https://example.org"}).status_code == 403
    )
    assert not service.root.exists()


def test_launch_endpoint_and_conflict_guard(api):
    client, service = api
    control = mock_controller(service)
    res = client.post(BASE + "/launch", json=CHECK)
    assert res.status_code == 200
    assert res.json()["data"] == {
        "launched": True,
        "alreadyRunning": False,
        "pid": 1234,
        "installDir": r"C:\Neusen",
    }
    assert control.calls == ["launch"]
    client.post(BASE + "/check", json=CHECK)
    client.post(BASE + "/recordings", json=SUBJECT)
    assert client.post(BASE + "/launch", json={"installDir": r"D:\Other"}).status_code == 409


def test_check_trial_and_wrong_montage(api):
    client, service = api
    control = mock_controller(service, channels=["O1", "O2"])
    assert not client.post(BASE + "/check", json=CHECK).json()["data"]["signalReady"]
    assert client.post(BASE + "/check", json=dict(CHECK, mode="trial")).status_code == 409
    assert control.calls == ["inspect", "inspect"]
    control = mock_controller(service, testExam=True)
    report = client.post(BASE + "/check", json=dict(CHECK, mode="trial")).json()["data"]
    assert report["trial"]["fileVerified"] and report["signalReady"]
    assert control.calls == ["inspect", "trial"]


@pytest.mark.parametrize("models", [[], ["other"], ["classic", "classic"]])
def test_models(api, models):
    client, _ = api
    res = client.post(BASE + "/analyses", json=dict(SUBJECT, models=models, calibrationId="1" * 32))
    assert res.status_code == 422
    assert res.json()["data"]["fields"][0].startswith("models")


@pytest.mark.parametrize("stop_record_first", [True, False])
def test_independent_stops_and_replay(api, monkeypatch, stop_record_first):
    client, service = api
    control = mock_controller(service)

    async def run(self, config):
        if "models" not in config:
            self.append({"type": "ready"})
            return
        for n in range(3):
            self.append({"type": "prediction", "index": n})
        while not self.stopping:
            await asyncio.sleep(0.01)
        self.append({"type": "stopped"})

    monkeypatch.setattr(Job, "run", run)
    client.post(BASE + "/check", json=CHECK)
    cal = client.post(BASE + "/calibrations", json=SUBJECT).json()["data"]
    body = dict(SUBJECT, calibrationId=cal["calibrationId"], models=["labram", "classic"])
    assert client.post(BASE + "/analyses", json=dict(body, participantId="s-02")).status_code == 409

    def start():
        return client.post(BASE + "/recordings", json=dict(SUBJECT, requestId="abc")).json()["data"]

    if not stop_record_first:
        record = start()
    aid = client.post(BASE + "/analyses", json=body).json()["data"]["analysisId"]
    assert client.post(BASE + "/analyses", json=body).status_code == 409
    if stop_record_first:
        record = start()
    assert record == start()
    assert control.calls.count("start") == 1
    assert client.post(BASE + "/check", json=dict(CHECK, mode="trial")).status_code == 409
    stop = BASE + "/recordings/" + record["recordingId"] + "/stop"
    stream = BASE + "/analyses/" + aid
    if stop_record_first:
        assert client.post(stop).json()["data"]["fileVerified"]
        assert service.analysis.active
    assert client.post(stream + "/stop").status_code == 200
    if not stop_record_first:
        assert service.record["status"] == "recording"
    assert client.post(stop).status_code == 200
    assert control.calls.count("stop") == 1
    response = client.get(stream + "/events?after=1", headers={"Last-Event-ID": "2"})
    assert [
        json.loads(l[6:])["seq"] for l in response.text.splitlines() if l.startswith("data: ")
    ] == [3, 4]


def test_commands_are_not_dispatched_twice(tmp_path):
    ctrl = Control(tmp_path)
    ctrl.token_path.write_text("x" * 40)
    ctrl.authenticate("Bearer " + "x" * 40)

    async def run():
        task = asyncio.create_task(ctrl.call("start"))
        cmd = await ctrl.poll()
        ctrl.complete(cmd["requestId"], {"ok": True})
        with pytest.raises(ExperimentError):
            ctrl.complete(cmd["requestId"], {})
        assert (await task)["ok"]
        assert not ctrl.pending

    asyncio.run(run())


def test_recording_retries_across_restart(api):
    from benchmark.eeg.service import EEGService

    client, svc = api
    control = mock_controller(svc)
    client.post(BASE + "/check", json=CHECK)
    one = dict(SUBJECT, requestId="request1")
    first = client.post(BASE + "/recordings", json=one).json()["data"]
    recovered = EEGService(svc.root, svc.root)
    assert recovered.status()["recording"]["status"] == "unknown"
    stop = BASE + "/recordings/" + first["recordingId"] + "/stop"
    assert client.post(stop).status_code == 200
    second = client.post(BASE + "/recordings", json=dict(SUBJECT, requestId="request2"))
    assert second.status_code == 200
    assert (
        client.post(BASE + "/recordings", json=one).json()["data"]["recordingId"]
        == first["recordingId"]
    )
    assert control.calls.count("start") == 2
    assert (
        client.post(BASE + "/recordings", json=dict(one, participantId="wrong")).status_code == 409
    )


def test_recording_timeout_and_reconcile(api):
    client, svc = api
    control = mock_controller(svc)
    client.post(BASE + "/check", json=CHECK)
    control.call = AsyncMock(
        side_effect=[{"recordingReady": True}, ExperimentError(504, "timeout")]
    )
    response = client.post(BASE + "/recordings", json=SUBJECT)
    assert response.status_code == 504
    assert response.json()["data"]["recording"]["status"] == "unknown"
    assert client.post(BASE + "/recordings", json=SUBJECT).status_code == 409
    mock_controller(svc, recording=False)
    assert client.post(BASE + "/check", json=CHECK).status_code == 200
    assert not svc.recording_active


def test_preflight_failure_cannot_start_trial_or_analysis(api):
    client, svc = api
    assert client.post(BASE + "/check", json=dict(CHECK, mode="trial")).status_code == 503
    control = mock_controller(svc, participantMatches=False)
    client.post(BASE + "/check", json=CHECK)
    assert client.post(BASE + "/recordings", json=SUBJECT).status_code == 409
    assert client.post(BASE + "/calibrations", json=SUBJECT).status_code == 409
    assert set(control.calls) == {"inspect"}
    assert client.post(BASE + "/check", json={"installDir": "../invalid"}).status_code == 422


def test_trial_requires_verified_file(api):
    client, svc = api
    ctrl = mock_controller(svc)
    ctrl.call = AsyncMock(
        side_effect=[
            dict(PROFILE, testExam=True, recordingReady=True),
            {"status": "stopped", "fileVerified": False},
        ]
    )
    response = client.post(BASE + "/check", json=dict(CHECK, mode="trial"))
    assert response.status_code == 409
    assert response.json()["data"]["check"]["trial"]["fileVerified"] is False


def test_broken_record_does_not_disable_other_routes(tmp_path):
    folder = tmp_path / "eeg"
    folder.mkdir()
    (folder / "recording.json").write_text("{")
    app = create_app(None, None, None, tmp_path / "experiments")
    with TestClient(app) as client:
        assert client.get("/openapi.json").status_code == 200
        assert client.get(BASE + "/status").json()["data"]["recoveryError"]
        assert client.post(BASE + "/recordings", json=SUBJECT).status_code == 409


def test_changing_stream_invalidates_calibration(api):
    client, svc = api
    mock_controller(svc)
    client.post(BASE + "/check", json=CHECK)
    job = svc.calibration = Job(svc.root, "calibration", "s-01", svc.profile)
    job.append({"type": "ready"})
    mock_controller(svc, rate=500)
    response = client.post(
        BASE + "/analyses", json=dict(SUBJECT, calibrationId=job.id, models=["classic"])
    )
    assert response.status_code == 409
    assert job.state["status"] == "invalid"


def test_disconnecting_subscriber_does_not_cancel_job(tmp_path):
    from benchmark.eeg.jobs import tail

    async def run():
        job = Job(tmp_path, "analysis", "s-01", {})
        job.task = asyncio.create_task(asyncio.sleep(30))
        stream = tail(job.file, job, 0)
        job.append({"type": "prediction"})
        assert (await anext(stream)).startswith("id: 1")
        await stream.aclose()
        assert job.active
        job.append({"type": "gap"})
        job.append({"type": "prediction"})
        resumed = tail(job.file, job, 1)
        assert (await anext(resumed)).startswith("id: 2")
        assert (await anext(resumed)).startswith("id: 3")
        await resumed.aclose()
        job.task.cancel()
        await asyncio.gather(job.task, return_exceptions=True)

    asyncio.run(run())


def partial_montage(svc, **changes):
    options = {
        "channels": ["POz", "PO3", "PO4", "PO5", "PO6", "Oz", "O1", "O2"],
        "montage": "SSVEP-8",
        "session": "123-456",
        "capChannels": PROFILE["channels"],
    }
    mock_controller(svc, **(options | changes))


def test_live_cap_confirmation_reprobes_and_preserves_channel_order(api):
    client, svc = api
    order = list(reversed(PROFILE["channels"]))
    partial_montage(svc, capChannels=order)
    check = BASE + "/check"
    confirm = dict(CHECK, confirmCapFor="123-456")
    assert client.post(check, json=confirm).status_code == 409
    first = client.post(check, json=CHECK).json()["data"]
    assert first["streamValid"] and first["canConfirmCap"] and not first["signalReady"]
    assert svc.profile is None
    assert client.post(BASE + "/calibrations", json=SUBJECT).status_code == 409
    confirmed = client.post(check, json=confirm).json()["data"]
    assert confirmed["savedMontage"] == "SSVEP-8"
    assert confirmed["signalReady"] and confirmed["capConfirmed"]
    assert not confirmed["missingChannels"] and svc.profile["channels"] == order
    assert svc.probe.await_count == 2
    assert client.post(check, json=CHECK).json()["data"]["signalReady"]
    asyncio.run(svc.ready("s-01"))
    partial_montage(svc, session="another")
    assert client.post(BASE + "/calibrations", json=SUBJECT).status_code == 409
    assert not client.post(check, json=CHECK).json()["data"]["signalReady"]


def test_change_or_signal_loss_during_confirmation(api):
    client, svc = api
    partial_montage(svc)
    client.post(BASE + "/check", json=CHECK)
    confirm = dict(CHECK, confirmCapFor="123-456")
    partial_montage(svc, session="another")
    assert client.post(BASE + "/check", json=confirm).status_code == 409
    partial_montage(svc)
    client.post(BASE + "/check", json=CHECK)
    svc.probe.return_value = False
    result = client.post(BASE + "/check", json=confirm).json()["data"]
    assert not result["streamValid"] and not result["signalReady"]
    assert not result["capConfirmed"] and svc.profile is None


@pytest.mark.parametrize(
    "changes",
    [
        {"raw": False},
        {"reference": "average"},
        {"cap": "other"},
        {"session": None},
        {"capChannels": ["O1"] * 64},
        {"channels": ["O1"] * 64},
    ],
)
def test_valid_frames_alone_do_not_authorize_analysis(api, changes):
    client, svc = api
    partial_montage(svc, **changes)
    report = client.post(BASE + "/check", json=CHECK).json()["data"]
    assert report["streamValid"] and not report["signalReady"] and not report["canConfirmCap"]
    assert svc.profile is None


def test_invalid_port_skips_probe(api):
    client, svc = api
    partial_montage(svc, port=0)
    report = client.post(BASE + "/check", json=CHECK).json()["data"]
    assert report["streamValid"] is None and not report["signalReady"]
    svc.probe.assert_not_awaited()
