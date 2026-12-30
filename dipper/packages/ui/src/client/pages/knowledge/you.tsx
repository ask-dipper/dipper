// About you: private preferences and the choice to get suggestions in Inbox.
import { UserRoundIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { Switch } from "../../components/switch.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import type { Memory } from "../../knowledge-api.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { NoteForm } from "./note-form.tsx";

export type YouApi = Pick<
  Api,
  "getMemory" | "editMemory" | "forgetMemory" | "allowMemory" | "getConsent" | "setConsent"
>;

interface PartProps {
  readonly title: string;
  readonly intro: string;
  readonly on: boolean;
  readonly onSwitch: (on: boolean) => Promise<unknown>;
  readonly children: ReactNode;
}

function Part({ title, intro, on, onSwitch, children }: PartProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <section aria-label={title} className={cn(CARD, "flex flex-col divide-y")}>
      <header className="flex items-start justify-between gap-6 px-5 py-4">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-body font-semibold text-foreground">{title}</h2>
          <p className="text-label text-fg-2">{intro}</p>
          <Problem text={problem} />
        </div>
        <Switch
          aria-label={title}
          checked={on}
          disabled={busy}
          onCheckedChange={(next) => {
            run(async () => onSwitch(next));
          }}
        />
      </header>
      {children}
    </section>
  );
}

const Empty = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <p className="px-5 py-4 text-label text-fg-2">{children}</p>
);

type RowProps = Pick<YouProps, "api"> & {
  readonly preference: Memory["preferences"][number];
  readonly onChanged: () => void;
};

function Preference({ api, preference, onChanged }: RowProps): ReactNode {
  const { category, value } = preference;
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="px-5 py-3">
        <NoteForm
          label="What you prefer"
          starts={{
            title: preference.title,
            text: value,
            topics: preference.topics ?? [],
            aliases: preference.aliases ?? [],
          }}
          save="Save"
          onCancel={() => {
            setEditing(false);
          }}
          onSave={async ({ text, ...labels }) => {
            await api.editMemory(category, text, labels);
            setEditing(false);
            onChanged();
          }}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3">
      <UserRoundIcon aria-hidden className="size-4 shrink-0 text-fg-3" />
      <div className="min-w-0 flex-1 text-body wrap-anywhere text-foreground">
        <p className="font-medium">{preference.title}</p>
        <p className="text-fg-2">{value}</p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setEditing(true);
        }}
      >
        Edit
      </Button>
      <Forget api={api} category={category} value={value} onChanged={onChanged} />
    </li>
  );
}

function Forget({
  api,
  category,
  value,
  onChanged,
}: Omit<RowProps, "preference"> & {
  readonly category: string;
  readonly value: string;
}): ReactNode {
  return (
    <ConfirmRemove
      action="Forget"
      variant="ghost"
      name={value}
      onConfirm={async () => {
        await api.forgetMemory(category);
        onChanged();
      }}
    />
  );
}

/** What the person had Dipper forget, which it won't learn again until they say so. */
function Blocked({
  api,
  blocked,
  onChanged,
}: Pick<YouProps, "api"> & {
  readonly blocked: Memory["blockedCategories"];
  readonly onChanged: () => void;
}): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return blocked.length === 0 ? null : (
    <div className="flex flex-col gap-2 px-5 py-3">
      <p className="text-caption text-fg-3">
        You had Dipper forget these, so it won’t pick them up again.
      </p>
      <ul className="flex flex-wrap gap-2">
        {blocked.map(({ category }) => (
          <li key={category} className="flex items-center gap-1 text-label text-fg-2">
            {category}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Allow ${category} again`}
              onClick={() => {
                run(async () => {
                  await api.allowMemory(category);
                  onChanged();
                });
              }}
            >
              Allow again
            </Button>
          </li>
        ))}
      </ul>
      <Problem text={problem} />
    </div>
  );
}

interface YouProps {
  readonly api: YouApi;
}

function Preferences({ api }: Pick<YouProps, "api">): ReactNode {
  const [changes, setChanges] = useState(0);
  const load = useLoad(api.getMemory, { again: changes });
  const changed = (): void => {
    setChanges((count) => count + 1);
  };
  return (
    <Loaded load={load}>
      {({ enabled, preferences, blockedCategories }) => (
        <Part
          title="What you prefer"
          intro="Tell Dipper how you like to work in a private chat. You can edit or undo what it saves."
          on={enabled}
          onSwitch={async (memory) => {
            await api.setConsent({ memory });
            changed();
          }}
        >
          {preferences.length === 0 ? (
            <Empty>
              {enabled
                ? "Nothing saved yet. Try “For weekly reports, always compare with last year.”"
                : "Dipper isn’t remembering anything new, and doesn’t use what it had."}
            </Empty>
          ) : (
            <ul className={cn("divide-y", !enabled && "opacity-60")}>
              {preferences.map((preference) => (
                <Preference
                  key={preference.category}
                  api={api}
                  preference={preference}
                  onChanged={changed}
                />
              ))}
            </ul>
          )}
          <Blocked api={api} blocked={blockedCategories} onChanged={changed} />
        </Part>
      )}
    </Loaded>
  );
}

function RepeatedWork({ api }: YouProps): ReactNode {
  const [changes, setChanges] = useState(0);
  const load = useLoad(api.getConsent, { again: changes });
  return (
    <Loaded load={load}>
      {({ routineSuggestionsEnabled: on }) => (
        <Part
          title="Work you repeat"
          intro="Dipper can suggest a routine or skill for work you repeat in the app or in private chats. It checks what you ran and when, without reading your messages."
          on={on}
          onSwitch={async (routineSuggestions) => {
            await api.setConsent({ routineSuggestions });
            setChanges((count) => count + 1);
          }}
        >
          {on ? (
            <p className="px-5 py-4 text-label text-fg-2">
              Only you see suggestions in your{" "}
              <Link className="text-brand-strong hover:underline" href="/inbox">
                Inbox
              </Link>
              . Nothing runs until you approve it.
            </p>
          ) : null}
        </Part>
      )}
    </Loaded>
  );
}

export function You(props: YouProps): ReactNode {
  return (
    <>
      <Preferences api={props.api} />
      <RepeatedWork {...props} />
    </>
  );
}
