// Serves sanitized, server-fetched @font-face CSS from Dipper's own origin by running the
// app.fonts command, so Slides and PDF/PNG exports render custom fonts under the page CSP.
import { CustomFont, MAX_CUSTOM_FONTS, runCommand, type Config } from "@dipper/core";
import { Router, type Request } from "express";
import { Value } from "typebox/value";
import { contextOf } from "./commands.ts";
import { refuseNobody, type RequestPerson } from "./person.ts";
import type { Services } from "./services.ts";
import type { SignIn } from "./sign-in.ts";

function requestedFamilies(query: Request["query"]): string[] {
  const raw = query["family"];
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  return [
    ...new Set(
      list.filter(
        (item): item is string => typeof item === "string" && Value.Check(CustomFont, item),
      ),
    ),
  ].slice(0, MAX_CUSTOM_FONTS);
}

interface FontKept {
  readonly signsIn: boolean;
  readonly services: Services;
  readonly sessionIdOf?: SignIn["sessionIdOf"] | undefined;
}

export function fontRoutes(
  config: Config,
  whoIs: (request: Request) => Promise<RequestPerson | undefined>,
  kept: FontKept,
): Router {
  const router = Router();
  router.get("/api/fonts.css", async (request, response) => {
    const person = await whoIs(request);
    if (person === undefined) {
      refuseNobody(response, kept.signsIn);
      return;
    }
    const families = requestedFamilies(request.query);
    if (families.length === 0) {
      response.set("content-type", "text/css; charset=utf-8").send("");
      return;
    }
    const context = await contextOf(config, person, request, kept);
    const answer = await runCommand("app.fonts", { families }, context);
    const css =
      answer.ok &&
      typeof answer.result === "object" &&
      answer.result !== null &&
      "css" in answer.result &&
      typeof answer.result.css === "string"
        ? answer.result.css
        : "";
    response
      .set({
        "cache-control": css === "" ? "no-store" : "private, max-age=3600",
        "content-type": "text/css; charset=utf-8",
        "x-content-type-options": "nosniff",
      })
      .send(css);
  });
  return router;
}
