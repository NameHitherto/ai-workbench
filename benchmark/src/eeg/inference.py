"""Run the trusted ROAMM export in the isolated EEG interpreter."""

import hashlib
import sys
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from scipy.signal import resample_poly

from .layout import TARGET


def unpack(archive: Path, dest: Path, digest: str):
    # The export includes Python and joblib objects. Pin the entire archive, not
    # just its embedded manifest. No path or digest comes from the HTTP caller.
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("ROAMM 模型包校验失败")
        with ZipFile(stream) as package:
            for line in package.read("SHA256SUMS").decode().splitlines():
                expected, name = line.split("  ", 1)
                path = (dest / name).resolve()
                if not path.is_relative_to(dest.resolve()):
                    raise ValueError("模型包路径越界")
                data = package.read(name)
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f"模型文件损坏 {name}")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)


class Models:
    def __init__(self, root, selected):
        sys.path.insert(0, str(root / "eeg_mw"))
        import predict

        self.impl = predict
        self.loaded = {}
        directory = root / "outputs/eeg/models"
        for key in selected:
            if key == "classic":
                model = predict.joblib.load(directory / "classic.joblib")
                channels = model["channels"]
            else:
                model, channels = predict.load_network(directory / f"{key}.pt", "cpu")
            if tuple(c.upper() for c in channels) != TARGET:
                raise ValueError(f"{key} 电极清单不匹配")
            self.loaded[key] = model

    def __call__(self, window):
        raw = window.astype("float32")[None]
        p = self.impl
        neural = None
        results = {}
        for key, model in self.loaded.items():
            if key == "classic":
                features = p.transform(p.power_features(raw), model["kind"])
                score = p.score(model["model"], features)[0]
            else:
                if neural is None:
                    neural = p.torch.from_numpy(
                        resample_poly(raw * 1e4, 25, 32, axis=-1)
                        .astype("float32")
                        .reshape(1, 64, 2, 200)
                    )
                score = p.predict(model, neural)[0]
            if not np.isfinite(score):
                raise ValueError("模型返回非有限值")
            results[key] = {"score": float(score), "mw": bool(score >= 0.5)}
        return results
