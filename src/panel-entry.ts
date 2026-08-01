import {
  bitsetPackage,
  nativeSet,
  roaringNative,
  roaringWasm,
  sortedArray,
  sparseTypedFastBitSet,
  typedFastBitSet,
  type AdapterOptions,
  type AdapterResult,
} from "./adapters.js";
import { type Subject } from "./types.js";

/**
 * The child's entry point into the panel.
 *
 * A measurement runs in its own process, so the parent cannot hand a live
 * subject across: it sends a spec and the child builds it here. Loading happens
 * inside the child on purpose, because a subject's module allocates when it is
 * imported and any of that landing in the parent would show up in someone
 * else's reading.
 */

export interface PanelSpec extends AdapterOptions {
  id: string;
  /**
   * Where to load a subject this package does not know about.
   *
   * The panel below is the field as it stood when this was written, not a claim
   * that the field is closed, and a benchmark whose subject list only its author
   * can extend is a leaderboard rather than an instrument. Point `module` at any
   * specifier Node can import and the arena measures it under the same
   * protocol: its own process, the counter matched to where its bytes live, the
   * insertion path declared rather than chosen.
   *
   * It is also the honest way for me to measure my own libraries in here. A
   * harness that ships its author's package in the default panel has quietly
   * become an advertisement, and the fix is not to refuse the measurement, it is
   * to make the door the same width for everyone.
   */
  module?: string;
  /**
   * Named export to read from `module`: either a `Subject` or a factory that
   * takes this spec and returns one. Defaults to `createSubject`.
   */
  exportName?: string;
}

const BUILDERS: Record<string, (options: AdapterOptions) => AdapterResult | Promise<AdapterResult>> = {
  "sorted-array": () => sortedArray(),
  set: () => nativeSet(),
  typedfastbitset: () => typedFastBitSet(),
  "sparse-typedfastbitset": () => sparseTypedFastBitSet(),
  bitset: () => bitsetPackage(),
  roaring: (options) => roaringNative(options),
  "roaring-wasm": (options) => roaringWasm(options),
};

export const PANEL_IDS = Object.keys(BUILDERS);

export async function createSubject(spec: PanelSpec): Promise<Subject> {
  if (spec.module !== undefined) return loadExternal(spec);
  const builder = BUILDERS[spec.id];
  if (builder === undefined) throw new Error(`unknown panel id "${spec.id}"`);
  const result = await builder(spec);
  if (!result.available) throw new Error(`${result.name} is not available: ${result.reason}`);
  return result.subject as Subject;
}

/**
 * Load a subject from outside this package.
 *
 * The resolution rule is the same one the measurement child already uses, so an
 * external subject behaves identically whether it is being weighed in isolation
 * or timed in the shared process, and a module that works in one axis cannot
 * silently fail in the other.
 */
async function loadExternal(spec: PanelSpec): Promise<Subject> {
  const name = spec.exportName ?? "createSubject";
  const module = (await import(spec.module!)) as Record<string, unknown>;
  const picked = module[name];
  if (picked === undefined) {
    throw new Error(`${spec.module} has no export "${name}"`);
  }
  const resolved = typeof picked === "function" ? await (picked as (s: PanelSpec) => unknown)(spec) : picked;
  if (typeof resolved !== "object" || resolved === null) {
    throw new Error(`"${name}" in ${spec.module} is neither a subject nor a factory returning one`);
  }
  return resolved as Subject;
}
