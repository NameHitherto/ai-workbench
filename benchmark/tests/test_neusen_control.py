"""Desktop adapter tests use anonymous fixtures and never touch a live device."""

import importlib.util
import json
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

SPEC = importlib.util.spec_from_file_location(
    "neusen_control", Path(__file__).resolve().parents[1] / "tools/neusen_control.py"
)
control = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(control)


def bdf(root, name, patient):
    folder = root / name
    folder.mkdir()
    header = bytearray(b" " * 512)
    header[:8] = b"\xffBIOSEMI"
    header[184:192] = b"512     "
    header[236:244] = b"1       "
    header[252:256] = b"1   "
    header[472:480] = b"100     "
    path = folder / "data.bdf"
    path.write_bytes(header + bytes(300))
    (folder / "recordInformation.json").write_text(
        json.dumps({"PatientID": patient, "ExamID": "exam", "ExamGUID": name})
    )
    return path


def test_bdf_identity_and_integrity(tmp_path):
    bdf(tmp_path, "old", "s1")
    bdf(tmp_path, "different-patient", "s2")
    rec = {
        "patient": "s1",
        "before": ["old"],
        "requestedAt": time.time() - 1,
        "stoppedAt": time.time(),
    }
    assert not control.identify(tmp_path, rec)["fileVerified"]
    path = bdf(tmp_path, "new", "s1")
    assert control.identify(tmp_path, rec)["filePath"] == str(path)
    bdf(tmp_path, "ambiguous", "s1")
    assert not control.identify(tmp_path, rec)["fileVerified"]
    path.write_bytes(path.read_bytes()[:-3])
    assert not control.verify_bdf(path)


def test_controls_are_bound_to_install_patient_and_window(tmp_path, monkeypatch):
    state = SimpleNamespace(busy=False, patient="s1", window=42)

    class Device:
        pid = 5

        def state(self):
            return state.busy, state.patient, state.window, None

    monkeypatch.setattr(control, "Desktop", lambda *_: Device())
    monkeypatch.setattr(
        control, "inspect_install", lambda _: {"directory": str(tmp_path), "writable": True}
    )
    agent = control.Controller(tmp_path, SimpleNamespace(unit="uV", selectors={}))
    agent.cache = tmp_path / "state"
    command = {
        "installDir": str(tmp_path),
        "participantId": "s1",
        "action": "start",
        "recordingId": "1" * 32,
    }
    assert agent.execute(dict(command, action="inspect"))["recordingReady"]
    with pytest.raises(ValueError, match="目录"):
        agent.execute(dict(command, installDir=str(tmp_path / "other")))
    with pytest.raises(ValueError, match="BENCHMARK_TEST"):
        agent.execute(dict(command, action="trial"))
    with pytest.raises(ValueError, match="被试"):
        agent.execute(dict(command, participantId="s2"))
    calls = []

    def switch(device, record, target):
        state.busy = target
        calls.append(target)
        if target:
            bdf(tmp_path, "trial", state.patient)

    monkeypatch.setattr(agent, "switch", switch)
    assert agent.execute(command)["status"] == "recording"
    with pytest.raises(ValueError, match="已处理"):
        agent.execute(command)
    state.window = 43
    with pytest.raises(ValueError, match="变化"):
        control.Controller.switch(agent, Device(), {"pid": 5, "window": 42, "patient": "s1"}, False)
    state.window = 42
    assert agent.execute(dict(command, action="stop"))["fileVerified"]
    assert agent.execute(dict(command, action="stop"))["fileVerified"]
    assert calls == [True, False]


def test_launch_spawns_only_bound_binary_and_is_idempotent(tmp_path, monkeypatch):
    bin_dir = tmp_path / "Bin"
    bin_dir.mkdir()
    exe = bin_dir / control.BIN
    exe.write_bytes(b"")
    monkeypatch.setattr(
        control, "inspect_install", lambda _: {"directory": str(tmp_path), "writable": True}
    )
    running = []
    monkeypatch.setattr(control, "find_running_pids", lambda root, binary: list(running))
    spawned = []

    class FakeProc:
        pid = 4321

    def fake_popen(args, cwd):
        spawned.append((args, cwd))
        running.append(FakeProc.pid)
        return FakeProc()

    monkeypatch.setattr(control.subprocess, "Popen", fake_popen)
    agent = control.Controller(tmp_path, SimpleNamespace(unit="uV", selectors={}))
    first = agent.execute({"installDir": str(tmp_path), "action": "launch"})
    assert first == {"launched": True, "alreadyRunning": False, "pid": 4321}
    assert spawned == [([str(exe)], str(bin_dir))]
    second = agent.execute({"installDir": str(tmp_path), "action": "launch"})
    assert second == {"launched": False, "alreadyRunning": True, "pid": 4321}
    assert len(spawned) == 1
    with pytest.raises(ValueError, match="目录"):
        agent.execute({"installDir": str(tmp_path / "other"), "action": "launch"})


def test_builtin_order_is_independent_of_saved_montage(tmp_path):
    from benchmark.eeg.service import EXPECTED

    conf = tmp_path / "Conf"
    conf.mkdir()
    (tmp_path / "Bin").mkdir()
    (tmp_path / "Bin" / control.BIN).touch()
    (conf / "DeviceSettings.xml").write_text(
        "<Root><Devices><DeviceBase><DeviceComponent>BrainAmplify</DeviceComponent>"
        "<ProtocolString>Raw</ProtocolString><EEGCapString>EEGCap64-V3.0</EEGCapString>"
        "<SampleRate>1000</SampleRate></DeviceBase></Devices></Root>"
    )
    control.save(conf / "SystemSetting.json", {"DataFilePath": "../Data", "DataServicePort": 8712})
    saved = {
        "Name": "SSVEP-8",
        "$id": "10",
        "MontageChannels": [
            {"Active": {"ChannelList": [{"Value": 1, "ChannelSetting": {"Name": name}}]}}
            for name in ["POz", "PO3", "PO4", "PO5", "PO6", "Oz", "O1", "O2"]
        ],
    }
    settings = {
        "Montages": [saved],
        "Protocols": [{"Name": "Raw", "DataSendingMontage": {"$ref": "10"}}],
    }
    control.save(conf / "setting.json", settings)
    report = control.inspect_install(tmp_path)
    assert report["montage"] == "SSVEP-8" and len(report["channels"]) == 8
    assert {c.upper() for c in report["capChannels"]} == EXPECTED
    assert report["capChannels"][:3] == ["Fpz", "Fp1", "Fp2"]
    del settings["Protocols"][0]["DataSendingMontage"]
    control.save(conf / "setting.json", settings)
    assert control.inspect_install(tmp_path)["channels"] == report["capChannels"]
