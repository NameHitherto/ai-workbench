"""Process lifetime belongs to the engine. Subscribers only tail the journal."""

import asyncio
import json
import os
import time
from pathlib import Path
from uuid import uuid4

DIGEST = "0353226569fa82d89e9f03809c746f810d2966f9142e1721c2ec52a28677b1fb"


class Job:
    def __init__(self, root: Path, kind, participant, profile):
        self.id = uuid4().hex
        self.dir = root / kind / self.id
        self.dir.mkdir(parents=True)
        self.file = self.dir / "events.jsonl"
        self.file.touch()
        self.state = {kind + "Id": self.id, "participantId": participant, "status": "starting"}
        self.profile = profile
        self.sequence = 0
        self.stopping = False
        self.process = None
        self.task = None
        self.changed = asyncio.Event()

    @property
    def active(self):
        return self.task is not None and not self.task.done()

    def append(self, item):
        self.sequence += 1
        event = dict(item, seq=self.sequence, time=time.time(), id=self.id)
        with self.file.open("a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False, allow_nan=False) + "\n")
        self.changed.set()
        self.changed = asyncio.Event()
        self.state["lastSeq"] = self.sequence
        kind = event["type"]
        if kind in (
            "calibrating",
            "fitting",
            "ready",
            "error",
            "stopped",
            "loaded",
            "gap",
            "prediction",
            "quality",
        ):
            if kind == "prediction":
                self.state["status"] = "running"
            elif kind != "quality":
                self.state["status"] = kind
            self.state["lastEvent"] = event

    async def run(self, config):
        try:
            self.append(
                dict(
                    type="starting",
                    profile=self.profile,
                    **self.state,
                    **{k: v for k, v in config.items() if k in ("seconds", "calibrationId")},
                )
            )
            with (self.dir / "worker.log").open("ab") as err:
                self.process = await asyncio.create_subprocess_exec(
                    "/opt/eeg/bin/python",
                    "-I",
                    "-u",
                    "-c",
                    "import runpy,sys; sys.path.insert(0,sys.argv[1]); runpy.run_module('eeg.worker',run_name='__main__')",
                    str(Path(__file__).resolve().parents[1]),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=err,
                    env={
                        **os.environ,
                        "OPENBLAS_NUM_THREADS": "1",
                        "OMP_NUM_THREADS": "2",
                        "MKL_NUM_THREADS": "2",
                    },
                )
                self.process.stdin.write(
                    json.dumps(dict(config, profile=self.profile)).encode() + b"\n"
                )
                await self.process.stdin.drain()
                self.process.stdin.close()
                if self.stopping:
                    self.process.terminate()
                async for line in self.process.stdout:
                    self.append(json.loads(line))
                await self.process.wait()
            if self.stopping:
                self.append({"type": "stopped"})
            elif self.state["status"] not in ("ready", "error"):
                self.append({"type": "error", "reason": "推理进程异常退出"})
        except (OSError, ValueError, RuntimeError) as exc:
            self.state["status"] = "error"
            self.append({"type": "error", "reason": str(exc)})
        finally:
            if self.process and self.process.returncode is None:
                self.process.kill()
                await self.process.wait()
            self.changed.set()

    async def stop(self):
        if self.active:
            self.stopping = True
            if self.process and self.process.returncode is None:
                self.process.terminate()
            try:
                await asyncio.wait_for(asyncio.shield(self.task), 8)
            except TimeoutError:
                if self.process and self.process.returncode is None:
                    self.process.kill()
                await self.task


async def tail(path, job, cursor):
    # The journal is the only queue. Each client has its own file offset.
    with path.open(encoding="utf8") as f:
        while True:
            changed = job.changed if job else None
            line = f.readline()
            if line:
                if not line.endswith("\n"):
                    # A crash can leave a partial final line. Never emit it as
                    # a valid SSE event.
                    return
                event = json.loads(line)
                if event["seq"] > cursor:
                    yield f"id: {event['seq']}\ndata: {line}\n"
                if event["seq"] % 100 == 0:
                    await asyncio.sleep(0)
                continue
            if not job or not job.active:
                return
            try:
                await asyncio.wait_for(changed.wait(), 10)
            except TimeoutError:
                yield ": heartbeat\n\n"
