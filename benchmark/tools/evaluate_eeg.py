"""Offline paired study in the original ROAMM environment. Never train or overwrite models."""

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from scipy.signal import resample_poly
from sklearn.metrics import f1_score, roc_auc_score

root, dest = map(Path, sys.argv[1:])
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(root / "eeg_mw"))
from predict import joblib, load_network, power_features, predict, score, transform

from eeg.layout import COMMON, TARGET
from eeg.montage import interpolation

out = root / "outputs/eeg"
dest.mkdir(exist_ok=True, parents=True)
df = pd.read_csv(out / "windows.csv")
names = [c.upper() for c in np.load(out / "channels.npy")]
assert tuple(names) == TARGET
keep = [names.index(c) for c in COMMON]
weights = interpolation()
checks = pd.read_csv(out / "neural_validation.csv")
device = "cuda" if torch.cuda.is_available() else "cpu"
records = []
for fold, part in df.groupby("fold"):
    chunks = []
    for subject, windows in part.groupby("subject", sort=False):
        with np.load(out / "windows" / f"{subject}.npz") as d:
            np.testing.assert_array_equal(d["meta"], windows[["run", "page", "start", "y"]].values)
            assert [c.upper() for c in d["channels"]] == names
            chunks.append(d["x"][:, keep, :])
    raw = np.concatenate(chunks)
    x = (weights @ raw).astype("float32")
    x -= x.mean(axis=1, keepdims=True)
    neural = resample_poly(x * 1e4, 25, 32, axis=-1).astype("float32").reshape(-1, 64, 2, 200)
    with torch.no_grad():
        for key in ("classic", "labram", "cbramod"):
            folder = out
            if key == "classic":
                c = joblib.load(out / f"classic_{fold}.joblib")

                def run(batch, c=c):
                    return score(c["model"], transform(batch, c["kind"]))

                baseline = run(np.load(out / "psd.npy")[part.index])
                new = run(
                    np.concatenate([power_features(x[i : i + 32]) for i in range(0, len(x), 32)])
                )
            else:
                valid = checks[(checks.model == key) & (checks.fold == fold)]
                if valid.loc[valid.val_auc.idxmax(), "schedule"] == "regularized":
                    folder = out / "regularized"
                net, channels = load_network(folder / f"{key}_{fold}.pt", device)
                assert [c.upper() for c in channels] == names
                baseline = predict(
                    net,
                    torch.from_numpy(np.load(out / "x.npy", mmap_mode="r")[part.index]).to(device),
                )
                new = predict(net, torch.from_numpy(neural).to(device))
            orig = pd.read_csv(folder / f"{key}_{fold}.csv")
            np.testing.assert_array_equal(orig["index"], part.index)
            np.testing.assert_allclose(orig.score, baseline, atol=2e-5)
            records.append(part.assign(model=key, original=baseline, interpolated=new))
            print(fold, key, len(part), flush=True)
results = pd.concat(records)
rows = []
for (key, subject), g in list(results.groupby(["model", "subject"])) + [
    ((k, "ALL"), v) for k, v in results.groupby("model")
]:
    a, b = g.original, g.interpolated
    rows.append(
        {
            "model": key,
            "subject": subject,
            "count": len(g),
            "mae": (a - b).abs().mean(),
            "flip": ((a >= 0.5) != (b >= 0.5)).mean(),
            "auc": roc_auc_score(g.y, a),
            "auc_after": roc_auc_score(g.y, b),
            "f1": f1_score(g.y, a >= 0.5),
            "f1_after": f1_score(g.y, b >= 0.5),
        }
    )
report = pd.DataFrame(rows)
report.to_csv(dest / "paired.csv", index=False)
print(report.tail(3).to_string(index=False))
