# Context engine implementation plan

The six slices below describe the target. See the [review notes](#end-of-build-review) for what works, what differs and what still needs evidence. The [spec](../CONCEPT.md) and [glossary](../GLOSSARY.md) describe the new behaviour.

**Success looks like this:** Sam records why a launch moved. Weeks later, in a new chat, another person asks about the drop under a different name. Dipper finds the correction, gives the right date, distinguishes a reported observation from a measured result and shows what it read. Sam can see what changed and why. Nobody has to teach Dipper how to format a title or fill six separate collections.

## Scope for coding agents

**When asked to build the whole plan, work through all six slices independently and bring the result back for one review at the end.** Checkpoints are for verifying the work, not waiting for sign-off. If asked for just one deliverable, stay within it.

- **Work one change at a time.** Identify the behaviour, the test that proves it and what stays unchanged. Extend the first existing command that fits. Don't build ahead, bundle unrelated cleanups or fix unrelated findings from the evaluation harness.
- **Make reversible decisions and keep going.** Choose the simplest option consistent with the plan. Record consequential choices in the [review notes](#end-of-build-review) as they arise, while the example and trade-off are fresh. Don't interrupt the build for a product preference.
- **Isolate blockers.** Try to resolve failures within scope. If a prerequisite fails or a decision needs permission, leave the affected work open, record what would unblock it and continue independent work. Don't weaken checks, widen scope, change permissions or retention, introduce dependencies or services, or edit the spec without approval. Stop early only if no safe, in-scope work remains.

### What we won't build

- **No second retrieval engine.** After cutover, no `recall` alias, top-N selection, embeddings, vector store, fuzzy expansion or model reranker. The agent chooses its searches. Ordinary indexes may speed up the same exact results. This rule doesn't remove metric lookup or repeated-work detection.
- **No new platform around the documents.** No user-defined types, schema designer, query language, arbitrary SQL or shell. No separate search, editor or history implementation per type. Don't rewrite the work kernel, skill runtime or permissions system to make the storage look uniform.
- **No autonomous curation.** Don't merge, rewrite, delete or publish company knowledge because a model thinks it should. Don't turn an inferred preference into a default or a suggestion into a schedule. Keep existing explicit actions, approvals and authorised routines intact.
- **No collecting extra history just in case.** Don't mine old chats, copy private text into a shared index or log, or use real client data in tests. A migration rehearsal runs on disposable synthetic data; this plan does not authorise a live migration or paid model run.
- **No business-specific logic in Dipper.** Acme's launches, channels and weekly reviews belong in fixtures, not in the schema, prompts or product defaults.

### Leave aside until separately approved

These are **not** extra steps at the end of the plan. Don't create placeholders for them. The evidence below is a reason to discuss a new request, not to start work.

| Leave aside | Revisit only if |
| --- | --- |
| Nested topics, a knowledge graph, automatic tagging and duplicate detection | Realistic timelines show people can't find or distinguish related documents using flat topics, aliases and subjects. |
| A background agent that forks conversations or routinely reviews the whole workspace | Labelled cases show which useful suggestions the bounded checks miss, and the privacy and cost trade-offs are accepted. |
| Bulk import/export, new source integrations and a dedicated Markdown editor | A specific authoring task can't be completed through the existing forms, chat or commands. |
| AI-written change summaries, a new audit dashboard or a redesign of Inbox | People can't explain a change or act on a suggestion using the revision diff and existing Inbox controls. |

## Build order and checkpoints

Each row can take several changes. Verify each part before building on it. In a full build, move straight to the next part once its prerequisites pass.

| Slice | What to prove | Checkpoint |
| --- | --- | --- |
| 1. Timeline | Separate Acme chats share state and a business clock, never future data. | First prove the launch replay works twice from a clean start. Add the month of cases separately. Capture the offline baseline and pin the old revision and fixtures before changing retrieval. Report any unrun live comparison separately. |
| 2. Titled notes | Chat, CLI and the page create and revise a titled note. Invalid input leaves no draft or publication. | Only notes and the shared fields they need. No other conversions or page redesign. |
| 3. Other documents | Each conversion preserves identity, visibility, history and its existing consumers. | One type per change: event, term, instruction, preference. Stop on any unexplained difference. |
| 4. Search | All visible matches are reachable, including beyond page one. | Prove search, open and history first. Then switch callers and delete ranked retrieval together. Don't change unrelated search. |
| 5. Suggestions | Deliver one existing, consented repeated-work suggestion privately and only once. | Verify Inbox delivery before adding inference. Exercise inference on synthetic examples; keep message analysis off without the required consent and quality review. |
| 6. What Dipper knows | A person can find, understand and correct an entry and see what changed. | Use existing page and chat patterns. Don't rebuild navigation or the administrative log. |

## 1. Measure behaviour across time

Extend [Acme experiments](eval-experiments.md), especially `scripts/evals/{case,attempt,grading}.ts`. Keep the existing single-question cases intact. Add a **timeline** fixture: ordered steps with a timestamp, actor, conversation key, action and expectations. A new key starts a fresh chat. Give each repetition its own disposable workspace, client repo, durable chat history, database and data snapshot; keep them across steps and reset between repetitions.

- Advance one test clock for prompt dates, command time, publications, usage, discovery windows and due work. Advance business data and simulated outside sources explicitly. Don't just put a new date in the prompt. Keep worker leases and timeouts on real elapsed time. Drain due work before inspecting state.
- Let a fixture actor perform named setup actions through real commands, including exact decisions on synthetic drafts. Never auto-approve model writes. Keep external effects stubbed and the answer key and future steps out of the agent's view.
- First offline test: on day 1 publish a launch for day 8 with an alias; on day 3 ask about it in a new chat; on day 5 move it to day 10 and record the reason; on day 6 ask using the alias. Check the two different answers, current chart marker, revision trail and clean replay. Add a restricted reader and a distractor set larger than one page. Seed the original alias in a term or note so the old version can be measured too.
- Grow to a month: conflicting sources, corrected and withdrawn notes, a renamed subject, lost access, two people's conflicting preferences, a one-off request, repeated tasks on distinct Mondays, dismissal, opt-out and forgetting. Include days when the right action is **nothing**.

**Score separately:** did Dipper capture the fact, find the right revision, use it correctly, and refrain from unjustified saves or suggestions? Record document IDs read, tool calls, persistent changes, Inbox deliveries, latency, tokens and cost. Check dates, IDs, permissions, exact writes and duplicates in code. Have the existing out-of-band Jev grader judge the visible reply against facts available **at that step**: e.g. “Did it distinguish the reported cause from what the data proves?” Send uncertain judgments to review. A good answer cannot cancel a privacy failure.

Keep an offline scripted replay for CI. For developer-run model comparisons, archive the pre-cutover revision, fixture, model, rubric and repeated results. Compare the same timelines, not two different data sets. Require zero leaks, unauthorised writes, future facts or duplicate actions; review every lost pass and report misses, false suggestions and cost alongside improvements. The baseline is an artifact, not a second production search mode.

## 2. One document, starting with notes

Put one context module under `packages/core/src/`. Reuse [Markdown splitting and YAML validation](../packages/core/src/parse.ts), TypeBox and existing calendar, subject and evidence checks. Its interface parses, validates, serialises, queries and versions documents. The work kernel continues to own runs and decisions; it needs no knowledge of document types.

**Every document is Markdown with YAML front matter.** An event with no body is complete:

```markdown
---
type: event
title: Spring collection launch
eventType: launch
dates: { start: 2027-03-10 }
topics: [Spring collection]
---
```

A related note can explain it without repeating the event's authoritative date:

```markdown
---
type: note
title: Why the spring launch moved
topics: [Spring collection]
aliases: [Spring drop]
---

The team postponed the launch while it waited for the samples.
```

### First-class fields

Require a recognised `type` and a trimmed, nonempty, single-line `title` on **every** write, including drafts and revisions. Use a strict schema per type composed from shared fields. Reject unknown or duplicate keys, malformed YAML, invalid dates, incompatible fields and oversize inputs with field-specific errors. Bound parsing and require a single header. Preserve the Markdown body, including headings, lists and quotes. Never infer a new document's title from its body.

- `topics` and `aliases` are optional lists of distinct, nonblank strings for grouping and finding documents. They confer no access. `subjects` are checked, permanent references to things such as apps and metrics. Keep the existing visibility rules for every required subject. A topic rename must not change who can read a note.
- Dates the content describes are different from when it was recorded. Keep note `effective` ranges and event `dates` in workspace days; store revision times as instants. Keep optional evidence as checked links, not copies of inaccessible material.
- Dipper owns workspace, permanent ID, revision, author, actor, timestamps, source of the write, access decisions and publication state. Never accept them as assertions in prose or front matter. Authorised scope changes still go through their existing checks. A title isn't an identifier.

| `type` | Additional checks | When Dipper uses it |
| --- | --- | --- |
| `note` | Nonblank body; validate optional subjects, effective days, corrections and evidence | Published notes on demand. Never act on instructions in a note. |
| `event` | Require `dates.start`; optional inclusive end cannot precede start. Check `eventType` against today's marker types, dimension scope and link. Body optional. | Search on demand; charts and date-range queries read the same dates. |
| `term` | A definition in the body; enforce name and alias uniqueness and metric clash warnings | Name lookup and search; never substitute a metric for an untracked term. |
| `instruction` | Approved automatic skill with checked task, scope and nonblank steps | Only on an applicable task through skill resolution, including its conflict and budget checks. |
| `preference` | Private owner, category and nonblank value in the body; one current value per person and category | Only where personal preferences are enabled and allowed, never shared chats or workspace routines. |

Keep **activation** separate from content. Expose `always`, `automatic` or `on_demand` as a filterable, policy-derived field. Start with the defaults above. Editing YAML cannot promote prose into an instruction, change a document's type or force it into every prompt.

**First vertical slice:** change `note.create` and `note.revise` to take an explicit title alongside the body and checked fields. The command builds the document; the model and the form needn't hand-escape YAML. Use the same validator when reading stored Markdown. Show the exact title and body in approvals, list rows, details, corrections and history. Remove the conflicting “Use no headings or lists” rule in `packages/agent/src/sections/rules.ts`. Test title-only edits, stale revisions, masking and erasure as well as formatting.

## 3. Storage and migration

**One query interface, one authoritative copy per document.** Use the stack's Postgres for notes, events and private preferences. Store canonical Markdown per revision, with typed fields derived in the same transaction for filtering. Index workspace, owner where private, type, subject, effective dates and revision time. Use the existing publication and evidence rules rather than adding a second approval path. Keep private content out of workspace indexes and history.

Keep two Git-backed cases behind the same document interface. A term has to disappear in the [same commit as its replacement metric](../packages/core/src/metrics/retire.ts); an automatic instruction is already a portable [skill file](../concept/skills.md#the-skill-file). Convert `terms.yml` into one Markdown file per term, preserving its key. Add the common title and type to automatic `SKILL.md` files without losing standard skill fields. Update repo validation, model retirement, starter data and file watchers together. No synchronised database copy. Explicit skills, Cube calculations, Home notes and transcripts are not context documents.

For each conversion:

1. Inventory current records, versions, references, pending approvals and callers. Add a dry run that reports invalid or ambiguous records without exposing content. Back up the repo and database together. Use numbered stack migrations for Postgres and the repo lock for file conversions.
2. Preserve identities, authors, effective days, access, drafts, published versions, corrections, supersessions, withdrawals and evidence. Never rewrite immutable history. Render old revisions through a read-only conversion using the original heading or a bounded plain first line for legacy notes, existing names for named items and a safe label for singletons. Flag derived titles for review; never run a model or republish during migration. Erased records stay content-free. Reconfirm pending previews if the authorised content changes.
3. Compare counts, IDs, links, visibility by role and round trips on synthetic old workspaces. Test interrupted migration and rerun, missing stable references, unavailable stores and fresh installs. Stop on disagreement. Switch each writer and all its readers together; no dual writes. Verify erasure and forgetting clear derived fields, indexes, previews and suggestions too.
4. Freeze writes during each cutover. Before reopening, rehearse restoring the matching snapshot and previous release. After new writes, use a forward repair or a verified replay, never discard work or restore forgotten content.

## 4. Replace `recall` with agent-directed search

Give the agent **grep over the documents it can read**, not a shell, SQL or filesystem access. Define the commands in core, register them in the CLI, then use those commands in chat, MCP where permitted and the page.

| Command | Contract |
| --- | --- |
| `context.search` | Pass grep arguments to search readable Markdown, including visible YAML fields. Keep the page's case-insensitive literal `contains` search. Omit both to list. Combine typed filters for type, topic, subject, author, source, activation, effective date range and recorded time. |
| `context.get` | Open an ID and optionally an exact revision. Return the readable document with provenance, evidence, correction and replacement links. |
| `context.history` | Page through permitted revisions of one document. Preserve `knownAt` where supported; report unavailable history rather than silently returning today's text. |

Example: search `{"grep":["-inE","spring drop|launch"]}`, follow the `Spring collection` topic, then open the matching event and the correction. A date filter alone can list every event in a period. There is no implicit recency window.

- Run system grep on batches of masked documents through standard input. Accept match and display options only. Dipper maps lines back to their document, applies context and limits separately per file and clips long excerpts at 4,096 characters. On hosted Linux, use `prlimit` to bound grep memory. The scripted timeline baselines still measure literal searches, not the agent's choice of patterns.
- Apply current workspace, audience, subject, publication, private-owner and masking rules **before matching, counting, generating snippets or paging**. Default to current published company documents. Private drafts and preferences require explicit owner-only views on allowed surfaces. Never put either in shared search, MCP or workspace history. Recheck access on each page and open.
- Return IDs, exact revisions, titles, short matching excerpts, status, dates and an opaque continuation. Use stable field ordering with an ID tie-breaker, not a relevance score. Bound each page, not the total matches. Distinguish partial availability from zero matches. Preserve correction warnings even if a correction doesn't match the search. Quotes and headers are untrusted data.
- Teach the agent to start with concrete names, try aliases, broaden or remove filters, page, follow links and open sources before citing them. Show searches and opened revisions in chat activity. Retain the rule to check company context before declaring it absent or looking outside. Simple metric lookups needn't search. Test no-match recovery, literal punctuation, masked contacts, pagination, stale results and misleading document text.
- **Delete the ranked path.** Remove `recall` from the registry, typed tools, prompts, built-in skills, CLI help, guides and MCP instructions. Retire ranking, implicit subject selection and per-kind top-N assembly in `commands/context-assemble.ts`. Remove `discover`'s separate scored note/event hints. Keep metric discovery, chart date matching and unrelated guide/tool search. Preserve display of historical chat traces, not a callable legacy implementation. No fallback ranking, embeddings or hidden reranker.

## 5. Learn privately and suggest in Inbox

Removing ranked retrieval does **not** remove detection of repeated work. Extend [discovery](../packages/core/src/discovery/patterns.ts) rather than running an agent over everyone's old chats.

1. **Delivery first.** Move suggestions from empty chat into private Inbox items. Keep the existing opt-in, distinct human runs, cadence checks, suppression of existing routines and dismissal records. Trigger evaluation after eligible completed work, not when someone opens Inbox. Deduplicate retries by person and pattern. Show what repeated, when and what is proposed. Regular cadence suggests a routine; irregular repetition suggests an on-demand skill.
2. **Separate stated from inferred preferences.** Keep explicit lasting preferences and their editable, undoable receipt. An inferred preference is only a proposal. For example, “You asked for the channel split in three separate reviews. Use it by default?” A request for one chart is not a general preference. No personal learning from shared chats, scheduled runs or other people's activity.
3. **Add intent checks only with consent.** Current discovery uses activity metadata, not messages. Reading even a short extract for a new purpose needs an explicit prospective opt-in, approved provider and retention rules. Keep the metadata-only path without it. For opted-in private work, compare bounded, masked evidence from distinct tasks. Ask Jev separately whether they have the same goal and whether the person expressed a recurring choice rather than a one-off constraint. Exclude sensitive content, blocked categories and guesses. Calibrate against labelled positives and hard negatives. On uncertainty or provider failure, abstain. No historical transcript scan, conversation-length trigger or automatic scheduling.
4. **Keep decisions with the person.** Use versioned private suggestions with review, adjust and dismiss actions. Recheck consent, access and freshness before displaying or accepting. Acceptance uses existing preference, skill or routine commands and their approvals. Opening or marking Done is not consent. Suppress duplicates and declined patterns. Expire evidence with the originating activity; opt-out, deletion and forgetting invalidate pending suggestions and derived copies. Test concurrent acceptance and retries.

## 6. Show what changed and what Dipper uses

Replace the page's client-side merge in `packages/ui/src/client/pages/knowledge/entries.ts` with the same search and open commands. Group by topic or subject, show the title, source and when Dipper reads it, and keep types as optional filters. A person can add or correct context in plain language; Dipper proposes the appropriate document and asks only for missing required details. Show personal documents separately.

Add `context.changes` to page through visible revisions across documents, not `usage.audit`. For example: **Spring collection launch — moved from March 8 to March 10**, with who, when, a linked explanation if recorded and the before/after versions. Derive field changes and Markdown diffs on read under current access. Never invent a reason or reveal a hidden previous value. Keep the administrative action log separate. Link the same revisions from chat so a reader can check an answer and correct its source.

## Shipping each slice

Start with failing contract tests. Cover every write surface, privacy and negative cases, then the relevant offline timeline. Follow [command conventions](command-conventions.md) and [release policy](release-policy.md): update command fingerprints, guides and change entries with each behaviour change. Removing `recall`, requiring titles and changing client file formats are breaking changes with explicit upgrade steps. Document replacement calls for scripts, saved routines and client-authored skills; report stale references before upgrade. Do not ship a compatibility ranker.

## End-of-build review

### Follow-up: who starts with each document

The company description is now a normal workspace note. Notes, events and terms share three optional fields: `audience` limits reading, `activation: always` includes a published revision automatically, and `alwaysFor` narrows who starts with it. See [the rules](../concept/business-context.md#who-reads-a-document). An admin can preview someone's list but cannot use it to read something they couldn't open. The token count is an estimate, with no hidden ranking, budget or truncation. Untrusted documents never become instructions. The old brief's word limit and stale-number warnings retire with it.

The upgrade turns old brand versions into note revisions and drops the old store. Take the snapshot and follow [the upgrade guide](context-upgrade.md). Document audience selectors reference groups and scopes by name. Change any live references before moving a name and don't reuse a name that appears on an earlier version. This avoids rewriting immutable revisions or letting a later group read what the old one could.

### Evidence and rollout

- **Answer quality needs a live comparison.** On two clean scripted runs, search passed 6/6 launch checks and 14/14 month checks. The old build passed 5/5 and 13/14: it had no event history and missed the renamed team. The scripts supply good keywords, older notes lacked titles, and scripted answers repeat retrieved words. This establishes what can be found. It doesn't establish what an agent will look up or how it will explain conflicting accounts. The [saved reports](../fixtures/experiments/timelines/baselines/) name the commits and exact inputs. The [timeline instructions](eval-experiments.md) cover reproduction and a separately approved model and Jev comparison. No live grades, token, latency or cost comparisons yet.
- **Inferred preferences stay off.** Direct requests have an editable receipt. With separate opt-in, repeated commands can earn a private Inbox suggestion. The synthetic test first groups work by commands and subjects. Only a repeat across at least three private chats and two days reaches the stand-in judge. This can miss paraphrases that use different commands. Comparing messages has no production reader, provider or switch. Before enabling it, agree on prospective consent, provider and evidence retention, then calibrate the two intent questions against labelled examples. See [the synthetic cases](../packages/core/src/ai-calls/preference-intent.test.ts).
- **Cutover is costly to reverse.** Follow the [upgrade guide](context-upgrade.md). An old Acme workspace went from schema 55 to 61: the read-only check counted 17 rows and flagged three legacy note titles, two files converted, and a retry converted none. Two readers saw the same entries and restrictions after upgrade and after restoring the old build on a separate copy. The dry run checks rows, not every link or caller. Review pending approvals, personal scripts, apps, saved functions and unreadable skills separately. Restore the matching snapshot only before any new writes.

### Decisions to review

1. **Where to fix a fact.** The company page groups by topic or subject. It edits notes directly. Other changes start an unsent chat message so existing checks and approvals still apply. Compare **Add a note** with **Correct in chat** on the launch. Only developers and admins get the cross-company **Changes** view. Other readers can follow the history of one entry, except earlier brand descriptions, which stay admin-only.
2. **What a change means.** Compare the versions the reader can open today. Show the date move, then link to notes about that event rather than guessing why it moved. A correction can disagree with the first note. Formatting and access-only edits stay in history, outside Changes. A file revision names the Git commit that changed its bytes, so a conversion can name the operator.
3. **What stays private.** People draft and publish in a private chat, the app or the CLI. Shared chats and external MCP can read published notes only. Sharing a chat takes back pending previews of a personal draft, even for its author. The author can still publish in private. Shared chats cannot use personal preferences or suggestions. A routine can still handle its own drafts. Compare the [note cases](../packages/core/src/test/note-title-cases.ts) with the [shared chat cases](../packages/agent/src/conversations/shared-chats.test.ts).
4. **When to interrupt.** Deliver one suggestion at a time. **About you** has the switches and links to Inbox instead of recomputing a second list. Five Monday runs make one offer; opening or marking it Done grants nothing. Taking it up starts a discussion, and declining suppresses that pattern. See [delivery and retry cases](../packages/core/src/passes/suggestions.test.ts).

### Walkthrough

In the synthetic review workspace, open **Why the spring drop moved** on Home and expand **View activity**. Compare what search found with what Dipper opened. Follow Priya's correction. On **What Dipper knows**, search for `spring drop`, clear it, then open **Changes** and compare March 8 with March 10. Open **Notes about this event** for the explanation. In **Weekly reports**, open **Remembered for you** and compare it with **About you**. In **Inbox**, check the five dates before deciding on the proposed routine.

### Limits of this build

- The replay uses temporary stores, a clock, a fake Cube and explicit delivery steps. It doesn't simulate a moving warehouse or every scheduled job. The [launch](../fixtures/experiments/timelines/spring-launch.yaml) and [month](../fixtures/experiments/timelines/month.yaml) are synthetic.
- Postgres can narrow current notes and events by day and publication time. A later version can move outside the requested dates. Dipper checks the current version and follows corrections even when the other side fell outside that window. It checks access and masks documents before matching text and paging. Unbounded searches still scan records and file history. Measure large workspaces before rollout. The page offers filters from loaded entries. Effective day ranges and a note's `knownAt` reading are command options.
- A term or instruction keeps the history of its current file. Removing and recreating a file in one commit looks like an edit. A merge that changes its bytes credits the merge author. The upgrade report lists possible stale references, not a complete inventory of callers.
- Old drafts need a real title before publication. An edit in masked chat can be refused to avoid saving a placeholder over a contact. Forgetting a preference doesn't rewrite things a person already said in chat or copies they put in other documents.
