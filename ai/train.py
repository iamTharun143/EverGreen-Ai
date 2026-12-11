"""Run resumable CUDA training and report validation and held-out metrics."""
import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import random
from time import perf_counter
from zipfile import ZipFile

import numpy as np
import torch
from torch.utils.data import ConcatDataset, DataLoader, Dataset

from model import BACKBONES, CONDITIONS, MEAN, STD, ConditionModel, load_image, preprocessing
from prepare import publish


class ProduceImages(Dataset):
    def __init__(self, root, rows, produce, size, training=False):
        self.root = root
        self.rows = rows
        self.produce = {name: index for index, name in enumerate(produce)}
        self.transform = preprocessing(size, training)

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        path = self.root / row["path"]
        if row.get("archive_fallback"):
            with ZipFile(self.root.parent / "archive.zip") as zipped:
                path = BytesIO(zipped.read(f"Freshness44/{row['path']}"))
        return (self.transform(load_image(path)), self.produce[row["produce"]],
                CONDITIONS.index(row["condition"]))


def reviewed_training_data(file, manifest, names, size):
    root = file.resolve().parent
    base_hashes = {row["sha256"] for row in manifest}
    reviewed = {}
    for row in json.loads(file.read_text(encoding="utf-8")):
        if row["produce"] not in names:
            continue
        path = (root / row["path"]).resolve()
        if not path.is_relative_to(root) or row["condition"] not in CONDITIONS:
            raise ValueError("Invalid reviewed feedback photo or condition")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != row["sha256"] or digest in base_hashes:
            raise ValueError("Reviewed feedback has changed or duplicates a dataset image")
        photo = {"path": path.relative_to(root).as_posix(), "produce": row["produce"],
                 "condition": row["condition"], "sha256": digest}
        previous = reviewed.setdefault(digest, photo)
        if (previous["produce"], previous["condition"]) != (photo["produce"], photo["condition"]):
            raise ValueError("Reviewed feedback has conflicting labels for one photo")
    if not reviewed:
        raise ValueError("No approved feedback photos match the supported produce types")
    rows = list(reviewed.values())
    snapshot = hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()
    return ProduceImages(root, rows, names, size, True), snapshot


def save(path, data):
    temp = path.with_suffix(".tmp")
    torch.save(data, temp)
    temp.replace(path)


def report(y, prediction, products, names):
    def summary(actual, predicted):
        matrix = np.bincount((2 * actual + predicted).astype(int), minlength=4).reshape(2, 2)
        correct = matrix.diagonal()
        support = matrix.sum(axis=1)
        precision = np.divide(correct, matrix.sum(axis=0), out=np.zeros(2), where=matrix.sum(axis=0) > 0)
        recall = np.divide(correct, support, out=np.zeros(2), where=support > 0)
        f1 = np.divide(2 * precision * recall, precision + recall, out=np.zeros(2), where=precision + recall > 0)
        return {"accuracy": float(np.mean(actual == predicted)) if len(actual) else None,
                "macro_f1": float(f1.mean()) if all(support) else None,
                "rotten_recall": float(recall[1]) if support[1] else None,
                "rotten_as_fresh": int(matrix[1, 0]), "confusion_matrix": matrix.tolist(),
                "classes": {name: {"precision": float(precision[i]) if matrix[:, i].sum() else None,
                                   "recall": float(recall[i]) if support[i] else None,
                                   "support": int(support[i])} for i, name in enumerate(CONDITIONS)}}

    metrics = summary(y, prediction)
    metrics["per_produce"] = {name: summary(y[products == i], prediction[products == i])
                              for i, name in enumerate(names)}
    return metrics


