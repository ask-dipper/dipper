// PROTOTYPE. The pieces each layout arranges: the data choices, Shopify's instructions, the
// credentials, and what the connection test found.
import { listed } from "@dipper/core/browser";
import {
  CheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  CopyIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useId, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { useCopy } from "../../components/copy.ts";
import { FieldInput } from "../../components/key-entry.tsx";
import { DASHBOARD, KINDS, STORE_FIELD, type Setup, type StepId } from "./setup.ts";

export const TITLES: Readonly<Record<StepId, string>> = {
  data: "Choose your data",
  app: "Create the app",
  customer: "Allow customer data",
  install: "Install it on your store",
  connect: "Connect and test",
};

export function DataChoices({
  setup,
  columns = false,
}: {
  readonly setup: Setup;
  readonly columns?: boolean;
}): ReactNode {
  const id = useId();
  return (
    <div className={cn("grid gap-x-6 gap-y-3", columns && "sm:grid-cols-2")}>
      {KINDS.map((kind) => (
        <div key={kind.id} className="flex items-start gap-2.5">
          <Checkbox
            id={`${id}-${kind.id}`}
            className="mt-0.5"
            checked={setup.picked.has(kind.id)}
            onCheckedChange={() => {
              setup.pick(kind.id);
            }}
          />
          <label htmlFor={`${id}-${kind.id}`} className="min-w-0 cursor-pointer">
            <span className="block text-body font-medium">{kind.label}</span>
            <span className="block text-caption text-fg-2">{kind.about}</span>
          </label>
        </div>
      ))}
    </div>
  );
}

function CopyButton({ text, label }: { readonly text: string; readonly label: string }): ReactNode {
  const { state, run } = useCopy();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={label}
      onClick={() => {
        run(text);
      }}
    >
      {state === "copied" ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      <span aria-live="polite">
        {state === "idle" ? "Copy" : state === "copied" ? "Copied" : "Couldn’t copy"}
      </span>
    </Button>
  );
}

/** The permissions as one line to paste into the app's version. */
export function Permissions({ setup }: { readonly setup: Setup }): ReactNode {
  const text = setup.scopes.join(",");
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-chip bg-sunken p-3">
      <code className="min-w-0 flex-1 font-mono text-caption wrap-anywhere">
        {text === "" ? "Choose some data first" : setup.scopes.join(", ")}
      </code>
      {text === "" ? null : <CopyButton text={text} label="Copy permissions" />}
    </div>
  );
}

export function OpenShopify({ children }: { readonly children: string }): ReactNode {
  return (
    <Button asChild size="sm" variant="outline">
      <a href={DASHBOARD} target="_blank" rel="noreferrer">
        {children}
        <ExternalLinkIcon aria-hidden />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    </Button>
  );
}

/** Something to choose in Shopify, written as Shopify writes it. */
function Ui({ children }: { readonly children: string }): ReactNode {
  return <strong className="font-semibold text-foreground">{children}</strong>;
}

function Lines({ children }: { readonly children: readonly ReactNode[] }): ReactNode {
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-pretty text-fg-2 marker:text-fg-3 marker:tabular-nums">
      {children.map((line, index) => (
        <li key={index} className="pl-1">
          {line}
        </li>
      ))}
    </ol>
  );
}

export function AppSteps({ setup }: { readonly setup: Setup }): ReactNode {
  return (
    <div className="flex min-w-0 flex-col items-start gap-4">
      <OpenShopify>Open Shopify’s Dev Dashboard</OpenShopify>
      <Lines>
        {[
          <>Check that the organization shown is the one that owns your store.</>,
          <>
            Choose <Ui>Create app</Ui>, then <Ui>Start from Dev Dashboard</Ui>. Name it Dipper.
          </>,
          <>
            Under <Ui>Scopes</Ui>, paste these permissions. They only let Dipper read.
          </>,
        ]}
      </Lines>
      <div className="w-full">
        <Permissions setup={setup} />
      </div>
      <p className="text-body text-pretty text-fg-2">
        Leave everything else as it is and choose <Ui>Release</Ui>.
      </p>
    </div>
  );
}

export function CustomerSteps({ setup }: { readonly setup: Setup }): ReactNode {
  const names = setup.kinds.filter((kind) => kind.personal).map((kind) => kind.label.toLowerCase());
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-body text-pretty text-fg-2">
        Shopify asks for this because {listed(names)} can include people’s names and contact
        details. It’s approved right away.
      </p>
      <Lines>
        {[
          <>
            In your app, open <Ui>Settings</Ui>, then <Ui>Access requests</Ui>.
          </>,
          <>
            Next to <Ui>Protected customer data access</Ui>, choose <Ui>Manage</Ui>.
          </>,
          <>Select customer data, and the name, email, phone and address fields.</>,
          <>
            Choose <Ui>Request access</Ui>. If it says <Ui>Included by default</Ui>, you’re already
            set.
          </>,
        ]}
      </Lines>
    </div>
  );
}

