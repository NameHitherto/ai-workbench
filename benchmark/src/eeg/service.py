"""Single-device orchestration. No platform or ML imports in the API process."""

import asyncio
import json
import math
import struct
import time
from pathlib import PureWindowsPath
from uuid import uuid4

from ..experiments.state import ExperimentError
from .control import Control
from .jobs import DIGEST, Job
from .layout import AUX, COMMON

EXPECTED = set(COMMON + AUX + ("PO5", "PO6"))


class EEGService:
    def __init__(self, root, local):
        self.root = root
        self.archive = local / "roamm_eeg_models.zip"
        self.control = Control(local)
        self.lock = asyncio.Lock()
        self.install = None
        self.device = {}
        self.profile = None
        self.confirmed_source = None
        self.analysis = None
        self.calibration = None
        self.record_file = root / "recording.json"
        self.record = None
        self.recovery_error = None
        try:
            if self.record_file.exists():
                recovered = json.loads(self.record_file.read_text(encoding="utf8"))
                required = {"recordingId", "status", "participantId", "requestId", "installDir"}
                if not isinstance(recovered, dict) or not required.issubset(recovered):
                    raise ValueError("录制状态缺少必要字段")
                self.record = recovered
        except (OSError, ValueError):
            # Damaged local EEG state must never break unrelated benchmark startup.
            self.recovery_error = "无法读取录制状态，请核对 Neusen 和 logs/eeg/recording.json"
        if self.record and self.record["status"] not in ("stopped", "rejected"):
            self.install = self.record["installDir"]
            self.record["status"] = "unknown"

    def status(self):
        online = self.control.online
        record = self.record.copy() if self.record else None
        if record and not online and self.recording_active:
            record["status"] = "unknown"
        return {
            "controllerOnline": online,
            "lastCheck": self.device,
            "recording": record,
            "recoveryError": self.recovery_error,
            "modelPackage": self.archive.is_file(),
            "calibration": self.calibration.state if self.calibration else None,
            "analysis": self.analysis.state if self.analysis else None,
        }

    @property
    def recording_active(self):
        return self.record and self.record["status"] in ("recording", "unknown")

    @staticmethod
    def transport_for(report):
        if (
            type(report.get("rate")) is not int
            or report["rate"] not in (500, 1000)
            or report.get("unit") not in ("uV", "V")
            or type(report.get("port")) is not int
            or not 1 <= report["port"] <= 65535
        ):
            return None
        return {
            "rate": report["rate"],
            "unit": report["unit"],
            "port": report["port"],
            "host": "host.docker.internal",
        }

    @classmethod
    def profile_for(cls, report):
        transport = cls.transport_for(report)
        channels = [c.upper() for c in report.get("channels", [])]
        if (
            not transport
            or len(channels) != 64
            or set(channels) != EXPECTED
            or report.get("cap") != "EEGCap64-V3.0"
            or report.get("raw") is not True
            or not report.get("device")
            or report.get("reference") != "device"
        ):
            return None
        return {
            **transport,
            "channels": channels,
            "device": report["device"],
            "reference": report["reference"],
            "session": report.get("session"),
        }

    @staticmethod
    def source_for(report):
        # A manual confirmation never transfers to a new Recorder or saved configuration.
        return {
            key: report.get(key)
            for key in (
                "session",
                "device",
                "cap",
                "rate",
                "unit",
                "port",
                "reference",
                "raw",
                "channels",
                "montage",
                "capChannels",
            )
        }

    @classmethod
    def cap_candidate(cls, report):
        # Wire frames carry neither labels nor reference metadata. Only allow
        # the built-in order for a stale partial montage, never a bad full layout.
        channels = report.get("channels", [])
        if (
            not report.get("session")
            or report.get("controlError")
            or not 0 < len(channels) < 64
            or not report.get("capChannels")
        ):
            return None
        candidate = dict(report, channels=report["capChannels"], montage="EEGCap64-V3.0")
        return candidate if cls.profile_for(candidate) else None

    async def probe(self, profile):
        if self.busy:
            return self.profile == profile and self.status_signal()
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(profile["host"], profile["port"]), 2
            )
            try:
                size = 4 * 65 * profile["rate"]
                start = time.monotonic()
                block = await asyncio.wait_for(reader.readexactly(size), 3)
                elapsed = time.monotonic() - start
                if not 0.65 < elapsed < 1.5:
                    return False
                frames = struct.iter_unpack("<65f", block)
                limit = 375000 if profile["unit"] == "uV" else 0.375
                return all(
                    all(math.isfinite(v) and abs(v) < limit for v in frame[:-1])
                    and frame[-1].is_integer()
                    for frame in frames
                )
            finally:
                writer.close()
                await writer.wait_closed()
        except (OSError, TimeoutError, asyncio.IncompleteReadError):
            return False

    def status_signal(self):
        return any(
            job and job.active and job.state["status"] in ("calibrating", "running", "fitting")
            for job in (self.analysis, self.calibration)
        )

    @property
    def busy(self):
        return any(job and job.active for job in (self.analysis, self.calibration))

    @staticmethod
    def _validate_install(install):
        path = PureWindowsPath(install)
        if not path.is_absolute() or len(path.drive) != 2 or ".." in path.parts:
            raise ExperimentError(422, "请提供 Windows 安装目录绝对路径")
        return str(path)

    async def launch(self, install):
        async with self.lock:
            install = self._validate_install(install)
            if self.install and self.install != install and (self.busy or self.recording_active):
                raise ExperimentError(409, "使用中无法切换采集实例")
            if not self.control.online:
                raise ExperimentError(503, "Neusen 控制工具离线，无法启动采集系统")
            result = await self.control.call("launch", installDir=install)
            return dict(result, installDir=install)

    async def check(self, install, mode, confirm_cap_for=None):
        async with self.lock:
            install = self._validate_install(install)
            active = self.busy
            recording = self.recording_active
            if self.install and self.install != install and (active or recording):
                raise ExperimentError(409, "使用中无法切换采集实例")
            if mode == "trial" and (active or recording):
                raise ExperimentError(409, "设备正在使用，不能试录")
            if mode == "trial" and self.recovery_error:
                raise ExperimentError(409, self.recovery_error)
            if not self.control.online:
                if mode == "trial":
                    raise ExperimentError(503, "控制工具离线，未执行试录")
                return {
                    "controllerOnline": False,
                    "recordingReady": False,
                    "signalReady": self.status_signal(),
                    "trial": "notRun",
                    "reason": "控制工具离线",
                }
            report = await self.control.call("inspect", installDir=install)
            source = self.source_for(report)
            candidate = self.cap_candidate(report)
            confirmed = bool(
                candidate and install == self.install and source == self.confirmed_source
            )
            if confirm_cap_for is not None:
                if (
                    mode != "inspect"
                    or active
                    or not candidate
                    or install != self.install
                    or confirm_cap_for != report.get("session")
                    or not self.device.get("canConfirmCap")
                    or self.source_for(self.device) != source
                ):
                    raise ExperimentError(409, "当前采集配置未核实或已变化，请重新检验连通性")
                confirmed = True
            effective = candidate if confirmed else report
            profile = self.profile_for(effective)
            if active and profile != self.profile:
                raise ExperimentError(409, "采集配置与运行中的任务不一致，请核实当前设备")
            transport = self.transport_for(report)
            stream_valid = await self.probe(profile or transport) if transport else None
            if confirmed and not stream_valid and not active:
                confirmed = False
                effective = report
                profile = None
            if recording and report.get("recording") is False:
                self.save(dict(self.record, status="stopped", fileVerified=False))
            if self.calibration and (profile != self.profile or install != self.install):
                self.calibration.state["status"] = "invalid"
            self.install = install
            self.profile = profile
            self.confirmed_source = source if confirmed else None
            self.device = dict(
                effective,
                controllerOnline=True,
                trial="notRun",
                checkedAt=time.time(),
                streamValid=stream_valid,
                signalReady=bool(profile and stream_valid),
                savedMontage=report.get("montage"),
                capConfirmed=confirmed,
                canConfirmCap=bool(stream_valid and candidate and not confirmed and not active),
                modelPackage=self.archive.is_file(),
                missingChannels=[]
                if stream_valid
                else sorted(EXPECTED - {c.upper() for c in report.get("channels", [])}),
            )
            if stream_valid is None:
                self.device["signalError"] = "未探测信号，请核对端口、采样率及单位"
            elif not stream_valid:
                self.device["signalError"] = "未收到符合 64 导格式的连续数据，请检查 DataService"
            elif self.device["canConfirmCap"]:
                self.device["signalError"] = (
                    "已收到符合 64 导格式的数据。请在 Data Sending 核对 EEGCap64-V3.0 默认导联顺序和设备原始参考。"
                )
            elif not profile:
                self.device["signalError"] = "已收到数据，请核实 Recorder 会话、64 导顺序和原始参考"
            if self.recovery_error:
                self.device.update(recordingReady=False, controlError=self.recovery_error)
            if mode == "trial":
                if not report.get("recordingReady") or not report.get("testExam"):
                    raise ExperimentError(409, "请先选择空闲的专用测试记录", check=self.device)
                rid = uuid4().hex
                trial = {
                    "recordingId": rid,
                    "requestId": None,
                    "participantId": "BENCHMARK_TEST",
                    "status": "unknown",
                    "installDir": install,
                    "trial": True,
                    "requestedAt": time.time(),
                }
                self.save(trial)
                result = await self.dispatch("trial", trial)
                self.save(dict(trial, **result))
                self.device["trial"] = self.record
                if result.get("status") != "stopped" or not result.get("fileVerified"):
                    raise ExperimentError(409, "试录未通过文件核验", check=self.device)
            return self.device

    async def dispatch(self, action, record):
        try:
            return await self.control.call(
                action,
                installDir=self.install,
                recordingId=record["recordingId"],
                participantId=record["participantId"],
            )
        except ExperimentError as exc:
            if exc.data and exc.data.get("dispatched") is False:
                self.save(dict(record, status="rejected"))
            raise ExperimentError(exc.code, str(exc), recording=self.record) from exc

    def save(self, record):
        self.root.mkdir(exist_ok=True, parents=True)
        path = self.record_file.with_suffix(".tmp")
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf8")
        path.replace(self.record_file)
        self.record = record
        with (self.root / "recordings.jsonl").open("a", encoding="utf8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")

    async def start_record(self, participant, request_id):
        async with self.lock:
            if self.recovery_error:
                raise ExperimentError(409, self.recovery_error)
            previous = self.lookup_request(request_id)
            if previous:
                if previous["participantId"] != participant:
                    raise ExperimentError(409, "请求标识与被试不匹配")
                if previous["status"] in ("unknown", "rejected"):
                    raise ExperimentError(409, "该请求未确认启动", recording=previous)
                return previous
            if self.recording_active:
                raise ExperimentError(409, "存在未结束或待核实的录制", recording=self.record)
            if not self.install or not self.control.online:
                raise ExperimentError(503, "请先连接控制工具并检查安装目录")
            if any(
                job and job.active and job.state["participantId"] != participant
                for job in (self.analysis, self.calibration)
            ):
                raise ExperimentError(409, "当前分析属于其他被试")
            inspection = await self.control.call(
                "inspect", installDir=self.install, participantId=participant
            )
            if (
                not inspection.get("recordingReady")
                or inspection.get("participantMatches") is False
            ):
                raise ExperimentError(409, "Neusen 当前无法开始录制", check=inspection)
            rid = uuid4().hex
            record = {
                "recordingId": rid,
                "participantId": participant,
                "installDir": self.install,
                "requestId": request_id,
                "status": "unknown",
                "requestedAt": time.time(),
            }
            self.save(record)
            result = await self.dispatch("start", record)
            if result.get("status") != "recording":
                raise ExperimentError(409, "未确认开始录制", recording=record)
            self.save(dict(record, **result))
            return self.record

    def lookup_request(self, request_id):
        if not request_id:
            return None
        if self.record and self.record["requestId"] == request_id:
            return self.record
        previous = None
        path = self.root / "recordings.jsonl"
        if path.is_file():
            with path.open(encoding="utf8") as journal:
                for line in journal:
                    if not line.endswith("\n"):
                        break
                    entry = json.loads(line)
                    if entry["requestId"] == request_id:
                        previous = entry
        return previous

    async def stop_record(self, rid):
        async with self.lock:
            if not self.record or rid != self.record["recordingId"]:
                raise ExperimentError(404, "录制标识不存在")
            if self.record["status"] == "stopped" and self.record.get("fileVerified"):
                return self.record
            if self.record["status"] == "rejected":
                raise ExperimentError(409, "录制未启动")
            if self.recording_active:
                self.save(dict(self.record, status="unknown"))
            result = await self.control.call(
                "stop", installDir=self.record["installDir"], recordingId=rid
            )
            if result.get("status") != "stopped":
                raise ExperimentError(409, "未确认停止录制")
            self.save(dict(self.record, **result))
            if not result.get("fileVerified"):
                raise ExperimentError(409, "已停止，但无法核实脑电文件", recording=self.record)
            return self.record

    async def ready(self, participant):
        if not self.profile or not self.device.get("signalReady"):
            raise ExperimentError(409, "请检查全导原始信号转发、单位与采样率")
        if self.recording_active and self.record["participantId"] != participant:
            raise ExperimentError(409, "当前录制属于其他被试")
        if self.busy:
            raise ExperimentError(409, "已有校准或分析任务")
        current = await self.control.call(
            "inspect", installDir=self.install, participantId=participant
        )
        if current.get("participantMatches") is False or current.get("controlError"):
            raise ExperimentError(409, "无法确认当前被试，请检查 Neusen 预览窗口")
        if self.confirmed_source:
            current = (
                self.cap_candidate(current)
                if self.source_for(current) == self.confirmed_source
                else None
            )
        if not current or self.profile_for(current) != self.profile:
            self.device.update(signalReady=False, streamValid=None, capConfirmed=False)
            self.confirmed_source = None
            if self.calibration:
                self.calibration.state["status"] = "invalid"
            raise ExperimentError(409, "采集会话已变化，请重新检查并校准")
        if self.confirmed_source and not await self.probe(self.profile):
            self.device.update(signalReady=False, streamValid=False, capConfirmed=False)
            self.confirmed_source = None
            if self.calibration:
                self.calibration.state["status"] = "invalid"
            raise ExperimentError(409, "全导信号已变化，请重新检验连通性")

    async def calibrate(self, participant, seconds):
        async with self.lock:
            await self.ready(participant)
            job = self.calibration = Job(self.root, "calibration", participant, self.profile)
            job.task = asyncio.create_task(
                job.run({"seconds": seconds, "ica": str(job.dir / "ica.npz")})
            )
            return job.state.copy()

    async def analyze(self, participant, cid, models):
        async with self.lock:
            await self.ready(participant)
            cal = self.calibration
            if (
                not cal
                or cal.id != cid
                or cal.state["participantId"] != participant
                or cal.state["status"] != "ready"
                or cal.profile != self.profile
            ):
                raise ExperimentError(409, "本次被试和采集配置尚未通过 ICA 校准")
            if not self.archive.is_file():
                raise ExperimentError(503, "缺少 ROAMM 模型包")
            job = self.analysis = Job(self.root, "analysis", participant, self.profile)
            job.state["models"] = models
            cfg = {
                "calibrationId": cid,
                "ica": str(cal.dir / "ica.npz"),
                "archive": str(self.archive),
                "digest": DIGEST,
                "models": models,
            }
            job.task = asyncio.create_task(job.run(cfg))
            return job.state.copy()

    async def close(self):
        for job in (self.analysis, self.calibration):
            if job:
                await job.stop()