@torch.inference_mode()
def predict(model, loader, device):
    model.eval()
    y, probabilities, products, predicted_products = [], [], [], []
    for images, selected, target in loader:
        image = images.to(device, non_blocking=True, memory_format=torch.channels_last)
        condition, produce = model(image, selected.to(device, non_blocking=True))
        probabilities.extend(condition.softmax(1).cpu().tolist())
        y.extend(target.tolist())
        products.extend(selected.tolist())
        if produce is not None:
            predicted_products.extend(produce.argmax(1).cpu().tolist())
    return np.array(y), np.array(probabilities), np.array(products), np.array(predicted_products)


def operating_point(y, probabilities, threshold):
    predictions = probabilities.argmax(1)
    accepted = probabilities.max(1) >= threshold
    rotten = y == 1
    fresh = y == 0
    return {"threshold": threshold, "coverage": float(accepted.mean()),
            "fresh_coverage": float(accepted[fresh].mean()) if fresh.any() else None,
            "rotten_coverage": float(accepted[rotten].mean()) if rotten.any() else None,
            "rotten_as_fresh": int((rotten & accepted & (predictions == 0)).sum()),
            "rotten_total": int(rotten.sum()),
            "missed_rotten_rate": float((accepted[rotten] & (predictions[rotten] == 0)).mean()) if rotten.any() else None,
            "accepted_accuracy": float((predictions[accepted] == y[accepted]).mean()) if accepted.any() else None}


def latency(model, size, threads):
    torch.set_num_threads(threads)
    model.to(device="cpu", memory_format=torch.channels_last).eval()
    image = torch.zeros((1, 3, size, size)).contiguous(memory_format=torch.channels_last)
    product = torch.zeros(1, dtype=torch.long)
    with torch.inference_mode():
        for _ in range(12):
            model(image, product)
        samples = []
        for _ in range(60):
            start = perf_counter()
            model(image, product)
            samples.append((perf_counter() - start) * 1000)
    return {"cpu_threads": threads, "model_only_p50_ms": float(np.median(samples)),
            "model_only_p95_ms": float(np.percentile(samples, 95))}


