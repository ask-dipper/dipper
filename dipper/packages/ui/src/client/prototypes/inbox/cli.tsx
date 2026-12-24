// inbox.send, the command Dipper gets, beside the inbox it reaches. The input can be edited and
// sent, so its shape can be judged before anything is built. Nothing here leaves the page.
import { TerminalIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { errorMessage } from "../../data/load.ts";
import { ConversationPane } from "./conversation.tsx";
import { CONVERSATIONS, PEOPLE, PERSON_IDS, RETURN_RATE } from "./data.ts";
import { useInbox, type AttachedCommand, type Attachment, type PersonId } from "./model.ts";

const Attach = Type.Union([
  Type.Object({ app: Type.String() }, { additionalProperties: false }),
  Type.Object({ answer: Type.String() }, { additionalProperties: false }),
  Type.Object({ file: Type.String() }, { additionalProperties: false }),
  Type.Object({ conversation: Type.String() }, { additionalProperties: false }),
]);

const Ask = Type.Object(
  {
    question: Type.String({ minLength: 1 }),
    commands: Type.Optional(
      Type.Array(
        Type.Object(
          { command: Type.String(), input: Type.Record(Type.String(), Type.Unknown()) },
          { additionalProperties: false },
        ),
        { minItems: 1 },
      ),
    ),
    choices: Type.Optional(
      Type.Array(
        Type.Object({ label: Type.String(), about: Type.String() }, { additionalProperties: false }),
        { minItems: 1 },
      ),
    ),
  },
  { additionalProperties: false },
);

const Send = Type.Object(
  {
    to: Type.Optional(Type.Array(Type.String(), { minItems: 1 })),
    title: Type.String({ minLength: 1 }),
    message: Type.String({ minLength: 1 }),
    attach: Type.Optional(Type.Array(Attach)),
    ask: Type.Optional(Ask),
  },
  { additionalProperties: false },
);
type Send = Static<typeof Send>;

const EXAMPLES = {
  report: {
    title: "Returns jumped to 9.8%",
    message: "Returns were **9.8%** of orders last week, up from 6.1%.",
    attach: [{ answer: "return-rate" }, { app: "returns-exchanges" }],
    ask: {
      question: "Which should I look into?",
      choices: [
        { label: "The winter jacket restock", about: "Sizes and reasons on 214 jackets" },
        { label: "The new warehouse", about: "Wrong and damaged items since Nov 30" },
      ],
    },
  },
  permission: {
    title: "Weekly sales is fixed and ready",
    message: "The channel chart draws again. I checked the draft against live data.",
    attach: [{ app: "weekly-sales" }],
    ask: {
      question: "Publish the fix?",
      commands: [{ command: "app.publish", input: { app: "weekly-sales", version: 14 } }],
    },
  },
  handoff: {
    to: ["dev@acme.com"],
    title: "Shopify orders stopped on Saturday",
    message: "Orders stop at 2:10 PM on Saturday. Maya can’t reload data. Can you look into it?",
    attach: [{ conversation: "why-is-the-weekend-low" }],
    ask: {
      question: "Load Dec 5 and 6 again?",
      commands: [
        {
          command: "load.history.start",
          input: { load: "shopify", from: "2026-12-05", to: "2026-12-06", reload: true },
        },
      ],
    },
  },
  group: {
    to: ["priya@acme.com", "sam@acme.com"],
    title: "Cyber Monday recap",
    message: "Cyber Monday brought in **$48,700**. The recap has every channel.",
    attach: [{ app: "weekly-sales" }, { file: "cyber-monday.csv" }],
  },
} as const satisfies Record<string, Send>;

type Example = keyof typeof EXAMPLES;

const CHOICES = [
  { value: "report", label: "Report" },
  { value: "permission", label: "Permission" },
  { value: "handoff", label: "Hand-off" },
  { value: "group", label: "Group" },
] as const satisfies readonly { value: Example; label: string }[];

const written = (example: Example): string => JSON.stringify(EXAMPLES[example], null, 2);

const titled = (slug: string): string =>
  slug.charAt(0).toUpperCase() + slug.slice(1).replaceAll("-", " ");

function attachmentOf(item: Static<typeof Attach>): Attachment {
  if ("app" in item) {
    return { kind: "app", title: titled(item.app), detail: "App" };
  }
  if ("answer" in item) {
    return { kind: "answer", answer: RETURN_RATE };
  }
  if ("file" in item) {
    return { kind: "file", name: item.file, bytes: 4_210 };
  }
  return { kind: "link", title: titled(item.conversation), detail: "Conversation" };
}

/** Dipper writes what each command does, so a sender can't describe one as something else. */
function describedCommand(name: string, input: Readonly<Record<string, unknown>>): AttachedCommand {
  const text = (field: string): string => {
    const value = input[field];
    return typeof value === "string" || typeof value === "number" ? String(value) : "?";
  };
  const known: Readonly<Record<string, () => string>> = {
    "app.publish": () => `Publish ${titled(text("app"))}, draft version ${text("version")}`,
    "load.history.start": () =>
      `Load ${titled(text("load"))} again from ${text("from")} to ${text("to")}${input["reload"] === true ? ", replacing what is there" : ""}`,
  };
  return { name, input, does: known[name]?.() ?? `Run ${name}` };
}

type Read =
  | { readonly ok: true; readonly send: Send; readonly to: readonly PersonId[] }
  | { readonly ok: false; readonly message: string };

function readInput(text: string, me: PersonId): Read {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: `The input isn’t JSON: ${errorMessage(error)}` };
  }
  if (!Value.Check(Send, value)) {
    const [first] = Value.Errors(Send, value);
    return { ok: false, message: `${first?.instancePath ?? "/"} ${first?.message ?? "is wrong"}` };
  }
  const emails = value.to ?? [PEOPLE[me].email];
  const to = PERSON_IDS.filter((id) => emails.includes(PEOPLE[id].email));
  const missing = emails.find((email) => !PERSON_IDS.some((id) => PEOPLE[id].email === email));
  return missing === undefined
    ? { ok: true, send: value, to }
    : { ok: false, message: `Nobody here has the email ${missing}.` };
}

