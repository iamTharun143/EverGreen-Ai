# FreshFlow AI

FreshFlow tracks produce from receiving and visible-condition inspection through batch inventory, receipts, returns, supplier claims, and waste. The retail interface and receipts support English and Tamil independently. Staff confirm any inventory change.

## Run locally

Requires Node.js 24 and Python 3.14. The local retail API uses a SQLite ledger on loopback. Each new ledger starts with Apple 10 kg, Tomato 20 kg, Potato 7 kg, Brinjal 5 kg, and Orange 9 kg.

```powershell
npm ci
npm run build
$env:FRESHFLOW_LOCAL = '1'
npm start
```

Open [FreshFlow AI](http://127.0.0.1:3000). Install the Python dependencies in a virtual environment, then run the separate model service.

```powershell
py -3.14 -m venv ai/.venv
& ai/.venv/Scripts/python.exe -m pip install -r ai/requirements.txt
& ai/.venv/Scripts/python.exe -m uvicorn service:app --app-dir ai --host 127.0.0.1 --port 8000
```

When a model release is unavailable, the service returns manual review. Brinjal and other unsupported types always use manual inspection. Sample evaluations make no changes to the ledger. Local example photography can be placed at `public/assets/market.jpg` and `public/assets/tomato.jpg`. These image files, private uploads, logs, and model checkpoints are ignored by Git.

## Dataset and training

Use [Freshness44 on Kaggle](https://www.kaggle.com/datasets/siavash93/freshness44) under CC BY-SA 4.0. Keep the downloaded `archive.zip` in `DataSet`. The [dataset paper](https://doi.org/10.3390/s25195955) reports 53,616 images, 22 source produce names, and 44 labels, including separate Grape and Grapes labels. Retain both names in the manifest. Brinjal is a catalog item and uses manual inspection.

```powershell
py -3.14 -m zipfile -t DataSet/archive.zip
& ai/.venv/Scripts/python.exe -m pip install torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu130
& ai/.venv/Scripts/python.exe -c "import torch; print(torch.cuda.get_device_name())"
& ai/.venv/Scripts/python.exe ai/benchmark.py
```

The audit records archive membership, CRC checks, readable images, class counts, SHA-256 byte and pixel duplicates, near duplicates, and inferred capture groups. A near pair has a Hamming distance of at most four between 64-bit difference hashes and six between 64-bit average hashes, excluding identical decoded pixels. Grouping also uses identifiable augmentation filenames and timestamp bursts up to 15 seconds apart. These are heuristics and cannot establish item identity from arbitrary filenames. Connected groups with conflicting exact pixels are excluded. The reproducible split targets 70% train, 15% validation, and 15% test, weighted to preserve class counts where group sizes allow. See `data/dataset/audit.json`, `class-map.json`, and `manifest.json`. Training augmentation is applied after splitting.

The [measured audit](ai/freshness44-audit.json) records the leakage-checked manifest hash and per-class split coverage. Ten source labels have no validation examples and ten have no test examples under the grouped split. Validation macro F1 and final test measurements will describe the represented subset. Additional independent photos are needed to measure the missing labels.

The first round uses 224-pixel inputs, RTX 4060 CUDA AMP, batch size 24, a common three-epoch budget, and early stopping after two consecutive epochs without validation macro F1 improvement. Completed epochs are resumable. The baseline CNN and four pretrained backbones use the same label split and staff-selected produce input. The best single-head backbone is also trained with a produce classification head. Scorecards are saved per run, with comparison across runs by validation macro F1, rotten predictions labeled fresh, and batch-one CPU latency. Abstention chooses the fewest rotten-as-fresh predictions at or above 80% validation coverage and breaks ties by coverage.

On an approved Linux CUDA host, use the virtual environment's `bin/python` with the same benchmark command and dataset paths. Use the official PyTorch wheel index that matches the installed driver. The benchmark also writes to `data/logs/pipeline.log`.

Review validation evidence before running larger-input experiments or choosing a release. Use `ai/select_model.py` for validation comparison and `--lock <completed-run>` to freeze the checkpoint and decision threshold. Then run `ai/train.py --lock ai/checkpoints/release/model-lock.json` once for final evaluation. Add `--shop-manifest <path>` for genuine shop photos listed as JSON records with `path`, `produce`, and `condition`. Paths are relative to the external manifest. Keep that set out of training and threshold tuning.

The model assesses visible condition. Staff make the batch decision. Windows Code Integrity currently blocks the installed CUDA PyTorch DLL on this PC, so there are no measured model results or release checkpoint yet.

## Deploy

The versioned Supabase migration provisions the staff ledger and private `freshflow-inspections` bucket. Hosted Express uses a server-side PostgreSQL connection and verifies Supabase Auth users. Set the authenticated user's server-managed `app_metadata.freshflow_staff` to `true` before granting access. Pass a server-only Storage key and keep runtime secrets out of the static frontend. See [.env.example](.env.example).

Build Express with `Dockerfile.retail` and FastAPI with `ai/Dockerfile` from the repository root. Mount the winning model release at `/models`. Configure the same private model key on both services and set the FastAPI URL on Express. Set the allowed frontend origin and QR destination on Express to the published Pages URL.

The Pages workflow builds `dist` with Tailwind CLI and publishes it through GitHub Actions. Set the GitHub repository variable `FRESHFLOW_API_URL` to the HTTPS Express URL. Optional repository variables `FRESHFLOW_MARKET_PHOTO_URL` and `FRESHFLOW_SAMPLE_PHOTO_URL` can point to separately hosted images. The sample host must permit cross-origin reads from the frontend.

## Verify

```powershell
npm test
npx playwright install chromium
npm run test:browser
```

The tests use isolated local ledgers. The browser suite checks staff confirmation, receiving and manual photo inspection, reinspection, label and receipt print actions, checkout, returns, waste, claims, scorecards, reports, independent feedback review, and Tamil mobile navigation. Speech tests mock recognition and playback callbacks. Actual microphone recognition and installed Tamil voices depend on the browser and OS. Set `FRESHFLOW_TEST_FASTAPI=http://127.0.0.1:8000` when running the browser suite to exercise the local Express-to-FastAPI connection.
