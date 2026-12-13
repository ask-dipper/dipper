# Personal AI in Dipper chat

**Proposed, not shipped.** Start with ChatGPT and a Dipper agent on the person's computer. [AI models and usage](models-and-usage.md) describes what runs today. A client upgrade does not turn this on.

A client owns its data, infrastructure, business logic and choice of AI. The workspace decides which AI connections may handle its data. Within those limits, each person decides which connection answers their questions. Changing AI providers doesn't mean moving the warehouse, rebuilding dashboards or giving a provider control of the workspace.

## The first use: helping a client

I sign in to a client's Dipper with my [support account](access.md#roles). The admin has allowed me to use my own ChatGPT plan. I open the client's dashboard, choose **My computer** in a new chat and ask Dipper to draft a metric. I see the same dashboard, chat, draft and confirmation as usual. My computer runs the agent. The client's Dipper checks my access and saves the draft. My plan pays for my AI requests, not the client's AI allowance.

A colleague opening the same dashboard cannot use my connection. If the client asks a question in their own chat, it never starts work on my computer. I can do my own setup and investigation. My account must not become a way to answer other people's requests on my plan, even through a support queue.

Support is the first use, not a privileged route around policy. A client can give its own staff the same choice. A support account can't authorize itself, grant access to another person or see more data by changing connections.

## Three ways to work

| Choice | Where the agent runs | Who supplies the AI | Where the person works |
| --- | --- | --- | --- |
| Workspace AI | On the workspace server | The workspace, using its configured provider | Dipper chat, as today |
| My computer | In a Dipper companion on the person's computer | The person, through an eligible ChatGPT plan | The same Dipper chat |
| Bring your own agent | In the person's chosen application | That application and the person's own account | The other application, through [external MCP](external-mcp.md) |

The first two use Dipper's instructions, skills and chat experience. The third lets another agent decide how to work. Existing MCP connections keep their current limits. This proposal neither exposes the local developer interface over the network nor gives other agents access to Dipper chat history. A wider remote developer toolset would need its own design and permission review.

**Local means the agent runs here, not the AI model.** ChatGPT still processes requests at OpenAI. Running AI models on the device, accepting arbitrary provider endpoints, importing another app's credentials and supporting other personal subscriptions are outside this first version.

## Who can turn it on

1. **Dipper** offers only integrations whose provider terms and technical requirements it can meet. The operator can disable an integration for the whole installation. An admin cannot override that decision.
2. **A workspace admin** opens Settings → AI connections. Personal ChatGPT starts off. The admin can allow it for named accounts, initially just a support account if desired, or for everyone with access. Everyone includes support accounts; the confirmation says so. The admin sees what leaves the workspace, which provider receives it, what costs remain and how to revoke access. The admin can remove one grant or disable the provider for everyone. Record the actor, time and change in workspace history. Removing an account removes its grant; re-adding the same address does not restore it.
3. **The person** chooses whether to connect. An admin can permit a connection but can't sign in for someone, select their personal plan for them or read their credentials. Enabling it in one workspace never opts another workspace in. Existing conversations keep their original connection.

The workspace can offer Workspace AI, personal ChatGPT, both, or neither. Personal chat can work without a workspace AI key. With neither, dashboards and ordinary commands still work. Only people eligible for a connection see its setup in chat. An admin sees why an unavailable option is unavailable. The agent cannot grant itself access or change its own AI policy.

## Connecting and asking

- In a new conversation the connection picker shows **Workspace AI** and, where allowed, **My computer**. Keep Workspace AI as the default where available. Never select a personal plan without an explicit choice. Show the active connection beside the composer before sending, including who pays.
- **Connect this computer** opens the Dipper companion. The person signs in to the workspace, verifies the workspace and account in both places, and pairs this device using a short-lived, single-use challenge. Dipper sign-in proves access to the workspace. ChatGPT sign-in proves permission to use a plan. Neither substitutes for the other.
- The companion uses Dipper's own supported **Sign in with ChatGPT** flow in the system browser. Ask separately for permission to use the plan. Identity alone is insufficient. Show the connected account locally, eligible AI models, usage controls and how to disconnect. Do not ask for an API key, a cookie, another application's sign-in file or a copied token.
- Before the first send, explain which workspace data may reach this device and OpenAI, what the workspace keeps and how plan limits apply. Make the person confirm. A change of workspace, provider account or device requires a new confirmation.
- Bind a personal conversation to one workspace, person, device and provider account. Another device can show the owner's saved history under the normal access rules, but can't start work on the paired computer. Switching connections starts a new conversation. Don't copy the old transcript into it automatically.
- If the computer disconnects, the plan runs out, the model becomes unavailable or consent expires, stop and explain why. Offer **Reconnect** or **Start a new chat with Workspace AI** if available. Never retry through a paid workspace API, another device or another person's account. If a write was in progress, show its recorded outcome or ask the person to check it before retrying.

## What runs where

