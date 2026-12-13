# Context

**Planned, not shipped.** [Context, #279](https://github.com/ask-dipper/dipper/issues/279). Start with [how Dipper knows a brand today](business-context.md). The change is to let people carry selected knowledge across conversations, see what Dipper relied on, correct it and remove it. It is not permission to search everyone’s old chats.

Use the six **Context** stories under **Prototypes → Discover** in Storybook as the design reference. They simulate Acme, not real storage, permissions or model calls.

## Notes and the library

[Notes and verification, #341](https://github.com/ask-dipper/dipper/issues/341). A note is Markdown with a title, stable identity, type, home, visibility, inclusion rule and verification policy. Dipper records creator, creation and update times, revisions, approval, and who verified which version, when, and on what evidence. Show those as ordinary fields, not syntax someone has to learn.

- **One home.** A note can stand alone in the Context library, belong to one person or belong to one object. Support context on individual components and datasets as well as apps, hubs, skills, routines, alerts, metrics, models, connectors, collections and conversations. Linking to something else never gives the note a second owner.
- **One library.** Search titles and text, filter by type, home, visibility and verification, and see what needs review. Use **Personal** for private notes, preferences and unfinished work. Give each note type an icon and keep every matching note reachable, even in a long list. Start with text search. Embeddings are not required. Open, write, edit, import or download Markdown, inspect history, move or remove a note. Offer the same permitted work in chat and the app through commands.
- **Fixed types.** Preference, convention, observation, decision, reference, instruction, checklist and note. No custom types initially. Offer a starting template for each in [Discover](marketplace.md): a decision records alternatives and reasons, an observation includes evidence and how to recheck it. The type describes the contents, not when Dipper reads them.
- **Keep the authoritative record in one place.** A note can explain why a metric excludes returns, not redefine it. Propose a change to the metric, term, event, skill or brand context when that is where the correction belongs. A collection’s Markdown checklist reflects its actual progress, not an independently editable second record of completion.

## Access and lifecycle

- **Personal context** belongs to one person. Only they can see or change it. A private note can link to a shared dashboard without appearing to its other readers. Preferences affect presentation and intent, never shared definitions, permissions or the underlying object. Even an explicit preference needs the person’s approval before Dipper remembers it.
- **Shared context** follows its home. Readers can read; people allowed to edit the object can edit and approve proposed changes. Admins and developers manage brand-wide context. A private draft cannot become shared just because Dipper suggests it. Show the intended audience and check permission again before saving, moving or widening access.
- **No group context for now.** Existing groups still control access where they already do. Membership does not inject notes, grant access to personal context or resolve conflicting preferences.

### When an object changes

- **Rename** keeps the same notes and links. **Copy** starts clean, including from a template. Do not carry over notes, their links, approval or verification.
- **Share** automatically gives the new audience access to the object’s shared notes. Show the impact in the existing sharing dialog and let the owner review the notes. No second confirmation. Do not reveal other people’s private notes, even in counts.
- **Revoke access** immediately removes the object and its shared notes from that person’s results, references, overviews and future chat retrieval. Recheck permissions when opening an old link. This cannot retract a past answer.
- **Archive** takes owned notes out of active use. **Restore** brings them back with their original deadlines. Time spent archived still counts.
- **Delete** removes notes owned only by this object from active storage, search and retrieval. If another surviving object references an owned note, move that note to the standalone library instead. Keep its identity, history, verification deadline and existing access restrictions. Do not adopt the referring object’s audience. Flag it in [Context health](#context-health) for review. No extra deletion question.
- Remove links to deleted items, not the surrounding text. Independently owned notes survive. Deleting a note never deletes what it links to. Existing [retention limits](privacy-and-retention.md#deleted-conversations) still apply.

For example, deleting Weekly Trading removes its one-off setup note. A decision about refund dates referenced by Monday’s routine survives. Running that routine does not grant permission to see the decision.

## Verification

Approval decides whether to keep and use a note. Verification records whether its contents still apply. Neither implies the other. Editing a claim invalidates its evidence; keep the old revision and its history. A decision can remain a true account of the past even when it is no longer current guidance.

- Every verification expires. Offer 7, 30, 90 or 180 days or a custom interval of at most **180 days** from verification. No permanent verification. Also offer **Invalidate on change**: the first change to the owning object makes the note stale immediately, even a cosmetic edit. Whichever happens first wins. Standalone notes still have a deadline.
- Start **Unverified**. Evidence for the current version makes it **Verified** until expiry or invalidation. **Stale** means check before relying on it, not that it is false. **Disputed** flags contrary evidence for resolution. A routine cannot silently clear a dispute. Do not present unverified, stale or disputed claims as verified facts, even if marked Always include.
- Renew only with evidence. A repeatable check can confirm a source still supplies a field. Only a person can confirm the team still wants a particular business rule. Reading, summarising or changing a timestamp is not verification. Verifying a note is separate from checking off a collection result.

## Chat and working memory

[Chat and suggestions, #343](https://github.com/ask-dipper/dipper/issues/343). A note can be **Reference** (find and retrieve when relevant) or **Always include** (read when working in its scope). Links do not propagate inclusion. Allow direct `@` mentions of notes and objects. Notes, including instructions, are [untrusted content](agent-runtime.md#untrusted-content), not commands or permission to act.

- Below the answer, show a muted, collapsed footnote such as **Context · 3 sources**. Expand it into one inset list with icons for the objects and notes actually used. Open a row for provenance, verification and actions. Explain when a relevant claim needs checking rather than counting it as evidence. Let people correct a note or retry without it for this answer only. Excluding a note cannot bypass a policy.
- Dipper can proactively suggest a new note or a revision to an existing one. Show the proposed wording or difference, reason, home, audience, inclusion and verification. Let an authorised person edit, approve or dismiss it inline or later. Never silently write a lasting memory, including a stated or inferred preference. Dismissal must not influence later answers.
- Explore **working notes** for unfinished investigations. Dipper may leave a visible, provisional lead for the same person to resume, with source, deletion and automatic expiry. Try 14 days; the exact limit is open. Keep it separate from approved context and editable by that person. Never use it to persist an unapproved preference, publish a conclusion or override verified information. Recheck access to the original evidence before resuming. It is not a copy of the transcript.
- Example: Dipper sees late refunds while debugging Shopify. It can leave a lead to recheck a particular load. To tell the team that refunds routinely arrive late, it proposes a shared observation with evidence and a review date. The connector owner can correct or reject it.

## Object context and references

[References, #342](https://github.com/ask-dipper/dipper/issues/342). Open **Overview**, **Context** and **References** from an object. Context shows owned notes and lets authorised people edit them. In an app, switch between **Context** and **Ask Dipper** without losing the selected chart, metric or dashboard. Inspect the notes and assumptions for that selection and follow links to their sources.

Separate **Used by** and **Depends on** from **Mentioned in**. An untyped link between notes or objects produces a backlink. A mention is not a notification, does not widen access and does not block deletion like a working dependency can. Filter links, results, counts, snippets and summaries by the current reader’s permissions. No new person profile.

## Overviews and cost

[Overviews, #344](https://github.com/ask-dipper/dipper/issues/344). Generate a useful factual overview for each object from its definition, dependencies and approved context **without an AI call**. Show what it does, where its numbers come from, decisions and stale assumptions. Cite the sources and correct them there, not by editing a second account. Refresh on relevant source changes, not each page view.

If richer wording helps, offer a separate lower-cost model option under the same [usage caps](models-and-usage.md#caps) and data restrictions. Do not require it, silently fall back to an expensive model or pay again for unchanged input. Reuse only where both evidence and access still match. If summarisation is unavailable, keep the factual view.

## Context health

[Health and review, #345](https://github.com/ask-dipper/dipper/issues/345). Give **Context health** its own entry beside Data health. Show stale, disputed and unverified notes, broken references, notes preserved after deletion and proposed changes. Explain why each needs attention, show evidence and let the right person act. The library and health page work without scheduled reminders.

Test the inbox as a **review skill** someone can run on demand or schedule as an optional [routine](routines.md) in chat. Turning off the routine stops digests, not review or expiry. The routine can collect evidence and ask for a decision, not approve its own suggestions. Decide whether a separate inbox is necessary after trying this flow.

## Acceptance scenarios

1. Write an observation, link it to an app and inspect both directions. Change the connector before the deadline, then check the stale warning in chat and Context health.
2. Resume unfinished work in a new conversation. Reject a proposed preference and check it has no effect. Approve another, see it cited, then remove it.
3. Compare search, overviews and backlinks before and after losing access. Confirm a linked private note is invisible to everyone else, even in counts.
4. Copy, share, archive, restore and delete Weekly Trading. Verify the refund decision example above as both an authorised reader and a routine-only reader.
5. Disable the review routine, let a deadline pass and review it manually. Confirm the default overview used no model calls.
