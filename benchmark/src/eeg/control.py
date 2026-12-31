"""A short-lived, single-delivery command channel for the local Neusen controller."""

import asyncio
import hmac
import time
from pathlib import Path
from uuid import uuid4

from ..experiments.state import ExperimentError


class Control:
    def __init__(self, directory: Path):
        self.token_path = directory / "controller.key"
        self.last_seen = 0
        self.pending = {}
        self.available = asyncio.Event()

    @property
    def online(self):
        return time.monotonic() - self.last_seen < 12 and self.last_seen > 0

    def authenticate(self, authorization):
        key = self.token_path.read_text().strip() if self.token_path.is_file() else ""
        if len(key) < 32 or not hmac.compare_digest(
            authorization.encode(), ("Bearer " + key).encode()
        ):
            raise ExperimentError(403, "控制工具未配对")
        self.last_seen = time.monotonic()

    async def poll(self):
        try:
            await asyncio.wait_for(self.available.wait(), 5)
        except TimeoutError:
            return None
        self.available.clear()
        for command, future in self.pending.values():
            if not command["sent"] and not future.done():
                command["sent"] = True
                return command
        return None

    def complete(self, request_id, result):
        entry = self.pending.get(request_id)
        if not entry or entry[1].done() or not entry[0]["sent"]:
            raise ExperimentError(409, "命令已过期")
        entry[1].set_result(result)

    async def call(self, action, **fields):
        if not self.online:
            raise ExperimentError(503, "Neusen 控制工具离线")
        key = uuid4().hex
        future = asyncio.get_running_loop().create_future()
        command = dict(requestId=key, action=action, sent=False, expires=time.time() + 12, **fields)
        self.pending[key] = (command, future)
        self.available.set()
        try:
            result = await asyncio.wait_for(future, 25)
            if result.get("error"):
                raise ExperimentError(
                    409, str(result["error"]), dispatched=result.get("dispatched", True)
                )
            return result
        except TimeoutError:
            raise ExperimentError(504, "控制回执超时，请核对 Neusen 当前状态") from None
        finally:
            del self.pending[key]
            if self.pending:
                self.available.set()
