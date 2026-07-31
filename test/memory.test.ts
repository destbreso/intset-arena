import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { measureIsolated } from "../src/isolate.js";
import { canSettle, formatReading, measureBuild, settle } from "../src/memory.js";
import { counterDescription, isExact, measuresLiveBytes, type Subject } from "../src/types.js";
import { makeDenseSubject, trueBytes } from "./fixtures/dense.js";

const draw = (n: number, universe: number, seed = 1): Uint32Array => {
  const out = new Uint32Array(n);
  let state = seed;
  for (let i = 0; i < n; i++) {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    out[i] = (state / 0x7fffffff) * universe;
  }
  return out;
};

const FIXTURE = fileURLToPath(new URL("./fixtures/dense.ts", import.meta.url));

describe("the memory protocol", () => {
  it("can settle the collector without requiring --expose-gc", async () => {
    expect(canSettle()).toBe(true);
    expect(await settle()).toBe(true);
  });

  /**
   * Two independent properties. An earlier version had one flag doing both jobs
   * and got both labels wrong: it called `heap-used` "not live bytes", which it
   * is, and `own-counter` exact, which it is not, since the allocator moves in
   * capacity steps and the same 37,792 bytes covers everything from 20 to 30
   * members per container.
   */
  it("separates measuring live bytes from being precise enough to rank on", () => {
    expect(measuresLiveBytes("array-buffers")).toBe(true);
    expect(measuresLiveBytes("heap-used")).toBe(true);
    expect(measuresLiveBytes("own-counter")).toBe(true);
    expect(measuresLiveBytes("reserved-upper-bound")).toBe(false);
    expect(measuresLiveBytes("serialized-size")).toBe(false);

    expect(isExact("array-buffers")).toBe(true);
    expect(isExact("heap-used")).toBe(false);
    expect(isExact("own-counter")).toBe(false);
    expect(isExact("serialized-size")).toBe(false);
  });

  it("describes every counter without claiming it is something it is not", () => {
    expect(counterDescription("array-buffers")).toContain("integer-exact");
    expect(counterDescription("heap-used")).toContain("live bytes");
    expect(counterDescription("own-counter")).toContain("capacity steps");
    expect(counterDescription("reserved-upper-bound")).toContain("upper bound");
    expect(counterDescription("serialized-size")).toContain("different quantity");
  });

  it("carries the counter into the formatted cell", () => {
    expect(formatReading({ bytes: 25_008, counter: "array-buffers", settled: true })).toBe(
      "25,008 B (array-buffers)",
    );
    expect(formatReading({ bytes: 42, counter: "heap-used", settled: false })).toBe(
      "42 B (heap-used) UNSETTLED",
    );
  });

  it("refuses to invent a number for a native subject that cannot account for itself", async () => {
    const blind: Subject<{ n: number }> = {
      name: "blind-native",
      storage: "native",
      build: () => ({ n: 1 }),
      has: () => true,
      size: () => 1,
    };
    await expect(measureBuild(blind, draw(10, 1000))).rejects.toThrow(/no honest reading/);
  });

  it("trusts a native subject's own counter and says that is what it did", async () => {
    const accounted: Subject<{ n: number }> = {
      name: "accounted-native",
      storage: "native",
      build: (values) => ({ n: values.length }),
      has: () => true,
      size: (set) => set.n,
      ownBytes: (set) => set.n * 4,
    };
    const { reading } = await measureBuild(accounted, draw(10, 1000));
    expect(reading).toEqual({ bytes: 40, counter: "own-counter", settled: true });
  });

  /**
   * A wasm subject gets the serialized size, not a page-reservation delta.
   * Measured on roaring-wasm 1.1.0: the module reserves its pool at init and
   * does not grow it for any workload in the default panel, so the delta is 0
   * for a bitmap that serializes to 200 KB. A zero in a memory column reads as
   * free, which is worse than saying the instrument does not exist.
   */
  it("gives a wasm subject its serialized size, and says why", async () => {
    const wasmish: Subject<{ n: number }> = {
      name: "wasmish",
      storage: "wasm",
      build: (values) => ({ n: values.length }),
      has: () => true,
      size: (set) => set.n,
      serializedBytes: (set) => set.n * 2,
    };
    const { reading } = await measureBuild(wasmish, draw(10, 1000));
    expect(reading.counter).toBe("serialized-size");
    expect(reading.bytes).toBe(20);
    expect(reading.caveat).toContain("lower bound");
  });

  it("refuses a wasm subject that cannot report a size at all", async () => {
    const opaque: Subject<{ n: number }> = {
      name: "opaque-wasm",
      storage: "wasm",
      build: () => ({ n: 1 }),
      has: () => true,
      size: () => 1,
    };
    await expect(measureBuild(opaque, draw(10, 1000))).rejects.toThrow(/no honest reading/);
  });

  it("runs the declared optimize stage before reading, never silently", async () => {
    let optimized = 0;
    const subject: Subject<unknown> = {
      ...makeDenseSubject(1000),
      optimize: () => {
        optimized++;
      },
    } as Subject<unknown>;
    await measureBuild(subject, draw(10, 1000));
    expect(optimized).toBe(1);
  });

  /**
   * Every counter here is process-wide, so exactness is a property of an
   * isolated process rather than of the counter. In this very test runner the
   * same measurement lands about 169 bytes over, because vitest allocates its
   * own buffers inside the window. The fix is a child process, not a tolerance:
   * any tolerance wide enough to absorb a busy runner is also wide enough to
   * absorb the orphan bug below, which is the one the protocol exists to catch.
   */
  it.each([
    [1_000, 1_000_000],
    [100_000, 1_000_000],
    [100_000, 10_000_000],
    [1_000_000, 100_000_000],
  ])("reads a typed-array backend exactly, isolated (n=%i over %i)", async (n, universe) => {
    process.env.ARENA_UNIVERSE = String(universe);
    const outcome = await measureIsolated({
      module: FIXTURE,
      values: Array.from(draw(n, universe)),
      timeoutMs: 60_000,
      execArgv: ["--import", "tsx"],
    });
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.reading.counter).toBe("array-buffers");
    expect(outcome.reading.settled).toBe(true);
    // Integer equality, no tolerance.
    expect(outcome.reading.bytes).toBe(trueBytes(universe));
  });

  /**
   * A cell that says "did not complete" is a result. The dense subjects
   * genuinely exhaust memory on the universes where a compressed representation
   * is the interesting answer, and a matrix that cannot express that quietly
   * drops exactly the cells that make the point.
   */
  it("reports a subject that cannot finish instead of dropping the cell", async () => {
    const outcome = await measureIsolated({
      module: FIXTURE,
      exportName: "heapHogSubject",
      values: Array.from(draw(2_000, 1_000_000)),
      maxOldSpaceMb: 64,
      timeoutMs: 60_000,
      execArgv: ["--import", "tsx"],
    });
    expect(["threw", "died", "timeout"]).toContain(outcome.status);
  });

  /**
   * The heap cap bounds the JS heap and nothing else. This is not a limitation
   * worth hiding: it is the same fact the whole protocol rests on, that bytes
   * live in four different places and one instrument never sees them all.
   */
  it("does not contain a typed-array backend, because those bytes are not on the heap", async () => {
    process.env.ARENA_UNIVERSE = String(200_000_000);
    const outcome = await measureIsolated({
      module: FIXTURE,
      values: Array.from(draw(100, 200_000_000)),
      maxOldSpaceMb: 64,
      timeoutMs: 60_000,
      execArgv: ["--import", "tsx"],
    });
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    // 25 MB of ArrayBuffer allocated inside a child capped at 64 MB of old space.
    expect(outcome.reading.bytes).toBe(trueBytes(200_000_000));
    expect(outcome.reading.bytes).toBeGreaterThan(24_000_000);
  });
});

