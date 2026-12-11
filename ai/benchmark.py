"""Run the shared first-round model budget on Windows or Linux."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


MODELS = ("cnn", "resnet18", "resnet50", "efficientnet_b0", "mobilenet_v3_large")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch", type=int, default=24)
    parser.add_argument("--reaudit", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    logs = root / "data/logs"
    logs.mkdir(parents=True, exist_ok=True)
    with (logs / "pipeline.log").open("a", encoding="utf-8", buffering=1) as log:
        def run(*arguments):
            with subprocess.Popen([sys.executable, "-u", *arguments], cwd=root, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                  errors="replace", env={**os.environ, "PYTHONIOENCODING": "utf-8"}) as process:
                for line in process.stdout:
                    print(line, end="", flush=True)
                    log.write(line)
                status = process.wait()
                if status:
                    raise SystemExit(status)

        if args.reaudit or not (root / "data/dataset/audit.json").is_file():
            run("ai/prepare.py")
        budget = ("--epochs", str(args.epochs), "--batch", str(args.batch))
        for model in MODELS:
            run("ai/train.py", "--architecture", model, *budget)
        metrics = [json.loads((root / f"ai/checkpoints/{model}-condition-224/metrics.json")
                              .read_text(encoding="utf-8")) for model in MODELS]
        best = max(metrics, key=lambda item: (item["validation"]["macro_f1"],
                   -item["validation"]["rotten_as_fresh"], -item["latency"]["model_only_p50_ms"]))
        run("ai/train.py", "--architecture", best["config"]["architecture"], "--multitask", *budget)
        run("ai/select_model.py")


if __name__ == "__main__":
    main()
