// Usage, where admins see the month's AI model spend for the in-app agent against the client's
// fair-use amount and limits, and each person's share, whose own limit they set in the row
// (concept/models-and-usage.md#caps). It never shows what anyone asked.
import type { UsageStatus } from "@dipper/core/browser";
import { PencilIcon } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../vendor/shadcn/table.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { SearchBox } from "../../components/search-box.tsx";
import { useToast } from "../../components/toast.tsx";
import { usd, utcDateOf } from "../../data/format.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { amountText } from "./api/amounts.ts";
import { useFresh } from "./api/fresh.ts";
import { LimitField } from "./api/limit-field.tsx";
import { HostSpend, hostWords, Meter } from "./api/limits.tsx";
import { LINK, Row, Rows, Section, SettingsPanel } from "./parts.tsx";

export type UsageApi = Pick<Api, "usageStatus" | "setUsageLimits">;

type Person = NonNullable<UsageStatus["people"]>[number];
/** Sets a person's own limit, or with null puts them back on everyone's. */
type SetLimit = (email: string, amount: number | null) => Promise<void>;

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** From this many people on, a field narrows the list. */
const MANY = 10;

/** A month such as 2026-11 as November 2026. */
const monthName = (month: string): string => MONTH.format(utcDateOf(`${month}-01`));

const amount = (dollars: number | null): string => (dollars === null ? "No limit" : usd(dollars));

/** What clearing a person's own limit leaves them with. */
const clearedText = (email: string, perPersonUsd: number | null): string =>
  perPersonUsd === null
    ? `${email} has no limit now.`
    : `${email} is back on everyone’s limit, ${usd(perPersonUsd)}.`;

export function UsageSection({ api }: { readonly api: UsageApi }): ReactNode {
  const { load, keep } = useFresh(useCallback(async () => api.usageStatus(), [api]));
  const [shown, toast] = useToast();
  const setLimit: SetLimit = async (email, dollars) => {
    const after = await api.setUsageLimits({ people: [{ email, usd: dollars }] });
    keep(after);
    toast(dollars === null ? clearedText(email, after.perPersonUsd) : `Limit for ${email} saved.`, {
      success: true,
    });
  };
  return (
    <SettingsPanel
      title="Usage"
      intro="What the agent’s AI models cost this month, at list price. At a limit the agent stops answering until next month, or until the limit is raised."
    >
      <Loaded load={load}>
        {(status) => (
          <>
            <Month status={status} />
            {status.people === undefined ? null : (
              <People
                people={status.people}
                perPersonUsd={status.perPersonUsd}
                setLimit={setLimit}
              />
            )}
          </>
        )}
      </Loaded>
      {shown}
    </SettingsPanel>
  );
}

function Month({ status }: { readonly status: UsageStatus }): ReactNode {
  return (
    <Section
      title={monthName(status.month)}
      aside={
        <Link href="/settings/api#limits" className={cn(LINK, "text-label")}>
          Change limits
        </Link>
      }
    >
      <div className="border-b px-5 py-4">
        <Meter status={status} />
      </div>
      <Rows>
        {status.host === null ? null : (
          <Row {...hostWords(status.host)}>
            <HostSpend host={status.host} />
            {status.host.used ? <span className="font-medium text-bad">Used up</span> : null}
          </Row>
        )}
        <Row label="Workspace limit" hint="The agent stops for everyone here.">
          <span className="tabular-nums">{amount(status.ceilingUsd)}</span>
        </Row>
        <Row label="Each person’s limit" hint="Unless they have one of their own.">
          <span className="tabular-nums">{amount(status.perPersonUsd)}</span>
        </Row>
        {status.fairUseUsd === null ? null : (
          <Row label="Fair use" hint="Use above it is overage.">
            <span className="tabular-nums">{usd(status.fairUseUsd)}</span>
            {status.overageUsd === 0 ? null : (
              <span className="text-fg-3 tabular-nums">{`${usd(status.overageUsd)} over`}</span>
            )}
          </Row>
        )}
      </Rows>
    </Section>
  );
}

interface LimitedProps {
  /** Everyone's limit, for a person with none of their own. */
  readonly perPersonUsd: number | null;
  readonly setLimit: SetLimit;
}

interface PeopleProps extends LimitedProps {
  readonly people: readonly Person[];
}

