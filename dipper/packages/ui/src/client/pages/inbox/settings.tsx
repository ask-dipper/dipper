import type { ReactNode } from "react";
import type { RoutineView } from "@dipper/core/browser";
import { MessageHeading } from "./new.tsx";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import { reportRoutinesChanged } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { Choice } from "../../inputs/fields.tsx";
import { FIELD } from "./compose-attachments.tsx";
import { COLUMN, type Reader } from "./model.ts";
import { Audience } from "./audience.tsx";
import { People } from "./person-picker.tsx";

interface Settings {
  readonly reader: Reader;
  readonly routines: RoutineView[];
  readonly refresh: () => void;
}

interface GrantOptions {
  readonly routines: RoutineView[];
  readonly groups: string[];
  readonly coworkers: number;
  readonly routine: string;
  readonly setRoutine: (id: string) => void;
  readonly group: string;
  readonly setGroup: (name: string) => void;
}

function GrantChoices({
  routines,
  groups,
  coworkers,
  routine,
  setRoutine,
  group,
  setGroup,
}: GrantOptions) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={FIELD}>
        Allow in
        <Choice
          label="Allow in"
          value={routine}
          onChange={setRoutine}
          options={[
            { value: "", label: "My chats" },
            ...routines
              .filter((r) => r.kind === "recurring" && !r.senders && !r.task)
              .map(({ id, name }) => ({ value: id, label: `Routine · ${name}` })),
          ]}
        />
      </label>
      <label className={FIELD}>
        Recipients
        <Choice
          label="Recipients"
          value={group}
          onChange={setGroup}
          options={[
            { value: "", label: "Selected people" },
            ...groups.map((name) => ({
              value: name,
              label: name === "everyone" ? `Everyone (${String(coworkers)})` : `Group · ${name}`,
            })),
          ]}
        />
      </label>
    </div>
  );
}

function Permissions({ reader, routines, refresh }: Settings) {
  const { api, directory, me } = reader;
  const [routine, setRoutine] = useState("");
  const [group, setGroup] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const action = useAction({ again: true });
  const grant = async () => {
    await api.inboxGrant({ ...(group ? { group } : { people }), ...(routine ? { routine } : {}) });
    setGroup("");
    setPeople([]);
    refresh();
  };
  return (
    <section className="grid gap-3">
      <h3 className="font-semibold">Let Dipper send without asking</h3>
      <p className="text-[13px] text-fg-2">
        Choose who can receive messages. A group only covers today’s members while they remain in
        it. You can revoke permission at any time.
      </p>
      <GrantChoices
        routines={routines}
        groups={directory.groups}
        coworkers={directory.people.filter(({ email }) => email !== me).length}
        {...{ routine, setRoutine, group }}
        setGroup={(value) => {
          setPending(false);
          setGroup(value);
        }}
      />
      {group.length > 0 ? null : (
        <People
          label="People"
          omit={[me]}
          directory={directory}
          selected={people}
          onChange={setPeople}
          onPending={setPending}
        />
      )}
      <Problem text={action.problem} />
      <Button
        className="justify-self-start"
        size="sm"
        disabled={action.busy || (!group && (!people.length || pending))}
        onClick={() => {
          action.run(grant);
        }}
      >
        Give permission
      </Button>
    </section>
  );
}

