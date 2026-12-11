"""Audit a local Freshness44 ZIP and extracted tree, then create a grouped split."""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
from io import BytesIO
import json
from pathlib import Path
import random
import re
import zlib
import zipfile

from PIL import Image, ImageOps


EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".jfif", ".tif", ".tiff", ".gif"}
SOURCE = "https://www.kaggle.com/datasets/siavash93/freshness44"
PAPER = "https://doi.org/10.3390/s25195955"
SPLITS = {"train": 0.70, "validation": 0.15, "test": 0.15}
RADIUS = 4
AVERAGE_RADIUS = 6


def digest(value):
    return hashlib.sha256(value).hexdigest()


def publish(path, value):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def label(folder):
    produce, condition = folder.lower().rsplit("_", 1)
    if condition not in {"fresh", "rotten"}:
        raise ValueError(f"Unrecognized condition in {folder}")
    return {"produce": {"bellpepper": "bell-pepper"}.get(produce, produce.replace("_", "-")),
            "condition": condition}


def extracted_error(root, rel):
    try:
        with Image.open(root / rel) as image:
            image.load()
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        return {"path": rel, "error": str(error)}
    return None


def inspect(entry):
    rel, path, member, archive = entry
    result = {"path": rel, "label": Path(rel).parts[0]}
    try:
        try:
            raw = path.read_bytes()
            result["archive_match"] = len(raw) == member.file_size and zlib.crc32(raw) == member.CRC
        except OSError as error:
            result["archive_match"] = False
            result["extracted_read_error"] = str(error)
        if not result["archive_match"]:
            with zipfile.ZipFile(archive) as zipped:
                raw = zipped.read(member.filename)
            result["archive_fallback"] = True
        result["sha256"] = digest(raw)
        with Image.open(BytesIO(raw)) as image:
            display = ImageOps.exif_transpose(image).convert("RGB")
            result["pixels"] = digest(str(display.size).encode() + display.tobytes())
            gray = display.convert("L")
            small = gray.resize((9, 8), Image.Resampling.LANCZOS).tobytes()
            result["dhash"] = sum((small[y * 9 + x] > small[y * 9 + x + 1]) << (y * 8 + x)
                                  for y in range(8) for x in range(8))
            averages = gray.resize((8, 8), Image.Resampling.LANCZOS).tobytes()
            total = sum(averages)
            result["ahash"] = sum((value * 64 > total) << i for i, value in enumerate(averages))
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        result["error"] = str(error)
    return result


class Groups:
    def __init__(self, size):
        self.parents = list(range(size))
        self.sizes = [1] * size

    def root(self, index):
        while index != self.parents[index]:
            self.parents[index] = self.parents[self.parents[index]]
            index = self.parents[index]
        return index

    def merge(self, a, b):
        a, b = self.root(a), self.root(b)
        if a != b:
            if self.sizes[a] < self.sizes[b]:
                a, b = b, a
            self.parents[b] = a
            self.sizes[a] += self.sizes[b]