const ME: PersonId = "maya";

/** The start of the command, as the CLI takes it today. */
const COMMAND = "$ dipper --as maya@acme.com inbox.send '";

export function CliPlayground({ example = "report" }: { readonly example?: Example }): ReactNode {
  const [picked, setPicked] = useState<Example>(example);
  const [text, setText] = useState(written(example));
  const [viewer, setViewer] = useState<PersonId>(ME);
  const [output, setOutput] = useState<string>();
  const inbox = useInbox(CONVERSATIONS, viewer);
  const newest = inbox.conversations.find(({ id }) => /^c\d+$/u.test(id));
  const run = (): void => {
    const read = readInput(text, ME);
    if (!read.ok) {
      setOutput(
        JSON.stringify(
          { ok: false, error: { code: "invalid_input", message: read.message } },
          null,
          2,
        ),
      );
      return;
    }
    const { title, message, attach, ask } = read.send;
    inbox.send({
      title,
      text: message,
      to: read.to,
      from: { person: ME, dipper: true },
      ...(attach === undefined ? {} : { attached: attach.map(attachmentOf) }),
      ...(ask === undefined
        ? {}
        : {
            request: {
              question: ask.question,
              ...(ask.commands === undefined
                ? {}
                : {
                    commands: ask.commands.map(({ command, input }) =>
                      describedCommand(command, input),
                    ),
                  }),
              ...(ask.choices === undefined
                ? {}
                : {
                    choices: ask.choices.map((choice) => ({
                      ...choice,
                      then: `I’ll look into it: ${choice.label.toLowerCase()}.`,
                    })),
                  }),
              then: { allowed: "Done.", refused: "OK, I left it." },
            },
          }),
    });
    setViewer(read.to.find((person) => person !== ME) ?? ME);
    setOutput(
      JSON.stringify(
        {
          ok: true,
          result: { conversation: "c_81f2", to: read.to.map((id) => PEOPLE[id].email) },
        },
        null,
        2,
      ),
    );
  };
  return (
    <div className="flex h-screen min-w-0 flex-col lg:flex-row">
      <section
        aria-label="Command"
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto border-r bg-card p-6"
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-[18px] font-semibold tracking-tight">
            <TerminalIcon aria-hidden="true" className="size-[18px] text-fg-3" />
            Maya’s Dipper runs inbox.send
          </h1>
          <Segmented
            look="range"
            label="Example"
            value={picked}
            choices={CHOICES}
            onChange={(next) => {
              setPicked(next);
              setText(written(next));
              setOutput(undefined);
            }}
          />
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-control bg-sunken p-4 font-mono text-[12.5px] leading-5">
          <span className="text-fg-3">{COMMAND}</span>
          <textarea
            aria-label="Input as JSON"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
            className="min-h-80 min-w-0 flex-1 resize-none rounded-sm bg-transparent outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
          />
          <span className="text-fg-3">&apos;</span>
        </div>
        <Button size="sm" className="self-start" onClick={run}>
          Send
        </Button>
        {output === undefined ? null : (
          <pre
            role="status"
            className="rounded-control bg-sunken p-4 font-mono text-[12.5px] leading-5 whitespace-pre-wrap"
          >
            {output}
          </pre>
        )}
      </section>
      <section aria-label="What arrives" className="flex min-h-0 min-w-0 flex-1 flex-col">
        {newest === undefined ? (
          <p className="m-auto max-w-xs text-center text-[13.5px] text-fg-3">
            Send it, and the message shows here as the person who gets it sees it.
          </p>
        ) : (
          <>
            <p className="shrink-0 border-b bg-sunken px-6 py-2 text-[12.5px] text-fg-2">
              In {PEOPLE[viewer].first}’s inbox
            </p>
            <ConversationPane
              key={newest.id}
              conversation={newest}
              inbox={inbox}
              onOpen={() => undefined}
              onDone={() => undefined}
              onClose={() => undefined}
            />
          </>
        )}
      </section>
    </div>
  );
}
