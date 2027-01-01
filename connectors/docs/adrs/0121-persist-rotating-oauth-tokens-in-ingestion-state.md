# 0121: Persist rotating OAuth tokens in ingestion state

Date: 2026-12-27

## Status

Accepted by the owner on 2026-12-27. Extends
[0058](0058-sources-are-orchestrator-agnostic.md) and
[0091](0091-encrypt-source-settings-for-ingestion.md).

## Context

Some APIs (such as Patreon, QuickBooks Online and Xero) use OAuth 2.0 with
single-use rotating refresh tokens: exchanging a refresh token returns a new
access token and a new refresh token, and immediately invalidates the previous
refresh token.

Existing OAuth connectors in Dipper Connectors rely on static credentials
(client credentials, JWT bearer keys, or non-rotating refresh tokens) that
ingestion trades in memory without mutating stored secrets. Two rules shape how
rotating tokens must work here:

- Under [ADR 0091](0091-encrypt-source-settings-for-ingestion.md),
  `ANALYTICS_SOURCE_SECRETS_ROOT` holds encrypted files whose saved contents
  writers (such as Dipper) can replace but cannot decrypt, and is mounted
  read-only in ingestion. Ingestion never rewrites settings files, avoiding
  both a wider write boundary and write races with the form or UI that
  provisions them.
- Under [ADR 0058](0058-sources-are-orchestrator-agnostic.md), Dipper
  Connectors runs standalone without depending on Dipper or an external OAuth
  broker.

In addition, concurrent refreshes against the same single-use refresh token
race—for example across `dlt` `parallelized=True` worker threads inside one
process, across sibling `WindowedSource`s that share one settings file, across
per-table jobs ([ADR 0081](0081-give-each-google-sheets-tab-its-own-job.md)),
or across standalone/custom-orchestrator runs. The first refresh burns the old
token and the second fails with `invalid_grant` or clobbers the newer token,
forcing a person to re-authorize the source.

## Decision

Scope this mechanism to standard library connectors (not seccomp-isolated
client pipes under [ADR 0092](0092-restrict-system-calls-in-python-pipe-processes.md)).
Keep `<settings_stem>.json` (`<connector>.json` or
`<connector>_<connection>.json`) in the read-only
`ANALYTICS_SOURCE_SECRETS_ROOT` as the **seed credential**: it holds the OAuth
client settings and the initial `refresh_token` written by a person or an
external OAuth flow (no optional initial `access_token`; run 1 refreshes from
the seed). Dagster definition-load checks (`require_files`) validate only the
seed settings file and never read or refresh persisted token state.

Persist rotated OAuth tokens in ingestion's own writable state directory under
`<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/<settings_stem>/<environment>/`,
keyed by the **settings file stem** (`<connector>` or
`<connector>_<connection>`) rather than individual `WindowedSource` names so
sibling sources sharing one credential share one token state and lock, and
per-source `source_drop` does not delete a sibling source's live token. Manage
this through one shared helper in `analytics_ingestion.kit` exposing a `dlt`
REST auth adapter:

- **Fail-closed encryption at rest and domain separation.** Require encrypted
  token state (`oauth_token.jwe`) whenever `ANALYTICS_SOURCE_KEY_PATH` is set,
  `ANALYTICS_SOURCE_SECRETS_ROOT/source-settings.pub` exists (or is a
  symlink), or `oauth_token.jwe` already exists—matching
  [ADR 0091](0091-encrypt-source-settings-for-ingestion.md) and
  `kit.source_encryption`. Refuse plaintext `oauth_token.json` when encrypted
  mode is active, reject missing or mismatched keys, and verify the private
  key sits outside both `ANALYTICS_SOURCE_SECRETS_ROOT` and
  `ANALYTICS_INGESTION_STATE_ROOT`. Encrypt with `RSA-OAEP-256` and `A256GCM`
  using a distinct protected header `typ` (`oauth-token-v1+jwe`), authenticating
  `(settings_stem, environment)` inside the payload. Derive the RSA public key
  in memory from the mounted private key so ingestion needs no extra key mount
  and no write access to `ANALYTICS_SOURCE_SECRETS_ROOT`. On read, require a
  regular non-symlink file with `st_nlink == 1` and mode `0o600`. Only in
  unencrypted standalone mode (neither key nor `oauth_token.jwe` present)
  store `oauth_token.json` with mode `0o600`.
