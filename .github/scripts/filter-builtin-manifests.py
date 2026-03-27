from pathlib import Path
import sys

import yaml


def main() -> int:
    if len(sys.argv) != 3:
        raise SystemExit("usage: filter-builtin-manifests.py <source> <dest>")

    source = Path(sys.argv[1])
    destination = Path(sys.argv[2])

    documents = []
    with source.open("r", encoding="utf-8") as handle:
        for document in yaml.safe_load_all(handle):
            if not document:
                continue
            api_version = str(document.get("apiVersion", ""))
            if api_version.startswith("external-secrets.io/"):
                continue
            documents.append(document)

    with destination.open("w", encoding="utf-8") as handle:
        yaml.safe_dump_all(documents, handle, sort_keys=False)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
