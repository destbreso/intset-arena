import { type Subject } from "./types.js";

/**
 * The panel.
 *
 * Adapters load dynamically and report themselves absent rather than throwing,
 * so the arena runs with whatever the caller installed and a missing subject is
 * a labeled gap instead of a crashed suite.
 *
 * Two rules the adapters exist to enforce, both of which a subject would
 * otherwise get to bend in its own favor:
 *
 * 1. The insertion path is declared, not chosen. In roaring@2.7.0 the same set
 *    built through `addRange` instead of `addMany` costs 1,024 bytes instead of
 *    131,824, and no benchmark that lets each subject pick is comparing sets.
 * 2. `runOptimize` is a named stage. Free to run it, but it shows in the row.
 */

export type Insertion = "bulk" | "range-aware";

export interface AdapterOptions {
  /**
   * `bulk` hands the whole array over at once, which is what application code
   * usually does. `range-aware` detects contiguous stretches and inserts them
   * as ranges, which is what unlocks run containers.
   */
  insertion?: Insertion;
  /** Run the subject's own compaction pass after building. */
  runOptimize?: boolean;
}

export type AdapterResult<T = unknown> =
  | { available: true; subject: Subject<T> }
  | { available: false; name: string; reason: string };

const missing = (name: string, error: unknown): AdapterResult => ({
  available: false,
  name,
  reason: error instanceof Error ? error.message : String(error),
});

/** Split a sorted member list into [start, endExclusive) runs. */
export function toRanges(values: Uint32Array): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (values.length === 0) return ranges;
  let start = values[0]!;
  let previous = start;
  for (let i = 1; i < values.length; i++) {
    const value = values[i]!;
    if (value !== previous + 1) {
      ranges.push([start, previous + 1]);
      start = value;
    }
    previous = value;
  }
  ranges.push([start, previous + 1]);
  return ranges;
}

/** CRoaring through a native addon. Its bytes are invisible to every V8 counter. */
export async function roaringNative(options: AdapterOptions = {}): Promise<AdapterResult> {
  try {
    const module = await import("roaring");
    const { RoaringBitmap32, getRoaringUsedMemory } = module as unknown as {
      RoaringBitmap32: new () => RoaringLike;
      getRoaringUsedMemory: () => number;
    };
    const insertion = options.insertion ?? "bulk";
    return {
      available: true,
      subject: {
        name: `roaring (${insertion}${options.runOptimize === true ? ", runOptimize" : ""})`,
        storage: "native",
        build: (values) => {
          const bitmap = new RoaringBitmap32();
          if (insertion === "range-aware") {
            for (const [start, end] of toRanges(values)) bitmap.addRange(start, end);
          } else {
            bitmap.addMany(Array.from(values));
          }
          return bitmap;
        },
        has: (set, value) => (set as RoaringLike).has(value),
        size: (set) => (set as RoaringLike).size,
        ownBytesTotal: getRoaringUsedMemory,
        ownBytes: (set) => {
          const stats = (set as RoaringLike).statistics();
          return stats.bytesInArrayContainers + stats.bytesInRunContainers + stats.bytesInBitsetContainers;
        },
        serializedBytes: (set) => (set as RoaringLike).getSerializationSizeInBytes(true),
        optimize: options.runOptimize === true ? (set) => void (set as RoaringLike).runOptimize() : undefined,
      } as Subject,
    };
  } catch (error) {
    return missing("roaring", error);
  }
}

interface RoaringLike {
  addMany: (values: number[]) => void;
  addRange: (start: number, end: number) => void;
  has: (value: number) => boolean;
  runOptimize: () => boolean;
  statistics: () => {
    bytesInArrayContainers: number;
    bytesInRunContainers: number;
    bytesInBitsetContainers: number;
  };
  getSerializationSizeInBytes: (portable: boolean) => number;
  size: number;
}

/**
 * The same library compiled to wasm. Its bytes live in linear memory, where
 * there is no live-bytes instrument at all, only reserved pages.
 */
export async function roaringWasm(options: AdapterOptions = {}): Promise<AdapterResult> {
  try {
    const module = await import("roaring-wasm");
    const { RoaringBitmap32, roaringLibraryInitialize } = module as unknown as {
      RoaringBitmap32: new () => RoaringLike;
      roaringLibraryInitialize: () => Promise<unknown>;
    };
    await roaringLibraryInitialize();
    const insertion = options.insertion ?? "bulk";
    return {
      available: true,
      subject: {
        name: `roaring-wasm (${insertion}${options.runOptimize === true ? ", runOptimize" : ""})`,
        storage: "wasm",
        build: (values) => {
          const bitmap = new RoaringBitmap32();
          if (insertion === "range-aware") {
            for (const [start, end] of toRanges(values)) bitmap.addRange(start, end);
          } else {
            bitmap.addMany(Array.from(values));
          }
          return bitmap;
        },
        has: (set, value) => (set as RoaringLike).has(value),
        size: (set) => (set as RoaringLike).size,
        serializedBytes: (set) => (set as RoaringLike).getSerializationSizeInBytes(true),
        optimize: options.runOptimize === true ? (set) => void (set as RoaringLike).runOptimize() : undefined,
      } as Subject,
    };
  } catch (error) {
    return missing("roaring-wasm", error);
  }
}

