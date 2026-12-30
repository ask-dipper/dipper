// The key forms the chat draws: a source's (concept/connectors.md#the-key), which the agent asks for
// with source.key.form, and an outside API's (concept/connections.md#saving-one), which it asks for
// with connection.key.form. The person fills one in here, and what they enter goes straight to the
// command that keeps it. It never reaches the agent, and it is never shown again: the card then
// says only that a key is set, by whom, and when. Saving one also says so in the chat, as the
// person, so the agent carries on.
import type { ConnectionKeyForm, KeyForm, KeyStatus } from "@dipper/core/browser";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { KeyStepsLink } from "../components/key-steps-link.tsx";
import { KeyEntry, KeyFields, type SetKey } from "../components/key-entry.tsx";
import { dayOf } from "../data/when.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import type { ChatApi } from "./chat-api.ts";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

/** Who set the key and on which day in the client's time zone, or that none is set. */
function statusText(key: KeyStatus, timezone: string): string {
  if (!key.set) {
    return "No key is set yet.";
  }
  const when = key.setAt === undefined ? "" : ` on ${dayOf(key.setAt, new Date(), timezone)}`;
  return `A key is set${key.setBy === undefined ? "" : ` by ${key.setBy}`}${when}.`;
}

interface KeyCardProps {
  readonly name: string;
  readonly initial: KeyStatus;
  /** What stays under the heading once a key is saved. */
  readonly result?: string | undefined;
  /** The form to enter the key in. It calls `saved` once the key is kept. */
  readonly children: (saved: (key: KeyStatus) => void) => ReactNode;
}

/** A key's card: whether one is set, and its form until it is. */
function KeyCard({ name, initial, result, children }: KeyCardProps): ReactNode {
  const [status, setStatus] = useState<KeyStatus>(initial);
  const [open, setOpen] = useState(!initial.set);
  const { look } = useAnswerTools();
  const { timezone } = look.state === "loaded" ? look.value : PLAIN_LOOK;
  return (
    <section
      aria-label={`Key for ${name}`}
      className="flex min-w-0 flex-col gap-3 rounded-card border bg-background p-4 text-body"
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lead font-semibold wrap-anywhere text-foreground">Key for {name}</h3>
        <p className="text-label text-pretty wrap-anywhere text-fg-2">
          {statusText(status, timezone)}
        </p>
      </header>
      {open ? (
        children((key) => {
          setStatus(key);
          setOpen(false);
        })
      ) : (
        <>
          {result === undefined ? null : (
            <p role="status" className="text-label text-pretty wrap-anywhere text-foreground">
              {result}
            </p>
          )}
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setOpen(true);
              }}
            >
              Replace key
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** Says it only while the card is there, so nothing is said in a conversation opened since. */
function useSayHere(onSay: (text: string) => void): (text: string) => void {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return (text) => {
    if (here.current) {
      onSay(text);
    }
  };
}

interface KeyFormCardProps {
  readonly form: KeyForm;
  readonly setKey: SetKey;
  readonly onSay: (text: string) => void;
}

export function KeyFormCard({ form, setKey, onSay }: KeyFormCardProps): ReactNode {
  const say = useSayHere(onSay);
  const name = form.sources.join(", ");
  return (
    <KeyCard name={name} initial={form.key}>
      {(saved) => (
        <div>
          <KeyStepsLink form={form} />
          <KeyEntry
            form={form}
            setKey={setKey}
            saved={(key) => {
              saved(key);
              say(`I saved the key for ${name}.`);
            }}
          />
        </div>
      )}
    </KeyCard>
  );
}

/** Where the key goes and what it can do there, for the person to check before they enter it. */
function ConnectionDetails({ form }: { readonly form: ConnectionKeyForm }): ReactNode {
  const say = useWording(CHAT);
  const { url, header, headers = {}, reads, changes, replaces } = form;
  const rows: readonly (readonly [string, string])[] = [
    ["Address", url],
    ...(replaces === undefined || replaces === url ? [] : [["Instead of", replaces] as const]),
    ["Dipper can", changes ? say("mayChange") : "Only read. It refuses any change"],
    [say("sentAs"), header],
    ...Object.entries(headers).map(
      ([name, value]) => ["Always with", `${name}: ${value}`] as const,
    ),
    ...(reads.length === 0 ? [] : [[say("postReads"), reads.join(", ")] as const]),
  ];
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-label">
      {rows.map(([label, value]) => (
        <div key={`${label} ${value}`} className="contents">
          <dt className="text-fg-3">{label}</dt>
          <dd className="wrap-anywhere text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface Tried {
  /** What the card says of it. */
  readonly shown: string;
  /** What the person's message to the agent says of it. */
  readonly said: string;
}

/** Tries the key just saved with the form's one read. A refusal is the agent's to look into. */
async function tried(form: ConnectionKeyForm, api: Pick<ChatApi, "tryConnection">): Promise<Tried> {
  const { title } = form;
  try {
    const { status } = await api.tryConnection(form);
    return status >= 200 && status < 300
      ? { shown: `It works. ${title} answered.`, said: "The first read worked." }
      : {
          shown: `${title} answered the first read with ${String(status)}, so it doesn’t work yet.`,
          said: `The first read, ${form.try.path}, answered ${String(status)}. Find out why.`,
        };
  } catch (error) {
    const why = error instanceof Error ? error.message : `${title} didn’t answer.`;
    return { shown: `The first read failed. ${why}`, said: `The first read failed: ${why}` };
  }
}

interface ConnectionFormCardProps {
  readonly form: ConnectionKeyForm;
  readonly api: Pick<ChatApi, "saveConnection" | "tryConnection">;
  readonly onSay: (text: string) => void;
}

export function ConnectionFormCard({ form, api, onSay }: ConnectionFormCardProps): ReactNode {
  const say = useSayHere(onSay);
  const [result, setResult] = useState<string>();
  // Once saved here, the next save takes that one's place.
  const [kept, setKept] = useState(form.key.set || form.replaces !== undefined);
  const { id: connection, title, url, header, headers, reads, changes, help } = form;
  return (
    <KeyCard name={title} initial={form.key} result={result}>
      {(saved) => (
        <>
          <ConnectionDetails form={form} />
          <KeyFields
            fields={[
              {
                ...{ name: "key", label: "Key", description: help },
                ...{ secret: true, kind: "text", required: true },
              },
            ]}
            note={() =>
              `Check the address: the key goes only to ${new URL(url).host}. Dipper encrypts it, keeps it out of chat, and tries it with one read.`
            }
            save={async ({ key = "" }) => {
              const details = { connection, title, url, header, headers, reads, changes };
              await api.saveConnection({ ...details, key: key.trim(), replace: kept });
              setKept(true);
              const { shown, said } = await tried(form, api);
              setResult(shown);
              saved({ set: true });
              say(`I saved the key for ${title}. ${said}`);
            }}
          />
        </>
      )}
    </KeyCard>
  );
}