def train(args, manifest, names, manifest_id):
    run = args.runs / (f"{args.architecture}-{'multi' if args.multitask else 'condition'}-{args.size}")
    run.mkdir(parents=True, exist_ok=True)
    latest, best = run / "latest.pt", run / "best.pt"
    config = {"architecture": args.architecture, "size": args.size, "multitask": args.multitask,
              "produce": names, "manifest_sha256": manifest_id, "batch": args.batch, "epochs": args.epochs,
              "seed": args.seed, "patience": args.patience, "mean": MEAN, "std": STD,
              "auxiliary_weight": 0.30, "cpu_threads": args.cpu_threads, "learning_rate": 0.001 if args.architecture == "cnn" else 0.0003}
    train_rows = [row for row in manifest if row["split"] == "train"]
    valid_rows = [row for row in manifest if row["split"] == "validation"]
    train_data = ProduceImages(args.images, train_rows, names, args.size, True)
    if args.reviewed_feedback:
        reviewed, snapshot = reviewed_training_data(args.reviewed_feedback, manifest, names, args.size)
        config["reviewed_feedback_sha256"] = snapshot
        config["reviewed_feedback_count"] = len(reviewed)
        config["reviewed_feedback_hashes"] = sorted(row["sha256"] for row in reviewed.rows)
        train_data = ConcatDataset([train_data, reviewed])
    device = torch.device("cuda")
    resume = torch.load(latest, map_location="cpu", weights_only=True) if latest.exists() else None
    if resume and resume["config"] != config:
        raise ValueError("Existing run configuration differs. Use a separate --runs directory.")
    valid_data = ProduceImages(args.images, valid_rows, names, args.size)
    order = torch.Generator().manual_seed(args.seed)
    options = {"batch_size": args.batch, "num_workers": args.workers, "pin_memory": True}
    train_loader = DataLoader(train_data, shuffle=True, generator=order, **options)
    valid_loader = DataLoader(valid_data, **options)
    model = ConditionModel(args.architecture, len(names), args.multitask, pretrained=resume is None)
    model.to(device=device, memory_format=torch.channels_last)
    optimizer = torch.optim.AdamW(model.parameters(), lr=config["learning_rate"], fused=True)
    scaler = torch.amp.GradScaler("cuda")
    history = []
    best_f1, wait = -1, 0
    if resume:
        model.load_state_dict(resume["model"])
        optimizer.load_state_dict(resume["optimizer"])
        scaler.load_state_dict(resume["scaler"])
        history, best_f1, wait = (resume[key] for key in ("history", "best_f1", "wait"))
        torch.set_rng_state(resume["rng"])
        torch.cuda.set_rng_state_all(resume["cuda_rng"])
        order.set_state(resume["order"])
    print(f"{run.name}: {len(train_data)} training, {len(valid_data)} validation, batch {args.batch}, CUDA AMP", flush=True)
    for epoch in range(len(history) + 1, args.epochs + 1):
        if wait >= args.patience:
            break
        model.train()
        total_loss = torch.zeros((), device=device)
        started = perf_counter()
        for step, (images, selected, target) in enumerate(train_loader, 1):
            images = images.to(device, non_blocking=True, memory_format=torch.channels_last)
            selected, target = selected.to(device, non_blocking=True), target.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", dtype=torch.float16):
                condition, produce = model(images, selected)
                loss = torch.nn.functional.cross_entropy(condition, target)
                if produce is not None:
                    loss = loss + config["auxiliary_weight"] * torch.nn.functional.cross_entropy(produce, selected)
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            total_loss += loss.detach() * len(target)
            if step % 100 == 0:
                print(f"{run.name} epoch {epoch}/{args.epochs} step {step}/{len(train_loader)} "
                      f"loss {loss.item():.4f}", flush=True)
        y, probabilities, products, produce_predictions = predict(model, valid_loader, device)
        metrics = report(y, probabilities.argmax(1), products, names)
        if len(produce_predictions):
            metrics["produce_accuracy"] = float(np.mean(produce_predictions == products))
        f1 = metrics["macro_f1"]
        history.append({"epoch": epoch, "train_loss": total_loss.item() / len(train_data),
                        "seconds": perf_counter() - started, "validation": metrics})
        improved = f1 > best_f1
        best_f1, wait = (f1, 0) if improved else (best_f1, wait + 1)
        checkpoint = {"model": model.state_dict(), "config": config, "epoch": epoch}
        if improved:
            save(best, checkpoint)
        save(latest, {**checkpoint, "optimizer": optimizer.state_dict(), "scaler": scaler.state_dict(),
                      "history": history, "best_f1": best_f1, "wait": wait, "rng": torch.get_rng_state(),
                      "cuda_rng": torch.cuda.get_rng_state_all(), "order": order.get_state()})
        publish(run / "history.json", history)
        print(f"{run.name} epoch {epoch}: macro F1 {f1:.4f}, rotten recall {metrics['rotten_recall']:.4f}, "
              f"rotten as fresh {metrics['rotten_as_fresh']}, {history[-1]['seconds']:.0f}s", flush=True)
    checkpoint = torch.load(best, map_location=device, weights_only=True)
    model.load_state_dict(checkpoint["model"])
    y, probabilities, _, _ = predict(model, valid_loader, device)
    curve = [operating_point(y, probabilities, cut / 100) for cut in range(50, 100)]
    eligible = [point for point in curve if point["coverage"] >= 0.80]
    threshold = min(eligible, key=lambda point: (point["rotten_as_fresh"], -point["coverage"]))["threshold"]
    publish(run / "metrics.json", {"best_epoch": checkpoint["epoch"],
            "validation": history[checkpoint["epoch"] - 1]["validation"],
            "validation_operating_point": operating_point(y, probabilities, threshold),
            "validation_threshold_curve": curve, "checkpoint_bytes": best.stat().st_size,
            "parameters": sum(p.numel() for p in model.parameters()),
            "latency": latency(model, args.size, args.cpu_threads), "config": config})
    print(f"Completed {run.name}; wrote {run / 'metrics.json'}", flush=True)


