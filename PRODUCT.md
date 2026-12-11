# FreshFlow AI

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

HTML, CSS, JavaScript modules and Tailwind CLI. Node.js and Express handle retail operations, Supabase PostgreSQL persists shared shop data, and FastAPI serves the PyTorch CNN. The frontend runs without Vite.

## Users

Produce receivers, cashiers and shop managers in supermarkets, grocery shops, wholesalers and distributors.

## Product Purpose

Trace each produce delivery from visual inspection through acceptance, billing, supplier claims and write-offs. Respect staff decisions and preserve audit history.

## Capabilities and Constraints

Fruits and vegetables only. Staff confirm inventory changes. Sample inspection images do not create business data. Visible condition is the scope of the CNN. Tamil and English cover the interface and inspection voice workflows.

## Project identity and scope

- Academic title — AI-Powered Retail Billing, Inventory Quality Assessment and Intelligent Food Waste Prevention System Using Deep Learning.
- Final-year project and potential commercial product for Vcretix Technology. Intended for supermarkets, fruit and vegetable shops, grocery stores, wholesalers, and food distributors.
- Use a regular phone camera for visual inspection. No IoT or specialized shop hardware is required. Train with PyTorch and CUDA when a compatible GPU is available.
- The CNN assesses visible condition in sample photos. Staff decide what can enter saleable inventory. Exact shelf-life prediction and food safety certification are outside the scope.

## Requirements and implementation status

| Requirement | Verification status on 12 December 2026 |
| --- | --- |
| Confirmed opening stock | Saved in `inventory.json`. Apples 10 kg, tomatoes 20 kg, potatoes 7 kg, brinjal 5 kg, and oranges 9 kg. Nine additional produce items have no confirmed stock count. |
| Data storage | SQLite is verified locally. The live Supabase migration, ledger, access restrictions and private photo bucket are verified. Production Express connectivity, staff sign-in and authenticated photo handling are pending. |
| Purchasing, batch receiving, and stock audit | Local workflows support suppliers, delivery quantity and unit cost, photos, accepted/held/rejected quantities, staff decisions and stock movements. |
| Reinspection and Review Today | Local workflows retain inspection history and surface aging, slow-moving and held batches with reasons and staff actions. |
| Checkout and stock corrections | Local workflows sell by weight or count, save receipts and stock deductions together, support partial returns and corrections, and print receipts in the chosen language. |
| Supplier claims, waste, and margin | Local workflows support photo evidence, credits and replacements, write-offs and their reasons, stock cost lost and gross margin. |
| CNN and Python API | Six models were compared on a grouped split of [Freshness44](https://www.kaggle.com/datasets/siavash93/freshness44). The locked MobileNetV3 Large release completed held-out and independent market-photo evaluation. Trained predictions, low-confidence review and manual inspection for Brinjal were verified through the local app. See [measured results](README.md#dataset-and-training). |
| Tamil and English across the whole system | The interface, product names, units, messages, reports and receipts support both languages. Automated browser checks cover Tamil mobile navigation and Tamil receipts. |
| Voice-assisted AI | Inspection commands, spoken results, replay and editable note dictation are implemented. Automated tests exercise the speech callbacks. Live microphone recognition and Tamil playback are awaiting a device check. |
| Demo data and images | Licensed demo photos and credits are live on GitHub Pages. Local tests verify that sample inspection leaves shop records unchanged. Only confirmed business data populates the ledger. |
| Premium UI and working controls | The responsive interface follows `DESIGN.md`. Retail and browser suites pass, and an automated accessibility scan covered 18 English desktop and Tamil mobile screen views. |
| Frontend build and hosting | The plain HTML, CSS and JavaScript frontend builds with Tailwind CLI and is live on GitHub Pages. Hosted Express and FastAPI and the frontend’s production API URL are pending. |
| Follow-up features | Purchase suggestions, batch QR labels, supplier scorecards and independently approved feedback are available locally. The private feedback export feeds future training runs. |

Batch-specific markdown approval tied to billing was removed from the agreed feature set.
