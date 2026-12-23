// Each provider's models, asked for when a picker opens and kept while the page shows. A new key or
// address asks again, and so does opening a picker after a provider gave no list or a model's
// details were saved.
import type { AiModelList, AiProvider } from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { LOADING, settle, type Load } from "../../../data/load.ts";
import type { ModelLists } from "./model-rows.ts";
import { isReady } from "./names.ts";
import type { ApiSettingsApi } from "./page-state.ts";

/** What a provider's list depends on. */
const askedWith = ({ id, baseUrl, key }: AiProvider): string =>
  [id, baseUrl, key.source, key.setAt].join(" ");

export interface KeptModelLists {
  readonly lists: ModelLists;
  /** Drops a provider's list, so the next picker to open asks for it again. */
  readonly forget: (provider: string) => void;
}

const gaveNoList = (answer: Load<AiModelList>): boolean =>
  answer.state === "failed" || (answer.state === "loaded" && answer.value.problem !== undefined);

export function useModelLists(
  api: Pick<ApiSettingsApi, "listAiModels">,
  providers: readonly AiProvider[],
  wanted: boolean,
): KeptModelLists {
  const asked = useRef(new Set<string>());
  const [answers, setAnswers] = useState<ReadonlyMap<string, Load<AiModelList>>>(new Map());
  useEffect(() => {
    if (!wanted) {
      return;
    }
    for (const provider of providers.filter(isReady)) {
      const key = askedWith(provider);
      if (!asked.current.has(key)) {
        asked.current.add(key);
        void settle(api.listAiModels(provider.id)).then((answer) => {
          if (gaveNoList(answer)) {
            asked.current.delete(key);
          }
          setAnswers((before) => new Map([...before, [key, answer]]));
        });
      }
    }
  }, [api, providers, wanted]);
  const forget = useCallback((provider: string): void => {
    const others = (key: string): boolean => !key.startsWith(`${provider} `);
    asked.current = new Set([...asked.current].filter(others));
    setAnswers((before) => new Map([...before].filter(([key]) => others(key))));
  }, []);
  const lists = new Map(
    providers.map((provider) => [provider.id, answers.get(askedWith(provider)) ?? LOADING]),
  );
  return { lists, forget };
}
