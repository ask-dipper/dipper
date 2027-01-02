# askdipper.com

The landing page for [Dipper](../README.md). It's one static page:
React draws it to HTML at build time, and the browser takes it over so the demo cards respond.
A Cloudflare Worker serves the built files and takes what people send with the "Get in touch" form.

## Where things are

| Path                                                                                          | What it holds                                                                        |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/page.tsx`                                                                                | The page, top to bottom: sky, top bar, sections, footer                              |
| `src/hero.tsx`, `team.tsx`, `sections.tsx`, `why.tsx`, `build.tsx`, `faq.tsx`, `interest.tsx` | The sections                                                                         |
| `src/parts.tsx`, `charts.tsx`                                                                 | Shared layout, buttons, and the small charts                                         |
| `src/data.ts`                                                                                 | Acme's numbers. Acme is the made-up brand in Dipper's fixtures                       |
| `src/bird.tsx`, `pond.tsx`, `motion.ts`, `tokens.css`, `styles.css`, `home-sky.css`           | Copies of Dipper's brand pieces and design tokens                                    |
| `worker/`                                                                                     | The preview's sign-in, and the Worker that keeps what people send with the form      |
| `migrations/`                                                                                 | The form's database table. `pnpm interest` lists the latest 50 entries               |
| `public/privacy.html`, `thanks.html`                                                          | The privacy page, and where the form lands without the page's script                 |
| `public/_headers`                                                                             | Security and cache headers Cloudflare sends with every file                          |
| `public/google…html`, `public/_redirects`                                                     | Google Search Console's proof that we own the domain. Keep both, or the proof breaks |
| `public/404.html`, `styles.css`, `plus-jakarta-sans*`                                         | The page-not-found page and what it needs                                            |
| `public/favicon.ico`, `favicon.png`                                                           | The icons. Keep their addresses: Claude's connector list finds the icon through them |
| `wrangler.jsonc`                                                                              | The Cloudflare Worker, `askdipper-root`, and the askdipper.com domain                |

The design follows Dipper's [`DESIGN.md`](../dipper/DESIGN.md). When the app's tokens or bird change, copy the change
here. The page started as the `Prototypes/Website` story in `dipper/packages/ui`.

## Work on it

Run these from `site/`. It has its own lockfile, and no workflow checks or publishes it.

```sh
pnpm install
pnpm dev        # live reload at http://localhost:5173
pnpm check      # types and formatting
pnpm test       # the Worker's sign-in and form
pnpm preview    # the built site on Cloudflare's local runtime, with the real headers
```

## Private preview

The Worker checks requests before serving assets. Without a password nobody can sign in.
Set or rotate it from this directory with `pnpm exec wrangler secret put SITE_PASSWORD`.
Use a long random password from a password manager. Rotation invalidates existing sessions;
otherwise they last one day. Never put the password in the static build.

`pnpm dev` bypasses the gate. To test the gate, use `pnpm preview` with a local-only
`SITE_PASSWORD` in an untracked `.dev.vars` file. Run `pnpm test`
for the access and form checks. Rolling back to a pre-gate release makes the site public again.

## Publish

```sh
pnpm exec wrangler login   # once per laptop
pnpm release               # builds, then uploads to askdipper.com
```

Cloudflare keeps earlier versions. To go back, run `pnpm exec wrangler rollback`. The Worker
first served a placeholder page, which stays in its version history.
A separate Cloudflare rule, `askdipper_root_https`, sends plain HTTP to HTTPS. It isn't part of
this repo, and nothing here changes it.

Visitor counts come from Cloudflare Web Analytics, which Cloudflare adds to the page on its own
once it's turned on for askdipper.com in the dashboard. It sets no cookies.