def group(rows):
    groups = Groups(len(rows))
    byte_sets, pixel_sets, hashes, captures = (defaultdict(list) for _ in range(4))
    bursts = defaultdict(list)
    for index, row in enumerate(rows):
        byte_sets[row["sha256"]].append(index)
        pixel_sets[row["pixels"]].append(index)
        hashes[(row["dhash"], row["ahash"])].append(index)
        path = Path(row["path"])
        name = re.sub(r"^(?:(?:copy of |rotated_by_-?\d+_|flipped_))+", "", path.name.lower())
        source = re.sub(r"(\.(?:jpe?g|png|bmp|webp))(?:_\d+_\d+\.[a-z]+)$", r"\1", name)
        stem = Path(source).stem
        stem = re.sub(r"^(.*\(\d+\))[!0-9]+$", r"\1", stem)
        stem = re.sub(r"^((?:img[_-]?)?20\d{6}[_-]?\d{6})_\d+$", r"\1", stem)
        if source != name or name != path.name.lower() or re.search(r"\d{6,}|\(\d+\)", stem):
            captures[(label(row["label"])["produce"], stem)].append(index)
        stamp = re.search(r"(?<!\d)(20\d{6})[_-]?(\d{6})(?!\d)", stem)
        if stamp:
            try:
                time = datetime.strptime("".join(stamp.groups()), "%Y%m%d%H%M%S")
                bursts[(row["label"], path.parent.as_posix(), source[:stamp.start()])].append((time, index))
            except ValueError:
                pass
    for indices in [*pixel_sets.values(), *captures.values(), *hashes.values()]:
        for index in indices[1:]:
            groups.merge(indices[0], index)
    burst_edges = 0
    for events in bursts.values():
        events.sort()
        for (earlier, a), (later, b) in zip(events, events[1:]):
            if (later - earlier).total_seconds() <= 15:
                if earlier != later:
                    burst_edges += 1
                groups.merge(a, b)

    # Any two hashes within radius 4 share at least one of these five bands.
    bands = defaultdict(list)
    near_images = set()
    near_pairs = 0
    for key_pair, indices in hashes.items():
        value, average = key_pair
        pixel_counts = Counter(rows[i]["pixels"] for i in indices)
        same_hash_pairs = len(indices) * (len(indices) - 1) // 2
        distinct_pixel_pairs = same_hash_pairs - sum(n * (n - 1) // 2 for n in pixel_counts.values())
        if distinct_pixel_pairs:
            near_images.update(indices)
            near_pairs += distinct_pixel_pairs
        keys = [(offset, (value >> offset) & ((1 << width) - 1))
                for offset, width in ((0, 13), (13, 13), (26, 13), (39, 13), (52, 12))]
        candidates = set().union(*(bands[key] for key in keys))
        for other in candidates:
            if (other[0] ^ value).bit_count() <= RADIUS and (other[1] ^ average).bit_count() <= AVERAGE_RADIUS:
                others = hashes[other]
                near_pairs += len(indices) * len(others)
                near_images.update(indices)
                near_images.update(others)
                groups.merge(indices[0], others[0])
        for key in keys:
            bands[key].append(key_pair)

    conflicts = {groups.root(indices[0]) for indices in pixel_sets.values()
                 if len({rows[i]["label"] for i in indices}) > 1}
    stats = {
        "byte_duplicate_groups": sum(len(v) > 1 for v in byte_sets.values()),
        "byte_duplicate_excess_images": len(rows) - len(byte_sets),
        "pixel_duplicate_groups": sum(len(v) > 1 for v in pixel_sets.values()),
        "pixel_duplicate_excess_images": len(rows) - len(pixel_sets),
        "near_duplicate_pairs_excluding_exact_pixels": near_pairs,
        "images_in_near_duplicate_pairs": len(near_images),
        "dhash_radius": RADIUS,
        "ahash_radius": AVERAGE_RADIUS,
        "multi_image_filename_groups": sum(len(v) > 1 for v in captures.values()),
        "capture_burst_edges": burst_edges,
        "cross_label_exact_pixel_groups": sum(len({rows[i]["label"] for i in v}) > 1 for v in pixel_sets.values()),
        "excluded_conflicting_connected_groups": len(conflicts),
    }
    return groups, conflicts, stats


def assign(rows, groups, conflicts, seed):
    components = defaultdict(list)
    for i, row in enumerate(rows):
        root = groups.root(i)
        if root not in conflicts:
            components[root].append(row)
    totals = Counter(row["label"] for batch in components.values() for row in batch)
    if not totals:
        raise ValueError("No eligible images after duplicate and label checks")
    running = {split: Counter() for split in SPLITS}
    batches = list(components.values())
    random.Random(seed).shuffle(batches)
    batches.sort(key=lambda batch: -len(batch))
    class_groups = Counter(key for batch in batches for key in {row["label"] for row in batch})
    remaining = class_groups.copy()
    for batch in batches:
        counts = Counter(row["label"] for row in batch)

        def change(split):
            required = sum(
                1 for key in counts if class_groups[key] >= len(SPLITS) and not running[split][key]
                and remaining[key] <= sum(not assigned[key] for assigned in running.values())
            )
            unavailable_in_train = sum(1 for key in counts if remaining[key] == 1 and not running["train"][key])
            deviation = sum(n * (2 * (running[split][key] - totals[key] * SPLITS[split]) + n) / totals[key]
                            for key, n in counts.items())
            return (-unavailable_in_train if split == "train" else 0, -required, deviation)

        split = min(SPLITS, key=change)
        running[split].update(counts)
        remaining.subtract(counts.keys())
        name = digest(batch[0]["path"].encode())[:20]
        for row in batch:
            row.update(group=name, split=split)
    return running, sorted((len(batch) for batch in batches), reverse=True), class_groups


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=Path("DataSet"))
    parser.add_argument("--output", type=Path, default=Path("data/dataset"))
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--seed", type=int, default=44)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    pending = list(args.dataset.rglob("*.crdownload"))
    if pending:
        raise SystemExit(f"Download still in progress: {pending}")
    archive = args.dataset / "archive.zip"
    root = args.dataset / "Freshness44"
    with zipfile.ZipFile(archive) as zipped:
        members = {}
        for info in zipped.infolist():
            parts = Path(info.filename).parts
            if not info.is_dir() and parts[0] == "Freshness44" and Path(info.filename).suffix.lower() in EXTENSIONS:
                rel = Path(*parts[1:]).as_posix()
                if rel in members or ".." in parts or len(parts) < 3:
                    raise ValueError(f"Unsafe or duplicate archive entry: {info.filename}")
                members[rel] = info
        if not root.is_dir():
            print("Verifying ZIP before extraction", flush=True)
            bad = zipped.testzip()
            if bad:
                raise ValueError(f"Archive CRC mismatch: {bad}")
            for member in members.values():
                zipped.extract(member, args.dataset)
        local = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and p.suffix.lower() in EXTENSIONS}
        print(f"ZIP image entries: {len(members)}. Extracted image files: {len(local)}.", flush=True)
        if local != members.keys():
            raise ValueError(f"Archive/tree disagree. Missing: {sorted(members.keys()-local)[:10]}; extra: {sorted(local-members.keys())[:10]}")
        entries = [(name, root / name, members[name], archive) for name in sorted(members)]
        with ThreadPoolExecutor(max_workers=args.workers) as workers:
            records = []
            for row in workers.map(inspect, entries, buffersize=args.workers * 4):
                records.append(row)
                if len(records) % 5000 == 0:
                    print(f"Decoded and checked {len(records)}/{len(entries)} images", flush=True)
    mismatched = [r["path"] for r in records if not r.get("archive_match")]
    if mismatched:
        print(f"{len(mismatched)} extracted image(s) differ from the ZIP. Using verified ZIP bytes for those images.", flush=True)
    unreadable = [r for r in records if "error" in r]
    rows = [r for r in records if "error" not in r]
    labels = {name: label(name) for name in sorted({r["label"] for r in records})}
    print(f"Grouping {len(rows)} readable images by exact hashes, near hashes and filenames", flush=True)
    groups, conflicts, stats = group(rows)
    counts, sizes, class_groups = assign(rows, groups, conflicts, args.seed)
    manifest = [{"path": row["path"], **labels[row["label"]], "label": row["label"],
                 "sha256": row["sha256"], "group": row.get("group"), "split": row.get("split", "excluded"),
                 **({"archive_fallback": True} if row.get("archive_fallback") else {})}
                for row in rows]
    report = {
        "source": SOURCE, "publication": PAPER, "license": "CC BY-SA 4.0 (Kaggle metadata)",
        "published_images": 53616, "published_produce_types": 22,
        "archive_bytes": archive.stat().st_size, "archive_image_entries": len(members),
        "extracted_image_count": len(records), "extracted_entries_match_zip_crc_and_size": not mismatched,
        "extracted_archive_mismatch": mismatched,
        "extracted_unreadable": [error for path in mismatched if (error := extracted_error(root, path))],
        "readable_images": len(rows), "unreadable_images": len(unreadable), "unreadable": unreadable,
        "produce_types": len({value["produce"] for value in labels.values()}),
        "archive_class_counts": dict(Counter(r["label"] for r in records)),
        "readable_class_counts": dict(Counter(r["label"] for r in rows)),
        "duplicates": stats, "split_seed": args.seed, "target_split_fractions": SPLITS,
        "split_counts": {split: sum(counter.values()) for split, counter in counts.items()},
        "split_class_counts": counts, "excluded_images": sum(row["split"] == "excluded" for row in manifest),
        "largest_groups": sizes[:20], "eligible_group_counts_by_class": class_groups,
        "classes_missing_from_split": {split: sorted(labels.keys() - counter.keys()) for split, counter in counts.items()},
    }
    publish(args.output / "class-map.json", labels)
    publish(args.output / "manifest.json", manifest)
    publish(args.output / "audit.json", report)
    print(json.dumps({k: report[k] for k in ("extracted_image_count", "readable_images", "unreadable_images",
                                             "produce_types", "duplicates", "split_counts",
                                             "classes_missing_from_split")}, indent=2), flush=True)


if __name__ == "__main__":
    main()
