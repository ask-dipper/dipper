# Northbeam touchpoints credentials

File: `northbeam_touchpoints.json`.

- `bucket`: the Google Cloud Storage bucket name without a scheme or path.
- `prefix`: the exact relative folder including its trailing slash, for example
  `exports/journeys/`, or the full file prefix `exports/journeys/touchpoints-report-`.
  For files at the root use `touchpoints-report-`. No wildcard or parent traversal.
- `service_account`: a Google service account JSON key object, not its path.
  Ask the bucket administrator for a dedicated service account with Storage
  Object Viewer on the report bucket (list and get only). In Google Cloud IAM,
  select that account, then Keys → Add key → Create new key → JSON. Protect
  the download and enter it only in the key form or protected settings file.

The reader uses the read-only storage scope. It exchanges the key's signed
assertion at `oauth2.googleapis.com` and reads from `storage.googleapis.com`.
It does not use ambient credentials or the Northbeam API key. Use a dedicated
bucket or folder. Do not switch datasets in place: remove the source and its
data before pointing it at a different export.
