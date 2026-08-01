import v8 from "node:v8";
import vm from "node:vm";

import { type Counter, type MemoryReading, type StorageClass, type Subject } from "./types.js";

/**
 * Measuring memory in JavaScript is usually called impossible. It is not. It is
 * possible per storage class, and only when three preconditions hold at once:
 *
 *   1. no live reference to the subject in the measuring frame,
 *   2. a settled collector,
 *   3. the counter matched to where the bytes actually live.
 *
 * Violating any one of them produces the same symptom, a number that looks
 * unreliable, which is why the whole exercise gets written off. A sweep that
 * read 0.667, 0.700, 0.900, 0.967 and 0.990 of ground truth looks exactly like
 * a flaky counter. It was one stale reference in a stack slot of the measuring
 * frame, a constant deficit at every size. Move the allocation into a callee
 * frame and the same sweep reads 1.000000 every time.
 *
 * With all three held, `arrayBuffers` is not approximately right, it is
 * integer-equal to `words.byteLength` from 25 KB to 2.5 GB.
 */

let gcHandle: (() => void) | null | undefined;

/**
 * `global.gc` exists only under `--expose-gc`. Rather than force a flag on
 * every consumer, ask V8 for it at runtime. If that fails too, every reading
 * this module produces is marked `settled: false` and callers must say so.
 */
export function resolveGc(): (() => void) | null {
  if (gcHandle !== undefined) return gcHandle;
  if (typeof (globalThis as { gc?: () => void }).gc === "function") {
    gcHandle = (globalThis as { gc: () => void }).gc;
    return gcHandle;
  }
  try {
    v8.setFlagsFromString("--expose_gc");
    const fn = vm.runInNewContext("gc") as unknown;
    v8.setFlagsFromString("--no-expose_gc");
    gcHandle = typeof fn === "function" ? (fn as () => void) : null;
  } catch {
    gcHandle = null;
  }
  return gcHandle;
}

export const canSettle = (): boolean => resolveGc() !== null;

/**
 * Run the collector to a fixed point. Once is not enough: the first pass can
 * promote and the second frees what the first made unreachable.
 */
export async function settle(rounds = 3): Promise<boolean> {
  const gc = resolveGc();
  if (gc === null) return false;
  for (let i = 0; i < rounds; i++) {
    gc();
    await new Promise((resolve) => setImmediate(resolve));
  }
  return true;
}

const counterFor = (storage: StorageClass): Counter => {
  switch (storage) {
    case "typed-array":
      return "array-buffers";
    case "js-heap":
      return "heap-used";
    case "mixed":
      return "heap-and-buffers";
    case "native":
      return "own-counter";
    case "wasm":
      return "reserved-upper-bound";
  }
};

const readCounter = (counter: Counter): number => {
  const usage = process.memoryUsage();
  if (counter === "array-buffers") return usage.arrayBuffers;
  if (counter === "heap-and-buffers") return usage.heapUsed + usage.arrayBuffers;
  return usage.heapUsed;
};

/**
 * Reserved bytes of every instantiated WebAssembly memory.
 *
 * This is an upper bound and it drifts: across two thousand bitmaps it ranged
 * from 0.714 to 1.196 of the serialized total, because linear memory grows in
 * pages and never shrinks. It is reported so a wasm subject is not a blank
 * cell, never so it can be ranked against an exact counter.
 */
export function wasmReservedBytes(): number {
  const registry = (globalThis as WasmGlobal).__intsetArenaWasmMemories;
  if (registry === undefined) return 0;
  let total = 0;
  for (const memory of registry) total += memory.buffer.byteLength;
  return total;
}

/**
 * The slice of the WebAssembly API this module touches, declared locally.
 *
 * The full types live in `lib.dom.d.ts`, and pulling that in to get them would
 * also pull in every browser global, which is how you end up writing `document`
 * in a Node library and finding out at runtime. WebAssembly is also treated as
 * optional here rather than assumed present.
 */
interface WasmMemoryLike {
  buffer: { byteLength: number };
}
interface WasmInstanceLike {
  exports: Record<string, unknown>;
}
type WasmInstanceCtor = new (...args: never[]) => WasmInstanceLike;
type WasmInstantiate = (...args: never[]) => Promise<WasmInstanceLike | { instance: WasmInstanceLike }>;
interface WasmGlobal {
  __intsetArenaWasmMemories?: Set<WasmMemoryLike>;
  WebAssembly?: {
    Instance: WasmInstanceCtor;
    Memory: abstract new (...args: never[]) => WasmMemoryLike;
    instantiate: WasmInstantiate;
    instantiateStreaming?: WasmInstantiate;
  };
}

