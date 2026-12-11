"""Rank completed validation runs and optionally lock an explicitly selected run."""
import argparse
import json
from pathlib import Path
import shutil

from prepare import publish


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=Path, default=Path("ai/checkpoints"))
    parser.add_argument("--lock", help="Completed run directory name selected after validation review")
    args = parser.parse_args()
    metrics = {path.parent.name: json.loads(path.read_text(encoding="utf-8"))
               for path in sorted(args.runs.glob("*/metrics.json"))}
    ranking = sorted(metrics, key=lambda key: (-metrics[key]["validation"]["macro_f1"],
                     metrics[key]["validation"]["rotten_as_fresh"],
                     metrics[key]["latency"]["model_only_p50_ms"]))
    if not ranking:
        raise SystemExit("No completed validation runs")
    fastest = min(ranking, key=lambda key: metrics[key]["latency"]["model_only_p50_ms"])
    comparison = {"validation_ranking": [{"run": key, **metrics[key]} for key in ranking],
                  "most_accurate": max(ranking, key=lambda key: metrics[key]["validation"]["accuracy"]),
                  "fastest_cpu": fastest}
    publish(args.runs / "comparison.json", comparison)
    for key in ranking:
        run = metrics[key]
        print(f'{key:28} F1 {run["validation"]["macro_f1"]:.4f} '
              f'rotten→fresh {run["validation"]["rotten_as_fresh"]} '
              f'CPU p50 {run["latency"]["model_only_p50_ms"]:.2f} ms')
    if args.lock:
        if args.lock not in metrics:
            raise SystemExit("Selected run has no completed validation metrics")
        folder = args.runs / "release"
        folder.mkdir(exist_ok=True)
        if (folder / "model-lock.json").exists():
            raise SystemExit("Release settings are already locked")
        model = metrics[args.lock]
        shutil.copyfile(args.runs / args.lock / "best.pt", folder / "winner.pt")
        publish(folder / "model-lock.json", {"run": args.lock, "checkpoint": "winner.pt",
                "threshold": model["validation_operating_point"]["threshold"], "config": model["config"]})
        publish(folder / "validation-metrics.json", model)


if __name__ == "__main__":
    main()
