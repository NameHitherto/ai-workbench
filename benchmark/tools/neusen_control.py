# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["pywinauto==0.6.9", "psutil>=6,<8"]
# ///
"""Windows desktop adapter for Neusen W. No samples or model code pass through here."""

import argparse
import json
import os
import re
import secrets
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

BASE = "http://127.0.0.1:5174/engine/api/v1/eeg/internal/"
FALLBACK_BASES = (BASE, "http://127.0.0.1:8001/engine/api/v1/eeg/internal/")
BIN = "Neuracle.EEGRecorder.Viewer.WPF.exe"
ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "configs/eeg/local"
TEST = "BENCHMARK_TEST"
# Built-in Data Sending order, independent of the last saved montage.
CAP64 = [
    "Fpz",
    "Fp1",
    "Fp2",
    "AF3",
    "AF4",
    "AF7",
    "AF8",
    "Fz",
    "F1",
    "F2",
    "F3",
    "F4",
    "F5",
    "F6",
    "F7",
    "F8",
    "FCz",
    "FC1",
    "FC2",
    "FC3",
    "FC4",
    "FC5",
    "FC6",
    "FT7",
    "FT8",
    "Cz",
    "C1",
    "C2",
    "C3",
    "C4",
    "C5",
    "C6",
    "T7",
    "T8",
    "CP1",
    "CP2",
    "CP3",
    "CP4",
    "CP5",
    "CP6",
    "TP7",
    "TP8",
    "Pz",
    "P3",
    "P4",
    "P5",
    "P6",
    "P7",
    "P8",
    "POz",
    "PO3",
    "PO4",
    "PO5",
    "PO6",
    "PO7",
    "PO8",
    "Oz",
    "O1",
    "O2",
    "ECG",
    "HEOR",
    "HEOL",
    "VEOU",
    "VEOL",
]


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def inspect_install(root):
    conf = root / "Conf"
    system = read(conf / "SystemSetting.json")
    settings = read(conf / "setting.json")
    devices = ET.parse(conf / "DeviceSettings.xml").findall("./Devices/DeviceBase")
    amplifiers = [d for d in devices if d.findtext("DeviceComponent") == "BrainAmplify"]
    if not (root / "Bin" / BIN).is_file():
        raise ValueError("安装目录中未找到 Neusen W 可执行文件")
    if len(amplifiers) != 1:
        raise ValueError(f"发现 {len(amplifiers)} 条放大器配置，请在 Neusen W 中确认唯一设备")
    device = amplifiers[0]
    refs = {}

    def index(obj):
        if isinstance(obj, dict):
            if "$id" in obj:
                refs[obj["$id"]] = obj
            for v in obj.values():
                index(v)
        if isinstance(obj, list):
            for v in obj:
                index(v)

    index(settings)

    def resolve(o):
        return refs[o["$ref"]] if "$ref" in o else o

    protocol = next(
        (p for p in settings["Protocols"] if p["Name"] == device.findtext("ProtocolString")), None
    )
    if not protocol:
        raise ValueError("找不到当前采集协议")
    # Selecting the built-in cap in DataService removes DataSendingMontage.
    montage = resolve(protocol.get("DataSendingMontage", {}))
    if not montage and device.findtext("EEGCapString") == "EEGCap64-V3.0":
        montage = {"Name": "EEGCap64-V3.0", "MontageChannels": []}
    if not montage:
        raise ValueError("未识别的转发导联配置")
    raw = True
    channels = []
    if not montage["MontageChannels"] and montage["Name"] == "EEGCap64-V3.0":
        channels = CAP64.copy()
    for mc in montage["MontageChannels"]:
        row = resolve(mc)
        items = resolve(row["Active"])["ChannelList"]
        raw &= (
            len(items) == 1
            and items[0].get("Value") == 1
            and not resolve(row.get("Reference", {})).get("ChannelList")
        )
        channels.append(resolve(items[0]["ChannelSetting"])["Name"])
    directory = (root / "Bin" / system["DataFilePath"]).resolve()
    return {
        "directory": str(directory),
        "writable": directory.is_dir() and os.access(directory, os.W_OK),
        "device": device.findtext("DeviceSerialNumber"),
        "cap": device.findtext("EEGCapString"),
        "rate": int(device.findtext("SampleRate")),
        "port": int(system["DataServicePort"]),
        "channels": channels,
        "capChannels": CAP64 if device.findtext("EEGCapString") == "EEGCap64-V3.0" else [],
        "raw": raw,
        "reference": "device",
        "montage": montage["Name"],
    }


def verify_bdf(path):
    # Neusen writes 24-bit BDF. Reject partial records and header-only files.
    with path.open("rb") as stream:
        header = stream.read(256)
        if not header.startswith(b"\xffBIOSEMI"):
            return False
        n = int(header[252:256])
        size = int(header[184:192])
        count = int(header[236:244])
        if n <= 0 or n > 1024 or size != 256 * (n + 1) or count <= 0:
            return False
        stream.seek(256 + 216 * n)
        samples = [int(stream.read(8)) for _ in range(n)]
        return min(samples) > 0 and path.stat().st_size == size + count * sum(samples) * 3