function People({ people, ...limited }: PeopleProps): ReactNode {
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLowerCase();
  const shown = people.filter(({ person, routine = person }) =>
    routine.toLowerCase().includes(wanted),
  );
  return (
    <Section title="By person">
      {people.length > MANY ? (
        <div className="px-5 pt-4">
          <SearchBox label="Find a person" words={typed} onWords={setTyped} className="max-w-72" />
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="px-5 py-6 text-body text-fg-3">
          {people.length === 0 ? "Nobody has asked the agent this month." : "Nobody by that name."}
        </p>
      ) : (
        <div className="@container px-3 pb-2">
          <Table className="block @xl:table">
            <TableHeader className="block @xl:table-header-group">
              <TableRow className={ROW}>
                <TableHead className={HEAD}>Person</TableHead>
                <TableHead className={cn(HEAD, "text-right")}>Answers</TableHead>
                <TableHead className={cn(HEAD, "text-right")}>AI cost</TableHead>
                <TableHead className={cn(HEAD, LIMIT, "pt-0 @xl:w-[290px] @xl:pt-2 @xl:pl-8")}>
                  Limit a month
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="block @xl:table-row-group">
              {shown.map((person) => (
                <PersonRow key={person.person} person={person} {...limited} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

/** In a narrow window a row stacks, with the limit on a line of its own. */
const ROW = "grid grid-cols-[minmax(0,1fr)_4.5rem_6rem] @xl:table-row";
const HEAD = "h-auto py-2 @xl:h-10";
const LIMIT = "col-span-full @xl:col-auto";

const reached = ({ limitUsd, costUsd }: Person): boolean =>
  limitUsd !== null && costUsd >= limitUsd;

function PersonRow({
  person: row,
  ...limited
}: LimitedProps & { readonly person: Person }): ReactNode {
  const { person, routine, runs, costUsd, listed } = row;
  return (
    <TableRow className={ROW}>
      <TableCell className="py-3 align-top font-medium wrap-anywhere whitespace-normal">
        {routine ?? person}
        {routine === undefined || !listed ? null : (
          <span className="block text-caption font-normal text-fg-3">The workspace’s routine</span>
        )}
        {listed ? null : (
          <span className="block text-caption font-normal text-fg-3">No longer here</span>
        )}
      </TableCell>
      <TableCell className="py-3 text-right align-top tabular-nums">{runs}</TableCell>
      <TableCell className="py-3 text-right align-top tabular-nums">
        {usd(costUsd)}
        {reached(row) ? (
          <span className="block text-caption font-medium text-bad">Limit reached</span>
        ) : null}
      </TableCell>
      <TableCell
        className={cn(
          LIMIT,
          "px-0 pt-0 pb-2 align-top whitespace-normal @xl:py-1.5 @xl:pr-2 @xl:pl-6",
        )}
      >
        {listed && routine === undefined ? <PersonLimit row={row} {...limited} /> : null}
      </TableCell>
    </TableRow>
  );
}

/** What an amount in someone's row does right away, or a blank one, which leaves everyone's limit. */
function personWarning(
  dollars: number | null,
  perPersonUsd: number | null,
  costUsd: number,
): string | undefined {
  const limit = dollars ?? perPersonUsd;
  if (limit === null || limit > costUsd) {
    return undefined;
  }
  return dollars === null
    ? `Everyone’s limit of ${usd(limit)} is already spent, so they stop now.`
    : "That is already spent, so they stop now.";
}

/** The person's limit, which opens as a field in its place. */
function PersonLimit({
  row: { person, limitUsd, ownLimit, costUsd },
  perPersonUsd,
  setLimit,
}: LimitedProps & { readonly row: Person }): ReactNode {
  const [editing, setEditing] = useState(false);
  const focus = useRef(false);
  if (editing) {
    return (
      <div className="px-2 @xl:px-0">
        <LimitField
          label={`Limit for ${person}, dollars a month`}
          amount={ownLimit ? limitUsd : null}
          blank={perPersonUsd === null ? "No limit" : amountText(perPersonUsd)}
          says={perPersonUsd === null ? undefined : "Leave blank to use everyone’s limit."}
          warn={(dollars) => personWarning(dollars, perPersonUsd, costUsd)}
          onSave={async (dollars) => setLimit(person, dollars)}
          onDone={() => {
            focus.current = true;
            setEditing(false);
          }}
        />
      </div>
    );
  }
  return (
    <Button
      ref={(element) => {
        // The field that closed had the focus.
        if (element !== null && focus.current) {
          focus.current = false;
          element.focus();
        }
      }}
      size="sm"
      variant="ghost"
      aria-label={`Limit for ${person}: ${amount(limitUsd)}. Change it`}
      className="group/limit -ml-px w-full justify-start gap-2 px-2 text-body font-normal tabular-nums"
      onClick={() => {
        setEditing(true);
      }}
    >
      <span className={ownLimit ? "font-medium" : "text-fg-2"}>{amount(limitUsd)}</span>
      {ownLimit ? <span className="text-caption text-fg-3">Their own</span> : null}
      <PencilIcon
        aria-hidden="true"
        className="ml-auto size-3.5 text-fg-3 opacity-50 transition-opacity group-hover/limit:opacity-100 group-focus-visible/limit:opacity-100"
      />
    </Button>
  );
}