/**
 * Start counting wasm linear memory. Call before the subject is loaded: it
 * patches `WebAssembly.Instance` to keep a handle on every memory export, which
 * is the only way to see those bytes from outside. A subject loaded first
 * creates its memory out of view and reads zero.
 */
export function trackWasmMemory(): void {
  const global = globalThis as WasmGlobal;
  if (global.__intsetArenaWasmMemories !== undefined) return;
  const wasm = global.WebAssembly;
  if (wasm === undefined) return;

  const registry = new Set<WasmMemoryLike>();
  global.__intsetArenaWasmMemories = registry;

  const harvest = (instance: WasmInstanceLike): void => {
    for (const value of Object.values(instance.exports)) {
      if (value instanceof wasm.Memory) registry.add(value);
    }
  };

  const Original = wasm.Instance;
  const Patched = function (this: unknown, ...args: never[]): WasmInstanceLike {
    const instance = new Original(...args);
    harvest(instance);
    return instance;
  } as unknown as WasmInstanceCtor;
  Patched.prototype = Original.prototype;
  wasm.Instance = Patched;

  // Patching the constructor alone is not enough, and finding that out cost a
  // cell that read a confident 0 bytes: `WebAssembly.instantiate` builds its
  // instance internally and never goes through `new WebAssembly.Instance`.
  // roaring-wasm takes that path, so the tracker saw nothing and the arena
  // reported a 179 KB bitmap as free.
  const wrapInstantiate = (original: WasmInstantiate): WasmInstantiate =>
    async function (this: unknown, ...args: never[]) {
      const result = await original.apply(this, args);
      const instance = "instance" in result ? result.instance : result;
      harvest(instance);
      return result;
    } as WasmInstantiate;

  wasm.instantiate = wrapInstantiate(wasm.instantiate);
  if (wasm.instantiateStreaming !== undefined) {
    wasm.instantiateStreaming = wrapInstantiate(wasm.instantiateStreaming);
  }
}

export interface MeasureResult<T> {
  reading: MemoryReading;
  /** Kept alive across the measurement on purpose, so nothing is collected early. */
  set: T;
}

/**
 * Measure one subject holding one set.
 *
 * `build` is called in a callee frame deliberately. Inlining it here would leave
 * the intermediate in a stack slot of this frame and understate every reading by
 * a constant, which is precondition one and the easiest of the three to violate
 * by accident.
 */
