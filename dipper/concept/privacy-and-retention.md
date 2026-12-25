# Privacy and retention

Shopify and other sources hold personal data about the client's customers: names, emails, addresses, and phone numbers. Dipper processes it for the client, puts only what the apps need in the Cube model, flags it, shows it only to people allowed to see it (and to AI models working for them), and keeps everything else only as long as the schedule below says. Dipper doesn't delete a shopper's data from the lake on request.

## Loading less

- Loads keep what each source returns, street address lines and phone numbers included. The [connectors](../../connectors/README.md) toolkit drops nothing at load, so the raw and staging tables hold them.
- Marts and the Cube model leave street lines and phone numbers out. People and AI models read only through Cube, so what the model leaves out reaches no one. Country, region, and city are in the model, for maps.
- Landing page paths load only for the home page, products, collections, pages, and blogs, lowercased and without a query string. Other paths, such as order status pages, can carry a token that opens a customer's order, so they load empty.
- Customer names, emails, and postal codes load and are flagged as PII.
- Staging adds `email_hash`, a SHA-256 of the trimmed, lowercased email. Joins across sources, such as Shopify customers to Klaviyo profiles, use the hash, so marts rarely need the email itself.
- Other sources follow the same rule: keep identifiers no app needs out of the Cube model, and flag the rest.

## PII flags

