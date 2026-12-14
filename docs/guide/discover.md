---
title: Find and save work in Discover
for: everyone
commands: [catalogue.list, catalogue.get, catalogue.save, template.get, template.use, template.create, template.share, request.preview, request.send, request.get, request.fulfil, request.cancel, collection.create, collection.get, collection.start, collection.change, collection.verify, collection.remove, catalogue.fields, question.get, question.ask, question.create, question.update, question.share, question.remove, skill.inspect, skill.create, skill.copy, skill.edit, skill.share, skill.switch, skill.request, skill.withdraw, skill.review, skill.delete, example.get, example.plan, example.try, example.check, example.create, example.share, example.remove, routine.create, alert.create, catalogue.model, skill.reference, connector.get, source.key.form, source.key.set, source.add, source.remove, source.pipe.draft]
---

# Find and save work in Discover

## What you get

Explore helps you find reusable work. Library brings together what you made, started or
saved and what others shared with you.

## Who can do it

Everyone can browse and save items they can see. Each item still has its own access rules.

## Steps

1. Open **Discover**. Choose a category to see all its items or search by a word in the
   title or description.
2. Open an item to see what it does and what you can do next. Choose **Save for later**
   to bookmark it.
3. Open **Library** and choose **Saved for later** to find it again. Choose **Saved** on
   the item to remove your bookmark.

Editors and developers can open an app template, change the period in its sample preview,
and choose Use template to start a private sketch in Apps. Ask Dipper to connect your
metrics in this new draft. Review and publish it as you would any app.

Choose New app template to start with metric labels or a layout from a published app.
Review its title, labels and preview before sharing with the workspace. It starts privately.

If you need a missing source or model, choose Request developer help. Read the recipients
and the dependency before sending. Track the request in Library. You can cancel it while it
is pending. A workspace developer sees it under For review and can record evidence that
setup can proceed. You still have to try and check the result.

Choose a collection to see the results and who can set them up. Start a private checklist
or use New collection to design your own. Follow a result to its Discover item or reuse
an app you already have. Skip optional steps you don't want to count. While you wait for
a developer, keep working on other results.

After setup, verify each included result with what you observed. Choose **Resume setup**
on the featured collection, reopen any copy from **Library**, or ask Dipper in a new chat
to pick up where you left off. Download the current checklist as Markdown or use **Revise
choice** to clear a result and check it again. Starting another copy leaves the first
checklist alone.

Choose Add decision on a started checklist for a private note. Open Context or References
to return to it or link an existing note. Each copy starts with no notes. Editing or
verifying a decision leaves the checklist unchanged. Removing a checklist keeps its
template, the apps you used and notes referenced by surviving items.

Choose a Context template in Discover to open a blank note of that type. Select a home
and check the audience before saving. Preferences stay in Personal.

### Ask and reuse questions

Open Questions and choose a question. **Ask in chat** checks the data again before
asking once as you. The example answer uses made-up numbers. No installation is
needed. If the data is missing or restricted, check with a developer first.

Choose **New question** and **Draft with Dipper** to work in a private conversation,
or enter your wording and choose the required data here. Check the wording and
intended audience before saving. Find your question under Library → Mine. **Share**
opens a separate review for the people, groups or workspace who will get the
question and its shared notes. Each person runs it with their own data access.
Answers stay in their conversations. Use **Manage sharing** to change the audience.

### Write and share a skill

Open Skills and choose **New skill**. Use **Draft with Dipper** to write it in chat.
Describe when to use it, its steps and who it’s meant for. Check the method before
saving. Only you can see it in Mine until you share it.

Open a skill to inspect the method, inputs, audience and switch. **Run skill**
starts a conversation with your permissions. **Copy privately** keeps the method
and questions. It leaves behind files, access, notes, verification and later edits.

Use **Share** on your skill to choose people and groups. They get your latest
method and its shared notes. Only you can edit the method. Review the old and new
steps before applying changes. The switch turns it on or off for everyone who has
access. Use **Manage sharing** to make it private again.

Choose **Request workspace approval** to let admins and developers review your
method in Library → For review. Withdraw it while waiting, or edit and submit
again. Approval moves it from Mine into the workspace’s skill files. Everyone can
run it and see its shared notes. Admins and developers manage the workspace
method and switches. A Dipper preset can be switched off or copied privately.

### Try a routine or alert

Open an example under Routines or Alerts. The example message uses invented data.
**Try once** shows what will run. Cancel here to leave it alone. **Check once** tests
the alert on data you can read without sending email. **Run once in chat** asks for
one read-only answer. Neither option creates a schedule.

For the low-stock warning, review the measure and product field first. Your model might
report average days of supply across several locations. If the fields change, open the
example again to check what the trial will use.

Choose **Customise in chat**, **New routine** or **New alert** to save a private
example. Check the wording, suggested schedule and intended audience. Share an
example to give someone a starting point. They get no active schedule, past
results, permissions or personal context.

Choose **Set up in chat** to start a separate approval. Review the prompt or alert
condition and workspace time. Approving an alert starts its schedule. When
creating a routine, choose whether to test it now. Open the live item under
Library → Mine to go to its conversation controls or Alerts page. Removing
the example leaves any live schedules alone.

### Check a connector

Open **Connectors** to see tools with sources turned on first. The counts show how
many sources are on, not whether the last run succeeded. Check Data health for recent
runs. The remaining tools are grouped by key status. A saved key doesn’t mean Dipper
has tested it. Open a connector to see its
sources, fastest schedules, key status and what reads each source. When history
is available, Dipper shows who turned it on. Developers can see the individual
workspace models that use it.

As a developer, choose **Add key** to open the secure form. Never put credentials
in chat. Choose **Turn on** and review the settings and schedule in chat. For a
tool outside the library, choose **Build a connector** to start a custom pipe.

**Nothing reads it** means Dipper found no dependent model. **Turn off** asks
before stopping new loads. A dependent model, an installed setup that needs the
source, or a queued or running job can block this change. The loaded data and
key stay in place.

### Inspect a data model

Open **Data models** and select Shopify sales. Compare the standard metrics and
splits with the live metrics you have access to. Review the source and output
tables, setup questions and usual answers. Coming soon lists planned subjects.

Developers can use **Add key** for a missing credential. With the sources available,
choose **Set up in chat**. Dipper checks what’s already there and asks how your team
counts orders, revenue, refunds, customers and products. Review the draft and checks
before publishing. Compare the results with Shopify before adding numbers to Home.

**Update available** means files in the workspace differ from the current standard.
The difference could be intentional. **Review update in chat** compares them. Keep
the team’s decisions and choose only the changes you want drafted. Review and
approve those drafts separately. If setup is unavailable, check whether your
workspace has Pipelines, model drafts and the standard setup method enabled.

## What changes and where

Bookmarks are private. Dipper stores the item identifier in its data directory. Saving
creates no copy and grants no access. Removing a bookmark leaves the original in place.

Templates keep card positions and labels. The new app starts with the period you picked.
The preview numbers, source permissions, prose, callouts, data bindings and Context notes
stay behind. Driver trees use a table placeholder until you connect the metrics.

## If it goes wrong

Requests live in Library. Dipper sends no email. If no developer is available, ask an
admin to add one. If your reviewers lose access, reopen the request and review the new
recipients.

Check the active filters. When access changes an item can disappear from Library, even if
you saved it. Ask its owner to check your access.