- **Seed fingerprint and automatic re-authorization.** Store the SHA-256
  digest of the canonical `(client_id, refresh_token)` seed tuple alongside
  `{access_token, refresh_token, expires_at}` in the state file. Exclude
  `client_secret` from the digest so rotating a client secret in place does
  not discard a valid rotated refresh token. Whenever the digest differs from
  the current settings file—meaning a person or Dipper saved newly authorized
  credentials—discard the stale state file and refresh from the new seed.
- **Thread- and process-safe locking and durable atomic writes.** Guard every
  check-and-refresh with **both** an in-process `threading.Lock` (keyed by
  canonical lock path, covering `dlt` `parallelized=True` threads) **and** a
  fresh-fd advisory file lock (`oauth_token.lock` via `fcntl.flock`). Re-read
  the state file after acquiring both locks so a waiting thread or process
  adopts a token just refreshed by another caller. Write updates to a unique
  temporary file in the same directory created with mode `0o600` upfront,
  `fsync` the file, commit with `os.replace`, and `fsync` the parent
  directory.
- **Lazy refresh, 401 handling and non-retryable terminal errors.** Refresh
  ahead of `expires_at` with a short safety buffer, including mid-run during
  long backfills. If a data request receives HTTP 401 before `expires_at`,
  perform at most one lock-guarded refresh-and-retry (skipping refresh if
  another caller already rotated the token). Do not blindly retry a timed-out
  or 5xx token-refresh POST against a single-use refresh endpoint. Raise a
  dedicated terminal OAuth error on `invalid_grant` or a revoked/expired
  refresh token: bypass HTTP retries, unwrap it from `PipelineStepFailed` in
  `kit.windowed`, and raise with `allow_retries=False` in `kit.partitioned` so
  Dagster's retry policy never retries a burned token. Exclude all token
  values and raw provider payloads from errors and logs, and name the source
  so the operator knows to re-authorize it.

## Consequences

- Dipper Connectors remains self-contained and runs without Dipper or a
  separate token broker. Dipper (or any caller) can later add an interactive
  OAuth connect flow that writes the new seed into `<settings_stem>.json`
  through the existing ADR 0091 path.
- `ANALYTICS_SOURCE_SECRETS_ROOT` stays read-only in ingestion, and credential
  writers never race with token rotation.
- `<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/` holds live credential state for
  rotating-OAuth sources. Wiping that directory, replacing a host/volume
  ([lake-backup.md](https://github.com/ask-dipper/dipper/blob/connectors-v12.0.0/connectors/docs/lake-backup.md) does not back up `ingestion-state`), or
  running an ADR 0091 RSA key rotation ([encrypted-source-settings.md](../encrypted-source-settings.md))
  invalidates the persisted token while the earlier seed in
  `<settings_stem>.json` has already been burned, requiring the operator to
  re-authorize each rotating-OAuth source. (Deleting a source via
  `source_drop` leaves `_oauth/` intact when sibling sources still use the
  credential; clean up `_oauth/<settings_stem>/` only when no enabled source
  references that settings file.)
- A hard crash (`SIGKILL`, OOM, power loss) or network drop *after* the
  upstream provider burns the old refresh token and *before* `os.replace` +
  `fsync` completes is irreducible with single-use refresh tokens and requires
  manual re-authorization.
- In encrypted deployments (ADR 0091), `oauth_token.jwe` is unreadable to
  `transformations` because only `ingestion` mounts `ANALYTICS_SOURCE_KEY_PATH`.
  In unencrypted standalone local Compose (`deploy/compose/local.yaml`),
  `transformations` mounts `ingestion-state` read-only under the same UID
  (`10001`), so plaintext `oauth_token.json` is not isolated from dbt; use
  encrypted mode wherever isolation from `transformations` is required.
- File locking assumes concurrent runs for one credential share
  `ANALYTICS_INGESTION_STATE_ROOT` on one host or shared POSIX filesystem.
  Scaling one source's ingestion across hosts without shared locking requires
  moving the lock and encrypted token blob into a shared store (such as
  Postgres) behind the same `kit` interface.
- Existing non-rotating connectors are unchanged; only sources whose upstream
  APIs rotate refresh tokens opt into the helper.
