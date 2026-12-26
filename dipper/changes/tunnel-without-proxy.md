- `pnpm dipper host setup <client> --url <address> --tunnel <file>` serves a client through Cloudflare Tunnel with
  no other proxy in between. `DIPPER_CLIENT_IP_HEADER` names the header Dipper reads a visitor's address
  from, such as `cf-connecting-ip`. Unset, it still reads `X-Forwarded-For`
  ([how](../docs/public-hosting.md#route-only-this-workspace)). Upgrade step: none.
