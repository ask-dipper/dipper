// An admin's two choices for a note: who can read it, and when Dipper reads it. Nobody else sees
// them, and a note keeps what an admin chose when its author changes the words.
import type { DocumentAudience as Audience } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import type { Api, Session } from "../../api.ts";
import { Segmented } from "../../components/segmented.tsx";
import { useLoad } from "../../data/load.ts";
import type { NoteDelivery } from "../../knowledge-api.ts";
import { Loaded } from "../../states/loaded.tsx";
import {
  deliveryChanges,
  FOR_EVERYONE,
  includes,
  isPicked,
  isComplete,
  withFlag,
  withName,
  type Delivery,
} from "./delivery.ts";

export type DeliveryApi = Pick<Api, "listAccess">;

interface Choosing {
  readonly delivery: Delivery;
  readonly onChange: (part: Partial<Delivery>) => void;
  readonly sent: NoteDelivery;
  readonly ready: boolean;
  readonly changed: boolean;
}

/** The delivery a form holds, whether it can be saved, and what saving it would send. */
export function useDelivery(session: Session, starts: Delivery = FOR_EVERYONE): Choosing {
  const [delivery, setDelivery] = useState(starts);
  const sent: NoteDelivery = deliveryChanges(starts, delivery);
  return {
    delivery,
    onChange: (part: Partial<Delivery>) => {
      setDelivery((held) => ({ ...held, ...part }));
    },
    sent,
    ready: isComplete(delivery) && includes(session, delivery.audience),
    changed: Object.keys(sent).length > 0,
  };
}

interface TickProps {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly picked: boolean;
  readonly onPick: (picked: boolean) => void;
}

const Tick = ({ label, hint, picked, onPick }: TickProps): ReactNode => (
  <label title={hint} className="flex items-center gap-2 text-label text-foreground">
    <Checkbox
      checked={picked}
      onCheckedChange={(next) => {
        onPick(next === true);
      }}
    />
    <span className="min-w-0 wrap-anywhere">{label}</span>
  </label>
);

function Ticks({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="flex flex-col gap-1.5">
      <p className="text-caption font-medium text-fg-3">{name}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">{children}</div>
    </div>
  );
}

interface PickerProps {
  readonly api: DeliveryApi;
  readonly audience: Audience;
  readonly onChange: (audience: Audience) => void;
}

interface Named {
  readonly name: string;
  readonly description?: string | undefined;
}

/** What access has, and any name the note holds that access no longer does, so it can be taken out. */
const offered = (known: readonly Named[], held: readonly string[] = []): readonly Named[] => [
  ...known,
  ...held.filter((name) => !known.some((each) => each.name === name)).map((name) => ({ name })),
];

function NamedTicks({
  list,
  options,
  audience,
  onChange,
}: Omit<PickerProps, "api"> & {
  readonly list: "groups" | "scopes";
  readonly options: readonly Named[];
}): ReactNode {
  const shown = offered(options, audience[list]);
  return shown.length === 0 ? null : (
    <Ticks name={list === "groups" ? "Groups" : "Scopes"}>
      {shown.map(({ name, description }) => (
        <Tick
          key={name}
          label={name}
          hint={description}
          picked={audience[list]?.includes(name) === true}
          onPick={(picked) => {
            onChange(withName(audience, list, name, picked));
          }}
        />
      ))}
    </Ticks>
  );
}

const ROLE_TICKS = [
  ["developer", "Developers"],
  ["editor", "Editors"],
  ["viewer", "Viewers"],
] as const;

