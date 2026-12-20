# Invite-only Acme demo

The goal is a public HTTPS address where invited guests can explore synthetic data and build reports. This is a hosting experiment, not a public signup service. Keep the address, operator scripts, account list and credentials outside this repository.

For a new deployment, follow [the public hosting runbook](public-hosting.md). The notes below
describe a past experiment, not the current health of any service.

## What worked

- A separate Acme repo, warehouse, sign-in database and chat storage, served by a pinned Dipper release. The local `pnpm demo` command is for development. Never expose its persona picker to the internet.
- A Cloudflare Tunnel to a local reverse proxy, with only the web app behind it. Follow the [service setup](new-client.md#run-the-live-web-app-as-a-service). Set `DIPPER_PUBLIC_URL` to the HTTPS origin and `DIPPER_WEB_URL` to the loopback listener. Configure the sign-in database, session secret and Google credentials before starting the app. Keep the database and Cube private.
- Google sign-in with Dipper's own email allowlist. Register the demo origin followed by `/api/auth/callback/google`. Add guests as editors in Settings → People and grant only the groups they need. Published reports are shared.
- A separate OpenAI API project, with a $20 monthly ceiling in Dipper. This stops new runs, not spending by runs already in progress. Never use a personal subscription for guest chat.

## Where to resume

The first deployment passed sign-in and anonymous access checks. Later, Cloudflare reported error 1033 and the host also stopped responding over the private network. The cause is unknown. A code merge does not update the hosted release.

1. Check host connectivity first. Once reachable, inspect reboot history, memory and network logs around the outage before restarting services. Check the web service, database, Cube, proxy and tunnel separately.
2. Before connecting the tunnel, check the local proxy with the public Host header. An anonymous request to `/api/session?as=maya@acme.com` must remain signed out with no selectable people, and an anonymous query must fail. Only then connect the tunnel, repeat these checks over HTTPS and verify that an unlisted Google account cannot enter and an invited editor can build a report. Use a descriptive client name for automated HTTP checks: Cloudflare can reject the default Python client with error 1010, distinct from 1033.
3. Test the new chat behavior on a release containing the comparison changes. Ask a fresh question about the current week. Check the dates, failed reads, answer quality, elapsed time and model cost. Use equivalent synthetic data and the same model settings for the comparison.
4. Before inviting more people, decide whether the host can be recovered remotely or move the demo to a dedicated host. Verify restart behavior and arrange an independent uptime check.
