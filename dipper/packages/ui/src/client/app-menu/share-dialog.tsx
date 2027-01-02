// Who can open an app and what they may do there (concept/access.md#what-groups-and-scopes-control):
// its groups or the whole workspace, and people by name.
import type { AccessResult, GroupInfo, SharedPerson } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { Label } from "../../vendor/shadcn/label.tsx";
import { RadioGroup, RadioGroupItem } from "../../vendor/shadcn/radio-group.tsx";
import { ActionDialog } from "../components/action-dialog.tsx";
import { reportWrote } from "../data/change-signal.ts";
import { useLoad, type Load } from "../data/load.ts";
import { Choice } from "../inputs/fields.tsx";
import type { DialogProps } from "./types.ts";

type Visibility = "restricted" | "workspace";

const LEVELS: readonly { readonly value: SharedPerson["can"]; readonly label: string }[] = [
  { value: "view", label: "Can view" },
  { value: "comment", label: "Can comment" },
  { value: "edit", label: "Can edit" },
];

const NOBODY = "";

interface PeopleListProps {
  readonly load: Load<AccessResult>;
  readonly owner: string | undefined;
  readonly people: readonly SharedPerson[];
  readonly onChange: (people: readonly SharedPerson[]) => void;
}

/** The people the app is shared with by name, each with what they may do, and a way to add one. */
function PeopleList({ load, owner, people, onChange }: PeopleListProps): ReactNode {
  const named = new Set([owner, ...people.map(({ email }) => email)]);
  const others =
    load.state === "loaded" ? load.value.people.filter((each) => !named.has(each)) : [];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-2 text-label font-medium">People</legend>
      {people.map((person) => (
        <div key={person.email} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-body">{person.email}</span>
          <Choice
            label={`What ${person.email} can do`}
            className="w-36"
            value={person.can}
            options={LEVELS}
            onChange={(next) => {
              const can = LEVELS.find(({ value }) => value === next)?.value ?? person.can;
              onChange(people.map((each) => (each === person ? { ...person, can } : each)));
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Stop sharing with ${person.email}`}
            onClick={() => {
              onChange(people.filter((each) => each !== person));
            }}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <Choice
        label="Add a person"
        value={NOBODY}
        disabled={others.length === 0}
        options={others.map((email) => ({ value: email, label: email }))}
        placeholder={load.state === "loading" ? "Loading people…" : "Add a person"}
        onChange={(email) => {
          onChange([...people, { email, can: "view" }]);
        }}
      />
      <p className="text-caption text-fg-3">
        Someone who can edit may change and publish this app, whatever their role. Sharing never
        shows anyone data their groups don&apos;t allow.
      </p>
    </fieldset>
  );
}

export function ShareDialog({
  app,
  api,
  callbacks,
  onClose,
  returnFocusTo,
}: DialogProps): ReactNode {
  const [visibility, setVisibility] = useState<Visibility>(app.visibility);
  const [groups, setGroups] = useState<ReadonlySet<string>>(new Set(app.groups));
  const [people, setPeople] = useState<readonly SharedPerson[]>(app.people ?? []);
  const access = useLoad(useCallback(async () => api.getAccess(), [api]));
  const unchanged =
    visibility === app.visibility &&
    (visibility === "workspace" || sameGroups(groups, app.groups)) &&
    samePeople(people, app.people ?? []);
  return (
    <ActionDialog
      title={`Share ${app.title}`}
      description="The change applies straight away, for everyone who can see the app."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={unchanged}
      onSubmit={async () => {
        const sharing =
          visibility === "workspace"
            ? { visibility, people }
            : { visibility, groups: [...groups], people };
        callbacks.onChanged(await api.setAppVisibility(app.id, sharing));
        reportWrote();
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <RadioGroup
        value={visibility}
        onValueChange={(value) => {
          setVisibility(value === "workspace" ? "workspace" : "restricted");
        }}
        className="gap-4"
      >
        <VisibilityChoice value="restricted" title="Restricted">
          Only these groups, the people below, its owner, and admins.
        </VisibilityChoice>
        {visibility === "restricted" ? (
          <GroupList load={access} current={app.groups} chosen={groups} onChange={setGroups} />
        ) : null}
        <VisibilityChoice value="workspace" title="Workspace">
          Everyone who can sign in, including people who joined by their email&apos;s domain.
        </VisibilityChoice>
      </RadioGroup>
      <PeopleList load={access} owner={app.owner} people={people} onChange={setPeople} />
    </ActionDialog>
  );
}

const levelsOf = (people: readonly SharedPerson[]): string =>
  people
    .map(({ email, can }) => `${email} ${can}`)
    .toSorted()
    .join("\n");

const samePeople = (a: readonly SharedPerson[], b: readonly SharedPerson[]): boolean =>
  levelsOf(a) === levelsOf(b);

function sameGroups(chosen: ReadonlySet<string>, current: readonly string[]): boolean {
  return chosen.size === current.length && current.every((group) => chosen.has(group));
}

function VisibilityChoice(props: {
  value: Visibility;
  title: string;
  children: ReactNode;
}): ReactNode {
  const { value, title, children } = props;
  const id = `visibility-${value}`;
  return (
    <div className="flex items-start gap-3">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <Label htmlFor={id} className="flex-col items-start gap-1">
        {title}
        <span className="leading-snug font-normal text-fg-2">{children}</span>
      </Label>
    </div>
  );
}

interface GroupListProps {
  readonly load: Load<AccessResult>;
  /** The groups the app names now, kept in the list even if access.yaml no longer has one. */
  readonly current: readonly string[];
  readonly chosen: ReadonlySet<string>;
  readonly onChange: (groups: ReadonlySet<string>) => void;
}

function GroupList({ load, current, chosen, onChange }: GroupListProps): ReactNode {
  if (load.state !== "loaded") {
    return (
      <p role={load.state === "failed" ? "alert" : undefined} className="pl-7 text-body text-fg-3">
        {load.state === "failed" ? load.message : "Loading groups…"}
      </p>
    );
  }
  const listed = load.value.groups;
  const names = new Set(listed.map(({ name }) => name));
  const groups: GroupInfo[] = [
    ...listed,
    ...current.filter((name) => !names.has(name)).map((name) => ({ name })),
  ];
  return (
    <fieldset className="flex max-h-60 flex-col gap-3 overflow-y-auto pt-1 pl-7">
      <legend className="sr-only">Groups</legend>
      {groups.map(({ name, description }) => {
        const id = `group-${name}`;
        return (
          <div key={name} className="flex items-start gap-3">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={chosen.has(name)}
              onCheckedChange={(checked) => {
                const next = new Set(chosen);
                if (checked === true) {
                  next.add(name);
                } else {
                  next.delete(name);
                }
                onChange(next);
              }}
            />
            <Label htmlFor={id} className="flex-col items-start gap-1">
              {name}
              {description === undefined ? null : (
                <span className="leading-snug font-normal text-fg-2">{description}</span>
              )}
            </Label>
          </div>
        );
      })}
    </fieldset>
  );
}
