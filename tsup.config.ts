import { defineConfig } from "tsup";

/**
 * Three things here are load-bearing rather than preference.
 *
 * The child-process entry points are their own bundles. A measurement runs in a
 * forked process that is handed a path, so `panel-entry`, `isolate-worker` and
 * `timing-entry` have to exist as real files in `dist`. Folded into `index.js`
 * they are unreachable, and the failure is quiet: every cell of the panel comes
 * back as a dead child. `timing-entry` was missing from this list once and the
 * built binary printed a report with no throughput section at all and no reason
 * given, which is why the report now names a lost replicate out loud.
 *
 * The subject libraries stay external. `roaring` is a native addon and asking
 * esbuild to bundle it fails outright on `build/Release/roaring.node`, which is
 * how the runtime output came to be missing entirely while the type declarations
 * built fine and the log still ended in a success line. They are optional by
 * design anyway: an adapter reports itself absent rather than throwing, so the
 * arena runs with whatever the caller installed.
 *
 * ESM only. The isolation layer resolves its sibling worker through
 * `import.meta.url`, which CJS does not have, so a dual build would ship a
 * `require` path that breaks the moment anyone measured anything.
 */
export default defineConfig({
  entry: [
    "src/index.ts",
    "src/cli.ts",
    "src/panel-entry.ts",
    "src/isolate-worker.ts",
    "src/timing-entry.ts",
  ],
  format: ["esm"],
  dts: { entry: "src/index.ts" },
  clean: true,
  sourcemap: false,
  target: "es2022",
  splitting: false,
  shims: false,
  external: ["roaring", "roaring-wasm", "typedfastbitset", "bitset"],
});
