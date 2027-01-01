# Product

<!-- impeccable:product-schema 1 -->

Durable product context for design work. The spec is [CONCEPT.md](CONCEPT.md) and
[concept/](concept/), in the words of [GLOSSARY.md](GLOSSARY.md). This file points at the spec
and adds only what it doesn't say. Where the two disagree, the spec wins.

## Platform

web

## Users

People across a small or mid-size Shopify brand that has no data team: founders and owners, ops
and finance leads, marketing and growth leads, and sometimes one hired analyst. No single role is
the primary user, so a screen can't assume analyst skills or a founder's context.

They open Dipper on a laptop or desktop for their regular dashboards, and often ask questions
from Claude or ChatGPT with Dipper connected. Roles decide what each person can do:
viewers read, editors change apps through drafts, and admins manage people and settings
([access](concept/access.md)).

## Product Purpose

Dipper is a business's data, acted on: BI and custom BI tooling that brings the data together,
shapes it into trusted numbers, shows them and lets people act on them. It does this for Shopify
brands. Dashboards are one place data goes, beside alerts, spreadsheets, custom apps, chat and
other tools ([what Dipper is for](CONCEPT.md#what-dipper-is-for), with what is built and what
isn't, and [what is being removed](CONCEPT.md#retooling)). Success is a brand's staff trusting the data enough to act on it, without rebuilding
it in a spreadsheet or copying it from one tool to another.

## Positioning

Three claims, held equally. The combination is the position; none leads.

- **One definition, everywhere.** Each metric is defined once, means the same number in apps,
  chat, Claude, and ChatGPT, and core numbers match Shopify's reports.
- **The brand owns it.** Its own stack and git repo, in Markdown and YAML.
- **Agent-first.** Asking is a main way in. The same agent works in the app and outside
  chat apps, and every action is a typed command.

## Operating Context

- Two ways to work: apps (dashboards on a 12-column grid, spreadsheets and custom
  apps, optionally grouped into hubs) and chat on every page ([apps](concept/apps.md), [chat](concept/chat.md)).
- The web app's frame, pages, and shared states are in [interface](concept/interface.md).
- Design for laptops and desktops. Tablets and narrow desktop windows use the same workspace.
  Phones aren't supported for now: the [bird at the pond](concept/interface.md#shared-states)
  asks people to open the link on a computer. They can still connect and use Dipper from
  Claude or ChatGPT on a phone.
- Apps are exported as PNG and PDF, so a screen is also read as a still image.

## Capabilities and Constraints

- Numbers carry their standing: governed by default, and
  **Custom calculation** for functions and scripts. On a card that label shows on hover, and opens
  to one sentence on the math.
- Customer personal data is shown only to people with the `pii` scope
  ([privacy](concept/privacy-and-retention.md)).
- Changes to an app go through a draft that an editor publishes or discards
  ([edit lifecycle](concept/edit-lifecycle.md)).
- Charts use a tested palette; the frame does not change ([themes](concept/themes.md)).
- Use the glossary's words in the interface. Don't coin a second name for a thing it defines.

## Brand Commitments

- The name Dipper and its bird mark, one bird per area of the screen
  ([interface](concept/interface.md#principles)).
- Voice: warm words in greetings, empty states, and loading lines. Answers about numbers stay
  plain.

## Evidence on Hand

- Acme, the made-up client in `fixtures/client`, is the only data for demos, screenshots, and
  tests ([client zero](concept/client-zero.md)).
- The first brand's data is real and stays out of tests, commits, screenshots, and marketing.
- No testimonials, customer logos, benchmarks, or public prices exist. Don't invent them.

## Product Principles

1. The same word means the same number on every surface.
2. The data comes first; controls and chrome stay quiet around it.
3. Say plainly what a number is and how far to trust it.
4. Anyone in the company can read a screen without training; depth is there for those who want it.
5. Asking is always in reach.

## Accessibility & Inclusion

WCAG 2.2 AA on every screen: contrast, full keyboard use, visible focus, and screen-reader names.
The palette is tested for AA text contrast, 3:1 series contrast, and color-blind
distinguishability ([themes](concept/themes.md)).
