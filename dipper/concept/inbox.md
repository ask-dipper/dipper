# Inbox

Dipper delivers private reports, alerts, work that needs a decision, and comments that name you. People start work in private chat or through the CLI. Inbox has no composer, replies, arbitrary recipients, attachments or message triggers.

## Reading and answering

- Open Inbox from the top bar. The count shows unread items outside Done. **Needs you** comes first, followed by **Today** and **Earlier**. Choose an item to open the details beside the list. On a narrow screen the conversation takes the screen and the back arrow returns to the list.
- Opening an item marks it read for you. Use the item menu to mark it unread. **Done** puts it away for you. **Undo** or ⌘Z (Ctrl Z) brings it back, as does **Move to inbox** in Done. A later update reopens the item. Moving a question to Done leaves it unanswered.
- A [routine](routines.md) with news, a question or a failure opens its existing private conversation. Answering there resumes the same run. If it asks another question, the item reopens even if you marked the first one Done. A delayed notice cannot replace a newer question or completed report. Quiet runs stay in history. When an answered run finishes quietly or waits for a background job, its question moves to Done. A new question or report brings the conversation back.
- Each [alert](alerts.md#sending) using Inbox has one private item. Each delivery adds a notice without asking a model. When chat is available you can follow up in that conversation. When chat is unavailable, Inbox shows the stored notices directly. The next successful delivery brings the conversation up to date without duplicating earlier notices. Alerts can reach Inbox without a model or email service.
- A [comment on a slide deck](slides.md#comments-and-collaboration) that names you arrives as its own item, with the words and a button that opens the comment.
- `inbox.list` lists your inbox, Done or both. With `countOnly` it returns just the unread count and an empty list. `inbox.get` reads an item without changing it. `inbox.mark` changes your own read or Done state. Include the item version to leave newer arrivals alone.
- Each piece of [news](interface.md#first-steps-and-news) a release adds goes once to everyone who can use it, with the button that tries it. News a workspace already had when Dipper first looked isn't sent, and someone who joins later finds earlier news in Help.

