// A command's CSV as a surface sends it: in pieces as it is written, so a file of a million rows
// never sits in memory whole, with the command's checks before it and its audit line held open
// until it is delivered. export.dataset and warehouse.export both download this way.
import type { Static, TSchema } from "typebox";
import { checkedCall, type Checks, type Failure } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { attempt, authorize, type FinishAudit } from "../usage/audit.ts";

/** A CSV, sent in pieces as it is written. */
export interface Csv {
  readonly filename: string;
  /** Throw a CommandError for a failure after the first piece. */
  readonly pieces: AsyncIterable<string>;
  readonly asOf: string | null;
  /** Lets go of what the pieces are read from, read or not. */
  readonly close?: () => Promise<void>;
}

interface CsvDownload extends Omit<Csv, "close"> {
  /** For a surface that owns the final write, even if the stream never started. */
  readonly finish: (delivered: boolean) => Promise<void>;
}

export type OpenedDownload = { readonly ok: true; readonly download: CsvDownload } | Failure;

/** The CSV in one string, for a caller that takes a result and not a stream. */
export async function wholeCsv({ pieces, close }: Csv): Promise<string> {
  let csv = "";
  try {
    for await (const piece of pieces) {
      csv += piece;
    }
  } finally {
    await close?.();
  }
  return csv;
}

async function* finishedPieces(source: AsyncIterable<string>, finish: CsvDownload["finish"]) {
  let complete = false;
  try {
    yield* source;
    complete = true;
  } finally {
    await finish(complete);
  }
}

/** Checks and records the call, then opens its CSV. */
export async function openDownload<I extends TSchema>(
  command: Checks<I> & { readonly name: string },
  call: {
    readonly input: unknown;
    readonly context: Context;
    readonly delivery: "response" | undefined;
  },
  open: (input: Static<I>, context: Context) => Promise<Csv>,
): Promise<OpenedDownload> {
  const { input, context, delivery } = call;
  return checkedCall(command, { input, context }, async (checked) => {
    const record: FinishAudit = await authorize(command.name, context);
    const { operationId, ...child } = context;
    const csv = await attempt(record, async () => open(checked, child));
    const finish = async (delivered: boolean) => {
      try {
        await csv.close?.();
      } finally {
        await record(delivered ? "done" : "stopped");
      }
    };
    const download: CsvDownload = {
      filename: csv.filename,
      get asOf() {
        return csv.asOf;
      },
      pieces: delivery === "response" ? csv.pieces : finishedPieces(csv.pieces, finish),
      finish,
    };
    return { ok: true, download };
  });
}
