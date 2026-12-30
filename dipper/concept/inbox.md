# Inbox

Dipper delivers private reports, alerts and work that needs a decision. People start work in private chat or through the CLI. Inbox has no composer, replies, arbitrary recipients, attachments or message triggers.

## Reading and answering

- Open Inbox from the top bar. The count shows unread items outside Done. **Needs you** comes first, followed by **Today** and **Earlier**. Choose an item to open the details beside the list. On a narrow screen the conversation takes the screen and the back arrow returns to the list.
- Opening an item marks it read for you. Use the item menu to mark it unread. **Done** puts it away for you. **Undo** or ⌘Z (Ctrl Z) brings it back, as does **Move to inbox** in Done. A later update reopens the item. Moving a question to Done leaves it unanswered.
- A [routine](routines.md) with news, a question or a failure opens its existing private conversation. Answering there resumes the same run. If it asks another question, the item reopens even if you marked the first one Done. A delayed notice cannot replace a newer question or completed report. Quiet runs stay in history. A question or failure of a [routine the workspace owns](routines.md#a-routine-the-workspace-owns) goes to everyone who looks after it, and closes for all of them once one answers. When an answered run finishes quietly or waits for a background job, its question moves to Done. A new question or report brings the conversation back.
- Each [alert](alerts.md#sending) using Inbox has one private item. Each delivery adds a notice without asking a model. When chat is available you can follow up in that conversation. When chat is unavailable, Inbox shows the stored notices directly. The next successful delivery brings the conversation up to date without duplicating earlier notices. Alerts can reach Inbox without a model or email service.
- `inbox.list` lists your inbox, Done or both. With `countOnly` it returns just the unread count and an empty list. `inbox.get` reads an item without changing it. `inbox.mark` changes your own read or Done state. Include the item version to leave newer arrivals alone.
- Each piece of [news](interface.md#first-steps-and-news) a release adds goes once to everyone who can use it, with the button that tries it. News a workspace already had when Dipper first looked isn't sent, and someone who joins later finds earlier news in Help.

## Suggestions

- An opt-in [repeated work](business-context.md#repeated-work) suggestion is private to the person who did that work. It says what Dipper noticed and on which days. It offers to set up a routine or save the steps as a skill.
- **No thanks** turns down that pattern. Taking it up opens chat to plan the work. Neither starts a routine, saves a skill or changes what Dipper remembers. Done only puts the item away.
- Dipper checks the person's consent, access and recent activity again when it shows an item or takes an answer. Only one answer counts, for the version shown. A retry doesn't send another item. A proposal that's no longer available can't be accepted.

## Requests

- Ask Dipper in private chat to request an exact action from one other person. The agent resolves their handle to a workspace address and asks the requester to confirm the person, commands and inputs. The CLI accepts the same structured proposal through `inbox.request`. Support accounts cannot request or receive approvals.
- Dipper writes the item from validated actions. Only the requester and approver can read it. Their read and Done states are independent. A configured email service sends the approver a link without the inputs.
- **Discuss privately** opens or returns to the reader's own chat. Dipper can read the current item with that person's access. It asks before changes. No discussion is sent back to the other person.
- Only the approver can use `inbox.answer` with the current item ID, version and decision (`allow` or `decline`). Models, scripts and external MCP cannot decide. Reading, discussing or marking Done never authorizes work.
- Dipper saves one proposal with a stable work key before starting the run. If the process stops between those writes, allowing the same item reopens that key. The run records who asked and whose access applies.
- A request can name exact calls to `load.start`, `load.history.start`, `load.schedule`, `pin.add`, `pin.remove` or `skill.publish`. Dipper validates the inputs and writes what each action does and to what itself, with the exact calls under Details. A long one also gets a [summary by AI](commands.md), written once as the request is made. A changed request has none. It checks the approver's current access and the target again on Allow. A changed target gets a new preview and requires another answer.
- A request is a [run](work.md) that waits for its named person, so the rules for a yes, an interruption and lost access are the same as for all other work. A concurrent or stale answer cannot start it again. Calls run in order as the named person through the command registry. Dipper checks each call again just before it runs. If a later target changes or a call fails, Dipper stops and shows which earlier calls succeeded. Send a new request for any remaining work, or the approver can go on from there with `run.retry`, which asks them again.
- If the process that was answered dies before the change begins, the app server does it. An interruption during a change leaves **Check what ran** beside the approver’s name, and Dipper never repeats it. The approver checks, then chooses **It ran** or **It didn’t run**. The commands after it don’t run either way.
- Both sides see the receipt. For a job, the receipt shows the status at launch. If the job has already failed or is being canceled, Dipper stops the remaining steps. A queued or running job can still fail later. Use its run ID to follow progress. Private command results stay with the approver.
