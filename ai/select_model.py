"""Rank completed validation runs and optionally lock an explicitly selected run."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

from prepare import publish


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=Path, default=Path("ai/checkpoints"))
    parser.add_argument("--manifest", type=Path, default=Path("data/dataset/manifest.json"))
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
    minimum_f1 = metrics[ranking[0]]["validation"]["macro_f1"] - 0.03
    fastest_practical = min((key for key in ranking if metrics[key]["validation"]["macro_f1"] >= minimum_f1),
                            key=lambda key: metrics[key]["latency"]["model_only_p50_ms"])
    auxiliary = {}
    for key in ranking:
        if not metrics[key]["config"]["multitask"]:
            continue
        single = key.replace("-multi-", "-condition-")
        if single not in metrics:
            continue
        shared = metrics[key]["validation"]["per_produce"]
        only_condition = metrics[single]["validation"]["per_produce"]
        auxiliary[key] = {}
        for produce, results in shared.items():
            previous = only_condition[produce]
            auxiliary[key][produce] = {
                "rotten_recall_delta": results["rotten_recall"] - previous["rotten_recall"]
                if results["rotten_recall"] is not None and previous["rotten_recall"] is not None else None,
                "rotten_as_fresh_delta": results["rotten_as_fresh"] - previous["rotten_as_fresh"],
                "macro_f1_delta": results["macro_f1"] - previous["macro_f1"]
                if results["macro_f1"] is not None and previous["macro_f1"] is not None else None,
            }
    comparison = {"validation_ranking": [{"run": key, **metrics[key]} for key in ranking],
                  "most_accurate": max(ranking, key=lambda key: metrics[key]["validation"]["accuracy"]),
                  "fastest_cpu": fastest, "fastest_within_3_macro_f1_points": fastest_practical,
                  "multitask_minus_condition_per_produce": auxiliary}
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
        if hashlib.sha256(args.manifest.read_bytes()).hexdigest() != model["config"]["manifest_sha256"]:
            raise SystemExit("The supplied manifest differs from the selected run's manifest")
        shutil.copyfile(args.runs / args.lock / "best.pt", folder / "winner.pt")
        shutil.copyfile(args.manifest, folder / "manifest.json")
        for name in ("class-map.json", "audit.json"):
            shutil.copyfile(args.manifest.parent / name, folder / name)
        publish(folder / "validation-metrics.json", model)
        publish(folder / "model-lock.json", {"run": args.lock, "checkpoint": "winner.pt",
                "threshold": model["validation_operating_point"]["threshold"], "config": model["config"]})


if __name__ == "__main__":
    main()
