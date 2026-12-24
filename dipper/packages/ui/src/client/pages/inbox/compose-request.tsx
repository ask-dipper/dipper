import type { ReactNode } from "react";
import { mentions, todayIn, type InboxCall, type InboxProposal } from "@dipper/core/browser";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DialogTitle, DialogDescription } from "../../../vendor/shadcn/dialog.tsx";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Choice } from "../../inputs/fields.tsx";
import { FIELD, Dates } from "./compose-attachments.tsx";
import type { Mailbox, Reader } from "./model.ts";

export const ACTIONS = {
  pin: "Pin an app on Home",
  load: "Start a load",
  reload: "Reload specific days",
} as const;
export type Action = keyof typeof ACTIONS;

interface Props {
  readonly action: Action;
  readonly text: string;
  readonly to: string[];
  readonly reader: Reader;
  readonly add: (request: InboxProposal) => void;
}

interface TargetProps {
  readonly api: Mailbox;
  readonly send: (call: InboxCall) => void;
}

function PinTarget({ api, send }: TargetProps) {
  const apps = useLoad(api.listApps);
  const [app, setApp] = useState("");
  return (
    <Loaded load={apps}>
      {(choices) => (
        <>
          <label className={FIELD}>
            App
            <Choice
              label="App"
              value={app}
              placeholder="Choose an app"
              disabled={choices.length === 0}
              options={choices.map(({ id, title }) => ({ value: id, label: title }))}
              onChange={setApp}
            />
          </label>
          <Button
            disabled={!app}
            onClick={() => {
              send({ command: "pin.add", input: { app } });
            }}
          >
            Add request
          </Button>
        </>
      )}
    </Loaded>
  );
}

function LoadTarget({
  api,
  send,
  history,
  today,
}: TargetProps & { readonly history: boolean; readonly today: string }) {
  const data = useLoad(api.listLoads);
  const [load, setLoad] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today);
  const allowed = load.length > 0 && (!history || (from.length > 0 && to.length > 0 && from <= to));
  if (data.state === "failed" && data.code === "not_set_up") {
    return (
      <p className="text-sm text-fg-2">
        This workspace doesn’t have data loads set up. You can still ask a coworker to take a look.
      </p>
    );
  }
  return (
    <Loaded load={data}>
      {({ loads }) => (
        <>
          <label className={FIELD}>
            Load
            <Choice
              label="Load"
              value={load}
              placeholder="Choose a load"
              disabled={loads.length === 0}
              options={loads.map(({ name, title }) => ({ value: name, label: title }))}
              onChange={setLoad}
            />
            {loads.length === 0 ? <span className="text-fg-2">No loads are available.</span> : null}
          </label>
          {history ? (
            <Dates today={today} from={from} to={to} onFrom={setFrom} onTo={setTo} />
          ) : null}
          <Button
            disabled={!allowed}
            onClick={() => {
              send(
                history
                  ? { command: "load.history.start", input: { load, from, to, reload: true } }
                  : { command: "load.start", input: { load } },
              );
            }}
          >
            Add request
          </Button>
        </>
      )}
    </Loaded>
  );
}

function Approver({
  to,
  person,
  setPerson,
}: {
  readonly to: string[];
  readonly person: string;
  readonly setPerson: (email: string) => void;
}) {
  return (
    <label className={FIELD}>
      Who should answer?
      <Choice
        label="Who should answer?"
        value={person}
        options={to.map((email) => ({ label: email, value: email }))}
        onChange={setPerson}
      />
    </label>
  );
}

function selectedPerson({ reader, to, text }: Props) {
  const named = mentions(text);
  const people = reader.directory.people.filter(
    (p) => to.includes(p.email) && named.includes(p.handle),
  );
  return people.length === 1 ? people[0]?.email : to[0];
}

export function AttachRequest(props: Props): ReactNode {
  const {
    reader: { api, clock },
    to,
    add,
    action,
  } = props;
  const [person, setPerson] = useState(selectedPerson(props) ?? "");
  const send = (call: InboxCall) => {
    add({ to: person, commands: [call] });
  };
  return (
    <>
      <DialogTitle>{ACTIONS[action]}</DialogTitle>
      <DialogDescription>
        The recipient reviews the exact change before it runs with their access.
      </DialogDescription>
      {to.length > 1 ? (
        <Approver {...{ to, person, setPerson }} />
      ) : (
        <span className="text-sm text-fg-2">Request for {person}</span>
      )}
      {action === "pin" ? (
        <PinTarget {...{ api, send }} />
      ) : (
        <LoadTarget
          today={todayIn(clock.timezone, clock.now)}
          {...{ api, send }}
          history={action === "reload"}
        />
      )}
    </>
  );
}
