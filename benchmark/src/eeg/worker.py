"""The engine supervises this process. Only JSON event lines go to stdout."""

import asyncio
import contextlib
import json
import signal
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

from .inference import Models, unpack
from .layout import MISSING
from .processing import Pipeline, fit_ica

OUTPUT = sys.stdout


def emit(kind, **fields):
    print(
        json.dumps({"type": kind, **fields}, ensure_ascii=False, allow_nan=False),
        file=OUTPUT,
        flush=True,
    )


async def frames(profile):
    width = len(profile["channels"]) + 1
    rate = profile["rate"]
    length = rate * 2 * width * 4
    scale = {"uV": 1e-6, "V": 1}[profile["unit"]]
    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(profile["host"], profile["port"], limit=length * 2), 5
    )
    try:
        while True:
            block = await asyncio.wait_for(reader.readexactly(length), 5)
            samples = np.frombuffer(block, dtype="<f4").reshape(-1, width)
            yield samples[:, :-1].T.astype(float) * scale
    finally:
        writer.close()
        with contextlib.suppress(OSError):
            await writer.wait_closed()


async def acquire(profile, queue):
    failures = 0
    while True:
        try:
            async with contextlib.aclosing(frames(profile)) as stream:
                last = time.monotonic()
                async for data in stream:
                    elapsed = time.monotonic() - last
                    last = time.monotonic()
                    if not 1.25 < elapsed < 3:
                        # No sequence numbers are provided by the Neusen wire
                        # format. Reject implausibly paced data after a stall.
                        await queue.put((time.time(), None, "sample_timing"))
                        continue
                    failures = 0
                    if queue.full():
                        while not queue.empty():
                            queue.get_nowait()
                        await queue.put((time.time(), None, "backlog"))
                    await queue.put((time.time(), data, None))
        except (OSError, asyncio.IncompleteReadError, TimeoutError):
            failures += 1
            await queue.put((time.time(), None, "disconnected"))
            if failures >= 3:
                await queue.put((time.time(), None, "lost"))
                return
            await asyncio.sleep(1)


async def consume(cfg, models):
    profile = cfg["profile"]
    pipeline = Pipeline(profile["rate"], profile["channels"])
    path = Path(cfg["ica"])
    if models:
        with np.load(path, allow_pickle=False) as d:
            projector, mean = d["projector"], d["mean"]
    queue = asyncio.Queue(4)
    reader = asyncio.create_task(acquire(profile, queue))
    saved = []
    started = time.monotonic()
    previous = None
    try:
        while True:
            end, data, gap = await queue.get()
            if gap == "lost":
                raise ValueError("信号源连续断开")
            if not models and time.monotonic() - started > 3 * cfg["seconds"] + 30:
                raise ValueError("未能收集足够的有效校准数据")
            if gap:
                pipeline.reset()
                saved.clear()
                emit("gap", reason=gap, since=previous, until=end)
                previous = None
                continue
            processed, reason = pipeline.push(data)
            previous = end
            # Group delay of the causal IIR is frequency dependent. Times
            # denote acquisition intervals estimated from TCP receipt, not triggers.
            stop = end - 26 / 256
            stamp = {"windowStart": stop - 2, "windowEnd": stop}
            if reason:
                emit("quality", reason=reason, **stamp)
                continue
            if not models:
                if np.max(np.ptp(processed[:57], axis=1)) > 0.001:
                    emit("quality", reason="extreme_amplitude", **stamp)
                    continue
                saved.append(processed)
                emit("calibrating", validSeconds=len(saved) * 2, requiredSeconds=cfg["seconds"])
                if len(saved) * 2 >= cfg["seconds"]:
                    emit("fitting")
                    projector, mean, metrics = await asyncio.to_thread(fit_ica, saved)
                    np.savez(path, projector=projector, mean=mean)
                    emit("ready", metrics=metrics)
                    return
                continue
            window = pipeline.restore(processed, projector, mean)
            if not np.isfinite(window).all() or np.max(np.ptp(window, axis=1)) > 0.0003:
                emit("quality", reason="residual_artifact", **stamp)
                continue
            scores = await asyncio.to_thread(models, window)
            emit(
                "prediction",
                **stamp,
                models=scores,
                quality="ok",
                interpolated=MISSING,
                latencyMs=round((time.time() - stop) * 1000),
            )
    finally:
        reader.cancel()
        await asyncio.gather(reader, return_exceptions=True)


async def main(cfg):
    # Give the interpreter a chance to remove the extracted model files on stop.
    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, asyncio.current_task().cancel)
    with tempfile.TemporaryDirectory() as folder:
        models = None
        if cfg.get("models"):
            unpack(Path(cfg["archive"]), Path(folder), cfg["digest"])
            models = Models(Path(folder), cfg["models"])
            emit("loaded", models=cfg["models"], threshold=0.5, digest=cfg["digest"])
        await consume(cfg, models)


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        try:
            asyncio.run(main(json.loads(sys.stdin.readline())))
        except asyncio.CancelledError:
            pass
        except Exception as exc:  # noqa: BLE001 - report isolated process failures to the API
            emit("error", reason=f"{type(exc).__name__}: {exc}")
            sys.exit(1)
