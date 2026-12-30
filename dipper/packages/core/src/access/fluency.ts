// How technical Dipper's words are with a person, in chat and on its pages (concept/chat.md#how-technical-it-talks).
// Each person sets their own, kept in the stack's Postgres. It changes words only, never what
// they may do or see.
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { builds, type Person } from "./access.ts";
import { personOf } from "./person.ts";
import { Fluency } from "./result.ts";

/** Where people's choices live. People are emails in lowercase. */
export interface FluencyStore {
  /** The person's choice, or undefined until they make one. */
  readonly get: (person: string) => Promise<Fluency | undefined>;
  readonly set: (person: string, fluency: Fluency) => Promise<void>;
  /** Drops the person's choice, so whoever has their address next starts without one. */
  readonly forgetPerson: (person: string) => Promise<void>;
}

/** The level a person has: their choice, or until they make one, what fits the work their role does. */
export async function fluencyOf(context: {
  readonly person: Person;
  readonly fluency?: FluencyStore | undefined;
}): Promise<Fluency> {
  const chosen = await context.fluency?.get(personOf(context));
  return chosen ?? (builds(context.person) ? "engineer" : "plain");
}

const Row = Type.Object({ fluency: Fluency });
const GET = "SELECT fluency FROM person_fluency WHERE person = $1";
const SET = `INSERT INTO person_fluency (person, fluency) VALUES ($1, $2)
  ON CONFLICT (person) DO UPDATE SET fluency = EXCLUDED.fluency`;

/** The choices in Postgres: one row for each person who made one. */
export function sqlFluency(sql: Sql): FluencyStore {
  return {
    get: async (person) => rowsOf(Row, (await sql.query(GET, [person])).rows)[0]?.fluency,
    set: async (person, fluency) => {
      await sql.query(SET, [person, fluency]);
    },
    forgetPerson: async (person) => {
      await sql.query("DELETE FROM person_fluency WHERE person = $1", [person]);
    },
  };
}

/** The choices in memory. */
export function memoryFluency(): FluencyStore {
  const choices = new Map<string, Fluency>();
  return {
    get: async (person) => Promise.resolve(choices.get(person)),
    set: async (person, fluency) => {
      choices.set(person, fluency);
      return Promise.resolve();
    },
    forgetPerson: async (person) => {
      choices.delete(person);
      return Promise.resolve();
    },
  };
}
