# BILL credentials

File: `bill.json`.

```json
{"dev_key":"...","organization_id":"...","username":"...","password":"..."}
```

Use an AP organization enabled for [developer-key login](https://developer.bill.com/reference/login)
in [production](https://developer.bill.com/docs/get-started-in-production).
Have the organization administrator provision a dedicated read-only user.
Grant only view access to the selected vendors, bills and associated documents,
including download if importing spreadsheets. Do not grant payment, approval,
edit, banking or administrator rights. Check actual permissions with the
administrator: filtering by vendor is not an authorization boundary.

Use that user's login email and password, the production developer key
issued by BILL and the corresponding organization ID. Keep all four in
the protected source settings form or file, never in chat or client YAML.
No sandbox credentials, Accountant Console tokens, partner impersonation,
OAuth-only accounts, Spend & Expense tokens or interactive MFA flows.
Do not disable MFA to make a load work.

Only `https://gateway.prod.bill.com` receives credentials. The connector
posts to `/connect/v3/login`, checks the returned organization, then only
uses GET. List calls carry the developer key and session ID. A download
gets only the session ID. Sessions expire at BILL. Other download origins,
including storage hosts, and all redirects are refused.