export async function measureBuild<T>(
  subject: Subject<T>,
  values: Uint32Array,
  options: { settleGc?: boolean } = {},
): Promise<MeasureResult<T>> {
  // Settling is the default and the only honest mode. It is switchable because
  // the harness documents the failure mode by reproducing it, and a reading
  // taken without it is marked `settled: false` wherever it surfaces.
  const settleGc = options.settleGc ?? true;
  const counter = counterFor(subject.storage);

  if (subject.storage === "native") {
    if (subject.ownBytesTotal === undefined && subject.ownBytes === undefined) {
      throw new Error(
        `subject "${subject.name}" is native, so no V8 counter can see its bytes, ` +
          `and it provides neither ownBytesTotal() nor ownBytes(). There is no ` +
          `honest reading to take.`,
      );
    }
    // Prefer the allocator's own total, read as a delta: it answers what holding
    // the set cost, where a per-instance payload figure answers what the
    // containers hold. Those differ by more than 10x on run-heavy data.
    //
    // The collector has to settle around a native counter for the same reason it
    // does around a V8 one, and it is easier to forget here because the bytes are
    // not V8's. A native handle is freed by its destructor when V8 collects the
    // wrapper, so an unrelated bitmap going out of scope between the two reads
    // subtracts its bytes from this one. Without settling, one measurement in a
    // sweep came back at MINUS 12,192 bytes.
    const settledBefore = settleGc ? await settle() : false;
    const before = subject.ownBytesTotal?.();
    const set = subject.build(values);
    if (subject.optimize !== undefined) subject.optimize(set);
    const settledAfter = settleGc ? await settle() : false;
    const after = subject.ownBytesTotal?.();

    const payload = subject.ownBytes?.(set);
    const usedTotal = before !== undefined && after !== undefined;
    const bytes = usedTotal ? after! - before! : payload!;
    const settledOk = !settleGc || (settledBefore && settledAfter);

    const notes: string[] = [];
    if (usedTotal) {
      notes.push(
        "allocator delta, which moves in capacity steps rather than continuously, so " +
          "differences smaller than one step are not resolvable",
      );
      if (payload !== undefined) notes.push(`container payload alone is ${payload} bytes`);
    }
    if (!settledOk) {
      notes.push(
        "the collector was not settled, and a native counter can go negative when an " +
          "unrelated handle is freed inside the window",
      );
    }

    return {
      set,
      reading: {
        bytes,
        counter,
        settled: settledOk,
        caveat: notes.length > 0 ? notes.join("; ") : undefined,
      },
    };
  }

  if (subject.storage === "wasm") {
    // There is no live-bytes instrument for linear memory, and a delta of
    // reserved pages is not a substitute for one. Measured: roaring-wasm
    // reserves its pool when the module initializes and does not grow it for
    // any of these workloads, so the delta is 0 for a bitmap that serializes to
    // 200 KB. Printed as a memory figure that reads as "free", which is a worse
    // answer than admitting the instrument does not exist.
    //
    // So the comparable number is the serialized size, labeled as the lower
    // bound it is, and total reserved travels beside it as context about the
    // process rather than about this set.
    const before = wasmReservedBytes();
    const set = subject.build(values);
    if (subject.optimize !== undefined) subject.optimize(set);
    const grew = wasmReservedBytes() - before;
    const reserved = wasmReservedBytes();
    const serialized = subject.serializedBytes?.(set);

    if (serialized === undefined) {
      throw new Error(
        `subject "${subject.name}" runs in wasm, where no counter reports live bytes, and ` +
          `it cannot report a serialized size either. There is no honest reading to take.`,
      );
    }

    return {
      set,
      reading: {
        bytes: serialized,
        counter: "serialized-size",
        settled: true,
        caveat:
          `no live-bytes instrument exists for linear memory, so this is the serialized ` +
          `size, a lower bound on the live form` +
          (reserved > 0
            ? `; the process reserves ${reserved} bytes of linear memory in total` +
              (grew > 0 ? ` and grew by ${grew} building this set` : ` and did not grow building this set`)
            : `; no linear memory was tracked, so call trackWasmMemory() before importing the subject`),
      },
    };
  }

  const settledBefore = settleGc ? await settle() : false;
  const before = readCounter(counter);
  // The split is captured alongside the total for the mixed class, because
  // "2.4 MB" and "2.4 MB, of which 430 KB is per-container bookkeeping V8 keeps
  // on the heap" are different findings, and only the second one tells a reader
  // which of the two ends of the workload space they are looking at.
  const buffersBefore = process.memoryUsage().arrayBuffers;
  const set = subject.build(values);
  if (subject.optimize !== undefined) subject.optimize(set);
  // Settle again: growing a typed-array backend reallocates, and the orphaned
  // buffer is still counted until collected.
  //
  // Skipping this does not simply overstate the result. Measured on a doubling
  // backend it came back at 1.50x and 2.00x of the truth on some runs and at
  // 0.95x on others, because a collection that lands inside the window frees
  // buffers allocated before it. The error has no sign, which is why an
  // unsettled reading is unusable rather than merely conservative.
  const settledAfter = settleGc ? await settle() : false;
  const after = readCounter(counter);
  const buffersAfter = process.memoryUsage().arrayBuffers;

  const notes: string[] = [];
  if (counter === "heap-and-buffers") {
    const buffers = buffersAfter - buffersBefore;
    const heap = after - before - buffers;
    notes.push(
      `${buffers.toLocaleString("en-US")} bytes in typed arrays and ` +
        `${heap.toLocaleString("en-US")} on the V8 heap, summed because the two counters cover ` +
        `disjoint regions; the heap half is not byte-exact, so the total is not either`,
    );
  }
  if (!(settledBefore && settledAfter)) {
    notes.push(
      "the collector was not settled, so this counts whatever garbage was pending and " +
        "misses whatever a collection inside the window freed; the error has no sign and " +
        "the number must not be compared to anything",
    );
  }

  return {
    set,
    reading: {
      bytes: after - before,
      counter,
      settled: settledBefore && settledAfter,
      caveat: notes.length > 0 ? notes.join("; ") : undefined,
    },
  };
}

/** Format a reading so the counter travels with the number, always. */
export function formatReading(reading: MemoryReading): string {
  const bytes = reading.bytes.toLocaleString("en-US");
  const suffix = reading.settled ? "" : " UNSETTLED";
  return `${bytes} B (${reading.counter})${suffix}`;
}
