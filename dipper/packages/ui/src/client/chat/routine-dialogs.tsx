// What a routine's owner menu asks before it changes anything: the access the workspace's routine
// has, whose it becomes, and a sign-in to lend (concept/routines.md#a-routine-the-workspace-owns).
import type { McpServerView, RoutineView, TaskCall, Whoami } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { PickOne } from "../components/pick-one.tsx";
import { ROLE_NAMES, ROLES } from "../data/person.ts";
import type { RoutineController } from "./chat-controller.ts";

/** The ownership actions the menu and its dialogs run. */
export type RoutineOwnership = Pick<RoutineController, "transfer" | "take" | "lend">;

/** Who the person is, and which MCP servers they sign in to. */
export interface Keeping {
  readonly me: Whoami;
  readonly servers: readonly McpServerView[];
}

interface DialogProps {
  readonly routine: RoutineView;
  readonly controller: RoutineOwnership;
  readonly onClose: () => void;
}

interface TickAnyProps {
  readonly legend: string;
  readonly hint?: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly ticked: readonly string[];
  readonly onTicked: (ticked: readonly string[]) => void;
}

/** Any of a few names, or nothing where there are none to pick. */
function TickAny({ legend, hint, options, ticked, onTicked }: TickAnyProps): ReactNode {
  const id = useId();
  return options.length === 0 ? null : (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-label font-medium">{legend}</legend>
      {hint === undefined ? null : (
        <p className="-mt-1.5 text-caption leading-snug text-fg-2">{hint}</p>
      )}
      <div className="flex max-h-40 flex-col gap-2 overflow-y-auto p-0.5">
        {options.map(({ value, label }) => (
          <span key={value} className="flex items-center gap-2.5">
            <Checkbox
              id={`${id}-${value}`}
              checked={ticked.includes(value)}
              onCheckedChange={(on) => {
                const others = ticked.filter((each) => each !== value);
                onTicked(on === true ? [...others, value] : others);
              }}
            />
            <Label htmlFor={`${id}-${value}`} className="text-label font-normal">
              {label}
            </Label>
          </span>
        ))}
      </div>
    </fieldset>
  );
}

const named = (names: readonly string[]) => names.map((name) => ({ value: name, label: name }));

const rolesUpTo = (role: Whoami["role"]) =>
  ROLES.slice(0, ROLES.findIndex(({ value }) => value === role) + 1).map(({ value, about }) => ({
    ...{ value, about },
    label: ROLE_NAMES[value],
  }));

/** The servers the person is signed in to as themselves. */
const lendable = (servers: readonly McpServerView[]) =>
  servers
    .filter(({ signIn, status }) => signIn === "person" && status.state === "ready")
    .map(({ id, title }) => ({ value: id, label: title }));

const HAND_OVER = {
  title: "Hand this routine to the workspace",
  description:
    "It goes on if you leave. Admins and developers who have at least the access you give it here look after it: they read its chat, change it and answer what it asks. It starts a new chat, this one stays yours, and what you allowed it ahead ends.",
  submit: { label: "Hand it over", busy: "Handing it over…" },
};

const HAND_OVER_TASK = {
  ...HAND_OVER,
  description:
    "It goes on if you leave. Admins and developers who have at least the access you give it here look after it. Handing it over approves this task to run with that access on every scheduled run.",
};

const CHANGE = {
  title: "Change what this routine may see and do",
  description:
    "Admins and developers who have at least this access look after it. Someone who has less no longer can.",
  submit: { label: "Save", busy: "Saving…" },
};

function TaskPreview({ task }: { readonly task: TaskCall }): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-label font-medium">Task it will run</p>
      <div className="overflow-x-auto rounded-control bg-sunken px-3 py-2 text-label whitespace-pre-wrap text-foreground">
        <code className="font-mono text-caption">
          {task.name.replace(/^\w+:/, "")} {JSON.stringify(task.input, undefined, 2)}
        </code>
      </div>
    </div>
  );
}

const accessCopy = ({ workspace, task }: Pick<RoutineView, "workspace" | "task">) =>
  workspace === undefined ? (task ? HAND_OVER_TASK : HAND_OVER) : CHANGE;

/** Sets what the workspace's routine may see and do, from the least, and never more than the person's own. */
export function AccessDialog({
  routine,
  controller,
  keeping: { me, servers },
  onClose,
}: DialogProps & { readonly keeping: Keeping }): ReactNode {
  const { workspace, task } = routine;
  const [role, setRole] = useState(workspace?.role ?? "viewer");
  const [groups, setGroups] = useState<readonly string[]>(workspace?.groups ?? []);
  const [scopes, setScopes] = useState<readonly string[]>(workspace?.scopes ?? []);
  const [lend, setLend] = useState<readonly string[]>([]);
  return (
    <ActionDialog
      {...accessCopy(routine)}
      onSubmit={async () =>
        controller.transfer({
          id: routine.id,
          role,
          groups: [...groups],
          scopes: [...scopes],
          ...(lend.length === 0 ? {} : { lend: [...lend] }),
        })
      }
      onClose={onClose}
    >
      {task ? <TaskPreview task={task} /> : null}
      <PickOne legend="Role" ways={rolesUpTo(me.role)} value={role} onValue={setRole} />
      <TickAny
        legend="Groups"
        hint="It opens what these groups may open. These are the ones you’re in."
        options={named(me.groups.filter((group) => group !== "everyone"))}
        ticked={groups}
        onTicked={setGroups}
      />
      <TickAny
        legend="Sensitive data"
        hint="It may read these, and put them in its reports."
        options={named(me.scopes)}
        ticked={scopes}
        onTicked={setScopes}
      />
      {workspace === undefined && !task ? (
        <TickAny
          legend="Go on reading with your sign-in"
          hint={`${WHAT_IT_READS} You can take each one back at any time.`}
          options={lendable(servers)}
          ticked={lend}
          onTicked={setLend}
        />
      ) : null}
    </ActionDialog>
  );
}

const WHAT_IT_READS =
  "It can read whatever you can there, which may include private channels and pages, and everyone who looks after it sees what it reports. It changes nothing in your name unless you say yes each time.";

export function LendDialog({
  routine,
  controller,
  server: { id, title },
  onClose,
}: DialogProps & { readonly server: McpServerView }): ReactNode {
  return (
    <ActionDialog
      title={`Lend it your ${title} sign-in?`}
      description={`${WHAT_IT_READS} You can take it back here at any time. If someone else changes what the routine does, it stops using yours until you lend it again.`}
      submit={{ label: "Lend mine", busy: "Lending…" }}
      onSubmit={async () => controller.lend(routine.id, id, true)}
      onClose={onClose}
    />
  );
}

export function TakeDialog({ routine, controller, onClose }: DialogProps): ReactNode {
  const description = routine.task
    ? "It runs with your access from now on, and nobody else can read or change it any more."
    : "It runs with your access and your sign-ins from now on, in a new chat, and its cost counts toward your limit. Nobody else can read or change it any more, and what was allowed ahead ends.";
  return (
    <ActionDialog
      title="Make this routine yours?"
      description={description}
      submit={{ label: "Make it mine", busy: "Moving it…" }}
      onSubmit={async () => controller.take(routine.id)}
      onClose={onClose}
    />
  );
}
