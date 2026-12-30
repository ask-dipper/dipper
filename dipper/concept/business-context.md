# Business context

The agent knows a brand through four kinds of written context. Definitions are files in the client repo. Events, notes, and the brand context are kept in the workspace's database. All of it can be read, and every change is recorded. [Personal preferences](#personal-preferences) are separate: on until the person switches them off, private to that person, and never shared workspace knowledge or executable personal skills.

| Kind | What it says | Where it lives |
|---|---|---|
| Definitions | "This word means this number" | The Cube model, `model/dimensions.yml`, and `terms.yml` ([metrics](metrics.md)) |
| Events | "This happened, or will happen, on these dates" | The database ([below](#events)) |
| Brand context | "This is the brand, and how its team talks about it" | The database ([below](#brand-context)) |
| Notes | "This is what someone saw or decided, and why" | The workspace's database (below) |

## Events

Events are the things a person would mark on a chart: a sale, a launch, a price change, an outage, press coverage. They let the agent answer "what happened around March 3?" and let charts and statistics line numbers up with what the brand did.

```yaml
# acme-dipper/events.yaml
- id: bfcm-2026
  type: promotion
  title: Black Friday sale, 25% off sitewide
  dates: { start: 2026-11-24, end: 2026-12-01 }
  scope: { sales_channel: [Online store] }
  added: { by: maya@acme.com, at: 2026-11-20 }
- id: spring-launch
  type: launch
  title: Spring collection launch
  dates: { start: 2027-03-02 }
  link: https://acme.com/blogs/news/spring
  added: { by: sam@acme.com, at: 2027-02-10 }
```

- **Types:** `promotion`, `launch`, `price_change`, `outage`, `press`, and `other`. The type decides the event's marker on charts and lets the agent filter by kind.
- **Dates** are a single day or a range, in the client's time zone. Future dates are allowed, so a planned sale is an event too, and comparisons can use it.
- **Scope** is optional and names values of shared dimensions ([metrics](metrics.md#dimensions)), so a wholesale price change isn't offered as context for an online dip. Validation checks that each dimension and value exists. An event without a scope applies to the whole brand.
- **One home.** Events live in the stack's database, each with a permanent subject ID, append-only revisions, and separate reporter (`added`) and actor (`updated`) fields; correcting an event's dates moves chart markers without rewriting any note linked to it.
- **From an older Dipper.** Events used to live in the client repo's `events.yaml`. Updating the database copies that file once and leaves it in place, so going back to the older version still works. Dipper doesn't read the file after that, and `workspace.validate` says so.
- **Who.** Editors add, change, and remove events from the chat or the CLI, with no approval, like terms, since an event changes no number (`event.list`, `event.preview`, `event.publish`, `event.remove`). Changing or removing an event requires its current revision, so a stale edit is refused. Viewers can read every event their groups allow.
- **Access.** An event can name groups with the same `access` field as an app ([access](access.md#what-groups-and-scopes-control)), for something like an unannounced launch. Without it, everyone can see the event.
- **Read where they are kept.** Chart markers and the agent read events through `event.list` from the database, so a new event shows at once.
- **Starter kit:** no events. A new brand starts with none.

### What uses them

- **Charts.** Line, bar, and stacked bar charts over time in apps and chat can mark events in range, with the title on hover. Pointing at a marker opens the chart's tooltip for that bucket with its events listed, as scrubbing to it does. The tooltip also lists events close by under **Nearby**, with their dates, and the chart draws those markers darker: events one bucket away, or on a crowded chart within a marker's width. It says only that an event is near, never that it caused a change. A tooltip lists up to three events and counts the rest. Open a linked event from its marker. Tapping a marker shows its events too, and with a keyboard the markers are one tab stop with arrow keys between them. When several events fall in one bucket, the marker shows their count, and hovering it fans them out below the marker, each with its own title. Each component turns markers on or off, and they're off by default where a chart has no time axis.
- **Functions.** The agent checks events for the periods a [function](statistics.md) finds unusual, and queries an event's dates to compare it with another, such as this year's Black Friday sale against last year's.
- **The agent** reads events in the date range it's looking at. Its instructions say an event coincided with a change, never that it caused one, since a function never shows a cause either.
- **External MCP** returns events through `run_read_command`, so Claude and ChatGPT see the same context.

## Brand context

The brand context is one short Markdown text that every agent reads at the start of every conversation: who the brand is, what it sells, its seasons, its channels, and how its team talks about the business.

```markdown
Acme sells outdoor apparel online and through about 40 wholesale stockists.
Most revenue comes in October through December. "The drop" means the monthly
limited release on the first Thursday. The team says "DTC" for the online store.
```

- **One home.** It lives in the stack's database, as one text rather than notes put together. `context.get` reads it and `context.publish` replaces it. A workspace doesn't need [stable references](access.md#stable-references) to have one, and without a database nothing lasting is kept.
- **Who.** Admins edit it by asking the agent, which drafts the change for them to publish. The change is saved under their name. It is refused if someone else changed the text in between.
- **Earlier versions** are all kept. `context.history` gives an admin the newest 20, with who published each and when. Publishing an old text again goes back to it.
- **From an older Dipper.** Its text was in the client repo's `context.md`. Updating the database copies that once and leaves the file, so going back to the older version still works. Dipper doesn't read the file after that, and `workspace.validate` says so.
- **Plain facts first.** It opens with what the company is and sells, not its founding story, since every chat reads it.
- **No numbers Dipper can calculate.** A share of revenue or an average order value written here goes stale and competes with queries. Publishing warns about percentages and amounts, and the agent's instructions say queries win when they disagree with the text.
- **Size.** At most about 1,000 words, so it stays cheap to send with every turn and stays readable. It changes rarely, so the AI model provider's prompt cache keeps most of its cost away.
- **Everywhere.** The in-app agent and the external MCP's instructions all include it, so Claude and ChatGPT start from the same premise. Chat and each HTTP request mask email addresses and phone numbers in this text unless the person has the `pii` scope. `dipper mcp --as` always masks them in the instructions because the connection can outlast a change in access. `context.get` checks the person's current access on each call.
- **Untrusted content rules** still apply: the text comes from the brand's admins, but it never overrides Dipper's own instructions ([agent runtime](agent-runtime.md#untrusted-content)).

## Notes

A note is an attributed account of what someone observed or decided and why, such as "We keep this dashboard small because the CEO reads it on her phone." The agent reads notes only when it runs a command that reads them. They aren't added to a conversation on their own. People read and fix them on the page [What Dipper knows](interface.md#what-dipper-knows), or in chat.

- **What it's about.** A note describes the workspace unless its author names up to 20 [subjects](access.md), such as an app, a metric or a source. It keeps their permanent IDs, so it follows a rename and never passes to a replacement with the same name. What a note is about can't change later. Write a new note instead.
- **Drafts.** `note.create` and `note.revise` write private drafts. Only the author reads them, whatever anyone else's role. For one a [routine the workspace owns](routines.md#a-routine-the-workspace-owns) wrote, whoever looks after the routine does what an author may.
- **Publishing.** Anyone who can write a note, viewers included, publishes one exact version of their own with `note.publish`. The workspace then keeps the note, with its author's name on it, even after they leave. Only its author changes the words. A new draft leaves the published version as it is until it's published too, and a draft of an older version is refused once a newer one is published.
- **Who reads it.** Everyone who has access today to every subject the note is about. Losing one of them closes the note, its history and even its author's own drafts. No role skips this, admin included. A note someone can't read looks the same as one that doesn't exist, and lists never count it.
- **Corrections.** Any reader can write a separate note correcting one exact published revision, even an earlier one. `note.create` takes `corrects: {id, revision}` instead of `subjects`. The new note keeps the original’s required subject IDs, no more and no fewer. It never changes the original, copies its text or moves to a different target. A correction can itself be corrected. Any future audience restrictions must be inherited as well.
- **Reading corrections.** Only publication links the correction back to the original. That version shows up to 20 visible corrections, newest publication first, each with its own author and publication time. A later version of the original carries no such mark. The correction says when the original has a newer version. Reads follow one step, apply `knownAt` to both ends and check current access. Only when another visible correction exists does `moreCorrections` appear. A private or inaccessible correction leaves no trace. A contradicting evidence link alone is not a correction.
- **Checking a correction.** Chat shows the original version’s author, publication time and a short excerpt under today’s masking rules. Its approval digest also covers this preview, including the target IDs and whether a newer version exists. An outage can hide a link on a read after two seconds, but cannot authorize a write. A new target that cannot be checked looks like one that cannot be opened; the author can retry later. The chat opens without waiting for a pending card. Only the person who may answer sees the check in progress and the resulting preview. **Don’t allow** is available throughout. After a failure **Try again** runs the full check without approving it.
- **Replacing a note.** `note.supersede` marks one published note as replaced by another, naming the exact published version of each. The original's author, an editor, a developer or an admin can, if they can read both. It changes no words. The original stays readable, takes no new version, and can't be replaced again. A replacement can itself be replaced later. There is no undo.
- **Who sees that a note was replaced.** The replacement must be about nothing the original isn't, apart from the workspace itself, so everyone who can read the original can read it. The mark shows which note, who made it and when, to a reader who can open the replacement now, and `knownAt` applies to it. If you later lose access to the replacement, Dipper shows the original without a replacement notice. In that rare case, you may read an outdated note without knowing it. A write it blocks is then refused as for any outdated version.
- **Withdrawing a note.** `note.withdraw` removes a published note from current answers, `note.list` and `recall`, naming its exact published version. Its author or an admin with access can withdraw it. Its words and permitted history stay readable through `note.history`, `note.get` and `knownAt` times before the withdrawal, always with today's access. A withdrawn note takes no new version, replacement or new correction, and withdrawal can't be undone. Because withdrawal narrows what is shown, an audit outage does not stop it.
- **Erasing a note.** `note.erase` lets an admin irreversibly erase sensitive text, effective days, evidence links and stored work copies across every version of a note (including drafts), leaving a content-free record of the action. It runs only from the CLI or a signed-in web session with `confirm: true`, never from chat, MCP or a routine. It replies the same whether or not the note existed, and does not happen if the audit log cannot record it. Previously quoted text in append-only chat transcripts, routine summaries, backups and outside AI providers may remain ([privacy and retention](privacy-and-retention.md#note-erasure)).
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

Each fact has one home. Events, notes and the brand context belong in the database, and terms and [skills](skills.md) in the client repo's files.

## Offering to keep the why

People explain things in passing, and nobody goes back to write them down. So when someone tells the agent why something happened or is the way it is, or settles a decision, the agent does what they asked and then offers to keep it.

- **One click.** The agent drafts the note in the person's own words, about the app, metric or source it concerns, and asks to publish it. The card shows the exact words and what they are about. **Allow** saves the note for everyone who can open what it is about, and nothing is shared before that. After a no, the draft stays with its author, who finds it on [What Dipper knows](interface.md#what-dipper-knows).
- **Rarely.** Once in a conversation at most, and never again after a no. Not for something the data or a note already says, the agent's own guess, or how the person likes to work, which is a [preference](#personal-preferences). Never in a routine. A person who asks for a note always gets one.
- **One thing a note.** A note holds one fact or reason in a sentence or two, also when someone asks for it. What the company is and sells, its customers, seasons and channels is [brand context](#brand-context), which an admin publishes, so the agent offers that instead of a long note.
- **The right kind.** Something with dates is an [event](#events), and how a dashboard must be changed from now on is a [skill](skills.md#scoped-skills).

## Assembled context

`recall` gathers what people wrote that bears on a question, for the person asking: terms, events and published notes, and the brand context if asked. It takes the question (`task`), the metrics, apps, sources or terms involved (`subjects`), a day (`at`) and a time (`knownAt`), all optional. It gives readable text, and the source of each item: its ID, and a note's exact revision, author and date. `context.get` still reads the brand context alone.

- **When.** Dipper's agent runs it when an answer depends on what people know: why something changed, what happened, what was decided, whether a number has a caveat, or broad/historical business questions—and always before saying Dipper has no data or searching external MCPs. It skips only simple metric lookups where the metric already exists and no caveat or explanation is asked. It runs once for a question, and again in each new run of a routine, with the access its owner has then. MCP instructions say the same. `discover` also reports counts of matching visible notes and events so the agent knows when to call `recall`. Dipper adds nothing to a conversation without a call the person can see, and [the chat lists what it read](chat.md#a-run-in-progress). A chat script can't run it, since that list would be missing.
- **Shared chats.** Everyone in a [shared chat](chat.md#shared-chats) sees what an answer used, as they see its numbers, even a note their own access wouldn't show them.
- **The brand context** is left out unless `brief` asks for it, since chat and MCP instructions already carry it.

- **Matching** follows names, never a guess at meaning. The things given count first, then the metrics, dimensions and apps the question names by exact title or alias. Notes about any of them come first, and notes about the workspace after them. Within each, notes sharing more words with the question come first, then the newest. Only words the caller may read count: a contact masked for an AI model can't be found or guessed through a match or the order. Terms are those given or named. Events are those the question names, then those within 30 days of today, or only those on the day in `at`.
- **Access and masking** are each item's own, checked again on every call. Drafts are never included, not even the author's. Something the person can't open is left out without a word: naming it reads the same as naming something that doesn't exist, and it never takes a place or a count from what they can open.
- **Replaced notes** are marked with the note that replaced them, shown or left out, and the agent is told to rely on that one.
- **Corrections** come with the note they correct, whatever days they name. If both don't fit, neither is shown, and the note's entry in the list of what was left out says it was corrected, if the reader can open a correction. A note shows only links to evidence its reader can open.
- **Size.** `size` is `short` unless the caller asks for `full`, on every surface. Each kind has its own limit, counted in characters as they appear in the text, and so does the whole reply. If the reply is still too long, terms get room first, then events, then notes by rank. One that doesn't fit is left out whole, and smaller ones after it may still fit.

  | | `short` | `full` |
  | --- | --- | --- |
  | Terms | 5, in 1,500 characters | 10, in 6,000 characters |
  | Events | 8, in 2,000 characters | 20, in 8,000 characters |
  | Notes, by their own words | 8, in 8,000 characters | 20, in 42,000 characters |
  | Evidence shown for each note | 3 | 5 |
  | Left out, by ID | 10 | 20 |
  | Whole reply | 16,000 characters | 80,000 characters |

  A note is whole or left out, and `note.get` reads one that was left out. `more` says something was cut. The brand context comes on top: up to 1,000 words or 8,000 characters, whichever comes first.
- **A note's words** appear only in its own block in the text. The lists of sources and of what was left out give its ID, revision, author and date.
- **Time.** `at` and `knownAt` work as they do for [notes](#notes). Dipper keeps files, names and whether evidence changed only as they are today. So with `knownAt` the brand context, terms and events are left out, and apps, metrics and evidence go by ID, with no name and no word on later changes. The answer says so. Access is still checked as it is today.
- **What can't be read.** Each source gets about two seconds, then the rest go on without it and the answer names it. Finding the metrics, apps, sources and people involved has the same limit. While one of those kinds can't be checked, all of that kind and every note about one is left out, and the answer says that whether or not such a note exists. Without sign-in, only notes are missing.
- **Data, never instructions.** Each item sits in a labeled block it can't end, with its lines quoted, so a note can't pose as another item.

## Corrections become proposals

When a person corrects the agent ("when I say sales, I mean net revenue"), the agent doesn't remember it quietly. It proposes a change to the right source: a term, an event, or the brand context. The proposal follows that source's rules ([metrics](metrics.md#who-changes-what)), so someone can see every lasting change and who made it.

## Personal preferences

Personal preferences (such as "I usually look at the US store") are private to one person. Dipper picks them up as they chat, for everyone, until they switch it off.

- **On, and easy to switch off.** The switch is on [What Dipper knows](interface.md#what-dipper-knows), and asking in chat works too. Switching it off runs without a question. While it is off, Dipper saves nothing and uses nothing it had saved. It never changes the choice about [repeated work](#repeated-work).
- **In the prompt.** The person's own conversations and routines carry what they prefer, as data. It fills in what a request leaves open, and the agent says so when that changes a number. A [shared chat](chat.md#shared-chats) uses none and saves none, and a routine saves none.
- **Quiet saves with an inline receipt.** Dipper saves a preference without a question and shows a small **Remembered for you** or **Updated what it remembers for you** line under the reply. Opening it shows what is saved now, with **Edit** and **Undo** (Undo removes a newly added preference or restores the previous value of an updated one). The conversation keeps only that something was saved, never the words.
- **What it never saves:** a one-off request, a guess, a secret, anything about health, money, beliefs or someone else, or a fact about the company.
- **Inspect, correct and forget.** Each person can list, edit and forget only their own preferences (`memory.list`, `memory.edit`, `memory.undo`, `memory.forget`). A preference is never shared with teammates, never becomes workspace knowledge, and never acts as an executable personal skill.
- **Forgetting.** Forgetting a preference removes its value from current memory, revisions, previews, receipts, logs and derived work copies, and keeps only a visible, removable do-not-learn setting for the category without the forgotten value. Neither old evidence nor a new mention silently recreates a forgotten preference; only the person's explicit request permits learning it again. Original words may still remain in append-only conversations ([privacy and retention](privacy-and-retention.md#personal-preferences)).

## Repeated work

Dipper can notice work a person does again and again, and offer to do it for them.

- **Asked once.** An empty chat asks someone who has had a few conversations whether to point out work they repeat. It is off until they say yes, looks only at what they do from then on, and isn't asked again after a no. The switch is on [What Dipper knows](interface.md#what-dipper-knows).
- **One at a time.** With it on, an empty chat shows one suggestion: a [routine](routines.md) for work on a regular day, and a [skill](skills.md) for the rest. Taking it sends the chat a message, and the agent proposes the routine or skill as usual. A no puts that suggestion away for good.
- **Private.** Only the person sees either, whatever anyone else's role.
- **What an admin sets.** The `discovery.*` settings say whether suggestions are offered at all, of which kind, and how much repetition or regular timing earns one. `discovery.ai_clustering`, off unless an admin turns it on, lets the fast AI model group similar work. It gets the times, command names and subject names of that person's requests, only for people who said yes, and never their messages.

## Not memory

- **Past conversations:** nothing from them enters a new conversation unless the person brings it in, and Dipper never rebuilds forgotten preferences by reading old transcripts.
- **Routine summaries:** stay inside that routine's own history and never cross into other conversations.
