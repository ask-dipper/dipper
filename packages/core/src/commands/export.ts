import Type from "typebox";
import { openApp } from "../apps/files.ts";
import { InputValues, inputValues } from "../apps/inputs.ts";
import { ExportedFile } from "../apps/result.ts";
import { AppId, Name, type App } from "../apps/schema.ts";
import { placedComponents } from "../apps/tree.ts";
import { inputsToSearch } from "../apps/url.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { capturePage } from "../apps/render.ts";

const TYPES = { pdf: "application/pdf", png: "image/png" } as const;

export const exportApp = defineCommand({
  name: "export.app",
  description:
    "Renders an app with the person's access and input values, as a PDF of the whole app or a PNG of the app or one component. The result holds the file's name, type, and bytes in base64.",
  input: Type.Object(
    {
      app: AppId,
      inputs: Type.Optional(InputValues),
      format: Type.Enum(["pdf", "png"]),
      component: Type.Optional(Name),
    },
    { additionalProperties: false },
  ),
  output: ExportedFile,
  effects: "read",
  role: "viewer",
  mcp: false,
  // A file is for a person to download, and a chat answer has its own Download button.
  agent: false,
  run: async (input, context) => {
    const app = await openApp(context, input.app);
    const inputs = input.inputs ?? {};
    // Checked here so a bad value fails now, not as an error drawn inside the page.
    inputValues(app, inputs, context.weekStart);
    const { format, component } = input;
    checkComponent(app, format, component);
    const bytes = await capturePage({
      url: appPageUrl(app, inputs, context, NO_DOWNLOADS),
      format,
      component,
    });
    const name = component === undefined ? app.id : `${app.id}-${component}`;
    return {
      result: {
        filename: `${name}.${format}`,
        type: TYPES[format],
        base64: bytes.toString("base64"),
      },
    };
  },
});

function checkComponent(app: App, format: "pdf" | "png", component: string | undefined): void {
  if (component === undefined) {
    return;
  }
  if (format === "pdf") {
    throw new CommandError(
      "invalid_input",
      "A PDF holds the whole app. Leave out component, or ask for a PNG.",
    );
  }
  checkPlaced(app, component);
}

/** Throws not_found when the app has no component with the id. */
export function checkPlaced(app: App, component: string): void {
  if (!placedComponents(app).some((placed) => placed.component.id === component)) {
    throw new CommandError("not_found", `App ${app.id} has no component ${component}.`);
  }
}

const NO_DOWNLOADS =
  "PDF and PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

/**
 * The app's page as the caller sees it. Until render tokens arrive (concept/apps.md), the person
 * comes from `as`, which only a web server on this machine accepts. For a web server anywhere
 * else, contextFor leaves webUrl out, so every surface gets the same answer as a missing setting.
 */
export function appPageUrl(
  app: App,
  inputs: Readonly<Record<string, unknown>>,
  context: Context,
  missing: string,
): string {
  if (context.webUrl === undefined) {
    throw new CommandError("upstream", missing);
  }
  const search = inputsToSearch(app, inputs);
  search.set("as", context.person.email);
  return `${context.webUrl}/apps/${app.id}?${search.toString()}`;
}
