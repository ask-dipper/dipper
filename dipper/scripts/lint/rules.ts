// Dipper's own lint rules, which oxlint loads as a plugin (oxlint.config.ts). Each finds one
// pattern by its AST selector, as ESLint's no-restricted-syntax would.
import { definePlugin, defineRule, type ESTree, type Rule } from "@oxlint/plugins";

/** A rule that reports every node the selector matches, with the message. */
function forbid(selector: string, message: string): Rule {
  return defineRule({
    meta: { type: "problem" },
    create(context) {
      return {
        [selector](node: ESTree.Node) {
          context.report({ node, message });
        },
      };
    },
  });
}

/** The attributes whose value is another element's id. */
const ID_REFERENCE =
  "^(htmlFor|aria-labelledby|aria-describedby|aria-controls|aria-owns|aria-activedescendant)$";

/** The product's name as a word of its own, without its capital, and not a key in printed code. */
const LOWERCASE_NAME = /(?<![\w@/.:"'`~-])dipper(?![\w/"'`-]|[.:]\w|: \{)/u;

/**
 * Whether text a person reads names the product without its capital. One word alone is a name in
 * code, such as an event's type, and a line with a `--` flag is a command, where `dipper` is the
 * program.
 */
function namesProductInLowercase(text: string, alone: boolean): boolean {
  if (!LOWERCASE_NAME.test(text) || text.includes(" --")) {
    return false;
  }
  return alone || /\s/u.test(text.trim());
}

// The product is Dipper, with a capital, wherever a person reads its name.
const capitalDipper = defineRule({
  meta: { type: "problem" },
  create(context) {
    const message = 'Write the product\'s name with a capital: "Dipper".';
    const check = (node: ESTree.Node, text: unknown, alone: boolean): void => {
      if (typeof text === "string" && namesProductInLowercase(text, alone)) {
        context.report({ node, message });
      }
    };
    return {
      // Search keywords are matched in lowercase and never shown.
      ":not(Property[key.name='keywords']) > Literal"(node: ESTree.StringLiteral) {
        check(node, node.value, false);
      },
      TemplateElement(node: ESTree.TemplateElement) {
        check(node, node.value.cooked, false);
      },
      JSXText(node: ESTree.JSXText) {
        check(node, node.value, true);
      },
    };
  },
});

export default definePlugin({
  meta: { name: "dipper" },
  rules: {
    "capital-dipper": capitalDipper,
    // Bun has no test-local expect for snapshots in concurrent tests.
    "no-concurrent-snapshots": forbid(
      "CallExpression[callee.property.name=/^concurrent(If)?$/] " +
        "CallExpression[callee.property.name=/(Inline)?Snapshot$/]",
      "Run snapshot tests serially so each snapshot belongs to the right test.",
    ),
    // An error is handled or rethrown, never swallowed. A comment is not handling.
    "no-swallowed-errors": forbid(
      "CatchClause > BlockStatement[body.length=0]",
      "Handle or rethrow the error. A comment alone swallows it.",
    ),
    // One module builds the web app's addresses (packages/core/src/web/view.ts), so a page's
    // address changes in one place.
    "no-hand-built-links": forbid(
      "TemplateLiteral > TemplateElement:first-child[value.raw=/^\\/(apps|hubs|metrics)[\\/#]/]",
      "Build the address with pathOf from @dipper/core/browser.",
    ),
    // Each place runs git through one function, which sets its options once.
    "no-git-calls": forbid(
      "CallExpression[arguments.0.value='git']",
      "Run git through git() in scripts/checks/files.ts, or git() in packages/core/src/repo/git.ts.",
    ),
    // A browser's own date and time pickers look different in each browser and ignore the app's
    // design, so the app picks days with its own calendar.
    "no-native-date-inputs": forbid(
      "JSXAttribute[name.name='type'][value.value=/^(date|datetime-local|time|month|week)$/], " +
        "JSXAttribute[name.name='type'] > JSXExpressionContainer > " +
        "Literal[value=/^(date|datetime-local|time|month|week)$/]",
      "Use DayPopover (pages/data-health/day-picker.tsx) or Calendar, not a browser date picker.",
    ),
    // A field built by hand has its own corner, padding and focus ring, and a browser's own dropdown
    // ignores the app's design, so each kind of field is one shared component.
    "no-hand-built-fields": forbid(
      "JSXOpeningElement[name.name=/^(textarea|select)$/]",
      "Use TextArea (components/text-area.tsx) for a box of text, and Choice " +
        "(inputs/fields.tsx) or a dropdown menu for a list.",
    ),
    // toLocaleDateString, toLocaleTimeString and a Date's toLocaleString use the time zone of
    // the machine that runs them, so a viewer elsewhere sees another day than the workspace
    // (packages/ui/AGENTS.md). A number's toLocaleString is fine, so only a new Date's is read.
    "no-browser-time-zone-dates": forbid(
      "CallExpression[callee.property.name=/^toLocale(Date|Time)String$/], " +
        "CallExpression[callee.property.name='toLocaleString']" +
        "[callee.object.type='NewExpression'][callee.object.callee.name='Date']",
      "Write the date in the workspace's time zone: dayOf or formatAsOf with the client's clock " +
        "in the web app, or an Intl.DateTimeFormat given a timeZone.",
    ),
    // An id written out is the same on every copy of the component, so two on one page share it,
    // and a label or an aria reference then points at the wrong one. A component's own `id` prop
    // may be anything, so only an element's id and the attributes that name one are read.
    "no-fixed-element-ids": forbid(
      `JSXAttribute[name.name=/${ID_REFERENCE}/][value.type='Literal'], ` +
        `JSXAttribute[name.name=/${ID_REFERENCE}/] > JSXExpressionContainer > Literal, ` +
        "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='id'][value.type='Literal'], " +
        "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='id'] > " +
        "JSXExpressionContainer > Literal",
      "Make the id with useId(), so each copy of the component gets its own.",
    ),
  },
});
