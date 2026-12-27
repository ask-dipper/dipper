# Klaviyo credentials

File: `klaviyo.json`.

```json
{"api_key": "pk_..."}
```

`api_key` is a private API key. Optional settings shape the load:
`conversion_metric_id` (without it, the account's one metric named Placed
Order is used), `excluded_metric_ids`, comma-separated metrics whose
events are not loaded, such as a bulk sync, and `excluded_list_ids`,
comma-separated lists whose members are not loaded. Use `included_metric_ids`
instead of `excluded_metric_ids` to name only the metrics to load.
`event_readers`, `event_slices_per_reader` and `profile_readers` default to `"1"`; see
[parallel reads](../sources/klaviyo.md#how-it-reads) before raising them.

## Getting the key

Who: a Klaviyo user with the Owner, Admin or Manager role.

1. In Klaviyo, open Settings > API keys and click Create Private API Key.
2. Name it, for example `dipper-connectors`, and choose Read-only Key. That
   grants every scope the source reads: `accounts:read`, `metrics:read`,
   `campaigns:read`, `flows:read`, `lists:read`, `segments:read`,
   `profiles:read` and `events:read`.
3. Copy the key; Klaviyo shows it once.

Both profile modes use `profiles:read`, including the existing
`subscriptions` field. No write grant is needed. If Klaviyo refuses the
read, check the key’s scope before retrying. Choose the profile mode in
[the source block](../sources/klaviyo.md#settings), not in the key file.

## Optional audience reports

Only `klaviyo_audience` needs `forms:read`. It also requires `accounts:read`,
`segments:read` and `lists:read`. Check all four scopes on the saved key
in Klaviyo before enabling it. A saved key alone does not prove access.
If a restricted key lacks a scope, create one for the same account with
the additional access and all permissions the existing loads use. In the
secure key form, preserve existing optional settings when replacing the
shared key. Never paste it into chat. Run a regular audience refresh and
check for permission errors before scheduling it.
