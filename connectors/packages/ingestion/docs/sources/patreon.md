# Patreon

`analytics_ingestion.patreon` is a snapshot source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
for Patreon API v2 using rotating single-use OAuth 2.0 refresh tokens
([ADR 0121](../../../../docs/adrs/0121-persist-rotating-oauth-tokens-in-ingestion-state.md)).
The code location registers it when `client.yaml` lists `patreon`.

## What it loads

Dataset `raw_patreon`:

| Table | Content | Kind |
| --- | --- | --- |
| `campaigns` | Campaigns owned by the authorized creator, with currency, patron count and billing settings | Snapshot: read in full and replaced |
| `tiers` | Membership tiers sideloaded from `campaigns` (`include=tiers`) | Snapshot: read in full and replaced |
| `members` | Campaign members with `user_id`, `currently_entitled_tier_ids`, entitlement amounts, lifetime support and charge dates | Snapshot: read in full and replaced |
| `pledge_events` | Member pledge history events sideloaded from `members` (`include=pledge_history`) | Snapshot: read in full and replaced |
| `posts` | Posts published by each campaign, with visibility and entitled tier IDs | Snapshot: read in full and replaced |

Each table keeps only the columns declared in `patreon.tables`, with their
declared types. Patreon API v2 omits all attributes unless explicitly named
in `fields[<type>]`, so every field is requested explicitly. Monetary amounts
load in currency minor units (cents for most currencies). Shipping addresses,
creator notes, HTML post bodies, embed blobs and campaign thank-you messages
are not declared and never load. Times are UTC.

Patreon's public API v2 does not expose payouts, balances, platform fees or
net creator earnings, so no financial payout tables exist.

## How it reads

Coverage ends at the earlier of the UTC window end and the start of the read.

`source.PATREON` reads `https://www.patreon.com/api/oauth2/v2/` through dlt's
`RESTClient` with `JSONResponseCursorPaginator` following
`meta.pagination.cursors.next` via `page[cursor]`, keeping `fields[...]`,
`include` and `page[count]` on every page.
Authentication uses `kit.oauth.RotatingOAuth2Auth`: the first run trades the
seed `refresh_token` in `patreon.json` at `https://www.patreon.com/api/oauth2/token`
and persists rotated tokens under
`<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/patreon/<environment>/` (encrypted
with `oauth-token-v1+jwe` whenever ADR 0091 encryption is active). An
`invalid_grant` response raises `OAuthReauthRequired`, which Dagster marks
non-retryable (`allow_retries=False`) so a burned refresh token is never
retried.

Every resource uses `kit.schema.with_table`, so even an empty campaign
creates all five declared tables. Any caller loads it with
`kit.windowed.load(PATREON, env, (start, end), tables)`; it imports no
orchestrator and keeps no cursor.

## Late changes and deletes

Patreon API v2 provides no server-side date filters on campaigns, members,
posts or pledge events. Every table is a full-refresh snapshot replaced by
each load, so membership changes, tier edits, cancellations and deleted posts
land at their current state on every refresh.

## How it runs

In this repository, the reference Dagster consumer (`kit.partitioned`) runs
it in the `daily` lane:

- All five tables are unpartitioned snapshots; every run reads the selected
  tables in full.
- `patreon_load` is startable by hand and serialized on the `patreon`
  exclusive-resource tag.
- A `schedule` block adds `patreon_refresh_schedule` (stopped at first;
  `daily` or `weekly`).

## Settings

In `client.yaml`, under `sources.patreon`:

- `schedule.refresh`: optional; `daily` or `weekly`.

`patreon.json` in `ANALYTICS_SOURCE_SECRETS_ROOT` holds `client_id`,
`client_secret` and the initial `refresh_token`
([credentials](../credentials/patreon.md)). Local runs load
`<state root>/patreon/local/patreon.duckdb`.

## Known limits

- Patreon API v2 exposes no payouts, creator balances or fee breakdowns.
- Sideloaded `pledge_history` on large member lists may truncate older events
  per member; Patreon recommends webhooks for complete historical event logs.
- Wiping `ANALYTICS_INGESTION_STATE_ROOT/_oauth/patreon/` requires saving a
  fresh `refresh_token` in `patreon.json`. Rotating the ADR 0091 RSA private
  key additionally requires removing the old `oauth_token.jwe` before saving
  a fresh `refresh_token`.
