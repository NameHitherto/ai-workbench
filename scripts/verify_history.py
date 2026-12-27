"""Check every stored LogiQA2 snapshot against the read-only dataset without calling a model."""

import json
import os

from benchmark.adapters.logiqa2.adapter import LogiQA2Adapter
from benchmark.config import ROOT
from dotenv import load_dotenv


def main():
    load_dotenv(ROOT / ".env")
    adapter = LogiQA2Adapter()
    runs = 0
    items = 0
    for manifest in (ROOT / "logs/experiments/logiqa2").glob("*/*/manifest.json"):
        snapshots = json.loads(manifest.with_name("items.json").read_bytes())
        reviewed = adapter.review_items(os.environ["BENCHMARK_DATABASE_URL"], snapshots)
        items += len(reviewed)
        runs += 1
    print(f"Verified {runs} runs and {items} item snapshots")


if __name__ == "__main__":
    main()
