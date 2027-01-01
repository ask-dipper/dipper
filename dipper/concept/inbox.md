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
