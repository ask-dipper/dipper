import Type from "typebox";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";
import { changeLibrary } from "../library/db.ts";
import { dataHome } from "../notes/model.ts";
import { noteContext } from "../notes/objects.ts";
import { writeContext } from "../notes/operation.ts";
import { NoteDetail } from "../notes/schema.ts";
import {
  Approval,
  Proposal,
  Suggestion,
  Suggestions,
  SuggestionKey,
} from "../notes/suggestion-schema.ts";
import { approve, dismiss, propose, suggestionFor, suggestionsFor } from "../notes/suggestions.ts";

export const suggestionsCommands = [
  defineCommand({
    name: "suggestion.propose",
    description:
      "Drafts a private suggestion to remember wording or revise one note. Include why, the source and, for revisions, the ID and version. Never move a note or change a governed definition. Review inline or later. Even an explicit preference requires a person’s approval.",
    input: Proposal,
    output: Suggestion,
    role: "viewer",
    effects: "write",
    draft: true,
    mcp: false,
    run: async (input, ctx) => ({
      result: await writeContext(
        ctx,
        (scope) => changeLibrary(scope, (db) => propose(scope, db, input)),
        dataHome(input.proposed.home),
      ),
    }),
  }),
  defineCommand({
    name: "suggestion.list",
    description: "Lists your pending Context suggestions for review. These are never evidence.",
    input: Type.Object({}, strict),
    output: Suggestions,
    role: "viewer",
    effects: "read",
    mcp: false,
    run: async (_, ctx) => ({ result: suggestionsFor(await noteContext(ctx)) }),
  }),
  defineCommand({
    name: "suggestion.get",
    description:
      "Shows a pending Context suggestion beside the current wording. Review the audience, source and verification schedule before deciding.",
    input: SuggestionKey,
    output: Suggestion,
    role: "viewer",
    effects: "read",
    mcp: false,
    run: async ({ id }, ctx) => ({ result: suggestionFor(await noteContext(ctx), id) }),
  }),
  defineCommand({
    name: "suggestion.approve",
    description:
      "Approves the exact wording and current audience of a pending note after a person reviews it. It stays unverified. A routine cannot approve it.",
    input: Approval,
    output: NoteDetail,
    role: "viewer",
    effects: "write",
    mcp: false,
    run: async (input, ctx) => ({
      result: await writeContext(ctx, (scope) =>
        changeLibrary(scope, (db) => approve(scope, db, input)),
      ),
    }),
  }),
  defineCommand({
    name: "suggestion.dismiss",
    description:
      "Dismisses one pending suggestion without remembering it or changing an existing note.",
    input: SuggestionKey,
    output: SuggestionKey,
    role: "viewer",
    effects: "write",
    mcp: false,
    run: async ({ id }, ctx) => {
      await writeContext(ctx, (scope) => {
        changeLibrary(scope, (db) => {
          dismiss(scope, db, id);
        });
      });
      return { result: { id } };
    },
  }),
];
