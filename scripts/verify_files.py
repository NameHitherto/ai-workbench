"""Compare every archived file with its new location, allowing newly generated logs."""

import argparse
from hashlib import file_digest
from pathlib import Path


def digest(path):
    with path.open("rb") as source:
        return file_digest(source, "sha256").digest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    if not args.source.is_dir() or not args.target.is_dir():
        parser.error("Both paths must be directories")
    count = 0
    for path in args.source.rglob("*"):
        if path.is_file():
            relative = path.relative_to(args.source)
            if digest(path) != digest(args.target / relative):
                raise ValueError(f"File mismatch: {relative}")
            count += 1
    print(f"Verified {count} files")


if __name__ == "__main__":
    main()