def evaluate(args, manifest, names, manifest_id):
    config_file = args.lock
    lock = json.loads(config_file.read_text(encoding="utf-8"))
    checkpoint = torch.load(args.lock.parent / lock["checkpoint"], map_location="cpu", weights_only=True)
    config = checkpoint["config"]
    if config["manifest_sha256"] != manifest_id or config["produce"] != names:
        raise ValueError("Locked checkpoint was trained on a different split or class map")
    model = ConditionModel(config["architecture"], len(names), config["multitask"])
    model.load_state_dict(checkpoint["model"])
    test = [row for row in manifest if row["split"] == "test"]
    output = {}
    sources = {"test": (args.images, test)}
    if args.shop_manifest:
        shop = json.loads(args.shop_manifest.read_text(encoding="utf-8"))
        if not shop:
            raise ValueError("Shop photo manifest is empty")
        known_hashes = {row["sha256"] for row in manifest} | set(config.get("reviewed_feedback_hashes", []))
        if any(hashlib.sha256((args.shop_manifest.parent / row["path"]).read_bytes()).hexdigest() in known_hashes for row in shop):
            raise ValueError("Shop photo manifest contains an image already in the dataset or reviewed training feedback")
        sources["shop_photos"] = (args.shop_manifest.parent, shop)
    for name, (root, rows) in sources.items():
        loader = DataLoader(ProduceImages(root, rows, names, config["size"]), batch_size=args.batch)
        y, probabilities, products, produce = predict(model, loader, torch.device("cpu"))
        output[name] = {"metrics": report(y, probabilities.argmax(1), products, names),
                        "operating_point": operating_point(y, probabilities, lock["threshold"])}
        if len(produce):
            output[name]["metrics"]["produce_accuracy"] = float(np.mean(produce == products))
    publish(config_file.parent / "final-evaluation.json", output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--architecture", choices=["cnn", *BACKBONES], default="cnn")
    parser.add_argument("--multitask", action="store_true")
    parser.add_argument("--size", type=int, default=224)
    parser.add_argument("--batch", type=int, default=24)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--patience", type=int, default=2)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--cpu-threads", type=int, default=4)
    parser.add_argument("--seed", type=int, default=44)
    parser.add_argument("--manifest", type=Path, default=Path("data/dataset/manifest.json"))
    parser.add_argument("--images", type=Path, default=Path("DataSet/Freshness44"))
    parser.add_argument("--runs", type=Path, default=Path("ai/checkpoints"))
    parser.add_argument("--lock", type=Path)
    parser.add_argument("--shop-manifest", type=Path)
    parser.add_argument("--reviewed-feedback", type=Path, help="Exported approved shop feedback for training only")
    args = parser.parse_args()
    if args.lock and args.reviewed_feedback:
        parser.error("--reviewed-feedback applies to training only")
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(args.cpu_threads)
    torch.set_float32_matmul_precision("high")
    raw = args.manifest.read_bytes()
    manifest = json.loads(raw)
    names = sorted({row["produce"] for row in manifest})
    manifest_id = hashlib.sha256(raw).hexdigest()
    if args.lock:
        evaluate(args, manifest, names, manifest_id)
        return
    if not torch.cuda.is_available():
        raise SystemExit("CUDA is unavailable. Training requires the RTX 4060.")
    print(f"PyTorch {torch.__version__}, CUDA {torch.version.cuda}, {torch.cuda.get_device_name()}", flush=True)
    for split in ("train", "validation", "test"):
        counts = Counter(row["condition"] for row in manifest if row["split"] == split)
        if len(counts) != 2:
            raise ValueError(f"{split} is missing a condition: {counts}")
    train(args, manifest, names, manifest_id)


if __name__ == "__main__":
    main()
