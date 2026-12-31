"""Exercise the isolated Docker EEG environment without hardware or patient data."""

import asyncio
import itertools
import tempfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
from scipy.signal import resample_poly, sosfilt

from eeg.inference import Models, unpack
from eeg.jobs import DIGEST
from eeg.layout import AUX, COMMON, TARGET
from eeg.montage import interpolation
from eeg.processing import Pipeline, fit_ica
from eeg.worker import frames


def signal(rate, seconds):
    rng = np.random.default_rng(41)
    n = rate * seconds
    # Sparse independent transients with known ocular and cardiac references.
    sources = rng.normal(size=(12, n)) * (rng.random((12, n)) < 6 / rate) * 25
    eeg = rng.normal(size=(57, 12)) @ sources
    refs = np.stack([sources[0], -sources[0], sources[1], -sources[1], sources[2]])
    return 1e-6 * np.vstack([eeg, refs, rng.normal(size=(2, n))])


async def packet_test(x, rate):
    events = np.full((1, x.shape[1]), 7.0)
    data = np.vstack((x * 1e6, events)).T.astype("<f4").tobytes()

    class Writer:
        def close(self):
            pass

        async def wait_closed(self):
            pass

    for size in (997, 10400, 65536):
        reader = asyncio.StreamReader()
        for i in range(0, len(data), size):
            reader.feed_data(data[i : i + size])
        reader.feed_eof()
        with patch("asyncio.open_connection", return_value=(reader, Writer())):
            stream = frames(
                {
                    "rate": rate,
                    "channels": list(range(64)),
                    "unit": "uV",
                    "port": 8712,
                    "host": "unused",
                }
            )
            samples = await anext(stream)
            await stream.aclose()
        np.testing.assert_allclose(samples, x[:, : rate * 2], atol=1e-11)


def test_stream(rate):
    channels = COMMON + AUX + ("PO5", "PO6")
    x = signal(rate, 12)
    asyncio.run(packet_test(x, rate))
    pipeline = Pipeline(rate, channels)
    result = [pipeline.push(block) for block in np.split(x, 6, axis=1)]
    assert result[0][1] == "warming_up"
    windows = [data for data, _ in result[1:]]
    expected = resample_poly(x[:62], 256, rate, axis=1)[:, 486:-26]
    expected[:57] -= expected[:57].mean(axis=0)
    np.testing.assert_allclose(
        np.hstack(windows), sosfilt(pipeline.filter, expected, axis=1), atol=1e-12
    )
    projector, mean, metrics = fit_ica(windows)
    assert metrics["excluded"] and np.isfinite(projector).all()
    restored = pipeline.restore(windows[-1], projector, mean)
    assert restored.shape == (64, 512)
    np.testing.assert_allclose(restored.mean(axis=0), 0, atol=1e-14)
    reversed_pipeline = Pipeline(rate, channels[::-1])
    for block in np.split(x[::-1], 6, axis=1):
        output, _ = reversed_pipeline.push(block)
    np.testing.assert_allclose(output, windows[-1], atol=1e-12)
    block = x[:, : rate * 2].copy()
    block[0, 0] = np.nan
    assert pipeline.push(block)[1] == "invalid_signal"
    assert pipeline.push(x[:, : rate * 2])[1] == "warming_up"
    assert pipeline.push(np.zeros_like(block))[1] == "flat_channel"
    try:
        fit_ica([np.zeros((62, 512))])
    except ValueError:
        pass
    else:
        raise AssertionError("rank-deficient calibration accepted")
    print(
        f"{rate} Hz: packet framing, filtering, channel order, ICA, gap and quality checks passed"
    )


def test_models(archive):
    window = np.random.default_rng(23).normal(0, 15e-6, (64, 512)).astype("float32")
    keys = ("classic", "labram", "cbramod")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        unpack(archive, root, DIGEST)
        original = Models(root, keys).impl
        gold = original.classify(window[::-1].copy(), TARGET[::-1]).iloc[0]
        for size in range(1, 4):
            for selection in itertools.combinations(keys, size):
                predictor = Models(root, selection)
                result = predictor(window)
                assert set(result) == set(predictor.loaded) == set(selection)
                err = max(abs(gold[k] - result[k]["score"]) for k in selection)
                assert err <= 1e-5 and all(result[k]["mw"] == gold[k + "_mw"] for k in selection)
                print(selection, "max absolute error", err)


if __name__ == "__main__":
    weights = interpolation()
    np.testing.assert_allclose(weights.sum(axis=1), 1, atol=1e-8)
    np.testing.assert_array_equal(weights[[TARGET.index(c) for c in COMMON]], np.eye(57))
    for rate in (500, 1000):
        test_stream(rate)
    test_models(Path("configs/eeg/local/roamm_eeg_models.zip"))
