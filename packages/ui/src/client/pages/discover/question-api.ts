import {
  CatalogueFields,
  ItemKey as DiscoverKey,
  Launch,
  QuestionView,
  type CatalogueField,
  type ShareItem,
  type Versioned,
  type DraftQuestion,
  type UpdateQuestion,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const catalogueFields = async (signal: AbortSignal): Promise<CatalogueField[]> =>
  run("catalogue.fields", {}, CatalogueFields, signal);
export const questionApi = {
  get: async (id: string, signal: AbortSignal): Promise<QuestionView> =>
    run("question.get", { id }, QuestionView, signal),
  create: async (input: DraftQuestion): Promise<QuestionView> =>
    run("question.create", input, QuestionView),
  update: async (input: UpdateQuestion): Promise<QuestionView> =>
    run("question.update", input, QuestionView),
  share: async (input: ShareItem): Promise<QuestionView> =>
    run("question.share", input, QuestionView),
  remove: async (input: Versioned): Promise<void> => {
    await run("question.remove", input, DiscoverKey);
  },
  ask: async (input: Versioned): Promise<Launch> => run("question.ask", input, Launch),
};