function AudiencePicker({ api, audience, onChange }: PickerProps): ReactNode {
  const load = useLoad(useCallback(async () => api.listAccess(), [api]));
  return (
    <div className="flex flex-col gap-3 rounded-control border border-border p-3">
      <p className="text-caption text-fg-2">Anyone who matches at least one of these.</p>
      <Ticks name="Roles">
        <Tick
          label="Admins"
          picked={audience.admins === true}
          onPick={(picked) => {
            onChange(withFlag(audience, "admins", picked));
          }}
        />
        {ROLE_TICKS.map(([role, label]) => (
          <Tick
            key={role}
            label={label}
            picked={audience.roles?.includes(role) === true}
            onPick={(picked) => {
              onChange(withName(audience, "roles", role, picked));
            }}
          />
        ))}
      </Ticks>
      <Loaded load={load}>
        {({ groups, scopes }) => (
          <>
            <NamedTicks list="groups" options={groups} {...{ audience, onChange }} />
            <NamedTicks
              list="scopes"
              // Who can query the warehouse is its own choice below.
              options={scopes.filter(({ name }) => name !== "warehouse")}
              {...{ audience, onChange }}
            />
          </>
        )}
      </Loaded>
      <Ticks name="Data">
        <Tick
          label="People who can query the warehouse"
          picked={audience.warehouse === true}
          onPick={(picked) => {
            onChange(withFlag(audience, "warehouse", picked));
          }}
        />
      </Ticks>
    </div>
  );
}

function Limit({
  api,
  name,
  everyone,
  audience,
  onChange,
}: {
  readonly api: DeliveryApi;
  readonly name: string;
  readonly everyone: string;
  readonly audience: Audience | undefined;
  readonly onChange: (audience: Audience | undefined) => void;
}): ReactNode {
  return (
    <Field name={name}>
      <Segmented
        look="range"
        label={name}
        value={audience === undefined ? "everyone" : "some"}
        choices={[
          { value: "everyone", label: everyone },
          { value: "some", label: "Some people" },
        ]}
        onChange={(picked) => {
          onChange(picked === "everyone" ? undefined : (audience ?? {}));
        }}
      />
      {audience === undefined ? null : <AudiencePicker {...{ api, audience, onChange }} />}
    </Field>
  );
}

const Field = ({ name, children }: { readonly name: string; readonly children: ReactNode }) => (
  <div className="flex flex-col items-start gap-1.5">
    <p aria-hidden className="text-body font-medium text-foreground">
      {name}
    </p>
    {children}
  </div>
);

/** When Dipper reads the note, and for whom when that is every time. */
function AlwaysFields({
  api,
  activation,
  alwaysFor,
  onChange,
}: Omit<Delivery, "audience"> & {
  readonly api: DeliveryApi;
  readonly onChange: (part: Partial<Delivery>) => void;
}): ReactNode {
  return (
    <>
      <Field name="When Dipper reads it">
        <Segmented
          look="range"
          label="When Dipper reads it"
          value={activation}
          choices={[
            { value: "on_demand", label: "When a question is about it" },
            { value: "always", label: "In every answer" },
          ]}
          onChange={(next) => {
            onChange({ activation: next });
          }}
        />
        {activation === "always" ? (
          <p className="text-caption text-fg-3">
            Every answer then costs a little more, so keep it short.
          </p>
        ) : null}
      </Field>
      {activation === "always" ? (
        <Limit
          api={api}
          name="In every answer for"
          everyone="Everyone who can read it"
          audience={alwaysFor}
          onChange={(next) => {
            onChange({ alwaysFor: next });
          }}
        />
      ) : null}
    </>
  );
}

export function DeliveryFields({
  api,
  session,
  readers = true,
  delivery: { activation, audience, alwaysFor },
  onChange,
}: {
  readonly api: DeliveryApi;
  readonly session: Session;
  /** Whether they choose who can read it. A correction has the readers of the note it corrects. */
  readonly readers?: boolean;
  readonly delivery: Delivery;
  readonly onChange: (part: Partial<Delivery>) => void;
}): ReactNode {
  return (
    <>
      {readers ? (
        <Limit
          api={api}
          name="Who can read it"
          everyone="Everyone"
          audience={audience}
          onChange={(next) => {
            onChange({ audience: next });
          }}
        />
      ) : null}
      {isPicked(audience) && !includes(session, audience) ? (
        <p role="status" className="text-label text-foreground">
          Pick something that includes you too. You need to be able to read what you write.
        </p>
      ) : null}
      <AlwaysFields {...{ api, activation, alwaysFor, onChange }} />
    </>
  );
}
