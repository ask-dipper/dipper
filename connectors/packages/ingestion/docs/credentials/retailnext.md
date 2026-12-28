# retailnext.json

In RetailNext, a subscription admin can create a read-only token under
**Admin Settings → System Access Tokens**. Give it location and traffic
read access for all intended stores. See [Authentication](https://retailnext.atlassian.net/wiki/spaces/PUBLICDOCS/pages/174817482/API).

- `subscription`: the single DNS label before `.api.retailnext.net`, not
  a URL. Verify the resulting hostname before entering keys.
- `access_key` and `secret_key`: the two parts of the system access token.
- `time_zone`: IANA zone for the cutoff of the latest complete half hour.
  Each active store needs its own IANA zone in RetailNext.
- `open_time`, `close_time`: daily HH:MM in each store’s local time, at minutes 00 or 30.
  Closing must be later; 24:00 means end of day. Use hours that avoid
  clock changes. See [coverage and recovery](../sources/retailnext.md).