- A measure or dimension that holds customer details is flagged with `meta: { pii: true }` in the Cube model ([Cube conventions](../docs/cube-conventions.md#personal-data)). Dipper reads only this flag, so masking depends on nothing below Cube.
- A column no member reads has no flag of its own. dbt flags it, or a person records it with `cube.review` ([column facts](metrics.md#column-facts)). A new metric, segment, dimension, or geography join that reads a column with neither is refused, so a missing answer never counts as safe.
- People with the `pii` scope see a flagged member's values. For everyone else, every result shows `[hidden]` in their place, on every surface, and a query that filters or sorts by the member is refused, since either would reveal the values.
- The starter kit's Cube model exposes no customer details, only a hashed customer key, so it flags nothing.
- The starter kit's dbt project also flags personal fields it references in its staging source declarations. That tells whoever writes a Cube model which members to flag. Dipper doesn't read it.

## What reaches an AI model

Aggregated business data, such as revenue by week or return rate by product, goes normally to the AI model providers the client uses, which an admin [chooses](models-and-usage.md#providers-and-keys). Personal data reaches an AI model only when the AI model is working for someone with the `pii` scope.

- A result that goes to an AI model uses the access of the person it's for. For people with the `pii` scope, the in-app agent and Claude or ChatGPT through the external MCP get real names and emails. Everyone else's get masked values.
- As a backstop, for people without the `pii` scope, Dipper masks any string that looks like an email address or phone number in a result before it reaches an AI model. This covers anything a flag missed.
- The emails `access.yaml` lists are the exception for an admin or a developer: they reach the AI model as written, with or without `pii`, so the people who manage access can do it in chat ([access](access.md)). An email the file doesn't list, and every phone number, is still masked for them, and everyone else without `pii` gets the workspace's emails masked too.
- Admins should give people `pii` only when their work needs customer details, since their questions then send those details to the AI model provider.
- A developer's look at raw tables is the exception, and so are a developer's read of a model's rows with `mart.rows` and a developer's own query with `warehouse.query` ([data stack](data-stack.md#querying-the-warehouse)): the rows reach the AI model as the warehouse has them, whoever the developer is ([connectors](connectors.md#looking-at-raw-tables)). A look or `mart.rows` gives each value up to 200 characters, or up to 4,000 when `characters` asks. Raw columns carry no flags to mask by, and a developer builds on what they can see. The backstop above still masks what looks like an email address or phone number for a developer outside `pii`.
- What a tool of an outside [MCP server](mcp-servers.md) answers goes to the AI model, and what the agent sends the tool goes to that service, under the client's own terms with it. No flag marks customer details there, so only the backstop applies: for a person without `pii`, email addresses and phone numbers are masked, and names, street addresses, and the text of messages are not. What each person can reach is up to their account in the service, or to the shared key.
- Text a person types into the chat goes to the AI model as typed. Masking covers query results, not messages.
- An image a person pastes into the chat goes to the AI model as pasted, whether or not they have `pii`. A screenshot that shows customer details sends those details to the AI model provider.
- A screenshot the agent takes of an app ([chat](chat.md#screenshots)) is drawn with the person's access, so values masked for them stay masked in the picture.

- A message sent to [Inbox](inbox.md) is shared with its recipients. Files and the sender's own words are shared as supplied. Each chart runs using its reader's access. An **@Dipper** mention supplies recent shared messages and a common catalog to a tool-free model, masking contact details. Choosing **Discuss privately** creates a private conversation for that reader with a reference to the shared thread. Reading the thread, running a routine or accepting an investigation can bring the sender's words into that private conversation. Message content is treated as untrusted data.

## Retention

| Data | Kept | Then |
|---|---|---|
| Shared Inbox threads, text attachments, receipts and each person's read and Done state | The contract term | The starter can permanently delete a shared thread for everyone, including pending message triggers |
| Permission to send | The contract term | The grantor can revoke it at any time |
| Conversations, drafts | The contract term | A person can delete their own conversations at any time. Deleting hides the conversation ([below](#deleted-conversations)) |
| Each person's [Home](interface.md#home) layout, with its pins, metrics, private notes, links, and filter values, and the last day the bird greeted them | The contract term | A person can remove any item, or start over from the team's layout, at any time. That takes it out of the saved layout. The layout itself stays |
| Alerts | The contract term | A person can delete their own at any time, which deletes its runs too ([alerts](alerts.md)) |
| An alert's runs, with each check's row | 90 days | Deleted by the [retention pass](hosting.md#work-that-starts-by-itself) |
| Routines | The contract term | A person can delete their own at any time, which deletes its grants and run summaries too ([routines](routines.md)) |
| A routine's runs and summaries | 365 days | Deleted by the retention pass, with or without an AI model |
| A person's sign-in to an [MCP server](mcp-servers.md#sign-ins-and-keys), sealed | Until they sign out, lose access, or the provider won't renew it, or the server is removed | Deleted from Dipper. The provider keeps its own record |
| An MCP server's shared key or client secret, sealed | Until someone removes it or the server | Deleted |
| A person's own settings for MCP servers' tools | Until the server is removed | Deleted |
| What an MCP server's tools were sent and answered | With its conversation | As the conversation. The service keeps its own copy |
| Finished [work](work.md), with its input and result | 365 days | Deleted by the retention pass. A change that may happen only once is kept, with who asked and agreed |
| [Orders](reordering.md) to suppliers, with every version and who wrote it | The contract term | Nobody deletes one: it is a record of what the company bought |
| The log of work: what was asked, who said yes, and how it ended | The contract term | A line is never changed. Its words are cleared when a person deletes what the work came from |
| Usage events with names | 90 days | Rolled into daily totals with no names, kept for the contract term |
| AI model requests | Fireworks: not stored. Anthropic API: up to 30 days. Any other provider an admin chooses: as long as that provider's terms say | Deleted by the provider |
| Keys admins enter for AI providers and TypeSafe | Until an admin replaces or removes them ([below](#keys)) | Deleted |
| Decision requests to TypeSafe, only with its key set. For a write in a conversation in Auto: up to 8 of the person's recent typed messages, the agent's message before each, and the proposed call ([commands](commands.md)); Manual and Approve all send nothing about a write. Separately, in any approval mode, when the client has turned on first-message model routing: the conversation's opening message and the person's role | No fixed period: TypeSafe keeps them as long as it needs to provide the service, and deletes them as soon as it answers once zero data retention is on for the account. It doesn't train on them | Deleted by TypeSafe, or on request |
| Emails and attachments at Postmark | 7 days, set below Postmark's 45-day default | Deleted by Postmark |

### Trimmed source history

A Developer can remove older history from the current warehouse and reports for supported Shopify
sources. Dipper keeps the source and cutoff, who confirmed the trim, counts by table, and the job's
outcome in Dagster. It does not copy the deleted rows into the record. A trim is not physical erasure:
older DuckLake snapshots and backups follow their usual retention. Dipper does not restore trimmed
history or use this operation to process a shopper's deletion request.

### Deleted conversations

- Deleting a conversation stops its run and hides it for good: it leaves its owner's list, and every lookup of it fails.
- Its text and images, including the agent's screenshots, stay in the Pi Durable store until the client leaves. Pi Durable's transcript entries are append-only, and it has no way to remove one.
- Removing the text would need one storage file per conversation, deleted with it. That is not built.


### Shared messages and review

Losing workspace access stops access to Inbox. Contributions stay with the other participants. Thread deletion removes the shared record from the live store. Copies in email, a private conversation, a review or a backup follow that copy's retention rules. Deletion never undoes a completed command.

A thumbs rating shares the private conversation with reviewers. The feedback box warns that it can include a coworker's words. Shared threads themselves have no thumbs action. The separate [issue filing command](chat.md#feedback) sends only its reviewed draft and identification details. Before a client rollout, check that the client's agreement covers this sharing, processing by the chosen model provider and retention of coworker messages.

## Keys

- **AI providers' keys and TypeSafe's** are kept in the stack's data folder, in `ai-keys`, one file each that only the server's account can read. Each is encrypted with a key made from the stack's sign-in secret, and tied to its provider and address ([providers and keys](models-and-usage.md#providers-and-keys)). A copy of the folder without the secret opens nothing. A changed secret means entering the keys again.
- **Beside each** is who entered it, when, its address, and its last four characters.
- **Sources' keys** are in Dipper Connectors' settings folder ([the key](connectors.md#the-key)), as Dipper Connectors reads them.
- **Host keys** stay in the server's environment. Dipper never copies them to the data folder or the client repo.
- **A key never** reaches the client repo, a log, an error, the chat, or an AI model, and no command returns one.

## Agreements

- Each client signs a data processing agreement with me. It says I read a conversation only when someone sends it with feedback ([reading conversations](measurement.md#reading-conversations)). It lists Fireworks, Anthropic, GitHub, and Postmark as subprocessors. TypeSafe joins that list, with zero data retention turned on, before a client's stack gets its key. An admin can also enter keys for other AI providers, or an address of the brand's own, and conversations then go there: what a person types, and the results the AI model reads. The brand chooses that recipient and holds its own account with it, so it checks that provider's terms and retention first, and the agreement lists any that act as a subprocessor. TypeSafe on the brand's own key is the same: the brand turns on zero data retention for its account. For `feedback.file`, a developer, admin or support account approves the issue text and identifying details before they go to the Dipper team's private GitHub inbox. The agent is told to omit secrets, the brand's figures and customer details ([chat](chat.md#feedback)).
- A client can connect Dipper Connectors to Shopify through a custom-distribution Shopify app. Custom-distribution Shopify apps get names and emails without review, but Shopify still expects every Shopify app to meet its [data protection requirements](https://shopify.dev/docs/apps/launch/protected-customer-data). The rules above cover loading less, flagging, and masking. Dipper doesn't act on a shopper's deletion request, so the brand handles one itself.