| Component | Responsibility |
| --- | --- |
| Dipper in the browser | Show the workspace, connection and conversation. Capture the person's action and show confirmations, progress, answers and drafts. Never receive the provider's sign-in tokens. |
| Dipper companion | Accept a request only from the paired local session. Run Dipper's agent, assemble the permitted context and call OpenAI directly. Keep authentication and working state under the person's control. No general-purpose AI proxy, remote job queue or network listener for other machines. |
| Workspace server | Own the conversation record, workspace policy, commands, approvals, audit events and durable effects. Read the current identity, roles, groups and scopes on the server. Do not trust a device's claims about access, approvals, payer or command results. |
| OpenAI | Process the AI requests the person authorized, subject to their selected account, plan, data controls and provider limits. Never receive Dipper session credentials. |

The device and server must both agree to each turn. Bind the request to the workspace, person, paired device, conversation and a fresh request ID. A server notification, page load, model suggestion, other browser session or replayed request cannot start a personal turn. Stop rejects further model calls and tool work for that turn. A dropped connection must not cause a command to run twice.

The workspace rechecks the grant and current access before providing context, executing each command and accepting results. The companion checks that the turn is still authorized before each provider call. If either side can't check, pause. Revocation stops new work, including in an open chat. It can't recall data already sent or undo a completed command.

All commands go through the existing [command layer](commands.md) as the signed-in person. A device never gets warehouse credentials, source keys, an unrestricted shell on the host or a way to choose a different actor. The workspace enforces write restrictions and presents its own confirmation for the exact proposed change. A local agent can't invent an approval. Secrets stay in Dipper's dedicated forms. Where the server can't enforce the same safeguards as hosted chat, omit the action and explain the limitation.

**Interactive only at first.** No scheduled routines, automatic follow-up turns when loads finish, unattended retries or work triggered by another person. A load the person starts can finish on the server. Show its status without asking an AI model; the person can explicitly ask about the result. Workspace automations use separately configured workspace AI or stay off.

## Privacy and cost

- A personal connection changes both the destination of data and the terms under which it is processed. It is not automatically more private. Before allowing it, the client must approve the provider and personal-account data controls for the intended use. If the client's agreement requires protections the integration can't verify, leave it off. Don't treat an individual training opt-out as a retention guarantee.
- Send only context needed for the turn. Existing [masking and access rules](privacy-and-retention.md) still apply. Typed text, page context, tool results and raw rows can contain client data. Don't enable files, images, screenshots or raw data tools until their handling is approved and tested. Tell the person when an input can't be sent; don't silently drop it.
- Save the visible conversation, command outcomes, approvals and drafts in the workspace under its existing retention rules. Don't copy the person's ChatGPT history into Dipper. Keep provider tokens only in protected local storage. Don't persist a second transcript on the device by default. Don't put tokens, raw prompts or results in telemetry. Disconnect clears local credentials for that connection and invalidates the pairing; explain how to revoke provider access too. Saved workspace history is separate.
- Personal ChatGPT turns consume the person's eligible plan allowance or credits, not workspace AI spend. Don't monetize access to the plan, silently buy extra usage or count an estimated API price as a workspace charge. Show personal and workspace usage separately. The workspace AI spending ceiling applies to workspace-paid inference. Run limits, command safeguards and workspace resource limits still apply to everyone.
- Warehouse, hosting and other service costs can remain. **TypeSafe is a separate decision.** Personal turns initially send nothing to Jev, including for command discovery and write checks. Use ordinary command lookup and ask for confirmation instead. A future opt-in must state what TypeSafe receives and who pays. A workspace key alone is not consent for personal turns.

## Provider approval before release

OpenAI documents [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source) for eligible apps. Its [terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) require the user's own authorized activity, control over the runtime, local control of stored credentials, use only for the connected app and no charge for access to plan usage. Dipper is [source-available](../LICENSE), not assumed eligible for an open-source program. A free companion does not by itself settle eligibility for a paid, hosted product.

Before connecting a real account, confirm the proposed companion, hosted workspace and support use with OpenAI through its [commercial integration process](https://openai.com/form/sign-in-with-chatgpt-interest/). Verify available models, account eligibility, tool support, [data controls](https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance) and any required disclosures. Record the decision and review it before launch. If approval isn't available, keep native personal ChatGPT off. Never reuse a development login on a shared server.

## How we prove it

Start with synthetic Acme data and a simulated provider. Test the following before a client pilot:

1. An admin allows just the support account. It can ask about an app and draft a permitted metric in Dipper chat with no workspace AI key. A viewer cannot use that pairing. Support still cannot query a restricted group or grant itself access.
2. Two people and two workspaces use the same computer. Neither a different account, a different workspace nor a remote trigger can consume the first person's plan. Replaying a send or reconnecting after a write produces no duplicate change.
3. Remove a grant or group mid-turn. The next affected request is refused. Disconnect, deny plan consent, exhaust the plan and stop the companion. Each failure reports what happened, with zero calls to a fallback provider.
4. Inspect synthetic traffic, saved history and logs. Provider credentials never reach the workspace. No personal turn calls TypeSafe or adds workspace AI spend. Workspace-paid turns retain existing metering and limits.
5. Compare the same Acme questions and setup tasks on both connections for correct answers, command selection, approval behavior, time and usage. Record which features differ. Pilot with one consenting support user only after provider and client approval. Expand to staff only after the admin can inspect and revoke access.
