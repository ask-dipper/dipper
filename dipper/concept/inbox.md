# Inbox

[Inbox](interface.md#top-bar) is where you find work sent to you. A chat you start stays in Recent. Your own Dipper can read your inbox when you ask. Other people, including admins, can only see threads they belong to.

## Reading and answering

- Press **G** then **I** to open Inbox. The count shows unread threads outside Done. **Needs you** comes first, followed by **Today** and **Earlier**. Choose a thread to open the full conversation beside the list. On a narrow screen the conversation takes the screen and the back arrow returns to the list.
- Opening a thread marks it read for you. Use the message menu to mark it unread. **Done** puts it away for you. **Undo** or ⌘Z (Ctrl Z) brings it back, as does **Move to inbox** in Done. A message arriving afterwards reopens the thread. Moving a question to Done leaves it unanswered.
- A [routine](routines.md) with news, a question or a failure opens its existing private conversation. Answering there resumes the same run. If it asks another question, the thread reopens even if you marked the first one Done. A delayed notice cannot replace a newer question or completed report. Quiet runs stay in history. When an answered run finishes quietly or waits for a background job, its question moves to Done. A new question or report brings the conversation back.
- Each [alert](alerts.md#sending) using Inbox has one private thread. Each delivery adds a notice without asking a model. When chat is available you can follow up in that conversation. When chat is unavailable, Inbox shows the stored notices directly. The next successful delivery brings the conversation up to date without duplicating earlier notices. Alerts can reach Inbox without a model or email service.
- A [workflow](workflows.md#a-run) opens one private thread for a run when a step asks before it changes something, or when the run fails. The thread links to the run's steps. No model writes it.
- An [order](reordering.md) opens one private thread for each person who may agree to it, and one for whoever sent it, which says how it went and later how it turned out. No model writes them.
- `inbox.list` lists your inbox, Done or both. With `countOnly` it returns just the unread count and an empty list. `inbox.get` reads a thread without changing it. `inbox.mark` changes your own read or Done state. Include the thread version to leave newer arrivals alone.

## Sending a message

- In **New message**, start typing a note to yourself or mention a coworker with **@**. The subject is optional. You confirm any extra recipients named in the message before it goes out.
- Search **To** by name, handle or email. You can also paste a list of workspace addresses or handles. If one doesn’t match, the whole list waits for correction. Duplicate recipients count once. Expand the count to review everyone. The same search works when adding coworkers, choosing who Dipper can message or picking senders for a routine.
- If you type a full name that could also refer to a shorter handle, choose which coworker you meant. Dipper also flags unknown handles before you send. Correct the name or choose **Keep as text**. In a large thread, open the participant count at the top to check who can see your reply. Adding people gives them the full history, including files and requests.
- `inbox.people` lists handles, workspace addresses and group names. It leaves out support accounts, roles, scopes and membership lists. The usual [contact masking](privacy-and-retention.md#what-reaches-an-ai-model) applies to model results. Dipper can still identify participants by handle.
- A [support account](access.md#roles) can only write notes to itself. `inbox.people` leaves it out, so a coworker couldn’t reply to it. Dipper refuses its message to anyone else before saving anything, and says why. **@Dipper** still answers in its notes.
- Switch between conversations without losing a draft. Inbox keeps new messages and replies separately in memory. Sending clears that draft. Leaving Inbox, switching accounts or reloading the page clears all unsent drafts.
- Paste a web address or Dipper path right into the message. The reader can open it without Dipper fetching a preview. A handle inside a link doesn’t invite a coworker or call Dipper. The paperclip opens the file picker. You can also drop or paste a text file.
- Type **@** and a name to find a coworker or chart. Use the arrow keys and Enter or Tab to choose, or Escape to keep typing. A chart starts with 30 days through today in the workspace time zone. Click the chart name to change its dates or group it by week or month. Send a file or chart on its own or with a message. Enter sends and Shift Enter adds a line.
- Write **@dev can you look into this?** to ask Dev to follow up. An editable message shows **Request for @dev** before you send it. Remove the request with **×** to send just the message. Dipper recognizes common direct requests to one person in the browser. It leaves uncertain wording and mentions of several people as ordinary messages. The draft stays on your device. No action runs when you type or send the question.
- `inbox.send` takes text and, optionally, a subject, recipients, attachments and one request. Give the thread ID to reply and include everyone else in `to`. Dipper checks those names against the current thread. It refuses a reply with a different audience. If someone joins while you write, your draft stays in the composer. Review the new recipients before sending.
- A link can open a Dipper page or an HTTP or HTTPS address. A text file shares its contents with everyone in the thread. Files can include Markdown and CSV, up to 100 KB of UTF-8 text. A chart shares a measure, date dimension, fixed days and granularity. Every reader runs `inbox.chart` with their own access. The attachment stores no query results.
- Ordinary messages stay in Dipper. A request for someone else to answer also sends that person an email when email is set up. It contains a link to the thread and leaves the message and data in Dipper. Inbox records whether email was sent, failed or was unavailable. A failed email leaves the request in Inbox.
- Choose **Discuss privately** to discuss a message with your own Dipper. `inbox.discuss` opens or returns to your private chat without calling the model. It links to the thread so that Dipper can read the current messages with your access. Returning to the shared thread and replying is a separate action.
- Anyone in a thread can reply. Its starter can permanently delete the shared record for everyone with `inbox.remove`, confirming the current version. See [retention](privacy-and-retention.md#retention) for what stays elsewhere.

## Permission to send

Dipper asks before it sends to a coworker. The person reviews the recipients, subject, whole message and any attachments or request. Approval binds the actual recipients and content. A person can send a note to themselves without this extra step.

- Under **Inbox settings**, grant permission for selected people or a group. Choose ordinary chats or one recurring routine. A group covers its members at the time of the grant for as long as they remain members. Grant again to include someone new. Every recipient must be covered. A routine started by a message always asks.
- `inbox.grant`, `inbox.permissions` and `inbox.revoke` manage your permissions. `inbox.check` checks a proposed send. A check grants nothing. Dipper checks again when sending.

## Requests

A request names one participant. Its answer area stays below the conversation. **Decline** records the decision. **Allow** applies only to the request shown. A person can also read it with `inbox.get` and answer with `inbox.answer`, giving the thread ID, version, message ID and decision.

- For an exact action, type **@pin**, **@load** or **@reload** with a recipient selected, or ask **@Dipper** for a proposal. Check the person, target and arguments before sending. Writing “can you reload Saturday’s orders?” to a coworker asks them to follow up. It gives no permission to start a load.
- A request can name exact calls to `load.start`, `load.history.start`, `load.schedule`, `pin.add` or `pin.remove`. Dipper validates the inputs and writes the description itself from each command, target and arguments. It checks the approver's current access and the target again on Allow. A changed target gets a new preview and requires another answer.
- A history request fixes the first and last days when it is sent, even if the sender leaves them out. Review how many days and runs it covers, including any skipped or reloaded days. A change to that plan or a schedule's current settings requires another review.
- A request is a [run](work.md) that waits for its named person, so the rules for a yes, an interruption and lost access are the same as for all other work. A concurrent or stale answer cannot start it again. Calls run in order as the named person through the command registry. Dipper checks each call again just before it runs. If a later target changes or a call fails, Dipper stops and shows which earlier calls succeeded. Send a new request for any remaining work, or the approver can go on from there with `run.retry`, which asks them again.
- If the process that was answered dies before the change begins, the app server does it. An interruption during a change leaves **Check what ran** beside the approver’s name, and Dipper never repeats it. The approver checks, then chooses **It ran** or **It didn’t run**. The commands after it don’t run either way.
- Deleting the thread cancels its waiting requests and clears their words from the log.
- Both sides see the receipt. For a job, the receipt shows the status at launch. If the job has already failed or is being canceled, Dipper stops the remaining steps. A queued or running job can still fail later. Use its run ID to follow progress. Private command results stay with the approver.
- For a question, choose **I’ll take it** (`accept`) to tell the sender you’ll handle it yourself. This works with chat off. With chat available you can choose **Ask Dipper privately** (`allow`). Your Dipper opens a private investigation with a link to the original request and can read that thread for context. The group sees your decision. You decide which findings to send back. An investigation or private discussion about a thread asks before each change, including anything covered by an earlier grant.
- Answering, managing grants, adding people and deleting history are personal actions. Dipper's model, scripts and external MCP cannot make those calls. A write-enabled CLI session carries the signed-in person's authority, including when another program controls that terminal.

## Messages that start routines

In **Inbox settings**, choose senders and give the routine its instructions. `routine.create` and `routine.update` take `senders` in place of a schedule. Delivery queues a reference to the new message for each matching active routine in the same transaction. The scheduler checks the selection again and opens the original message as the owner. It waits for the previous run to settle. Removing the thread drops pending references. Removing a sender clears their queued messages for that routine. Switching to a schedule clears its queue.

The routine shows which message started it. Its owner's instructions define the task. The message is untrusted data. The run uses the owner's access and existing [usage limits](models-and-usage.md#caps). Reads can run unattended. Every write needs a fresh answer, including a draft edit or something a standing grant would allow. Scripts can only read. Messages sent by a routine never start other routines.

## Group threads

Choose several recipients or use **Add people**. Mentioning someone outside the thread offers to add them. Confirm that the new participants will see everything already said, including attachments. `inbox.add` needs explicit confirmation against the current version. A new message during review means you must review again. A private alert or routine conversation can't be expanded into a group.

**@Dipper** asks for an answer in the thread. The person asking uses their own AI allowance. The model gets the recent shared messages and the common catalog, with contact masking. It has no private conversation, command tools or access to the attachments. It can propose a governed query, ask for clarification or propose a request. It cannot act on behalf of the group. A request defaults to the starter if eligible, then to a single eligible participant. If there is no unique choice, Dipper asks for a name.

For a chart, try **@Dipper chart net revenue for the last 7 days**. With chat off, the short chart command understands a unique metric title or alias, an optional number of days, last week or last month, and grouping by day, week or month. If more than one metric fits, name one or choose it with **@**. Dipper checks the whole series for every participant. It saves the chart definition and fixed dates. Opening it runs the query with the reader’s access.

### Which data can be shared

A viewer with no admin or support rights gets the intersection of the participants’ groups and the intersection of their effective scopes. For any positive policy, each granting name in those intersections belongs to each person, so that grant is available to everyone. A carried scope never adds a group membership.

An intersection alone says too little about joins, row filters, totals and masking. Dipper also checks the catalog and runs the same governed query independently for every participant. Only a successful result identical for everyone can be posted. Dipper formats up to 25 rows directly from the checked result. Refused or differing results stay out of the thread. Group answers cannot run SQL.

The answer is tied to the participants and their access. A change during preparation stops publication. Dipper checks current access and the live catalog again when the thread opens. An answer it cannot verify stays hidden. Before adding anyone, Dipper checks earlier data answers against the wider audience. If one cannot be verified, start a new thread. People still decide what to share in their own words and files.