def identify(directory, record):
    found = []
    for path in directory.rglob("data.bdf"):
        if not path.resolve().is_relative_to(directory) or path.parent.name in record["before"]:
            continue
        if record.get("candidate") and str(path) != record["candidate"]:
            continue
        metadata = path.with_name("recordInformation.json")
        if not metadata.is_file() or not metadata.resolve().is_relative_to(directory):
            continue
        data = read(metadata)
        if (
            str(data.get("PatientID")) == record["patient"]
            and data.get("ExamID")
            and str(data.get("ExamGUID")).casefold() == path.parent.name.casefold()
            and path.stat().st_mtime >= record["requestedAt"] - 1
            and path.stat().st_mtime <= record["stoppedAt"] + 5
        ):
            found.append(path)
    if len(found) == 1 and verify_bdf(found[0]):
        return {"fileVerified": True, "filePath": str(found[0]), "directory": str(found[0].parent)}
    return {"fileVerified": False}


def find_running_pids(root, binary):
    import psutil

    if Path(binary).name != binary:
        raise ValueError("仅允许指定安装目录内的文件名")
    target = (root / "Bin" / binary).resolve()
    running = []
    for p in psutil.process_iter(["name", "exe"]):
        if (
            p.info["name"]
            and p.info["name"].casefold() == binary.casefold()
            and p.info["exe"]
            and Path(p.info["exe"]).resolve() == target
        ):
            running.append(p.pid)
    return running


class Desktop:
    def __init__(self, root, settings):
        from pywinauto import Desktop as Windows

        binary = settings.get("binary", BIN)
        running = find_running_pids(root, binary)
        if len(running) != 1:
            raise ValueError("当前目录没有唯一运行的 Neusen W 实例")
        self.pid = running[0]
        self.desktop = Windows(backend="uia")
        self.settings = settings

    def recorder(self):
        windows = self.desktop.windows(process=self.pid, visible_only=True)
        recorder = [w for w in windows if w.window_text().startswith("Recorder(")]
        if (
            len(recorder) != 1
            or not recorder[0].is_enabled()
            or any(w.window_text() for w in windows if w not in recorder)
        ):
            raise ValueError("请打开单个设备的 Recorder 预览窗口并关闭弹窗")
        return recorder[0]

    def elements(self):
        return self.recorder().descendants()

    def state(self):
        from pywinauto.uia_defines import IUIA

        w = self.recorder()

        def find(key):
            condition = IUIA().iuia.CreatePropertyCondition(30011, self.settings.get(key, key))
            item = w.element_info.element.FindFirst(4, condition)
            if not item:
                raise ValueError(f"缺少控件 {key}")
            return item

        start, stop = find("RecordStart"), find("RecordStop")
        if start.CurrentIsEnabled == stop.CurrentIsEnabled:
            raise ValueError("无法核实录制控件状态")
        patient = find("PatientInformation").CurrentName.strip().split("  ")[0]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", patient):
            raise ValueError("无法提取被试编号")
        busy = bool(stop.CurrentIsEnabled)
        return busy, patient, w.handle, stop if busy else start


