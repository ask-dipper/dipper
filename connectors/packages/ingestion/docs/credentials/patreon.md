# Patreon credentials

File: `patreon.json`.

```json
{
  "client_id": "...",
  "client_secret": "...",
  "refresh_token": "..."
}
```

`client_id` and `client_secret` identify your Patreon OAuth 2.0 application
on `www.patreon.com`. `refresh_token` is the initial OAuth refresh token
(seed credential) used on the first load; ingestion exchanges it for an
access token and persists rotated refresh tokens under
`<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/patreon/<environment>/`
([ADR 0121](../../../../docs/adrs/0121-persist-rotating-oauth-tokens-in-ingestion-state.md)).

## Getting the credentials

Who: the Patreon campaign owner.

1. Open the [Patreon Client Portal](https://www.patreon.com/portal/registration/register-clients)
   and create an API v2 client (or open your existing client).
2. Copy **Client ID**, **Client Secret**, and **Creator's Refresh Token**
   into `patreon.json`. A Creator's Refresh Token automatically carries full
   scopes for your own campaign (`campaigns`, `campaigns.members`,
   `campaigns.members[email]`, `campaigns.posts`).
3. If using a third-party OAuth authorization flow instead of a Creator's
   Refresh Token, request the `campaigns`, `campaigns.members`,
   `campaigns.members[email]` and `campaigns.posts` scopes.

## Re-authorizing

Patreon refresh tokens are single-use and rotate on each refresh. If
ingestion reports that re-authorization is required (or after wiping
`ingestion-state`), save a fresh `refresh_token` into `patreon.json`;
ingestion detects the new seed automatically on the next run. After rotating
the ADR 0091 RSA private key, also remove
`<ANALYTICS_INGESTION_STATE_ROOT>/_oauth/patreon/<environment>/oauth_token.jwe`
before the next run (the old file cannot be decrypted under the new key).