describe("an unsettled reading", () => {
  /**
   * The reason exactness is asserted with no tolerance anywhere above.
   *
   * A reading taken before the collector settles is not conservative, it is
   * unusable. On a doubling backend it came back at 1.50x and 2.00x of the truth
   * on some runs and 0.95x on others, because a collection landing inside the
   * window frees buffers allocated before it. The error has no sign, so the only
   * thing that can be asserted about it is that the protocol refuses to dress it
   * up as a measurement.
   */
  it("is flagged and carries the reason, rather than being quietly reported", async () => {
    process.env.ARENA_UNIVERSE = String(8_000_000);
    const values = Array.from(draw(200_000, 8_000_000));

    const settled = await measureIsolated({ module: FIXTURE, values, execArgv: ["--import", "tsx"] });
    const unsettled = await measureIsolated({
      module: FIXTURE,
      values,
      skipSettle: true,
      execArgv: ["--import", "tsx"],
    });

    expect(settled.status).toBe("ok");
    expect(unsettled.status).toBe("ok");
    if (settled.status !== "ok" || unsettled.status !== "ok") return;

    // Settled is the truth, to the byte.
    expect(settled.reading.settled).toBe(true);
    expect(settled.reading.bytes).toBe(trueBytes(8_000_000));

    // Unsettled is marked, explained, and makes no claim about its direction.
    expect(unsettled.reading.settled).toBe(false);
    expect(unsettled.reading.caveat).toContain("the error has no sign");
    expect(formatReading(unsettled.reading)).toContain("UNSETTLED");
  });
});