interface WordsLike {
  add: (value: number) => unknown;
  has: (value: number) => boolean;
  size: () => number;
  words: Uint32Array;
}

/** A dense bitset over a `Uint32Array`. Exact under the arrayBuffers counter. */
export async function typedFastBitSet(): Promise<AdapterResult> {
  try {
    const module = await import("typedfastbitset");
    const { TypedFastBitSet } = module as unknown as { TypedFastBitSet: new () => WordsLike };
    return {
      available: true,
      subject: {
        name: "typedfastbitset",
        storage: "typed-array",
        build: (values) => {
          const set = new TypedFastBitSet();
          for (const value of values) set.add(value);
          return set;
        },
        has: (set, value) => (set as WordsLike).has(value),
        size: (set) => (set as WordsLike).size(),
      } as Subject,
    };
  } catch (error) {
    return missing("typedfastbitset", error);
  }
}

/**
 * The adaptive sibling from the same package, which the backlog missed: it is
 * an array-to-bitset container rather than a dense array, so calling that
 * package "dense" describes only half of what it ships.
 */
export async function sparseTypedFastBitSet(): Promise<AdapterResult> {
  try {
    const module = await import("typedfastbitset");
    const { SparseTypedFastBitSet } = module as unknown as { SparseTypedFastBitSet: new () => WordsLike };
    return {
      available: true,
      subject: {
        name: "SparseTypedFastBitSet",
        storage: "typed-array",
        build: (values) => {
          const set = new SparseTypedFastBitSet();
          for (const value of values) set.add(value);
          return set;
        },
        has: (set, value) => (set as WordsLike).has(value),
        size: (set) => (set as WordsLike).size(),
      } as Subject,
    };
  } catch (error) {
    return missing("SparseTypedFastBitSet", error);
  }
}

/**
 * A bitset backed by a plain `Array`, which puts it on the JS heap rather than
 * in an ArrayBuffer. Holding one member at a billion allocates 31,250,001
 * array slots, so it is in the panel precisely to be seen failing on the
 * universes where a compressed representation is the point.
 */
export async function bitsetPackage(): Promise<AdapterResult> {
  try {
    const module = (await import("bitset")) as Record<string, unknown>;
    const Ctor = (module.BitSet ?? module.default) as new () => {
      set: (index: number, value: number) => unknown;
      get: (index: number) => number;
      cardinality: () => number;
    };
    return {
      available: true,
      subject: {
        name: "bitset",
        storage: "js-heap",
        build: (values) => {
          const set = new Ctor();
          for (const value of values) set.set(value, 1);
          return set;
        },
        has: (set, value) => (set as { get: (i: number) => number }).get(value) === 1,
        size: (set) => (set as { cardinality: () => number }).cardinality(),
      } as Subject,
    };
  } catch (error) {
    return missing("bitset", error);
  }
}

/**
 * A sorted `Uint32Array`. Not a library, and that is the point: below roughly
 * twenty five members per container it beats every compressed representation
 * here on bytes and on set operations, so a panel without it flatters the whole
 * field. Four bytes per member, no bookkeeping, exact under arrayBuffers.
 */
export function sortedArray(): AdapterResult {
  return {
    available: true,
    subject: {
      name: "sorted Uint32Array",
      storage: "typed-array",
      build: (values) => Uint32Array.from(values),
      has: (set, value) => {
        const array = set as Uint32Array;
        let low = 0;
        let high = array.length - 1;
        while (low <= high) {
          const mid = (low + high) >>> 1;
          const at = array[mid]!;
          if (at === value) return true;
          if (at < value) low = mid + 1;
          else high = mid - 1;
        }
        return false;
      },
      size: (set) => (set as Uint32Array).length,
    } as Subject,
  };
}

/** A plain `Set`, the thing everyone reaches for first. On the JS heap. */
export function nativeSet(): AdapterResult {
  return {
    available: true,
    subject: {
      name: "Set",
      storage: "js-heap",
      build: (values) => new Set(values),
      has: (set, value) => (set as Set<number>).has(value),
      size: (set) => (set as Set<number>).size,
    } as Subject,
  };
}

/**
 * `bitfield-db` is deliberately NOT in the panel, and the reason is worth
 * recording because its first line is `var ARRAY = 0, BITFIELD = 1, RUN = 2`
 * and it is the only pure-JavaScript implementation of the three-container
 * model on npm.
 *
 * It cannot be a subject here: it is a callback-based index over random-access
 * persistent storage, so constructing one without a backing store throws on
 * `read`, and it implements no set algebra at all. Measuring it against
 * in-memory sets would be comparing two different things and calling the
 * difference a result.
 */
export const NOT_IN_PANEL = {
  "bitfield-db":
    "a persistent, callback-based index rather than an in-memory set: it needs a storage " +
    "backend to construct and implements no union, intersection or difference",
} as const;

/** Load everything available, in the order a report should read. */
export async function defaultPanel(): Promise<AdapterResult[]> {
  return [
    sortedArray(),
    nativeSet(),
    await typedFastBitSet(),
    await sparseTypedFastBitSet(),
    await bitsetPackage(),
    await roaringNative({ insertion: "bulk" }),
    await roaringNative({ insertion: "bulk", runOptimize: true }),
    await roaringNative({ insertion: "range-aware" }),
    await roaringWasm({ insertion: "bulk" }),
  ];
}
