# Square credentials

File: `square.json`.

```json
{"access_token": "..."}
```

`access_token` is the production access token of an application in one Square
account. The source sends it to `connect.squareup.com` as a bearer token.

**This token has full access to the Square account.** Square has no read-only
one. The source only reads: it sends GETs, and one POST that searches orders.

## Getting the token

Who: the owner of the seller's Square account.

1. Sign in to the [Square Developer Console](https://developer.squareup.com/apps)
   with the seller's Square account, and create an application.
2. Open it, choose **Production**, then **Credentials**.
3. Copy the **Production access token**.

The token works until someone replaces it on the same page. Replacing it also
cuts off the old one.
