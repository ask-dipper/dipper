# Synthetic D2C data for Acme

`python -m acme_seed.load <folder>` creates or replaces a local DuckLake in `<folder>` with synthetic data shaped after Pipelines' published staging schemas, spanning from `2024-11-01` through today with seasonal cycles, holiday spikes, Loop Returns, Shopify catalog/customers/discounts/inventory, and Meta, Google, and TikTok Ads.

[`staging-contract.json`](staging-contract.json) records the table and column shapes for Acme's 15 sources from Pipelines (synced via `pnpm acme:sync-contract` against a sibling `pipelines` checkout and checked with `pnpm acme:sync-contract --check`). Neither the demo nor Dipper needs a Pipelines checkout or source credentials at runtime.
