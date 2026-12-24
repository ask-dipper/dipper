# Publish one Dipper workspace over HTTPS

Use one address for the app, its API, sign-in, consent and external MCP. In this example people
open `https://acme.askdipper.com` and add `https://acme.askdipper.com/mcp` in Claude. An operator
behind another HTTPS proxy can use `https://analytics.example.com` instead. Dipper doesn't need a
provider SDK. A private stack and `pnpm tunnel` for temporary development still work as before.

Start with synthetic data. Get the owner's approval for the host, identities, DNS, exposure and
withdrawal test. A successful health check is **not** permission to expose a real workspace.
Keep the operator inventory, accounts, addresses in actual use and private evidence off GitHub.

## Prepare the origin with routing off

1. Reserve an unused hostname in the operator inventory. Check the correct zone and account,
   existing records (including wildcards), other tunnel routes, TLS coverage and service ownership.
   Leave the website at the apex. Use one label under the zone for standard
   [Cloudflare certificate coverage](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/).
2. Follow [service setup](new-client.md#run-the-live-web-app-as-a-service) on the chosen release.
   Use a separate OS account, client repo, data directory, sign-in database, credentials, private
   ports and rollback point per workspace. Build the web app **and** MCP view. Never run two web
   writers against one data folder. Don't expose a dev server, `pnpm demo`, local fixture secrets,
   Docker, Cube, Postgres, the outbound proxy, Dagster or the warehouse. Keep SSH on the private
   network. The web process needs neither tunnel credentials nor the DNS API.
3. Set these **non-secret** values on the web service. Change the listener port for each stack:

   ```ini
   DIPPER_WEB_URL=http://127.0.0.1:5208
   DIPPER_PUBLIC_URL=https://acme.askdipper.com
   ```

   Public means HTTPS, with no path, credentials, query or fragment. It also disables the local
   picker and `?as=`, even over loopback. Only the private loopback listener can use HTTP. Leave
   it accessible locally for internal rendering. Never substitute the inbound Host or forwarded
   headers for the configured origin.
4. Provision an independent random `DIPPER_AUTH_SECRET` (at least 32 characters) and the stack's
   `DIPPER_AUTH_DATABASE_URL` with its [private password file](new-client.md#upgrade-the-sign-in-database).
   Set `DIPPER_GOOGLE_CLIENT_ID` and `DIPPER_GOOGLE_CLIENT_SECRET`, or `DIPPER_POSTMARK_TOKEN`
   and `DIPPER_EMAIL_FROM`, or both. Register the exact Google **web** redirect URI
   `https://acme.askdipper.com/api/auth/callback/google`. This is Google's return to Dipper,
   not the MCP client's callback. Gmail, Google Drive and Google Calendar in chat need [a second client](guide/mcp-servers.md#set-up-gmail-and-other-google-services), marked for an AI agent, in the same project or another. For email, verify the sender and test delivery. Use a private
   credential store or owner-only service files outside the checkout and Cube mounts. Never put
   secrets in arguments, terminal output, agent prompts, shell history or logs.
5. Allow only approved identities in `access.yaml`. Do not publish a copy of the development
   allowlist. Check the roles, groups, sensitive scopes and locked apps. Start the service
   privately and check that it stays running.

### Optional: enable in-app chat

Browser sign-in and external MCP work without in-app chat. Leave `models` unset and omit
`--model` to keep chat off until an admin turns it on. To enable it, get approval for the
providers, what they'll receive and the monthly spending limits. Use dedicated API keys, never a
developer subscription.

- An admin signs in and opens **Settings → AI and API keys**. They enter the approved provider's
  key, choose the regular model, which turns chat on, and set the workspace's and each person's
  [spending limits](guide/workspace-settings.md#set-spending-limits). None of it needs a restart.
  Dipper commits everything but the keys to the client’s `dipper.config.yaml`. To record overage,
  change `usage.fair_use` with `settings.set`, from the CLI on this machine.
- Dipper keeps those keys in `ai-keys` in `DIPPER_DATA_DIR`, encrypted with a key made from
  `DIPPER_AUTH_SECRET`. Back up the two separately. Changing the secret means entering the keys
  again.
- To set a provider's key yourself instead, put it in a protected file for this web service only, such
  as `ANTHROPIC_API_KEY`. A key an admin enters wins over it. Dipper sends a key from the
  environment only to that provider's own address.
- When you set a key there, set `DIPPER_AI_HOST_LIMIT` too: the US dollars a month that may be spent
  on your keys, or `none`. Nobody can change it, or read or remove your keys, from inside Dipper. At
  the limit, chat, routines and app summaries stop on your keys, and go on as soon as an admin
  enters the workspace's own. The server logs `ai_usage_alert` with `host_80` at 80% and
  `host_limit` at the limit. A run under way finishes, so the month can end a little over. Unset,
  the server warns with `ai_host_limit_not_set` as it starts, and admins can lower the workspace's
  limit but not raise it while Dipper runs on your key. On their own key they can raise it, and
  Dipper then goes back to yours only once it is no higher than it last was there. Until then that
  earlier limit still holds for anything that runs on your key, such as an old chat: once the month's
  spend reaches it, the chat goes on with the regular model or stops. Dipper keeps it in
  `ai-keys/_workspace-limit.json` in `DIPPER_DATA_DIR`. If that file is damaged, nothing runs on your
  key until you put the limit back, such as `{"usd":150}`. Someone who edits the client's repo by hand
  isn't held to all of this, so set a limit here, and a spending cap with the provider as well.
- An answer that is stopped or cut off on your key counts as about its size, since most providers
  say what an answer used only at its end. One stopped before any of it showed counts for the text
  it was sent. Thinking Dipper never saw isn't counted.
- On your keys Dipper runs only models whose price it knows. A model an admin priced by hand, a free
  one, or a router such as `openrouter/auto` needs the workspace's own key.
- For optional first-message routing, the admin adds Jev's key on the same page, or you supply
  `DIPPER_TYPESAFE_API_KEY`. Omit `--model`: it overrides the admin's choice and disables routing.
  Jev also checks proposed changes in Auto mode. Its charges aren't counted toward the limits.
- An admin can add an AI provider by base URL. Dipper reaches it only over HTTPS on the public
  internet, checking the address as it connects. To allow a server on the private network, name its
  host in `DIPPER_AI_PRIVATE_HOSTS`. That lets every admin send requests to that host, over plain
  HTTP too, so name only AI servers. Cloud metadata addresses are always refused.
- Chat and queries work without code execution. Leave `DIPPER_SANDBOX_RUNTIME` unset and set
  `DIPPER_SANDBOX_ALLOW_NO_RUNTIME=0` unless you have separately approved and verified an
  [isolated runtime](new-client.md#isolate-code-runs). The launcher supplies a default image,
  but with a public URL and no isolated runtime Dipper disables code runs even with that image.
  Never give the web account access to the stack’s Docker daemon.
- After changing the service’s environment, restart only this workspace’s web service. Check that `/api/chat` reports `available: true`
  but `/api/chat/conversations` still refuses anonymous access. As an invited user, check a
  streamed reply and confirm the cost appears in Usage. To disable chat again, remove
  `models` from `dipper.config.yaml`, then the keys, on the page and from the service.

## Route only this workspace

The HTTPS proxy must preserve the public Host, send the original browser Origin unchanged, and
**replace**, not extend, `X-Forwarded-For` with one verified client IP. Dipper accepts this only
from a configured loopback proxy. A missing or multi-address value falls back to the socket IP,
which can throttle every user together. Don't trust a client-supplied `CF-Connecting-IP` on a
normal internet-facing listener.

For Cloudflare Tunnel, use one remotely managed tunnel per workspace. This example uses Caddy
on a dedicated loopback port reached only by the local tunnel. Run it without an access log;
keep proxy error logs free of request URLs, headers and bodies too. Validate its configuration
before enabling the service. The edge supplies [the visitor IP](https://developers.cloudflare.com/fundamentals/reference/http-headers/).

```caddyfile
{
    admin off
    auto_https off
}
:5209 {
    bind 127.0.0.1
    @workspace {
        host acme.askdipper.com
        header X-Forwarded-Proto https
        header CF-Connecting-IP *
    }
    handle @workspace {
        reverse_proxy 127.0.0.1:5208 {
            header_up -Forwarded
            header_up Host acme.askdipper.com
            header_up X-Forwarded-Host acme.askdipper.com
            header_up X-Forwarded-Proto https
            header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
        }
    }
    handle {
        respond 404
    }
}
```

Before connecting anything, test the proxy privately with those headers and a synthetic IP.
Check that another Host gets 404, the signed-out session has no people even with `?as=`, a
command is refused, and the issuer and challenge below use the HTTPS origin. One sign-in flow
must not exhaust a different visitor's limits. Stop on any unexpected access or identity.

1. Use `cf zones list`, `cf tunnels list` and `cf dns records list` with the intended account and
   zone. DNS control does not establish tunnel ownership. Check the hostname again before creating
   anything. Never reuse an unrelated tunnel or replace a shared ruleset.
2. In Cloudflare, create a remotely managed tunnel and a persistent `cloudflared` service that
   starts at boot and restarts on failure. Give the service only that tunnel's credential, not
   the account certificate or provisioning token. Transfer it privately into a protected file
   and use [the token-file option](https://developers.cloudflare.com/tunnel/reference/run-parameters/),
   not an inline token. For example, the dedicated service can use:

   ```ini
   [Service]
   DynamicUser=yes
   LoadCredential=tunnel:/etc/dipper/private/tunnel
   ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate run --token-file %d/tunnel
   Restart=always
   RestartSec=5
   ```

   Use a maintained binary, a unique service name, and a separate credential path for each
   unit. Enable the service at boot and keep debug logging off. Confirm a healthy
   connector before publishing DNS. Configure this ordered ingress list, with **no** default origin:

   ```yaml
   ingress:
     - hostname: acme.askdipper.com
       service: http://127.0.0.1:5209
     - service: http_status:404
   ```

3. Scope edge rules to the exact hostname. Block non-HTTPS and
   [ports other than 443](https://developers.cloudflare.com/waf/custom-rules/use-cases/require-specific-http-ports/).
   Bypass edge caching for the workspace; never cache sign-in, API, personalized responses,
   consent, discovery or MCP. Preserve `Authorization`, `WWW-Authenticate`, cookies, redirects
   and streamed event responses. No second login, bot interstitial or HTML challenge on these
   routes. Keep normal protections elsewhere. Don't expose any inbound origin port.
4. Only after the private checks pass, create the proxied CNAME for that exact hostname to
   `<tunnel-id>.cfargotunnel.com`. Verify DNS and TLS from outside the private network. If the
   dashboard creates DNS with the route, apply the same checks **before** saving that route.

## What an anonymous visitor can reach

| Request | Expected response |
| --- | --- |
| `/healthz`, `/mcp/healthz`, `/version` | `ok`, `ok`, or the release string. These run before the app's host checks; the proxy still rejects an unknown host. |
| `/`, app deep links, `/connect`, `/connect/allow`, `/connect/device`, static assets, `/docs/` | Public shell, sign-in or documentation, not the person's dashboards or results. |
| `/cli/dipper.mjs`, `/cli/install.sh` | The `dipper` command for people’s own computers and its installer. Dipper’s published code with this address in it, and nothing of the client’s. |
| `/favicon.ico` | Dipper’s bird, served as an image without signing in. Check the content type, not just 200: a missing file can return the app HTML instead. |
| `/connect/mcp` | The public shell. Providers of outside [MCP servers](guide/mcp-servers.md) send people back here after they sign in, with a one-time code in the query. Only the signed-in person who started that sign-in can finish it. |
| `/connect/mcp-client.json` | Dipper's name, address and redirect address as JSON, for providers that read it in place of a registration. Nothing private. Served only when `DIPPER_PUBLIC_URL` is set. Their servers fetch it, so put no login or challenge in front. |
| `/api/session`, `/api/chat` | Sign-in methods and a signed-out session with no people, role or groups; chat capabilities, not conversations. |
| `/api/auth/*` | Better Auth's sign-in, callbacks, session status, public signing keys and OAuth protocol operations. Protected operations still require the appropriate session, code or credential. Magic-link requests don't reveal membership. `POST /api/auth/device/code` gives anyone a code for `dipper login`, which does nothing until a signed-in person allows it. |
| `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server/api/auth` | Resource `<origin>/mcp`, issuer `<origin>/api/auth` and public endpoints on the same origin. No dynamic client registration. |
| `POST /mcp` without a token | 401 and a `WWW-Authenticate` challenge pointing at protected-resource metadata. A browser session alone isn't an MCP grant. |
| `POST /api/commands/app.list` without a session or token | 401. No workspace data. Other protected routes refuse access or report unavailable features. |

The browser Host and any Origin must match the same configured address. API and MCP responses
are `no-store`. Auth bodies are limited to 1 MiB and MCP bodies to 2 MiB; commands, which carry the
files a CLI sends, chat messages and selected support uploads allow 14 MiB. Login throttling is in memory, including three magic-link
requests and ten `dipper login` codes per minute per address and five deliveries per hour per recipient. Restarting clears
these counters. Set independent edge protections for sustained abuse. The monthly AI limits
stop new model runs, not work in flight, warehouse costs or an external chat provider's spend.
Inspect only sanitized status, event, request ID and error class. Never log callback queries,
magic links, tokens, cookies, prompts or data. Check the proxy and tunnel separately from Dipper.

## Accept or withdraw the deployment

- Off the VPN, check both health routes, the session, the unauthenticated challenge and both
  discovery documents. Verify no personalized cache hits. As an invited user, sign in, open a
  dashboard and follow a generated link. Test an unlisted account and a restricted account.
  Verify a second browser account gets none of the first account's cached content. Confirm
  streaming through the same proxy, not just successful response headers.
- In [Claude Web](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
  choose OAuth and **Claude's OAuth client (CIMD)**, not DCR or a pasted key. Follow the
  [connector guide](guide/external-chat.md). As an editor, allow reading only, list the apps,
  and compare one metric with identical dates and filters. A write must be refused, even if
  visible. Revoke the **current** refresh token of a disposable grant. Verify reads and refresh
  now fail for it, while the browser session and an independent connection keep working.
  Don't replay spent tokens from a live grant: the provider's replay protection can end all
  connections for that person and app. Simply hiding a tool or turning off a connector isn't
  proof of revocation. Test ChatGPT separately if available. Record untested paths explicitly.
- Monitor both health routes independently and check discovery and sign-in after upgrades.
  Compare the private listener, proxy and external results. If only the public address fails,
  check the tunnel's connector status, DNS, certificate and edge decisions. Error 1033 means
  Cloudflare couldn't reach a healthy connector; check the machine privately before restarting
  just this tunnel. Rehearse the restart and verify recovery without an interactive login.
- **Withdraw:** change only this tunnel's ingress to the final 404, then stop its connector if
  needed. Confirm external access stops, including MCP, while private SSH and a second synthetic
  workspace still work. For a lasting withdrawal remove only its DNS record and revoke the tunnel
  credential. DNS deletion alone is not an immediate cutoff. Restore the exact route and repeat
  the checks for a rehearsal.
- **Restore prior access:** keep the old release, private proxy configuration and provider callback
  until the cutover is accepted. Restore the old canonical URL and restart just that web service;
  never start a second writer. Changing hosts doesn't move host-only cookies or old sign-in
  links. Sign in again, regenerate links, reconnect MCP clients and rebind any origin-specific
  browser integrations. The token issuer and audience change. Retire old grants and callbacks
  deliberately; changing a hostname doesn't delete sessions, personal tokens or stored grants.

Keep a dated record of the tested build, checks, rollback result and outstanding work. Stop before
any real workspace until its owner approves that specific cutover.
