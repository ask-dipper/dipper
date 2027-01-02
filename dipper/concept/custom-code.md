# Custom code

What the code of a [custom app](custom-apps.md) and a [custom component](custom-components.md) can import, how Dipper compiles it, and how it is styled. Both follow the same rules, so code moves between them.

## Packages

**Dipper supplies a broad list of packages, and code imports any of them by name.** There is nothing to install and no request to make. The list covers interface parts, icons, charts, maps, tables, diagrams, motion and 3D, forms and state, dates and math, and text. It lives in one file, `packages/contracts/src/apps/packages.ts`, which the compiler, the check, the agent's guide, and the [guide's list](../docs/guide/custom-code-packages.md) all read.

- **Generous by default.** A package joins the list when it is popular or does something the others can't, even if another on the list overlaps with it. People and agents should find the one they already know.
- **It must work in the frame.** The [frame](custom-apps.md#runtime-and-security-boundary) has no network, no `eval`, and no workers from other addresses. So a package that loads map tiles, fonts, or data from the web, or that builds code from text, isn't on the list. Map shapes come as packages instead, and fonts as [below](#fonts).
- **Its license must allow it.** Permissive open-source licenses only.
- **Exact versions, at least 7 days old, with no install scripts.** `packages/app-kit` installs them, apart from what Dipper's own pages use. A Dipper release upgrades them for every app at once.
- **Every one is tested.** A test compiles each package on the list.
- **Any file of a package.** `d3`, `d3-scale`, and `echarts/core` all work. A package that comes with another, such as `d3-scale` with `d3`, counts as on the list.

Anything else is refused by name, before the code runs, and the refusal says where the list is. To add a package, someone changes the list in Dipper.

## Dipper's own modules

Both kinds of code import the same two.

| Module | Holds |
|---|---|
| `@dipper/sdk` | `dipper`, for saved records, preferences, Python and actions, and a custom app's data, links and files. For a component, the types of its props, `setInput`, `offerDownload` and `holdReady` |
| `@dipper/kit` | A tooltip, a legend, a number with its change, an empty state, line and bar charts, and helpers for the tokens |

A custom app reads its own data, and a component gets its data from its card. A call that belongs to the other kind is refused. Code saved with the SDK's older names, `@dipper/app-sdk` and `@dipper/component-sdk`, keeps working.

## Styles

- **Tokens.** Every Dipper token is a CSS variable in the frame, and follows the person's light or dark mode and accent.
- **Tailwind.** Its classes work in the code, with names for the tokens, such as `text-good` and `bg-card`. Only the classes the code names are compiled.
- **CSS files.** Code imports its own, and the stylesheets that come with a package.

## Fonts

An app, or a component's card, lists up to 8 fonts Dipper doesn't have under `fonts`: a Google Fonts family, or the HTTPS address of a stylesheet or a font file. Dipper's server fetches them and writes them into the frame's styles, so the frame still has no network and nobody's browser asks a font host for anything. Addresses outside Google Fonts go through the proxy `web.read` uses, and are left out where there is none. A font that can't be fetched leaves the code's fallback showing. A [slide deck's](slides.md) theme fonts are fetched the same way.

## Limits

An app or a component holds at most 64 files, 250 KB each, and 1.5 MB together. Code can't import a file outside its own folder, a web address, or anything through CSS `@import`.
