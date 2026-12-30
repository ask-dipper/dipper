---
title: Build a connector
for: developers
commands: [source.pipe.draft, source.pipe.test, source.key.form, draft.check, draft.check.get, draft.publish, draft.undo, draft.discard, source.pipe.get, source.pipe.diagnose, source.pipe.diagnose.get, source.pipe.remove, run.wait, run.cancel]
---

# Build a connector

Your help desk, your returns app or your 3PL probably isn’t in
[Dipper’s connector library](connect-a-tool.md). If the tool has an **API**,
a documented way for other software to read its data, Dipper can build
a connector for it. You point Dipper at the documentation and say what you
need. It writes the connector, and you test it on a sample before any of it
goes live.

**Who can do this:** Developers build, test and publish connectors. Before you start, have two
things ready: a link to the tool’s API documentation, and someone who can
create an access key for you in that tool.

## Build and test the connector

1. Ask Dipper for the connector, and be specific about the data you want. You can
   also start from **Settings → Keys to your tools** (part of **AI and API keys** if you’re an
   admin): choose **Add key**, **Loading data**, then **Add a custom connector**, which opens
   the chat.

   > Build a connector for our help desk. Load tickets and replies, but leave
   > out attachments. Here’s the link to the API documentation.

2. Read the draft Dipper comes back with. It lists the web addresses the
   connector will contact, how it signs in and which lists of data it reads.
   Dipper may ask to read a page on GitHub too, to see how the open source
   connectors from Airbyte and dlt handle the same tool.
   Most tools need only settings. For an awkward one, Dipper may write a small
   piece of Python and test it without contacting the tool.
3. Open the key form, check the addresses your key will be sent to and enter
   the key. **Enter your key only in the form, never in chat.** A connector only
   reads, so Dipper never uses this key to change anything in the tool.
4. Ask for a test load. Dipper reads up to 1,000 rows from each list into
   a separate test area. Look at the tables, the columns and the sample rows.
   Is it the data you expected?
5. Mark the personal data. For each table, confirm which columns hold details
   such as names, addresses or emails. Dipper suggests answers but needs your
   decision, because these columns are protected from then on.
6. Review the tested version and publish it. Then [load its past days](load-history.md),
   or [run a load](load-data.md) if it has none, and check the data before you
   switch on its [schedule](schedules.md).

## What publishing changes

Nothing live changes until you publish. Drafts and test loads stay in their
test area, which Dipper clears when you publish or discard the draft.

Publishing saves the connector in your workspace’s files, under `pipes/`, and
adds it to `client.yaml`. It also records the new raw tables and which columns
are personal. The schedule starts switched off.

To stop a published connector, [unpublish it](remove-a-source.md). The key and
the data it loaded stay until you remove them.

## Troubleshooting

- **Sample values are masked.** Until you’ve made the personal-data decisions,
  only people allowed to read personal data see the real values.
- **Publish asks for another check.** You changed the draft after testing it.
  Test again. Dipper publishes only a version that passed.
- **Loads fail after publishing.** Ask Dipper to diagnose the connector. It
  reruns a test in the test area and reports what the tool replied. See
  [Troubleshoot a run](when-something-goes-wrong.md).
- **The form won’t replace a published key.** A published connector’s
  key can be replaced in its form, with or without a draft. The form refuses if
  your draft changes web addresses or the published connector has errors. Check the
  published connector first, or ask whoever hosts your workspace.
- **A load says a column changed type.** The tool sent something new, such as
  text where there were numbers. Nothing was saved from that load. Ask Dipper to
  look at the values, then set the column’s type in the connector.
- **You need older data.** Ask Dipper to move the connector’s first day earlier.
  Test and publish the change, then [load the new days](load-history.md).
