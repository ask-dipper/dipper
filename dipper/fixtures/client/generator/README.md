# Synthetic D2C data for Acme

`python -m acme_seed.load <folder>` creates or replaces a local DuckDB file, `warehouse.duckdb`, in `<folder>` with synthetic data shaped after Dipper Connectors' published staging schemas, spanning from `2024-11-01` through today with seasonal cycles, holiday spikes, Loop Returns, Shopify catalog/customers/discounts/inventory, and Meta, Google, and TikTok Ads.

US shipping destinations in [destinations.py](acme_seed/destinations.py) are synthetic choices from [2020 Census ZIP area and place intersections](https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.2020.html). Population weights favor larger markets, with stronger demand in selected outdoor markets. Some postal areas cross boundaries, and some addresses deliberately omit or contradict a field. When copying Acme, `scripts/acme-repo.ts` builds the same private ZIP and city/state match as `cube.join.add`; no order is assigned a metro in the generator.

[`staging-contract.json`](staging-contract.json) records the table and column shapes for Acme's 15 sources from Dipper Connectors (synced via `pnpm acme:sync-contract` from `connectors/` and checked with `pnpm acme:sync-contract --check`). Neither the demo nor Dipper needs Dipper Connectors or source credentials at runtime.
