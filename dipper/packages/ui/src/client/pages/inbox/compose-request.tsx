import type { ReactNode } from "react";
import { todayIn, type InboxCall, type InboxProposal } from "@dipper/core/browser";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DialogTitle, DialogDescription } from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Choice } from "../../inputs/fields.tsx";
import { FIELD, Dates } from "./compose-attachments.tsx";
import type { Mailbox, Reader } from "./model.ts";

interface Props {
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
            Attach request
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
            Attach request
          </Button>
        </>
      )}
    </Loaded>
  );
}

function Investigate({ attach }: { readonly attach: (text: string) => void }) {
  const [topic, setTopic] = useState("");
  return (
    <>
      <label className={FIELD}>
        What should Dipper investigate?
        <Input
          value={topic}
          maxLength={2000}
          onChange={(e) => {
            setTopic(e.target.value);
          }}
        />
      </label>
      <Button
        disabled={!topic.trim()}
        onClick={() => {
          attach(topic.trim());
        }}
      >
        Attach request
      </Button>
    </>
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

export function AttachRequest({ reader: { api, clock }, to, add }: Props): ReactNode {
  const [person, setPerson] = useState(to[0] ?? "");
  const [choice, setChoice] = useState("investigate");
  const send = (call: InboxCall) => {
    add({ to: person, commands: [call] });
  };
  return (
    <>
      <DialogTitle>Ask for approval</DialogTitle>
      <DialogDescription>
        One person answers. They can review the exact request before allowing it with their own
        access.
      </DialogDescription>
      <Approver {...{ to, person, setPerson }} />
      <label className={FIELD}>
        Request
        <Choice
          label="Request"
          value={choice}
          onChange={setChoice}
          options={[
            { value: "investigate", label: "Investigate privately" },
            { value: "pin", label: "Pin an app on Home" },
            { value: "start", label: "Start a load" },
            { value: "history", label: "Reload specific days" },
          ]}
        />
      </label>
      {choice === "investigate" ? (
        <Investigate
          attach={(investigation) => {
            add({ to: person, investigation });
          }}
        />
      ) : choice === "pin" ? (
        <PinTarget {...{ api, send }} />
      ) : (
        <LoadTarget
          today={todayIn(clock.timezone, clock.now)}
          {...{ api, send }}
          history={choice === "history"}
        />
      )}
    </>
  );
}
