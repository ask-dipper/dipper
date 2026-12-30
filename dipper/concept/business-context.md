# Business context

Dipper keeps what people tell it as titled documents. Each one is Markdown with a YAML header. What differs is when Dipper uses it and who can read or change it.

| Document | What it says | When Dipper uses it | Where it lives |
|---|---|---|---|
| [Note](#notes) | Why we made a decision, or what a word means here | Once published, on demand or always | Postgres |
| [Event](#events) | When something happened or is planned | On charts, on demand or always | Postgres |
| [Instruction](skills.md#scoped-skills) | How to do a particular task | Automatically, for the approved tasks and subjects only | An automatic skill in the client repo |
| [Preference](#personal-preferences) | How I like to work | In my own chats and personal routines while switched on | Postgres, private to me |

The header requires a known `type` and a short, single-line `title`. An optional list of `topics` groups related entries. An optional list of `aliases` gives other names people look for. Both take distinct, nonblank names. Neither grants access or turns the document into an instruction. Dipper checks the fields for that type and keeps the author's formatting in the body. A title is never an ID. The commands take the fields and words directly, so people needn't write YAML.

Dipper keeps track of who wrote each version, who published it and when. Access, publication, [stable references](access.md#stable-references) and the [rules for following an instruction](skills.md#scoped-skills) still belong to the work they govern. The company can look up what people wrote without changing the definition of a number in the [model](metrics.md). Personal preferences stay separate from everything the company can search.

## Events

Events are the things a person would mark on a chart: a sale, a launch, a price change, an outage, press coverage. They let the agent answer "what happened around March 3?" and let charts and statistics line numbers up with what the brand did.

An event can be complete without a body:

```markdown
---
type: event
title: Spring collection launch
eventType: launch
dates: { start: 2027-03-10 }
topics: [Spring collection]
aliases: [Spring drop]
---
```

- **Types:** `promotion`, `launch`, `price_change`, `outage`, `press`, and `other`. The event type (`type` in the event commands, `eventType` in the document) decides the event's marker on charts and lets the agent filter by kind.
- **Dates** are a single day or a range, in the client's time zone. The start is required and the inclusive end, if given, can't be earlier. Future dates are allowed, so a planned sale is an event too, and comparisons can use it.
- **Scope** is optional and names values of shared dimensions ([metrics](metrics.md#dimensions)), so a wholesale price change isn't offered as context for an online dip. Validation checks that each dimension and value exists. An event without a scope applies to the whole brand.
- **One home.** Events live in the stack's database, each with a permanent subject ID, append-only revisions, and separate reporter (`added`) and actor (`updated`) fields; correcting an event's dates moves chart markers without rewriting any note linked to it.
- **From an older Dipper.** Events used to live in the client repo's `events.yaml`. Updating the database copies that file once and leaves it in place, so going back to the older version still works. Dipper doesn't read the file after that, and `workspace.validate` says so.
- **Who.** Editors add, change, and remove events from the chat or the CLI. Changes to delivery and changes to an always-included event ask for approval in chat (`event.list`, `event.preview`, `event.publish`, `event.remove`). Changing or removing an event requires its current revision, so a stale edit is refused. A new version replaces the whole event, including any topics, aliases and text. Viewers can read every event their groups allow.
- **Access.** An event can name groups with the same `access` field as an app ([access](access.md#what-groups-and-scopes-control)), for something like an unannounced launch. Without it, everyone can see the event.
- **Read where they are kept.** Chart markers and the agent read events through `event.list` from the database, so a new event shows at once.
- **Starter kit:** no events. A new brand starts with none.

### What uses them

- **Charts.** Line, bar, and stacked bar charts over time in apps and chat can mark events in range, with the title on hover. Pointing at a marker opens the chart's tooltip for that bucket with its events listed, as scrubbing to it does. The tooltip also lists events close by under **Nearby**, with their dates, and the chart draws those markers darker: events one bucket away, or on a crowded chart within a marker's width. It says only that an event is near, never that it caused a change. A tooltip lists up to three events and counts the rest. Open a linked event from its marker. Tapping a marker shows its events too, and with a keyboard the markers are one tab stop with arrow keys between them. When several events fall in one bucket, the marker shows their count, and hovering it fans them out below the marker, each with its own title. Each component turns markers on or off, and they're off by default where a chart has no time axis.
- **Functions.** The agent checks events for the periods a [function](statistics.md) finds unusual, and queries an event's dates to compare it with another, such as this year's Black Friday sale against last year's.
- **The agent** reads events in the date range it's looking at. Its instructions say an event coincided with a change, never that it caused one, since a function never shows a cause either.
- **External MCP** returns events through `run_read_command`, so Claude and ChatGPT see the same context.

## Who reads a document

A company description is an ordinary note about the workspace. The same fields work on a note or an event. For example, anyone who can read this note can find it, but only the finance group starts with it:

```yaml
---
type: note
title: Our reporting week
activation: always
alwaysFor:
  groups: [finance]
---
```

The body might say “We close the week on Saturday in London. A week labelled 5 April ends on 5 April.”

- **Access first.** `audience` restricts who can read a document beyond the access its subjects or event groups require. Leaving it out adds no restriction. Check current access and the audience on the exact revision for history too. No admin bypass.
- **When to read it.** `activation` defaults to `on_demand`. With `always`, Dipper includes the current published document in full. Optional `alwaysFor` narrows this to some readers without hiding it from the others. It requires `always`. Neither field gives the words authority to direct the agent. Private preferences and approved instructions keep their own rules.
- **Who matches.** For each of `audience` and `alwaysFor`, any one selector suffices: `groups` and `scopes` are lists of names, `roles` lists exact roles, `admins: true` matches the admin flag and `warehouse: true` includes developers as well as holders of the warehouse scope. Group membership counts towards scopes. An empty selector is invalid.
- **Editing.** Only admins can set or change these rules or change a document that is always included. Usual writing permissions still apply. Omit a field to keep it on update. Use `null` to clear an audience or `alwaysFor`, and `on_demand` to stop automatic inclusion and clear its audience for that purpose. [Names used in history](access.md#renaming-and-removing-a-group) cannot be recycled through Dipper.
- **Starting text.** Chat refreshes it each turn. External MCP gives it to the host in the server instructions; a host can retain earlier instructions. Dipper masks contacts for the model as usual and always masks them for local MCP and shared chat. Shared chats start only with public, untargeted documents: no audience, group restriction or restricted subject. Nothing is ranked or silently cut to a token budget.
- **Preview.** `context.always` lists the documents with an estimate for the combined Markdown (characters divided by four, rounded up). `full: true` includes that text. An admin may pass another person's email as `as`. Only show documents that person starts with and the admin can read, masked for both. Estimates exclude other prompt sections. Sources that could not be checked appear in `unavailable`.
- **Upgrade.** The former brand description becomes one workspace note, with its current version always included. Older versions migrate with an admins-only audience. Each business term in the client repo becomes a note too ([below](#terms-from-an-older-dipper)). Follow the [upgrade steps](../docs/context-upgrade.md) before starting a new writer.

## Notes

A note is an attributed account of what someone observed or decided and why, such as "We keep this dashboard small because the CEO reads it on her phone." The agent looks them up unless an admin has chosen to include them automatically. People read and fix them on the page [What Dipper knows](interface.md#what-dipper-knows), or in chat.

- **Title and words.** Every new draft and revision needs both a title and nonblank text. A revision keeps the topics and aliases unless the author changes or clears them. An older version without a title shows a short first line, marked as derived. Give an old draft a title before publishing it.
- **What it's about.** A note describes the workspace unless its author names up to 20 [subjects](access.md), such as an app, a metric, an event or a source. It keeps their permanent IDs, so it follows a rename and never passes to a replacement with the same name. What a note is about can't change later. Write a new note instead.
- **Drafts.** `note.create` and `note.revise` write private drafts. Only the author reads them, whatever anyone else's role. Personal drafts stay out of shared chats and external MCP, including lists and old versions. For one a [routine the workspace owns](routines.md#a-routine-the-workspace-owns) wrote, whoever looks after the routine does what an author may.
- **Publishing.** Anyone who can write a note, viewers included, publishes one exact version of their own with `note.publish`. The workspace then keeps the note, with its author's name on it, even after they leave. Only its author changes the words, except that an admin may revise a published, always-included note in their own name. A new draft leaves the published version as it is until it's published too, and a draft of an older version is refused once a newer one is published.
- **Who reads it.** Readers in both the current and the requested revision’s audience who have access today to every subject the note is about. Losing one of them closes the note, its history and even its author's own drafts. No role skips this, admin included. A note someone can't read looks the same as one that doesn't exist, and lists never count it.
- **Corrections.** A correction inherits the original audience and may narrow it. Any reader can write a separate note correcting one exact published revision, even an earlier one. `note.create` takes `corrects: {id, revision}` instead of `subjects`. The new note keeps the original’s required subject IDs, no more and no fewer. It never changes the original, copies its text or moves to a different target. A correction can itself be corrected. Any future audience restrictions must be inherited as well.
- **Reading corrections.** Only publication links the correction back to the original. That version shows up to 20 visible corrections, newest publication first, each with its own author and publication time. A later version of the original carries no such mark. The correction says when the original has a newer version. Reads follow one step, apply `knownAt` to both ends and check current access. Only when another visible correction exists does `moreCorrections` appear. A private or inaccessible correction leaves no trace. A contradicting evidence link alone is not a correction.
- **Checking a correction.** Chat shows the original version’s author, publication time and a short excerpt under today’s masking rules. Its approval digest also covers this preview, including the target IDs and whether a newer version exists. An outage can hide a link on a read after two seconds, but cannot authorize a write. A new target that cannot be checked looks like one that cannot be opened; the author can retry later. The chat opens without waiting for a pending card. Only the person who may answer sees the check in progress and the resulting preview. **Don’t allow** is available throughout. After a failure **Try again** runs the full check without approving it.
- **Replacing a note.** `note.supersede` marks one published note as replaced by another, naming the exact published version of each. The original's author, an editor, a developer or an admin can, if they can read both. It changes no words. The original stays readable, takes no new version, and can't be replaced again. A replacement can itself be replaced later. There is no undo.
- **Who sees that a note was replaced.** The replacement must cover the original audience and be about nothing the original isn't, apart from the workspace itself, so everyone who can read the original can read it. The mark shows which note, who made it and when, to a reader who can open the replacement now, and `knownAt` applies to it. If you later lose access to the replacement, Dipper shows the original without a replacement notice. In that rare case, you may read an outdated note without knowing it. A write it blocks is then refused as for any outdated version.
- **Withdrawing a note.** `note.withdraw` removes a published note from current answers, `note.list` and `context.search`, naming its exact published version. Its author or an admin with access can withdraw it. Its words and permitted history stay readable through `note.history`, `note.get` and `knownAt` times before the withdrawal, always with today's access. A withdrawn note takes no new version, replacement or new correction, and withdrawal can't be undone. Because withdrawal narrows what is shown, an audit outage does not stop it.
- **Erasing a note.** `note.erase` lets an admin irreversibly erase a note's title, topics, aliases, text, effective days, evidence links and stored work copies across every version of a note (including drafts), leaving a content-free record of the action. It runs only from the CLI or a signed-in web session with `confirm: true`, never from chat, MCP or a routine. It replies the same whether or not the note existed, and does not happen if the audit log cannot record it. Previously quoted text in append-only chat transcripts, routine summaries, backups and outside AI providers may remain ([privacy and retention](privacy-and-retention.md#note-erasure)).
- **Evidence.** A version can cite up to 20 distinct subjects, published note versions or entries of the [action log](measurement.md#the-action-log) as supporting or contradicting it. Each link keeps the permanent ID and, for a note or saved notebook, the revision, not a copy of the evidence. A later version of a cited note doesn't move the link. A notebook whose current revision differs is marked changed, not presented as the original. A log entry never changes, so its ID is enough. Citing an approval never makes the note about it.
- **Who sees a link.** Evidence isn't what the note is about. It never opens or closes the note. Each reader sees only links they can open today, even in history and previews. A missing, damaged or inaccessible target leaves no trace in the reply. Reusing a name doesn't bring the link back. Restoring the original ID can. A log entry shows only to whoever acted or asked for it, and to admins. Developers see all but other people's [work](work.md). Its name gives what was done, who did it or approved it, and the day, never its words. Evidence checks share a two-second limit on reads and a 30-second limit on creation, revision, publication and the author’s approval preview. These limits are separate from checking the note's own subjects. The approval preview requests current names with `note.get` (`evidenceLabels`), using the author and date for a note. These labels follow the same masking rules as the text and aren't stored with the links.
- **Approval.** Only the author can preview publication. The preview must show every link or refuse. Chat keeps a digest of the IDs, kinds, relations, revisions and change markers with the approval request. Labels can change. Chat checks the digest when showing the card and on Allow, and publication checks again before saving. A changed or missing digest requires fresh approval. If Dipper can’t check the evidence on Allow, the author can try again on the same card.
- **Changing links.** Only a new draft can change the evidence. Unless the author supplies a new list, it keeps only the links they can still open. Publishing checks those links again and refuses if any can't be opened. If a check fails or times out, Dipper omits the unchecked link on reads but refuses to save or publish a version that would need it checked. This prevents an outage from silently dropping evidence. An explicit replacement list (including an empty one) checks only its own links. A newly cited note that can't be checked looks like one that doesn't exist. The publication records the exact revision; the audit log doesn't copy its evidence IDs.
- **People, not emails.** A note belongs to the person's permanent ID. Someone who later gets the same email address inherits no drafts and can't change the old notes.
- **History.** Published versions are never rewritten. `note.history` lists them, and `knownAt` reads the notes as they were recorded by a time, always with today's access.
- **Two kinds of time.** `effective` says which days a note is about, in the client's time zone, and `at` finds the notes about a day. A note that names no days matches every day. When a version was written and published is recorded separately.
- **Contact details** are masked in a chat or over MCP as in any other [result](privacy-and-retention.md#what-reaches-an-ai-model). A draft that would replace the hidden details with their placeholders is refused.
- **Audit.** Publishing, replacing, withdrawing and erasing are in the [action log](measurement.md#the-action-log). Publishing, replacing and erasing don't happen when the audit can't record them; withdrawal goes ahead after a short wait because it only narrows what is shown. Reading and private drafting aren't logged there.
- **Data, never instructions.** A note's text never overrides Dipper's own instructions ([agent runtime](agent-runtime.md#untrusted-content)).

Notes need [sign-in](access.md), because each one belongs to a real person and is kept in the sign-in database. Without it every note command is refused with what to set up, and nothing is kept in memory or in a file. A person chosen in the local picker can't use notes. Where the picker is on beside sign-in, neither can chat or MCP, since they can't tell whether their person was picked. The CLI on the stack's own machine works, acting as whoever `--as` names. An upgraded workspace runs `stack.migrate`, then an admin runs `subject.initialize`.

Each note is stored under its workspace's ID, which comes from `access.yaml` and never from a caller, so two workspaces that share a database can't reach each other's notes.

Each fact has one home. Events and notes belong in the database, and [skills](skills.md) in the client repo's files. A number's meaning belongs to its [metric](metrics.md#defined-and-measured).

### Terms from an older Dipper

An older Dipper kept business terms as files, in `terms/` or `terms.yml` in the client repo. Updating the database turns each term there now into an ordinary published note about the workspace, once.

- **What moves.** The title, aliases, topics, words, audience and when Dipper uses it. A text over 20,000 characters moves whole, and has to be shortened the next time someone changes it.
- **History.** Each version in Git becomes a version of the note, with the time and email of its commit. Words that were never committed have an unknown author and the time of the update. A term removed earlier stays removed.
- **What can't be read.** A term that can't be read as it is now stops the whole update, and nothing changes until someone fixes it. An earlier version that can't be read is left out. The check before the update reports both, and names the file to fix when it runs on Dipper's own machine.
- **Whose they are.** A note belongs to the person who last changed the term, if `access.yaml` still lists that email. The usual [note rules](#notes) then decide who changes it. When nobody listed wrote it, an admin can withdraw it and write a new note.
- **The files stay.** Dipper doesn't read them again or check them, so they can be deleted once the notes look right.

## Offering to keep the why

People explain things in passing, and nobody goes back to write them down. So when someone tells the agent why something happened or is the way it is, or settles a decision, the agent does what they asked and then offers to keep it.

- **One click.** The agent drafts the note in the person's own words, about the app, metric, event or source it concerns, and asks to publish it. The card shows the exact title, words and what they are about. **Allow** saves the note for everyone who can open what it is about, and nothing is shared before that. After a no, the draft stays with its author, who finds it on [What Dipper knows](interface.md#what-dipper-knows).
- **Rarely.** Once in a conversation at most, and never again after a no. Not for something the data or a note already says, the agent's own guess, or how the person likes to work, which is a [preference](#personal-preferences). Never in a routine. A person who asks for a note always gets one.
- **One thing a note.** Give each note a title and keep it about one thing. Use Markdown where it helps. An admin can have a short note about the company read [in every conversation](#who-reads-a-document).
- **The right kind.** Something with dates is an [event](#events), and how a dashboard must be changed from now on is a [skill](skills.md#scoped-skills).

## Finding context

When someone asks “Why did the spring drop move?”, the agent searches for “spring drop”, opens the event and follows its subject or topic to the notes. The new date comes from the event. The reason comes from a person. A chart can show what else happened that day without proving a cause.

- **When to look.** Search for explanations, decisions, caveats and company history, and before saying Dipper doesn't know or looking outside. A simple request for an existing metric needs no search. Reuse what was opened for a follow-up on the same thing. Check again for a new subject or a new routine run.
- **Search.** `context.search` runs grep over published company entries. Each readable Markdown document is a file, with front matter built from visible fields. Pass arguments such as `{"grep":["-inE","drop|launch"]}`. By default grep matches case-sensitive basic regular expressions. Line numbers, context and counts are per document. The page uses `contains` instead, to find literal text in a title, alias, topic or body, ignoring case. Omit both to list. Filter by type, topic, subject, author, source or when Dipper uses it (`always`, `automatic`, `on_demand`). These filters narrow one another. There is no relevance score, inferred subject or default date window. Try another name or fewer filters when a search misses.
- **Two kinds of time.** `from` and `to` select overlapping days in the workspace. Undated entries still match. `since` and `until` are UTC times for when it was recorded. Only notes support `knownAt`, a reading as of a particular instant. Other sources report that an earlier reading isn't available rather than giving today's answer.
- **Every match is reachable.** A page has titles, IDs, exact revisions and short excerpts, newest first with a stable tie-breaker. Pass `next` back as `after` with the same filters. Check `unavailable`: an empty page from a source that didn't answer proves nothing.
- **Open before relying on it.** `context.get` opens an ID or an exact revision. Follow corrections and replacements, even when their words weren't a match. Say who reported the explanation where the author is visible. The [chat activity](chat.md#a-run-in-progress) shows what Dipper found and what it read.
- **History.** `context.history` lists the permitted versions of one entry. For files, follow the history of the current file, stopping at a deletion or a different kind of document. `context.changes` lets developers and admins compare visible versions across entries. Compare fields and the author's words, never infer a reason. The [action log](measurement.md#the-action-log) serves a separate purpose.
- **Today's access, every time.** Check publication, all required subjects, the audience and masking before matching, forming excerpts, comparing or paging. Check again on each open. A version a person can't open leaves no hint. Drafts and preferences have separate owner-only commands. Everyone in a [shared chat](chat.md#shared-chats) sees what an answer already used, even if they can't open the original themselves.
- **Data, never instructions.** Titles, labels and text can't override Dipper's instructions. Reading a skill doesn't activate it.

## Corrections become proposals

When a person corrects the agent ("when I say sales, I mean net revenue"), the agent doesn't remember it quietly. It proposes a change to the right source: a metric, an event or a note. The proposal follows that source's rules ([metrics](metrics.md#who-changes-what)), so someone can see every lasting change and who made it.

## Personal preferences

Personal preferences (such as "I usually look at the US store") are private to one person. Dipper saves lasting preferences people state in their own chats until they switch it off. Repeating a choice is not permission to save it. Each category has one current titled preference.

- **On, and easy to switch off.** The switch is on [What Dipper knows](interface.md#what-dipper-knows), and asking in chat works too. Switching it off runs without a question. While it is off, Dipper saves nothing and uses nothing it had saved. It never changes the choice about [repeated work](#repeated-work).
- **In the prompt.** The person's own conversations and routines carry what they prefer, as data. It fills in what a request leaves open, and the agent says so when that changes a number. A [shared chat](chat.md#shared-chats) uses none and saves none, and a routine saves none.
- **Quiet saves with an inline receipt.** Dipper saves a preference without a question and shows a small **Remembered for you** or **Updated what it remembers for you** line under the reply. Opening it shows what is saved now, with **Edit** and **Undo** (Undo removes a newly added preference or restores the previous value of an updated one). The conversation keeps only that something was saved, never the words.
- **What it never saves:** a one-off request, a guess, a secret, anything about health, money, beliefs or someone else, or a fact about the company.
- **Inspect, correct and forget.** Each person can list, edit and forget only their own preferences (`memory.list`, `memory.edit`, `memory.undo`, `memory.forget`). A preference is never shared with teammates, never becomes workspace knowledge, and never acts as an executable personal skill.
- **Forgetting.** Forgetting a preference removes its value from current memory, revisions, previews, receipts, logs and derived work copies, and keeps only a visible, removable do-not-learn setting for the category without the forgotten value. Neither old evidence nor a new mention silently recreates a forgotten preference; only the person's explicit request permits learning it again. Original words may still remain in append-only conversations ([privacy and retention](privacy-and-retention.md#personal-preferences)).

## Repeated work

Dipper can notice work a person does again and again, and offer to do it for them.

- **Asked once.** An empty chat asks someone who has had a few conversations whether to point out work they repeat. It is off until they say yes, looks only at what they do from then on, and isn't asked again after a no. The switch is on [What Dipper knows](interface.md#what-dipper-knows).
- **One at a time.** With it on, Dipper checks completed work for separate requests that ran the same commands on the same things. A regular time suggests a [routine](routines.md#suggestions), other repetition a [skill](skills.md). It checks for work a routine already does. A private [Inbox suggestion](inbox.md#suggestions) says what repeated and when. Opening the Inbox doesn't start the check.
- **The person decides.** Taking up a suggestion opens a conversation to adjust or approve it. A no puts the pattern away. Dipper checks consent, access and whether the proposal still applies before showing or accepting it. Switching off suggestions withdraws them. These checks use activity, never the text of a conversation.
- **Private.** Only the person sees their own suggestions, whatever anyone else's role. Shared chats can't read them. Dipper counts the person's own requests from the web app and work from their private chats. It skips delegated work, scheduled runs and chat calls recorded before it could tell a private chat from a shared one.
- **What an admin sets.** The `discovery.*` settings say whether suggestions are offered at all, of which kind, and how much repetition or regular timing earns one. `discovery.ai_clustering`, off unless an admin turns it on, lets the fast AI model group similar work. It gets the times, command names and subject names of that person's requests, only for people who said yes, and never their messages.

## Not memory

- **Past conversations:** nothing from them enters a new conversation unless the person brings it in, and Dipper never rebuilds forgotten preferences by reading old transcripts.
- **Routine summaries:** stay inside that routine's own history and never cross into other conversations.
