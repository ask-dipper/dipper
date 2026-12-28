# Gumroad credentials

File: `gumroad.json`.

```json
{"access_token": "..."}
```

`access_token` is a Gumroad OAuth 2.0 access token with the `view_profile`,
`view_sales` and `view_payouts` scopes (included in Gumroad's Read only
token). The source sends it as `Authorization: Bearer <access_token>` to
`api.gumroad.com` and only reads.

## Getting the token

Who: the Gumroad account owner.

1. In Gumroad, open **Settings > Advanced > Applications**.
2. Create an application (any local redirect URI such as `http://127.0.0.1`
   works when generating a personal access token).
3. Under that application, click **Generate access token** with **Read only**
   access (which grants `view_profile`, `view_sales` and `view_payouts`).
4. Copy the generated token into `gumroad.json`. Gumroad personal access
   tokens do not expire unless revoked in Settings.
