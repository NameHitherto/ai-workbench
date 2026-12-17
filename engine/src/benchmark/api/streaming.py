import asyncio
import json
from collections.abc import AsyncIterator

from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from ..experiments.execution import Execution


async def stream_events(execution: Execution, heartbeat: float = 10) -> AsyncIterator[str]:
    while True:
        try:
            event = await asyncio.wait_for(execution.events.get(), timeout=heartbeat)
        except TimeoutError:
            yield ": heartbeat\n\n"
            continue
        yield f"data: {json.dumps(event, ensure_ascii=False, separators=(',', ':'))}\n\n"
        if event["type"] in ("task_completed", "error"):
            return


class TaskStream(StreamingResponse):
    media_type = "text/event-stream"

    def __init__(self, execution: Execution):
        self.execution = execution
        super().__init__(
            stream_events(execution),
            headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        # Listen even during long gaps between writes, including ASGI 2.4+.
        sender = asyncio.create_task(self.stream_response(send))
        listener = asyncio.create_task(self.listen_for_disconnect(receive))
        try:
            await asyncio.wait((sender, listener), return_when=asyncio.FIRST_COMPLETED)
            if sender.done():
                await sender
        except OSError:
            # The transport may report a failed write before http.disconnect.
            return
        finally:
            listener.cancel()
            sender.cancel()
            await asyncio.gather(sender, listener, return_exceptions=True)
            await self.execution.cancel("客户端连接已断开")
