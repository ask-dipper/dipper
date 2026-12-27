File: `postscript_prequel.json`.

Use a dedicated Prequel export for one Postscript account. This is not the
[Postscript API](postscript.md) key. Create a [Google service
account](google-service-account.md), grant it Storage Object Viewer (list and
get) only on the export bucket, and enter its JSON key as `service_account`
in the source key form. The two hosts are storage.googleapis.com and
oauth2.googleapis.com.

- `bucket`: bucket name only, without a URL.
- `prefix` (optional): export root, for example `exports/sms`, without
  leading or trailing slashes. Omit for a dedicated bucket root. A prefix
  limits loader reads, not the service account's permissions.
- `include_private` (optional): blank or `no` keeps private columns null;
  enter `yes` only after explicit approval. The form takes text, not a JSON
  boolean. Restrict access to the bucket, warehouse, temporary disk and
  ingestion state even when private columns are off. The downloaded file
  itself contains every vendor column.

Do not switch accounts, paths or privacy profiles in place. See
[history and rebuilds](../sources/postscript-prequel.md).
