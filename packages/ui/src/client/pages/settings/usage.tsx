// Usage, where admins see the month's AI model spend for the in-app agent against the client's
// fair-use amount and ceiling, and each person's share (concept/models-and-usage.md#caps). It never
// shows what anyone asked.
import type { UsageStatus } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../vendor/shadcn/table.tsx";
import type { Api } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";
import { utcDateOf } from "../../data/format.ts";
import { PanelHeader, Row, Rows, Section } from "./parts.tsx";

export type UsageApi = Pick<Api, "usageStatus">;

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** A month such as 2026-11 as November 2026. */
const monthName = (month: string): string => MONTH.format(utcDateOf(`${month}-01`));

const amount = (usd: number | null): string => (usd === null ? "Not set" : USD.format(usd));

export function UsageSection({ api }: { readonly api: UsageApi }): ReactNode {
  const load = useLoad(useCallback(async () => api.usageStatus(), [api]));
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Usage"
        intro="What the agent’s AI models cost this month, at list price. Use above fair use is overage, and at the ceiling the agent stops answering until next month."
      />
      <Loaded load={load}>{(status) => <Month status={status} />}</Loaded>
    </div>
  );
}

function Month({ status }: { readonly status: UsageStatus }): ReactNode {
  return (
    <>
      <Section title={monthName(status.month)}>
        <Rows>
          <Row label="Spent so far">
            <span className="font-medium text-foreground">{USD.format(status.spentUsd)}</span>
            {status.percentOfCeiling === null ? null : (
              <span className="text-fg-3">{`${String(status.percentOfCeiling)}% of the ceiling`}</span>
            )}
          </Row>
          <Row label="Fair use" hint="Use above it is overage.">
            {amount(status.fairUseUsd)}
          </Row>
          <Row label="Ceiling" hint="New agent answers stop here.">
            {amount(status.ceilingUsd)}
          </Row>
          {status.fairUseUsd === null ? null : (
            <Row label="Overage">{USD.format(status.overageUsd)}</Row>
          )}
        </Rows>
      </Section>
      {status.people === undefined ? null : <People people={status.people} />}
    </>
  );
}

function People({ people }: { readonly people: NonNullable<UsageStatus["people"]> }): ReactNode {
  return (
    <Section title="By person">
      {people.length === 0 ? (
        <p className="px-5 py-6 text-[13.5px] text-fg-3">Nobody has asked the agent this month.</p>
      ) : (
        <div className="px-3 pb-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Answers</TableHead>
                <TableHead className="text-right">AI cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map(({ person, runs, costUsd }) => (
                <TableRow key={person}>
                  <TableCell className="font-medium">{person}</TableCell>
                  <TableCell className="text-right tabular-nums">{runs}</TableCell>
                  <TableCell className="text-right tabular-nums">{USD.format(costUsd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}
