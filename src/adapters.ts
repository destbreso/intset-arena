import { type SetOps, type Subject } from "./types.js";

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

/**
 * Reach a CommonJS package's exports from ESM without depending on how Node
 * happened to see them.
 *
 * `await import()` of a CJS module gives named exports only when Node's static
 * lexer can find them, and it cannot when the package assigns them dynamically,
 * as `roaring` does. Everything else lands on `default`.
 *
 * This is not theoretical and it does not show up in development. Under a
 * TypeScript loader the named exports are hoisted and every adapter works;
 * built and run as plain ESM the same code threw "RoaringBitmap32 is not a
 * constructor", so the flagship subject was absent from the panel in the only
 * artifact anyone would install. Named exports still win where they exist.
 */
const interop = (module: unknown): Record<string, unknown> => {
  const named = module as Record<string, unknown>;
  const fallback = named.default;
  if (typeof fallback !== "object" || fallback === null) return named;
  return { ...(fallback as Record<string, unknown>), ...named };
};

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
    const module = interop(await import("roaring"));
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
        ops: roaringOps(RoaringBitmap32 as unknown as RoaringStatics),
      } as Subject,
    };
  } catch (error) {
    return missing("roaring", error);
  }
}

interface RoaringStatics {
  and: (a: RoaringLike, b: RoaringLike) => RoaringLike;
  or: (a: RoaringLike, b: RoaringLike) => RoaringLike;
  andNot: (a: RoaringLike, b: RoaringLike) => RoaringLike;
  xor: (a: RoaringLike, b: RoaringLike) => RoaringLike;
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
  toUint32Array: () => Uint32Array;
  size: number;
}

/**
 * Set algebra through the static constructors, which allocate a fresh result
 * rather than mutating an operand. The in-place variants are faster and are the
 * wrong thing to time here: they destroy their left operand, so a loop over them
 * measures a different operation on every iteration.
 */
const roaringOps = (statics: RoaringStatics): SetOps<RoaringLike> => ({
  and: (a, b) => statics.and(a, b),
  or: (a, b) => statics.or(a, b),
  andNot: (a, b) => statics.andNot(a, b),
  xor: (a, b) => statics.xor(a, b),
  cardinality: (a) => a.size,
  checksum: (a) => {
    let total = 0;
    for (const value of a.toUint32Array()) total += value;
    return total;
  },
});

/**
 * The same library compiled to wasm. Its bytes live in linear memory, where
 * there is no live-bytes instrument at all, only reserved pages.
 */
export async function roaringWasm(options: AdapterOptions = {}): Promise<AdapterResult> {
  try {
    const module = interop(await import("roaring-wasm"));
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
        ops: roaringOps(RoaringBitmap32 as unknown as RoaringStatics),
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
  new_intersection: (other: WordsLike) => WordsLike;
  new_union: (other: WordsLike) => WordsLike;
  new_difference: (other: WordsLike) => WordsLike;
  new_change: (other: WordsLike) => WordsLike;
  forEach: (fn: (value: number) => void) => void;
}

/** The `new_*` family allocates a result instead of mutating the receiver. */
const wordsOps: SetOps<WordsLike> = {
  and: (a, b) => a.new_intersection(b),
  or: (a, b) => a.new_union(b),
  andNot: (a, b) => a.new_difference(b),
  xor: (a, b) => a.new_change(b),
  cardinality: (a) => a.size(),
  checksum: (a) => {
    let total = 0;
    a.forEach((value) => {
      total += value;
    });
    return total;
  },
};

/** A dense bitset over a `Uint32Array`. Exact under the arrayBuffers counter. */
export async function typedFastBitSet(): Promise<AdapterResult> {
  try {
    const module = interop(await import("typedfastbitset"));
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
        ops: wordsOps as SetOps<unknown>,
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
    const module = interop(await import("typedfastbitset"));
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
        ops: wordsOps as SetOps<unknown>,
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
    const module = interop(await import("bitset"));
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
        ops: {
          and: (a, b) => (a as BitSetLike).and(b as BitSetLike),
          or: (a, b) => (a as BitSetLike).or(b as BitSetLike),
          andNot: (a, b) => (a as BitSetLike).andNot(b as BitSetLike),
          xor: (a, b) => (a as BitSetLike).xor(b as BitSetLike),
          cardinality: (a) => (a as BitSetLike).cardinality(),
          checksum: (a) => {
            let total = 0;
            for (const value of (a as BitSetLike).toArray()) total += value;
            return total;
          },
        } as SetOps<unknown>,
      } as Subject,
    };
  } catch (error) {
    return missing("bitset", error);
  }
}

interface BitSetLike {
  and: (other: BitSetLike) => BitSetLike;
  or: (other: BitSetLike) => BitSetLike;
  andNot: (other: BitSetLike) => BitSetLike;
  xor: (other: BitSetLike) => BitSetLike;
  cardinality: () => number;
  toArray: () => number[];
}

/**
 * Merge-based set algebra over two sorted arrays. Written out rather than
 * borrowed so the baseline is honest: this is what the alternative to a library
 * actually costs, roughly twenty lines and no dependency.
 */
const mergeOps: SetOps<Uint32Array> = {
  and: (a, b) => {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      const left = a[i]!;
      const right = b[j]!;
      if (left === right) {
        out.push(left);
        i++;
        j++;
      } else if (left < right) i++;
      else j++;
    }
    return Uint32Array.from(out);
  },
  or: (a, b) => {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (j >= b.length) out.push(a[i++]!);
      else if (i >= a.length) out.push(b[j++]!);
      else if (a[i]! === b[j]!) {
        out.push(a[i++]!);
        j++;
      } else if (a[i]! < b[j]!) out.push(a[i++]!);
      else out.push(b[j++]!);
    }
    return Uint32Array.from(out);
  },
  andNot: (a, b) => {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length) {
      while (j < b.length && b[j]! < a[i]!) j++;
      if (j >= b.length || b[j]! !== a[i]!) out.push(a[i]!);
      i++;
    }
    return Uint32Array.from(out);
  },
  xor: (a, b) => {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (j >= b.length) out.push(a[i++]!);
      else if (i >= a.length) out.push(b[j++]!);
      else if (a[i]! === b[j]!) {
        i++;
        j++;
      } else if (a[i]! < b[j]!) out.push(a[i++]!);
      else out.push(b[j++]!);
    }
    return Uint32Array.from(out);
  },
  cardinality: (a) => a.length,
  checksum: (a) => {
    let total = 0;
    for (const value of a) total += value;
    return total;
  },
};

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
      ops: mergeOps as SetOps<unknown>,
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
      ops: {
        and: (a, b) => {
          const out = new Set<number>();
          for (const v of a as Set<number>) if ((b as Set<number>).has(v)) out.add(v);
          return out;
        },
        or: (a, b) => new Set([...(a as Set<number>), ...(b as Set<number>)]),
        andNot: (a, b) => {
          const out = new Set<number>();
          for (const v of a as Set<number>) if (!(b as Set<number>).has(v)) out.add(v);
          return out;
        },
        xor: (a, b) => {
          const out = new Set<number>();
          for (const v of a as Set<number>) if (!(b as Set<number>).has(v)) out.add(v);
          for (const v of b as Set<number>) if (!(a as Set<number>).has(v)) out.add(v);
          return out;
        },
        cardinality: (a) => (a as Set<number>).size,
        checksum: (a) => {
          let total = 0;
          for (const v of a as Set<number>) total += v;
          return total;
        },
      } as SetOps<unknown>,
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
