# Squarespace credentials

File: `squarespace.json`.

```json
{"api_key": "..."}
```

`api_key` is a Squarespace API key for one site. The source sends it to
`api.squarespace.com` as a bearer token and only reads.

## Getting the key

Who: an owner or administrator of the brand's Squarespace site. The site
needs a plan with API access, such as Commerce Advanced.

1. In the site's admin, open **Settings > Advanced > Developer API Keys** and
   choose **Generate Key**.
2. Give it a name and read-only access to **Orders**, **Transactions**,
   **Products**, **Inventory**, **Contacts** and **Discounts**.
3. Copy the key at once: Squarespace shows it once.

A key's permissions cannot be changed later. If a load answers 403 for one
list, make a new key with that permission and replace this one. Every caller
using a key shares its limit of 300 requests a minute.
