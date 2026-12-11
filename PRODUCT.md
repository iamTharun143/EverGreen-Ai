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

| Requirement | Status at audit |
| --- | --- |
| Confirmed opening stock | Saved in `inventory.json`. Apples 10 kg, tomatoes 20 kg, potatoes 7 kg, brinjal 5 kg, and oranges 9 kg. Nine additional produce items have no confirmed stock count. |
| Data storage | Initial Node.js module supports a local SQLite database and has a PostgreSQL connection path. Live Supabase connectivity, Auth, private photo storage, and shop-access rules remain pending. |
| Purchasing, batch receiving, and stock audit | Pending. Record suppliers, delivery quantity and unit cost, photos, accepted/held/rejected quantities, staff decisions, and stock movements. |
| Reinspection and Review Today | Pending. Keep inspection history and surface aging, slow-moving, or held batches with the reason and staff actions. |
| Checkout and stock corrections | Pending. Sell by weight or count, save a receipt and stock deduction in one transaction, support partial returns and corrections, and print receipts in the chosen language. |
| Supplier claims, waste, and margin | Pending. Attach photo evidence, track credits and replacements, record write-off quantity and reasons, and report stock cost lost and gross margin. |
| CNN and Python API | Pending. Use [Freshness44](https://www.kaggle.com/datasets/siavash93/freshness44) from the local `DataSet` directory. The paper reports 53,616 images across 22 produce types. Verify the completed archive, class inventory, and licensing. Compare a custom CNN baseline, ResNet, EfficientNet, and complementary models on one leakage-controlled split. Test on held-out shop photos, handle uncertain results, and serve predictions through FastAPI. Brinjal remains available for manual inspection. |
| Tamil and English across the whole system | Pending. Translate all screens, labels, validation and error messages, reports, and receipts. Support product names and units in both languages. |
| Voice-assisted AI | Pending. Support inspection commands, spoken results, replay, and note dictation in Tamil and English. Staff review transcriptions and confirm changes to retail records. |
| Demo data and images | Two image assets exist. Sample-photo inspection and meaningful demo screen states remain pending. Only confirmed business data may populate inventory, sales, claims, and reports. Sample inspections must leave those records unchanged. |
| Premium UI and working controls | Direction recorded in `DESIGN.md`. Responsive frontend, translations, accessibility checks, and end-to-end verification of each visible control remain pending. |
| Frontend build and hosting | Tailwind CLI is installed as a development dependency. Plain HTML, CSS, and JavaScript frontend, build scripts, Git version control, GitHub Actions and GitHub Pages setup, and deployment of Express and FastAPI remain pending. Vite is excluded. |
| Follow-up features | Pending. Purchase suggestions, batch QR labels, supplier scorecards, and staff feedback for reviewed model retraining. |

Batch-specific markdown approval tied to billing was removed from the agreed feature set.
