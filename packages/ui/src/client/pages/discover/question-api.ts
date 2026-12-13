import { itemApi } from "./item-api.ts";
import {
  CatalogueFields,
  Launch,
  QuestionView,
  type CatalogueField,
  type Versioned,
  type DraftQuestion,
  type UpdateQuestion,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const catalogueFields = async (signal: AbortSignal): Promise<CatalogueField[]> =>
  run("catalogue.fields", {}, CatalogueFields, signal);
export const questionApi = {
  ...itemApi<DraftQuestion, typeof QuestionView>("question", QuestionView),
  update: async (input: UpdateQuestion): Promise<QuestionView> =>
    run("question.update", input, QuestionView),
  ask: async (input: Versioned): Promise<Launch> => run("question.ask", input, Launch),
};