function Grants({
  reader: { api },
  routines,
  refresh,
  tick,
}: Settings & { readonly tick: number }) {
  const grants = useLoad(api.inboxPermissions, { again: tick });
  return (
    <Loaded load={grants}>
      {(values) => (
        <ul className="divide-y">
          {values.map(({ id, people, routine, group }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 text-[13px]">
                <p className="font-semibold">
                  {routine !== undefined
                    ? (routines.find((r) => r.id === routine)?.name ?? "Removed routine")
                    : "My chats"}
                  {group !== undefined ? ` · ${group}` : ""}
                </p>
                <div className="min-w-0 wrap-anywhere text-fg-2">
                  <Audience people={people} />
                </div>
              </div>
              <ConfirmRemove
                name="this permission"
                action="Revoke"
                onConfirm={async () => {
                  await api.inboxRevoke(id);
                  refresh();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}

function Instructions({
  name,
  setName,
  prompt,
  setPrompt,
}: {
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly prompt: string;
  readonly setPrompt: (prompt: string) => void;
}) {
  return (
    <>
      <label className={FIELD}>
        Routine name
        <Input
          maxLength={120}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <label className={FIELD}>
        What should Dipper do?
        <textarea
          value={prompt}
          maxLength={4000}
          placeholder="Check the orders mentioned and report any missing days."
          rows={3}
          className="rounded-control border p-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onChange={(event) => {
            setPrompt(event.target.value);
          }}
        />
      </label>
    </>
  );
}

function Trigger({ reader: { api, directory, me }, refresh }: Settings) {
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [senders, setSenders] = useState<string[]>([]);
  const action = useAction({ again: true });
  const create = async () => {
    await api.onMessage({ name, prompt, senders });
    setName("");
    setPrompt("");
    setSenders([]);
    refresh();
  };
  return (
    <section className="grid gap-3 border-t pt-5">
      <h3 className="font-semibold">Start a routine on incoming messages</h3>
      <p className="text-[13px] text-fg-2">
        Your routine can read on its own and asks before every change. Messages from routines never
        start a run. Your usual AI limits apply.
      </p>
      <People
        label="When a message arrives from"
        selected={senders}
        onChange={setSenders}
        onPending={setPending}
        omit={[me]}
        directory={directory}
      />
      <Instructions {...{ name, setName, prompt, setPrompt }} />
      <Problem text={action.problem} />
      <Button
        className="justify-self-start"
        size="sm"
        disabled={action.busy || pending || !senders.length || !name.trim() || !prompt.trim()}
        onClick={() => {
          action.run(create);
        }}
      >
        Create routine
      </Button>
    </section>
  );
}

interface EditProps extends Omit<Settings, "routines"> {
  readonly routine: RoutineView;
  readonly senders: string[];
  readonly setSenders: (values: string[] | undefined) => void;
  readonly action: ReturnType<typeof useAction>;
}

function EditSenders({ reader, routine, refresh, senders, setSenders, action }: EditProps) {
  const [pending, setPending] = useState(false);
  const { api, directory, me } = reader;
  return (
    <div className="grid gap-2">
      <People
        label="Senders"
        directory={directory}
        omit={[me]}
        selected={senders}
        onChange={setSenders}
        onPending={setPending}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending || !senders.length || action.busy}
          onClick={() => {
            action.run(async () => {
              await api.changeSenders(routine.id, senders);
              setSenders(undefined);
              refresh();
            });
          }}
        >
          Save senders
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setSenders(undefined);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Existing({
  reader,
  refresh,
  routine,
}: Omit<Settings, "routines"> & { readonly routine: RoutineView }) {
  const { api } = reader;
  const [senders, setSenders] = useState<string[]>();
  const action = useAction({ again: true });
  const active = routine.state === "active";
  const toggle = async () => {
    await (active ? api.pauseRoutine(routine.id) : api.resumeRoutine(routine.id));
    refresh();
  };
  return (
    <li className="grid gap-2 border-t py-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 basis-full wrap-anywhere sm:flex-1">
          <p className="font-medium">
            {routine.name} · {active ? "Active" : "Paused"}
          </p>
          <div className="text-fg-2">
            {(routine.senders?.length ?? 0) > 0 ? (
              <>
                Messages from <Audience people={routine.senders ?? []} />
              </>
            ) : (
              routine.scheduleInWords
            )}
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={action.busy}
          onClick={() => {
            const available = new Set(reader.directory.people.map((p) => p.email));
            setSenders((routine.senders ?? []).filter((email) => available.has(email)));
          }}
        >
          Change senders
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={action.busy}
          onClick={() => {
            action.run(toggle);
          }}
        >
          {active ? "Pause" : "Resume"}
        </Button>
      </div>
      {senders ? (
        <EditSenders {...{ reader, routine, refresh, senders, setSenders, action }} />
      ) : null}
      <Problem text={action.problem} />
    </li>
  );
}

/** What a person can do with a routine that runs a task: permit it, or run, pause and resume it. */
function TaskActions({ reader: { api }, routine, refresh, action }: TaskProps) {
  const { id, needs, state } = routine;
  const button = (label: string, act: () => Promise<unknown>, variant: "outline" | "ghost") => (
    <Button
      size="sm"
      variant={variant}
      disabled={action.busy}
      onClick={() => {
        action.run(async () => {
          await act();
          refresh();
        });
      }}
    >
      {label}
    </Button>
  );
  if (needs !== undefined) {
    return button("Allow and turn on", async () => api.permitTask(routine), "outline");
  }
  return (
    <>
      {button("Run now", async () => api.runRoutine(id), "outline")}
      {state === "active"
        ? button("Pause", async () => api.pauseRoutine(id), "ghost")
        : button("Resume", async () => api.resumeRoutine(id), "ghost")}
    </>
  );
}

interface TaskProps extends Omit<Settings, "routines"> {
  readonly routine: RoutineView;
  readonly action: ReturnType<typeof useAction>;
}

function TaskRoutine({ reader, refresh, routine }: Omit<TaskProps, "action">) {
  const action = useAction({ again: true });
  const { name, state, scheduleInWords, pausedReason } = routine;
  return (
    <li className="grid gap-2 border-t py-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 basis-full wrap-anywhere sm:flex-1">
          <p className="font-medium">
            {name} · {STATES[state]}
          </p>
          <p className="text-fg-2">{scheduleInWords}</p>
          {pausedReason === null ? null : <p className="text-fg-2">{pausedReason}</p>}
        </div>
        <TaskActions {...{ reader, refresh, routine, action }} />
      </div>
      <Problem text={action.problem} />
    </li>
  );
}

const STATES = { active: "Active", paused: "Paused", completed: "Done" } as const;

/** The routines that run a task without a chat. They have no conversation to be managed in. */
function TaskRoutines({ reader, routines, refresh }: Settings) {
  const mine = routines.filter(
    ({ task, state }) => (task ?? null) !== null && state !== "completed",
  );
  return mine.length === 0 ? null : (
    <section className="grid gap-3 border-t pt-5">
      <h3 className="font-semibold">Routines without AI</h3>
      <p className="text-[13px] text-fg-2">
        Each runs one function or command on its schedule and puts the result in your inbox. One
        that changes something waits until you allow it.
      </p>
      <ul>
        {mine.map((routine) => (
          <TaskRoutine key={routine.id} {...{ reader, refresh, routine }} />
        ))}
      </ul>
    </section>
  );
}

export function InboxSettings({
  reader,
  onClose,
}: {
  readonly reader: Reader;
  readonly onClose: () => void;
}): ReactNode {
  const [tick, setTick] = useState(0);
  const routines = useLoad(reader.api.listRoutines, { again: tick });
  const refresh = () => {
    setTick((n) => n + 1);
    reportRoutinesChanged();
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-16">
      <div className={`${COLUMN} grid gap-5`}>
        <MessageHeading onClose={onClose}>Inbox settings</MessageHeading>
        <Loaded load={routines}>
          {(items) => {
            const props = { reader, routines: items, refresh };
            return (
              <>
                <Permissions {...props} />
                <Grants {...props} tick={tick} />
                <Trigger {...props} />
                <ul>
                  {items
                    .filter(({ senders, task }) => Array.isArray(senders) && !task)
                    .map((routine) => (
                      <Existing key={routine.id} {...{ reader, refresh, routine }} />
                    ))}
                </ul>
                <TaskRoutines {...props} />
              </>
            );
          }}
        </Loaded>
      </div>
    </div>
  );
}