class Controller:
    def __init__(self, root, options):
        self.root = root.resolve()
        self.options = options
        self.cache = ROOT / "logs/eeg/controller"
        self.dispatched = False

    def execute(self, task):
        self.dispatched = False
        if Path(task["installDir"]) != self.root:
            raise ValueError("安装路径与控制工具绑定的目录不符")
        report = inspect_install(self.root)
        report["unit"] = self.options.unit
        action = task["action"]
        if action == "launch":
            binary = self.options.selectors.get("binary", BIN)
            running = find_running_pids(self.root, binary)
            if running:
                return {"launched": False, "alreadyRunning": True, "pid": running[0]}
            exe = self.root / "Bin" / binary
            if not exe.is_file():
                raise ValueError("未找到 Neusen W 可执行文件")
            proc = subprocess.Popen([str(exe)], cwd=str(exe.parent))
            return {"launched": True, "alreadyRunning": False, "pid": proc.pid}
        try:
            ui = Desktop(self.root, self.options.selectors)
            busy, patient, exam, _button = ui.state()
        except (ValueError, RuntimeError) as exc:
            if action == "inspect":
                return dict(report, recordingReady=False, controlError=str(exc))
            raise
        directory = Path(report["directory"])
        if action == "inspect":
            return dict(
                report,
                recordingReady=bool(not busy and patient and exam and report["writable"]),
                recording=busy,
                session=f"{ui.pid}-{exam}",
                participantMatches=not task.get("participantId")
                or patient == task["participantId"],
                testExam=patient == TEST and bool(exam),
            )
        rid = task["recordingId"]
        if not re.fullmatch(r"[0-9a-f]{32}", rid):
            raise ValueError("无效的录制标识")
        self.cache.mkdir(parents=True, exist_ok=True)
        cache = self.cache / f"{rid}.json"
        if action in ("start", "trial"):
            if cache.exists():
                raise ValueError("已处理过该录制请求")
            if busy or not patient or not exam or not report["writable"]:
                raise ValueError("请先选中可用检查记录")
            if action == "trial" and patient != TEST:
                raise ValueError("仅允许在 BENCHMARK_TEST 下试录")
            if action == "start" and patient != task["participantId"]:
                raise ValueError("当前 Neusen 被试 ID 与请求不符")
            record = {
                "id": rid,
                "patient": patient,
                "window": exam,
                "requestedAt": time.time(),
                "pid": ui.pid,
                "before": [p.parent.name for p in directory.rglob("data.bdf")],
                "directory": str(directory),
            }
            save(cache, record)
            self.switch(ui, record, True)
            record["startedAt"] = time.time()
            candidates = [
                str(p) for p in directory.rglob("data.bdf") if p.parent.name not in record["before"]
            ]
            if len(candidates) == 1:
                record["candidate"] = candidates[0]
            save(cache, record)
            if action == "start":
                return {"status": "recording", "startedAt": record["startedAt"]}
            time.sleep(5)
        elif action == "stop":
            record = read(cache)
            if record["id"] != rid or record["directory"] != str(directory):
                raise ValueError("无法确认本次录制归属")
        else:
            raise ValueError("不支持的控制操作")
        if not record.get("stoppedAt"):
            self.switch(ui, record, False)
            record["stoppedAt"] = time.time()
            save(cache, record)
        for _ in range(20):
            try:
                verified = identify(directory, record)
                if verified["fileVerified"]:
                    return dict(verified, status="stopped", stoppedAt=record["stoppedAt"])
            except (OSError, ValueError):
                pass
            time.sleep(0.25)
        return {"status": "stopped", "stoppedAt": record["stoppedAt"], "fileVerified": False}

    def switch(self, ui, record, target):
        busy, p, e, control = ui.state()
        if (ui.pid, p, e) != (record["pid"], record["patient"], record["window"]):
            raise ValueError("Neusen 进程或选中记录已变化")
        if busy and target:
            raise ValueError("其他录制已开始")
        if busy != target:
            from pywinauto.uia_defines import IUIA

            self.dispatched = True
            control.GetCurrentPattern(10000).QueryInterface(
                IUIA().ui_automation_client.IUIAutomationInvokePattern
            ).Invoke()
        for _ in range(20):
            busy, p, e, _ = ui.state()
            if busy == target and (p, e) == (record["patient"], record["window"]):
                return
            time.sleep(0.2)
        raise ValueError("录制状态未确认")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("install", type=Path)
    parser.add_argument("--unit", choices=["uV", "V"], required=True)
    parser.add_argument("--selectors", type=Path, help="UIA selector JSON")
    parser.add_argument("--list-controls", action="store_true")
    parser.add_argument(
        "--api-base",
        help="覆盖引擎内部轮询地址（默认依次尝试 127.0.0.1:5174 与 127.0.0.1:8001）",
    )
    args = parser.parse_args()
    args.selectors = read(args.selectors) if args.selectors else {}
    agent = Controller(args.install, args)
    if args.list_controls:
        for item in Desktop(agent.root, args.selectors).elements():
            print(item.element_info.control_type, item.element_info.automation_id)
        return
    LOCAL.mkdir(exist_ok=True, parents=True)
    token = LOCAL / "controller.key"
    if not token.exists():
        with token.open("x") as f:
            f.write(secrets.token_hex(32))
    headers = {
        "Authorization": "Bearer " + token.read_text().strip(),
        "Content-Type": "application/json",
    }
    opener = build_opener(ProxyHandler({}))
    bases = (args.api_base.rstrip("/") + "/",) if args.api_base else FALLBACK_BASES
    active_index = 0

    def post(route, data):
        nonlocal active_index
        last_error = None
        for offset in range(len(bases)):
            idx = (active_index + offset) % len(bases)
            url = bases[idx] + route
            try:
                with opener.open(Request(url, json.dumps(data).encode(), headers), timeout=12) as r:
                    active_index = idx
                    return json.load(r)
            except OSError as exc:
                last_error = exc
        raise last_error

    while True:
        try:
            task = post("poll", {})["task"]
            if (
                task
                and time.time() < task["expires"]
                and re.fullmatch("[a-f0-9]{32}", task["requestId"])
            ):
                try:
                    result = agent.execute(task)
                except Exception as exc:  # noqa: BLE001 - isolate UI Automation/COM errors per command
                    result = {"error": str(exc), "dispatched": agent.dispatched}
                post("reply/" + task["requestId"], result)
        except (ValueError, OSError) as exc:
            print("控制连接异常", exc, flush=True)
            time.sleep(3)


if __name__ == "__main__":
    main()
