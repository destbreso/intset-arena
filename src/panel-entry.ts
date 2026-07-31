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
  const builder = BUILDERS[spec.id];
  if (builder === undefined) throw new Error(`unknown panel id "${spec.id}"`);
  const result = await builder(spec);
  if (!result.available) throw new Error(`${result.name} is not available: ${result.reason}`);
  return result.subject as Subject;
}
