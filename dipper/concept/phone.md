# Phone and PWA

Dipper's phone experience is an installable progressive web app (PWA) built for the three jobs people do away from a laptop: checking numbers (**Pulse**), answering alerts, reports, and approvals (**Inbox**), and asking questions or kicking off work (**Chat**). Everything else stays on bigger screens, with a handoff into Chat or Pulse instead of a dead end.

## Principles

- **Three tabs, three jobs.** Phones open to a dedicated three-tab layout (**Pulse**, **Inbox**, **Chat**) rather than shrinking desktop Home, apps, or authoring tools onto a narrow screen.
- **Completed days only.** Pulse compares the last **7 days** or **30 days** of completed data against the prior period. It leaves out "Today", since most connectors load on nightly or completed-day schedules.
- **Zero duplicate setup.** Pulse syncs with a person's desktop [Home](interface.md#home) metrics by default, backed by the [Home mirror](interface.md#home-mirror), and opens instantly without hitting the warehouse. People who want a different phone list customize it in Chat.
- **Same commands, same access.** Every read, approval, and Pulse edit goes through the [command registry](commands.md) with the person's own role, groups, and scopes.

## Navigation and shell

On phone viewports (below desktop/tablet widths, in portrait or landscape), signed-in workspace pages use the phone shell instead of the desktop top bar:

- **Bottom tab bar:** three tabs — **Pulse**, **Inbox** (with the unread count badge), and **Chat**.
- **Tab header:** each tab keeps a compact top bar with its title, tab-specific controls (the `7 days` / `30 days` switch on Pulse, `Recent` on Chat), and a small avatar button on Pulse and Inbox.
- **Account sheet:** tapping the avatar opens a bottom sheet with the person's name, email, and role; their Pulse sync state (`Synced with Home` or `Custom`) with an **Edit** link to Chat; Light/Dark/System appearance; and **Sign out**. Workspace Settings stay on desktop.
- **Routes on phones:**
  - `/` opens **Pulse**.
  - `/inbox` and `/inbox/:id` open **Inbox** (and drill straight into the named item).
  - Chat links open **Chat**.
  - Sign-in and [external MCP](external-mcp.md) consent pages work as on desktop.
  - Any other workspace link (apps, hubs, Metrics, Data, Data health, Routines, What Dipper knows, Settings) shows the [bigger-screen handoff](#desktop-links).

## Pulse

A phone-only view of a person's metrics and quick-start skills.

- **Collapsible metric list.** Up to eight metrics sit in one unified list. Every row starts collapsed so all metrics fit cleanly on screen: metric title, comparison label (`vs prior 7d` or `vs prior 30d`), a compact [sparkline](interface.md#numbers), the current value in tabular figures, and the change pill (colored good or bad with an arrow, never color alone).
- **Expanding a row.** Tapping any metric expands it in place to show a taller sparkline, the period details, and **Ask Dipper why**, which opens **Chat** with a question naming the metric and its date range. Tapping the row again collapses it, and opening another row collapses the previous one.
- **Date range.** A `7 days` / `30 days` switch in the header updates every metric on Pulse at once. Both windows cover completed days against the immediately preceding window of the same length.
- **Home mirror.** Pulse reads from the [Home mirror](interface.md#home-mirror), which refreshes both the 7-day and 30-day completed windows for every metric a person's Pulse shows. A metric the mirror lacks (for example, right after a person customizes Pulse) is read from Cube once and kept. A metric the person's groups can no longer query is hidden, matching Home.
- **Pinned skills shelf.** A compact **Kick something off** row sits anchored at the bottom of Pulse, directly above the tab bar, so it stays within thumb reach even when a metric row is expanded or the list scrolls. It lists [skills](skills.md) the person can run; tapping one opens **Chat** and starts the skill (asking for any required inputs there). When chat is off, the shelf is hidden.

### Syncing with Home and editing in Chat

A small per-person Pulse store holds each person's phone configuration:

- **Mode:** `sync_home` (the default) or `custom`.
  - In `sync_home`, Pulse tracks the person's desktop Home metrics and order (or the workspace's starting metrics when they have no personal Home layout). Changes made on desktop Home appear on Pulse automatically.
  - In `custom`, Pulse keeps the person's own ordered list of up to eight queryable metrics (each from a cube that names its date, and never a target, matching [Home](interface.md#numbers)).
- **Default period:** `7d` (default) or `30d`, remembered across visits.
- **Chat is the only editor.** Pulse has no mobile settings form for picking or reordering metrics. Above the list, a quiet status line reads `Synced with Home · As of …` (or `Custom · As of …`) beside an **Edit** button. Tapping **Edit** opens **Chat** with a prompt to change Pulse (switching to a custom list, adding/removing/reordering metrics, or re-syncing with Home).
- **Commands:**
  - `pulse.get` (`read`): returns the person's Pulse mode, default period, and resolved metrics.
  - `pulse.set` (`write`): sets `mode` (`sync_home` or `custom`), optional custom `metrics` list, and optional default `period` (`7d` or `30d`). Available on the CLI and to the in-app agent; no external MCP adapter (matching `home.set`).

## Inbox on phones

The **Inbox** tab uses the same commands and rules as desktop [Inbox](inbox.md) (`inbox.list`, `inbox.get`, `inbox.mark`, `inbox.answer`):

- **List:** grouped under **Needs you**, **Today**, and **Earlier**, with unread indicators.
- **Detail view:** choosing an item takes the screen with a back arrow and **Done**.
- **Approvals:** a [request](inbox.md#requests) renders Dipper's standard approval card — plain-language summary, expandable **Details** with the exact calls, **Allow** (the view's one primary button) and **Decline**, and **Discuss privately** (which switches to **Chat** with the item's context). Answering updates the receipt and the Inbox tab badge immediately.
- **Routine questions and alerts:** tapping **Reply in chat** or **Discuss privately** switches to **Chat** on that conversation.

## Chat on phones

The **Chat** tab is full-screen [Chat](chat.md), using the same conversations, mentions, skills, and governed answers as desktop:

- **Header:** conversation title and a **Recent** button to switch conversations or start a new chat.
- **Quick skills:** a scrollable strip of `/` skill pills sits above the composer for one-tap runs.
- **Answers:** charts and tables fit the phone width; tables wider than the card scroll sideways inside the card.
- **When chat is unavailable:** if nobody has set up AI chat or an admin turned it off, the **Chat** tab shows the same notice as desktop (who can help), and **Pulse** hides **Edit**, **Ask Dipper why**, and the skills shelf. **Pulse** numbers and **Inbox** (alerts, stored notices, and approvals) still work.

## Desktop links

Opening a desktop-only workspace link on a phone — such as an app, hub, Metrics, Data, Data health, Routines, What Dipper knows, or Settings — does not try to render the desktop layout and does not rewrite the address, so the link stays intact if opened later on a laptop:

- Show the bird above a warm notice naming the page when the person may open it (for example, `"Weekly sales is built for bigger screens"`). When the person lacks access or the page does not exist, show the generic notice without revealing its title ([Unavailable](interface.md#shared-states)).
- Offer two actions:
  - **Ask Dipper about \<name\>** (primary button, shown when chat is available and the person has access): opens the **Chat** tab with that app or page attached as context.
  - **Open Pulse** (secondary button): goes to **Pulse**.

## Baseline PWA

The web server ships the baseline PWA metadata so people can install Dipper to their phone's Home Screen:

- **Manifest:** `manifest.webmanifest` linked from the HTML shell, with `display: "standalone"`, `start_url: "/"`, the workspace's name, Dipper bird icons, and theme/background colors matching Dipper's tokens.
- **Viewport and safe areas:** light and dark `theme-color` meta tags that follow the active mode, plus `viewport-fit=cover` and `env(safe-area-inset-*)` padding on the top bar and bottom tab bar.
- **No offline warehouse cache:** Dipper requires a connection to query data, run chat, or answer approvals. When offline, the phone shell shows a calm inline offline notice rather than stale or misleading controls.

## Deferred

Set aside on purpose for later phases:

- **Web Push notifications** for Inbox alerts, approvals, and routine questions (including an iOS Home Screen install prompt).
- **Viewing or editing desktop-only surfaces** (apps, hubs, spreadsheets, notebooks, custom apps, Data, Data health, workspace Settings) on phones.
- **Touch-based metric picker** on Pulse (Chat remains the only editor in v1).
- **Custom voice input UI** beyond the phone's built-in keyboard dictation.
