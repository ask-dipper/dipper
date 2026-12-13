// Storybook only. Keep running a skill separate from changing its method or its audience.
import { Building2, Copy, LockKeyhole, Pencil, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DialogDescription, DialogTitle } from "../../vendor/shadcn/dialog.tsx";
import { Avatar } from "../components/avatar.tsx";
import { SkillSwitch, muted, toggle, type Listing } from "./marketplace-browse.tsx";
import { catalog } from "./marketplace-catalog.ts";
import { access, audience, manages, type Skill } from "./marketplace-ownership.ts";

const field =
  "mt-2 block w-full rounded-control border border-input bg-background p-3 font-normal leading-6 focus-visible:outline-ring";
const section = "border-t border-border pt-5";
const titleStyle = "text-[28px] leading-tight font-bold tracking-tight wrap-anywhere";
const actions = "flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4";
const titles = {
  copy: "Make a private copy",
  edit: "Edit skill",
  review: "Review changes",
  share: "Share this skill",
  publish: "Make this an Acme skill?",
};

export function SkillManager(
  props: Listing & {
    run: ReactNode;
    result: string | undefined;
    children: (copy: ReactNode) => ReactNode;
  },
): ReactNode {
  const { item, demo, role, update, open, result } = props;
  const [view, show] = useState<"read" | keyof typeof titles>("read");
  const current = demo.skills?.[item.id];
  const people = access(item, demo);
  const [selected, select] = useState(people);
  const [name, rename] = useState(item.title);
  const [method, write] = useState(item.example);
  const org = people.includes("Acme");
  const canManage = manages(item, demo, role);
  const canPublish = role !== "Editor";
  const requested = current?.requested === true;
  const copying = view === "copy";
  const personal = item.by === "You" && !org;
  const skill: Skill = { ...current, title: item.title, method: item.example, access: people };
  function save(patch: Partial<Skill>) {
    update({ skills: { ...demo.skills, [item.id]: { ...skill, ...patch } } });
    show("read");
  }
  function startEdit(copy: boolean) {
    rename(copy ? `Copy of ${item.title}` : item.title);
    write(item.example);
    show(copy ? "copy" : "edit");
  }
  function copySkill() {
    const id = crypto.randomUUID();
    const copy = { title: name.trim(), method: method.trim(), access: [], copiedFrom: item.title };
    update({ skills: { ...demo.skills, [id]: copy } });
    open({
      id,
      kind: "Skills",
      by: "You",
      title: copy.title,
      description: copy.method,
      example: copy.method,
    });
  }
  const cancel = (
    <Button
      variant="ghost"
      onClick={() => {
        show("read");
      }}
    >
      Cancel
    </Button>
  );
  if (view !== "read") {
    return (
      <section className="grid min-w-0 gap-6">
        <div>
          <DialogTitle className={titleStyle}>{titles[view]}</DialogTitle>
          <DialogDescription className="mt-2 text-sm font-medium text-fg-2 wrap-anywhere">
            {item.title}
          </DialogDescription>
        </div>
        {(copying || view === "edit") && (
          <>
            <label className="font-semibold">
              Skill name
              <input
                className={field}
                value={name}
                onChange={(event) => {
                  rename(event.target.value);
                }}
              />
            </label>
            <label className="font-semibold">
              Method
              <textarea
                className={field}
                rows={6}
                value={method}
                onChange={(event) => {
                  write(event.target.value);
                }}
              />
            </label>
            <p className={muted}>
              {copying
                ? "Only you will see the copy. Files, sharing settings and future edits stay with the original."
                : "You’ll review the changes before anyone uses the new version."}
            </p>
            <div className={actions}>
              {cancel}
              <Button
                disabled={!name.trim() || !method.trim()}
                onClick={() => {
                  if (copying) {
                    copySkill();
                  } else {
                    show("review");
                  }
                }}
              >
                {copying ? "Save private copy" : "Review changes"}
              </Button>
            </div>
          </>
        )}
        {view === "review" && (
          <>
            <div className={section}>
              <h3 className="mb-2 font-semibold">Current method</h3>
              <p className="whitespace-pre-wrap leading-6 wrap-anywhere text-fg-2">
                {item.example}
              </p>
            </div>
            <div className="rounded-control bg-selected/60 p-4">
              <h3 className="mb-2 font-semibold wrap-anywhere">
                {name === item.title ? "New method" : name}
              </h3>
              <p className="whitespace-pre-wrap leading-6 wrap-anywhere">{method}</p>
            </div>
            <div>
              <h3 className="mb-1 font-semibold">{audience(item, demo)}</h3>
              <p className={muted}>
                {people.length
                  ? "Everyone with access will use this method on their next run. Private copies won’t change."
                  : "Only your version will change."}
              </p>
            </div>
            <div className={actions}>
              {cancel}
              <Button
                variant="secondary"
                onClick={() => {
                  show("edit");
                }}
              >
                Keep editing
              </Button>
              <Button
                onClick={() => {
                  save({ title: name.trim(), method: method.trim(), requested: false });
                }}
              >
                Update skill
              </Button>
            </div>
          </>
        )}
        {view === "share" && (
          <>
            <p className={muted}>
              You keep editing rights. People you select can run the latest version with their own
              data access.
            </p>
            {[
              ["Priya", "Sam"],
              ["Finance group", "Marketing group"],
            ].map((names, index) => (
              <fieldset key={names[0]}>
                <legend className="mb-2 w-full border-b border-border pb-2 font-semibold">
                  {index === 0 ? "People" : "Groups"}
                </legend>
                {names.map((person) => (
                  <label
                    key={person}
                    className="flex cursor-pointer items-center gap-3 rounded-control px-2 py-2 hover:bg-hover has-checked:bg-selected/60"
                  >
                    {index === 0 ? (
                      <Avatar email={null} name={person} size={30} />
                    ) : (
                      <Users aria-hidden className="mx-1.5 size-[18px] text-fg-2" />
                    )}
                    <span className="flex-1 font-medium">{person}</span>
                    {selected.includes(person) && (
                      <span aria-hidden className="text-xs text-fg-2">
                        Can run
                      </span>
                    )}
                    <input
                      aria-label={person}
                      type="checkbox"
                      className="size-4 accent-info"
                      checked={selected.includes(person)}
                      onChange={() => {
                        select(toggle(selected, person));
                      }}
                    />
                  </label>
                ))}
              </fieldset>
            ))}
            <p className="text-xs leading-5 text-fg-2" aria-live="polite">
              {selected.length
                ? "Removing a person won’t revoke access they have through a group."
                : "Only you will have access."}
            </p>
            <div className={actions}>
              {cancel}
              <Button
                onClick={() => {
                  save({ access: selected });
                }}
              >
                Save access
              </Button>
            </div>
          </>
        )}
        {view === "publish" && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 border-y border-border py-5 leading-6">
              <dt className="text-fg-2">Current access</dt>
              <dd>{audience(item, demo)}</dd>
              <dt className="text-fg-2">After publishing</dt>
              <dd className="font-semibold">Everyone at Acme</dd>
              <dt className="text-fg-2">Managed by</dt>
              <dd>Admins and developers</dd>
            </dl>
            <div>
              <h3 className="mb-2 font-semibold">Method</h3>
              <p className="whitespace-pre-wrap leading-6 wrap-anywhere">{item.example}</p>
            </div>
            <p className={muted}>
              This moves the skill from Mine to Acme. Personal copies won’t change. No one is
              notified in this demo.
            </p>
            <div className={actions}>
              {cancel}
              <Button
                onClick={() => {
                  save({ access: ["Acme"], requested: false });
                }}
              >
                Publish to Acme
              </Button>
            </div>
          </>
        )}
      </section>
    );
  }
  const original = catalog.find((entry) => entry.id === item.id && entry.example === item.example);
  const editButton = canManage && item.by !== "Dipper" && (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        startEdit(false);
      }}
    >
      <Pencil />
      Edit
    </Button>
  );
  return (
    <section className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DialogTitle className={titleStyle}>{item.title}</DialogTitle>
        {props.run}
      </div>
      <section>
        <div className="mb-1 flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold">What it does</h3>
          {!original && editButton}
        </div>
        <DialogDescription className="whitespace-pre-wrap text-sm leading-6 wrap-anywhere text-foreground">
          {original?.description ?? item.example}
        </DialogDescription>
      </section>
      <section>
        <div className="mb-1 flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold">How it works</h3>
          {original && editButton}
        </div>
        <p className="whitespace-pre-wrap leading-6 wrap-anywhere">
          {original
            ? item.example
            : "Dipper follows these instructions once in chat, using only data you can access."}
        </p>
        {original && result !== undefined && (
          <div className="mt-4 rounded-control bg-background p-4">
            <p className="mb-1 text-xs font-semibold text-fg-2">Example result · sample data</p>
            <p className="leading-6">{result}</p>
          </div>
        )}
      </section>
      <section>
        <h3 className="mb-3 text-base font-semibold">Who can access it</h3>
        <div className="flex items-center gap-3">
          {item.by === "Priya" ? (
            <Avatar email={null} name="Priya" size={36} />
          ) : org ? (
            <Building2 className="size-5 shrink-0 text-fg-2" />
          ) : people.length ? (
            <Users className="size-5 shrink-0 text-fg-2" />
          ) : (
            <LockKeyhole className="size-5 shrink-0 text-fg-2" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{audience(item, demo)}</p>
            <p className="mt-1 text-xs leading-5 text-fg-2">
              {org
                ? "Admins and developers manage access."
                : personal
                  ? "You control who can run this version."
                  : "You can run this skill and get Priya’s updates automatically."}
            </p>
          </div>
          {personal && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                select(people);
                show("share");
              }}
            >
              <Users />
              Share
            </Button>
          )}
        </div>
        {current?.copiedFrom !== undefined && (
          <p className="mt-3 text-xs text-fg-2 wrap-anywhere">
            Independent copy of “{current.copiedFrom}”.
          </p>
        )}
        {canManage && (
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-fg-2">
              {org ? "Enabled for Acme" : "Enabled for everyone with access"}
            </span>
            <SkillSwitch {...props} />
          </div>
        )}
        {personal && (
          <div className="mt-3">
            {requested && (
              <p className="mb-1 text-sm font-medium text-warning">Waiting for Acme approval</p>
            )}
            {canPublish ? (
              <Button
                variant="link"
                className="px-0 text-info"
                onClick={() => {
                  show("publish");
                }}
              >
                {requested ? "Review for Acme" : "Make available to Acme"}
              </Button>
            ) : (
              <Button
                variant="link"
                className="px-0 text-info"
                onClick={() => {
                  save({ requested: !requested });
                }}
              >
                {requested ? "Withdraw request" : "Request Acme approval"}
              </Button>
            )}
            {requested && canPublish && (
              <Button
                variant="ghost"
                onClick={() => {
                  save({ requested: false });
                }}
              >
                Decline
              </Button>
            )}
          </div>
        )}
      </section>
      {props.children(
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 px-2 text-xs text-fg-2"
          onClick={() => {
            startEdit(true);
          }}
        >
          <Copy />
          Make a copy
        </Button>,
      )}
    </section>
  );
}
