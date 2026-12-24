// Each component file runs in an isolated Bun global. Register the window before importing
// Testing Library so its screen and React both see this file's document.
// Register cleanup once, explicitly, after the window exists.
import "@testing-library/react/dont-cleanup-after-each.js";
import { afterEach } from "bun:test";

if (process.argv[1]?.endsWith(".test.tsx") === true) {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  GlobalRegistrator.register({ url: "http://localhost:3000" });
  // A failed assertion inside waitFor is formatted on every retry. Printing the React
  // internals attached to a DOM node can take longer than the entire test.
  Object.defineProperty(Node.prototype, Symbol.for("nodejs.util.inspect.custom"), {
    value(this: Node) {
      return this instanceof Element ? this.outerHTML : this.nodeName;
    },
  });
  const { cleanup } = await import("@testing-library/react");
  afterEach(cleanup);
}
