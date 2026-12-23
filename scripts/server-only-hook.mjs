// Next.js resolves `import "server-only"` itself at build time; plain Node cannot. Load this first (node --import) so tests and
// scripts can import server modules.
import { registerHooks } from "node:module";

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "server-only" ? { url: "data:text/javascript,", shortCircuit: true } : next(specifier, context),
});
