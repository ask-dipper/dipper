# PayPal POS credentials

File: `paypal_pos.json`.

```json
{"client_id": "...", "api_key": "..."}
```

`api_key` and `client_id` belong together. The source trades them at
`oauth.zettle.com` for a token that lasts two hours, and sends the token to
`purchase.izettle.com` and `finance.izettle.com`. It only reads.

## Getting the key

Who: the owner of the merchant's PayPal POS account. PayPal POS was called
Zettle, and its site still is `my.zettle.com`.

1. Open [this link](https://my.zettle.com/apps/api-keys?name=Dipper&scopes=READ:PURCHASE%20READ:FINANCE),
   which chooses the two scopes the source needs, `READ:PURCHASE` and
   `READ:FINANCE`. The page is also under **Integrations > API Keys**.
2. Enter the account's password and choose **Create key**.
3. Copy the API key and the client ID.

The key works until the owner deletes it. With only these scopes it can't
change anything in the account.