export function InstallSteps(): ReactNode {
  return (
    <Lines>
      {[
        <>
          On your app’s page, choose <Ui>Install app</Ui>.
        </>,
        <>Pick your store, check the permissions and approve.</>,
      ]}
    </Lines>
  );
}

export function Credentials({ setup }: { readonly setup: Setup }): ReactNode {
  const typed = setup.entries["shop_domain"]?.text ?? "";
  return (
    <fieldset disabled={setup.test === "testing"} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <FieldInput
          field={STORE_FIELD}
          entry={setup.entries["shop_domain"]}
          onChange={(value) => {
            setup.change("shop_domain", value);
          }}
        />
        {typed === "" ? null : (
          <p
            role="status"
            className={cn(
              "text-caption wrap-anywhere",
              setup.store === undefined ? "text-destructive" : "text-good",
            )}
          >
            {setup.store === undefined
              ? "That isn’t a myshopify.com address. Find yours in Shopify under Settings, then Domains."
              : `Your store is ${setup.store}`}
          </p>
        )}
      </div>
      {setup.fields.map((field) => (
        <FieldInput
          key={field.name}
          field={field}
          entry={setup.entries[field.name]}
          onChange={(value) => {
            setup.change(field.name, value);
          }}
        />
      ))}
      <button
        type="button"
        className="self-start text-caption text-fg-2 underline underline-offset-4 hover:text-foreground"
        onClick={() => {
          setup.useOldApp(!setup.oldApp);
        }}
      >
        {setup.oldApp
          ? "Use a client ID and secret instead"
          : "I have an access token from an older app"}
      </button>
      <p className="text-caption text-pretty wrap-anywhere text-fg-2">
        Dipper encrypts these and sends them only to {setup.store ?? "your store"}.
      </p>
    </fieldset>
  );
}

const CHECK_ICONS = {
  passed: <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-good" />,
  failed: <CircleXIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />,
  waiting: <CircleDashedIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3" />,
};
const CHECK_WORDS = { passed: "Passed", failed: "Failed", waiting: "Not checked yet" };

/** What the test found, with the way to the step that fixes it. */
export function TestResult({
  setup,
  goTo,
}: {
  readonly setup: Setup;
  readonly goTo: (step: StepId) => void;
}): ReactNode {
  return (
    <div role="status" className="empty:hidden">
      {setup.test === "done" ? (
        <ul className="flex flex-col gap-2.5">
          {setup.checks.map((check) => (
            <li key={check.label} className="flex items-start gap-2.5 text-body">
              {CHECK_ICONS[check.state]}
              <div className="flex min-w-0 flex-col items-start gap-1">
                <span className={cn(check.state === "waiting" && "text-fg-3")}>
                  <span className="sr-only">{CHECK_WORDS[check.state]}: </span>
                  {check.label}
                </span>
                {check.fix === undefined ? null : (
                  <>
                    <span className="text-label text-pretty text-fg-2">{check.fix.text}</span>
                    {check.fix.step === "connect" ? null : (
                      <FixLink step={check.fix.step} goTo={goTo} />
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FixLink({
  step,
  goTo,
}: {
  readonly step: StepId;
  readonly goTo: (step: StepId) => void;
}): ReactNode {
  return (
    <button
      type="button"
      className="text-label font-medium underline underline-offset-4"
      onClick={() => {
        goTo(step);
      }}
    >
      Go to “{TITLES[step]}”
    </button>
  );
}

export function TestButton({ setup }: { readonly setup: Setup }): ReactNode {
  const testing = setup.test === "testing";
  return (
    <Button type="button" size="sm" disabled={!setup.ready || testing} onClick={setup.runTest}>
      {testing ? (
        <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : null}
      {testing ? "Testing…" : setup.test === "done" ? "Test again" : "Test connection"}
    </Button>
  );
}

/** What happens after a test that passed. */
export function Connected({ setup }: { readonly setup: Setup }): ReactNode {
  const names = setup.kinds.map((kind) => kind.label.toLowerCase());
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-body text-pretty text-fg-2">
        Nothing has loaded yet. Next, Dipper can bring in your {listed(names)} and keep them up
        to date.
      </p>
      <Button type="button" size="sm">
        Load my data
      </Button>
    </div>
  );
}

export function StepBody({
  step,
  setup,
  columns = false,
}: {
  readonly step: StepId;
  readonly setup: Setup;
  readonly columns?: boolean;
}): ReactNode {
  switch (step) {
    case "data":
      return <DataChoices setup={setup} columns={columns} />;
    case "app":
      return <AppSteps setup={setup} />;
    case "customer":
      return <CustomerSteps setup={setup} />;
    case "install":
      return <InstallSteps />;
    case "connect":
      return <Credentials setup={setup} />;
  }
}
