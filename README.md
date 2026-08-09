# intset-arena

A benchmark arena for JavaScript integer sets, built around one rule: **every memory figure carries the counter that produced it, and figures from different counters are never ranked against each other.**

That sounds like bookkeeping. It is the whole package. A sorted `Uint32Array`, a `Set`, a native Roaring addon and the same Roaring compiled to wasm keep their bytes in four different places, and no single counter can see all four. Put their numbers in one column and you have invented a ranking: on one workload here, roaring-wasm reads 9,992 bytes against the native roaring build's 43,360, which would make the wasm build four times leaner than the library it is a build of. It is not leaner. One number is what an allocator handed out and the other is what a write to disk would occupy.

So the arena reports four separate tables, each labeled with what its counter measures, and refuses to sort across them.

## What this is

If you have not had to choose between integer-set libraries before, here is the situation this exists for.

You have a lot of whole numbers and you need to keep them as a **set**: ask whether one is present, intersect two of them, count them. Document ids, user ids, row numbers, timestamps. There are at least six reasonable ways to hold that in JavaScript, and they are not variations on a theme. They are genuinely different structures with different costs: a plain `Set`, a sorted `Uint32Array`, a flat bitset with one bit per possible value, a compressed bitmap in the Roaring layout, the same Roaring as a native addon, and the same again compiled to WebAssembly.

Which one is right depends on the **shape** of your numbers, and the ranking flips. Values arriving in long consecutive stretches make a compressed bitmap look magical and a sorted array look absurd. Ten thousand values scattered over a billion invert that completely, and the sorted array wins by a factor of sixty-nine. There is no answer to look up, which is why this is a harness and not a table of results.

**A harness is the instrument, not the finding.** This package holds the subjects, the workload shapes, the measurement protocol, and the rules about what may be compared with what. You point it at some libraries, including your own, and it produces the table. It has no opinion about which should win, and it deliberately does not ship its author's integer-set library in the default panel: a benchmark whose default configuration includes the benchmark author's product is an advertisement. External subjects enter through a documented door instead, the same one anybody else's package uses.

The hard part turned out not to be timing. It was memory. Asking JavaScript how many bytes a structure occupies is widely treated as unanswerable, and the reframing this is built on is that the question becomes answerable once you stop asking it globally: **not "how many bytes", but "how many bytes of which storage class, measured under stated conditions, with the residual error reported".** That is the rule at the top of this page, and the next sections are how it is enforced.

## Install

```
npm i -D intset-arena
```

The subject libraries are optional peers. Install the ones you want measured; an adapter reports itself absent rather than failing the run.

```
npm i -D roaring roaring-wasm typedfastbitset bitset
```

## Use

```
npx intset-arena                                     # seven workloads, nine subjects, markdown to stdout
npx intset-arena --memory-only --out report.md
npx intset-arena -w thin/1000/1e9 -p sorted-array -p 'roaring/range-aware'
npx intset-arena --list                              # the vocabulary
```

A subject is written exactly the way the report prints it, so a row that surprises you pastes straight back in as an argument.

```ts
import { renderReport, run, uniform } from "intset-arena";

const reports = await run({
  workloads: [uniform(100_000, 10_000_000)],
  panel: [{ id: "sorted-array" }, { id: "roaring", insertion: "range-aware" }],
  ops: ["and", "or"],
});
console.log(renderReport(reports));
```

## Measuring memory in JavaScript

The usual claim is that you cannot. You can, per storage class, and only when three preconditions hold at once:

1. no live reference to the subject in the measuring frame,
2. a settled collector,
3. the counter matched to where the bytes actually live.

Violating any one of them produces the same symptom, a number that looks unreliable, which is why the exercise gets written off. A sweep that read 0.667, 0.700, 0.900, 0.967 and 0.990 of ground truth looks exactly like a flaky counter. It was one stale reference in a stack slot of the measuring frame, a constant deficit at every size. Move the allocation into a callee frame and the same sweep reads 1.000000 every time, integer-equal from 25 KB to 2.5 GB.

The counters are not interchangeable, and two independent properties decide what each one is good for:

| counter | storage class | live bytes? | exact? |
|---|---|---|---|
| `array-buffers` | typed array | yes | yes, to the byte |
| `heap-used` | JS heap | yes | to a fraction of a percent |
| `heap-and-buffers` | mixed | yes | no better than its coarser half |
| `own-counter` | native addon | yes | quantized to capacity steps |
| `serialized-size` | wasm | no, a different quantity | reproducible |
| `reserved-upper-bound` | wasm | no, reserved pages | drifts |

Those two questions came apart the hard way. A single `isExact` flag was doing both jobs and got both wrong in opposite directions: it called `heap-used` not-live-bytes, which is false with a settled collector, and it called `own-counter` exact, which is false because the same 37,792 bytes covers everything from 20 to 30 members per container.

The heap counter cannot tell a set apart from the code that builds it. The first call through a build path compiles it, installs its inline caches and creates its hidden classes, all of which land on the heap and survive a collection, so the counter charges them to the subject. Measured: the same million-value set read 94,536 bytes on the first build in a process and 1,992 on the second. Every heap-based reading here is therefore taken after one full build that is thrown away, and a cheap warm-up is not a substitute, since a thousand-value sample through the same path recovered only 40% of it and never reaches the code that converts a container to its dense form.

That cost is **fixed**, which is what let it hide. On one fixture it was 11,928 bytes at 40, 100 and 400 blocks alike: 2.46x the true figure for the smallest set and 1.01x for the largest. A benchmark carrying it does not misreport uniformly, it slanders whichever subject is holding the least, which in a compressed-set arena is the subject that is winning.

Counters are process-wide, so **exactness is a property of an isolated process, not of the counter.** The same dense bitset that reads integer-exact in a quiet process reads 169 bytes over inside a test runner, with the runner idle. Each measurement here therefore gets its own forked child: one subject, one workload, one reading. A tolerance would paper over that, and a tolerance wide enough to absorb a noisy runner is also wide enough to absorb the uncollected-orphan bug the protocol exists to catch.

There is no live-bytes instrument for wasm linear memory at all. roaring-wasm reserves its pool at module init and does not grow it, so the delta reads 0 for a bitmap that serializes to 131 KB, which prints as "free" and is worse than admitting the instrument does not exist. Those rows report serialized size, in their own group, labeled as the lower bound it is.

`heap-and-buffers` is the one sum this package permits, and the exception needs justifying rather than assuming, since refusing to add counters is most of what the rest of this page is about. A pure-JavaScript container model keeps its payload in typed arrays and its per-container bookkeeping in ordinary objects, so neither counter alone sees the set. Those two count **disjoint** regions, read as deltas across the same settled window in the same process, which is what makes the total a measurement of one thing rather than a ranking assembled from two. It is still not exact, because a sum is only as resolvable as its coarser term.

Filing such a subject under one counter anyway does not give a rough number, it gives a confident wrong one. Ten thousand values spread over a billion land in ten thousand blocks of one or two members each; V8 keeps a small typed array's 216-byte wrapper on the heap and allocates no external backing store worth counting, so `arrayBuffers` reports **zero** for a set that costs 2.25 MB. A panel printing that would hand the crown to whichever subject allocates where its assigned counter cannot look.

## What the shapes do to the answer

The axis that decides everything is not sparsity, it is **members per container**: how many fall inside one aligned 65,536-wide block. Two workloads with the same member count over the same universe land on opposite sides of both representation thresholds, which is why "sparse" specifies nothing.

Measured on an Apple M4, Node 22.14, roaring 2.7.0, roaring-wasm 1.1.0, typedfastbitset 0.8.0, bitset 5.2.3. Excerpted from the tool's own output, which means grouped by counter and ranked only inside a group. The three roaring insertion variants read identically on both of these shapes and collapse to one row.

That run is committed at `docs/REPORT.md` and ships in the tarball, so every memory figure on this page has a run behind it that you can read. `intset-arena --memory-only --out docs/REPORT.md` regenerates it, and `npm run verify:claims` walks the memory rows of this README and fails if the report disagrees with any of them.

**1,000 members over a universe of a billion**, about one per container:

| subject | bytes | counter |
|---|---|---|
| sorted `Uint32Array` | 4,000 | array-buffers |
| SparseTypedFastBitSet | 128,209,704 | array-buffers |
| typedfastbitset | 189,646,168 | array-buffers |
| `Set` | 20,640 | heap-used |
| bitset | 343,703,792 | heap-used |
| roaring | 43,360 | own-counter, payload alone 2,000 |
| roaring-wasm | 9,992 | serialized-size, a different quantity |

**500,010 members over a universe of a million**, half of everything:

| subject | bytes | counter | vs information floor |
|---|---|---|---|
| SparseTypedFastBitSet | 139,256 | array-buffers | 1.11x |
| typedfastbitset | 163,832 | array-buffers | 1.31x |
| sorted `Uint32Array` | 2,000,040 | array-buffers | 16.00x |
| bitset | 349,504 | heap-used | 2.80x |
| `Set` | 10,485,920 | heap-used | 83.89x |
| roaring | 131,824 | own-counter | 1.05x |

The same subjects, and everything about the answer changes: five orders of magnitude of spread on the first shape, less than two on the second, and a different representation in front.

![Bytes held by each subject across the seven default workloads, on a shared log scale, in one panel per counter](assets/memory.svg)

One panel per counter, sharing a log scale so the shapes can be read against each other without any line implying a ranking across a panel boundary. The crossing in the top panel is the whole argument: a sorted `Uint32Array` starts five orders of magnitude below the dense bitsets and ends above them.

## When not to use a compressed bitmap

Both ends are real and the arena is built to show them.

**Below about 23 members per container, a sorted `Uint32Array` wins.** At one member per container the array holds 1,000 members in 4,000 bytes. Roaring's own containers hold the same members in 2,000, and yet holding the bitmap costs the process 43,360, because at that shape the bookkeeping around the members dwarfs the members: 998 containers, each with a descriptive header, an offset and its own allocation. Even its portable serialization, which is the closest thing to a like-for-like figure, is 9,992.

Read those three numbers carefully, because they come from different counters and that is the point rather than a caveat. 4,000 is exact and is what the buffer requested. 43,360 is what a native allocator handed out, which includes slack the typed array also pays and no V8 counter can see. Comparing them is fair only in the sense that a factor of ten survives any accounting boundary you pick; a factor of two would not, and the arena will not print one.

The crossover is measured rather than asserted: sweeping members per container with the container count fixed, roaring's allocator delta crosses below the array's 4n between 22 and 24. A least-squares fit of the per-container overhead said 21.6 and was wrong, because the allocator moves in capacity steps, so the cost is a staircase and not a line.

Speed at that shape agrees and is measured on one clock for everyone: intersection takes 3.8 microseconds for the array against roaring's 77. Union does not agree, which is worth knowing before generalizing: the array's merge allocates the entire result, so it takes 333 microseconds where roaring-wasm takes 22.

**Read the timing rows with a hand on the brake, though.** The memory axis is exact and the clock is an estimate, and an estimate needs an apparatus the exact side does not. Each timing here is the median of interleaved rounds in each of five separate processes, and two subjects are ranked only when all five agreed on the direction. That rule is not ceremony: across the panel in [`docs/REPORT.md`](docs/REPORT.md) it leaves **24 pairs unordered**, and the widest of them sits at a median ratio of **1.29x**. Ranking on the medians alone would have published every one of those as a result. Timings also stay comparable inside their own table and nowhere else, since arms are interleaved within a race and not across races.

**At high density over a bounded universe the compression stops buying anything.** At 50% of a million, roaring, SparseTypedFastBitSet and typedfastbitset sit between 1.05x and 1.31x of the information floor. They have converged on storing one bit per value, and roaring is a bitmap container with extra bookkeeping. Pick on simplicity, not on bytes.

### When not to use the arena

The memory protocol is why this package exists and it is not free: a fork per subject per workload, a settled collector around every reading, and a vocabulary of counters to learn before a table means anything. Three cases where you should not pay for it.

**You only need timing.** `tinybench`, `mitata` and `benchmark` (Benchmark.js) are general-purpose runners that will time any function you hand them, and none of them asks you where your bytes live. Use one of those and keep the one rule that is not optional: consume every result into a sink the engine cannot prove unused, or you are timing a deleted call.

**Your question is about the process and not about one structure.** This measures one subject in one child on purpose, so it cannot tell you what your application holds. `v8.writeHeapSnapshot()` from `node:v8` and the DevTools heap profiler answer that question, and `v8.getHeapStatistics()` is the cheap version of it.

**You are not choosing between libraries.** If the shape of your data is fixed and you already know your members per container, the sections above say which side of the crossover you are on, and running the panel will tell you the same thing more slowly.

## The insertion path is a two-order-of-magnitude decision

The largest single effect measured here is not between libraries. It is inside one.

Clustered data, 949,124 members in contiguous blocks:

| how it was built | bytes | `and` | `or` |
|---|---|---|---|
| `addMany` | 1,218,096 | 190.6 us | 482.3 us |
| `addMany` then `runOptimize` | 10,240 | 11.3 us | 13.3 us |
| `addRange` per run | 10,528 | 10.9 us | 13.2 us |

119x the memory and 36x the union time, from the choice of insertion call. A bitmap container never becomes a run container on its own, no matter how contiguous the data is, so `addMany` gets compression that is technically present and practically absent. This is why the arena treats the insertion path as a declared stage that shows in the row rather than something each subject picks for itself: a panel that lets each library choose its own best path is not comparing sets.

## What the arena refuses to do

Each of these is a refusal because doing it once produced something untrue.

**Rank across counters.** Different questions, different answers, one column would invent an ordering.

**Print a ratio against the combinatorial bound where it does not bind.** `log2(C(u,n))` is the expected code length for a subset drawn uniformly, which is a lower bound on the average over all subsets of a size and not on any particular one. A solid run of a million integers is combinatorially indistinguishable from any other million-member subset, so the bound sits at 586 KB while a run container stores the set in 230 bytes. The test for this is direct rather than heuristic: encode the actual set, and if a real encoding beats the bound then the bound is not about this set.

That test caught an impossible result. Comparing container payloads against the bound had a uniform draw of 1,000 from a billion at 2,000 bytes against a 2,671-byte floor. Nothing can beat a counting argument, so the two quantities were not the same object: payload omits which block each container belongs to, and so is not a self-describing encoding. The complete portable size is 9,704, above the floor as it must be.

**Drop a cell that failed.** A dense subject exhausting memory on a billion-wide universe is the result. A table that cannot say "did not complete" has deleted the evidence for its own conclusion.

**Report a reading taken without a settled collector.** Skipping the settle does not merely overstate: measured on a doubling backend the same build read 1.50x and 2.00x of truth on some runs and 0.95x on others, because a collection landing inside the window frees buffers allocated before it. The error has no sign. Those readings are marked, and the CLI exits nonzero rather than let a scripted run treat one as a measurement.

## The elimination guard

In typedfastbitset's own published benchmark, all seven contestants on the query workload land between 244 and 277 million operations per second, with a plain `Set` at 274 million, third fastest. That is not seven fast libraries, it is the signature of a call the engine deleted. Every operation here returns a value that feeds a sink, and the sink is read afterwards.

As a backstop, the harness times its own per-call machinery as an extra arm, interleaved into the same rounds, and every row is reported as a multiple of it. Rows under 3x are flagged.

That threshold is chosen, not derived, and it is worth saying why after three attempts to derive it. The natural bound is bandwidth: a call cannot beat memory. But a compressed representation does not touch its own bytes, since comparing container keys and skipping containers whole is the entire point of the format, so no byte count derived from what a subject holds is a lower bound on what it reads. Every bandwidth version flagged the fastest true results in the panel and nothing fake. Deriving the line from the floor's own spread fails differently: at these iteration counts a clock tick is 0.83 ns per call, so the measured spread collapses to zero, and timing longer rounds makes it worse rather than better, because a sharper instrument stops calling a no-op and the floor the same thing.

So 3x, placed at the geometric midpoint of a measured gap: 1.4x for the fastest thing that does nothing, 6.4x for the slowest thing that does something. The report prints the ratio for every row, so you can move the line and still see the number it was drawn against.

Timings are medians over interleaved rounds, never one loop per variant. Run all of A and then all of B and the first arm pays for warm-up while the second inherits a warm compiler, and a major collection in one arm is charged entirely to it. Measured on one change, three shapes came back at 0.83x, 0.86x and 0.91x, a clear verdict to revert; interleaved with medians the same code measured 1.43x against 1.06x.

## The panel

`sorted-array`, `set`, `typedfastbitset`, `sparse-typedfastbitset`, `bitset`, `roaring` (with `/bulk` or `/range-aware`, and an optional `+runOptimize`), `roaring-wasm`.

The sorted `Uint32Array` is written out rather than borrowed, because the baseline should be honest about what the alternative to a library costs: roughly twenty lines and no dependency.

`bitfield-db` is deliberately absent, and the reason is worth recording, because its first line is `var ARRAY = 0, BITFIELD = 1, RUN = 2` and it is the only pure-JavaScript implementation of the three-container model on npm. It is a callback-based index over random-access persistent storage: it needs a backing store to construct, and it implements no set algebra. Measuring it against in-memory sets would be comparing two different things and calling the difference a result.

### Adding a subject the arena has never heard of

That list is the field as it stood, not a claim that the field is closed. A benchmark whose subject list only its author can extend is a leaderboard, not an instrument. Point a spec at any specifier Node can import and it is measured under the same protocol: its own process, the counter matched to where its bytes live, the insertion path declared rather than chosen.

```ts
import { DEFAULT_PANEL, run, renderReport, uniform } from "intset-arena";

const reports = await run({
  workloads: [uniform(1_000_000, 100_000_000)],
  panel: [...DEFAULT_PANEL, { id: "mine", module: "my-package/arena", insertion: "bulk" }],
});
console.log(renderReport(reports));
```

The module exports `createSubject(spec)` returning a `Subject`, or a subject directly under a name given as `exportName`. Declare `storage` honestly: it decides which counter is read, and the flattering choice is how a subject gets credited with bytes nobody can see.

This is also the only honest way for me to weigh my own libraries in here. A harness that ships its author's package in the default panel has quietly become an advertisement, so the door is the same width for everyone and my packages walk through it from outside like anyone else's.

## The workloads

| spec | what it is for |
|---|---|
| `uniform/<n>/<u>[/<seed>]` | no structure to exploit, and the only shape where the combinatorial floor is meaningful |
| `clustered/<count>/<size>/<u>[/<seed>]` | contiguous blocks, where run containers and the insertion path decide everything |
| `solid-run/<n>/<u>` | the degenerate best case, kept because it breaks bounds |
| `dense/<fraction>/<u>[/<seed>]` | high density, where compressed representations lose and must be shown losing |
| `thin/<n>/<u>[/<seed>]` | about one member per container, where a sorted array wins |

Sizes accept underscores and exponents: `1_000_000` and `1e9` both work. Every generator is seeded, so a run repeats.

The two shapes that make compressed representations look bad are not optional. A benchmark that never visits the region where its subject loses is not measuring a tradeoff, it is advertising.

## API

The CLI and the library are the same driver. `run` gathers, the `render*` functions print, and nothing in between has an opinion about who should win.

```ts
run(options?: RunOptions): Promise<WorkloadReport[]>

interface RunOptions {
  workloads?: readonly Workload[];   // default: defaultWorkloads(), the seven shapes
  panel?: readonly PanelSpec[];      // default: DEFAULT_PANEL, the nine subjects
  ops?: readonly OpName[];           // default: ["and", "or"]
  memoryOnly?: boolean;              // skip the throughput axis, the slower of the two
  replicates?: number;               // processes behind each timing, default 5
  timeoutMs?: number;                // per measurement child, default 120_000
  maxOldSpaceMb?: number;            // cap the child's old space
  execArgv?: readonly string[];      // extra flags for the measurement child
}

interface PanelSpec {
  id: string;                        // one of PANEL_IDS, or any label when `module` is set
  insertion?: "bulk" | "range-aware";
  runOptimize?: boolean;
  module?: string;                   // any specifier Node can import
  exportName?: string;               // default "createSubject"
}
```

A `WorkloadReport` is `{ workload, memory, timings?, clock?, lostReplicates? }`. Each `MemoryCell` in `memory` carries either a `reading` of `{ bytes, counter, settled, caveat? }` or an `outcome` of `threw`, `timeout`, `died` or `unavailable` with its detail, because a subject that could not finish is a result and not a missing row. Each timing carries `perReplicate`, one median per process with a `null` where that process had no figure, plus `withinRun` and `runToRun`; `clock` says how many pairs the replicates ordered and at what per-pair false positive rate, and `lostReplicates` names any process that produced nothing, since a silent loss is a smaller k than the header claims.

Rendering, all of it pure functions over what `run` returned:

```ts
renderReport(reports): string                 // the whole markdown report
renderMemory(cells, reference?): string       // one workload's memory tables, grouped by counter
renderTimings(timings, clock?): string        // one workload's throughput tables
renderWorkloadShape(workload): string         // a shape's own facts, before any subject
renderMemoryChart(reports, options?): string  // SVG, one panel per counter
```

Workload builders, every one seeded so a run repeats:

```ts
uniform(n, universe, seed = 1): Workload
clustered(clusters, perCluster, universe, seed = 1): Workload
solidRun(n, universe): Workload
dense(fraction, universe, seed = 1): Workload
thinlySpread(n, universe, seed = 1): Workload
defaultWorkloads(): Workload[]
```

### The subject contract

What a module named by `PanelSpec.module` has to export, either as `createSubject(spec)` or directly under `exportName`:

```ts
interface Subject<T> {
  name: string;
  version?: string;
  storage: "typed-array" | "js-heap" | "native" | "wasm" | "mixed";
  build(values: Uint32Array): T;
  has(set: T, value: number): boolean;
  size(set: T): number;
  optimize?(set: T): void;      // the declared compaction stage, which shows in the row
  ownBytes?(set: T): number;    // the library's own per-set accounting
  ownBytesTotal?(): number;     // the library's process-wide counter, read as a delta
  serializedBytes?(set: T): number;
  ops?: SetOps<T>;              // and, or, andNot, xor, cardinality, checksum, each optional
}
```

`storage` is the load-bearing field, because it decides which counter is read. A `native` subject offering neither `ownBytesTotal` nor `ownBytes` is refused rather than measured: no V8 counter can see those bytes, so there is no honest reading to take. Every operation in `ops` returns a value and the harness feeds it to a sink, and any operation may be omitted, which gives an empty cell instead of a subject credited with the fastest time for doing nothing.

### Below the driver

```ts
measureIsolated(request): Promise<IsolatedOutcome>   // one subject, one workload, one forked child
measureBuild(subject, values, options?): Promise<MeasureResult<T>>   // in-process, settled by default
raceOp(op, arms, { rounds?, iterations?, warmup? }): OpTiming[]
containerProfile(workload, assumeRunOptimize?): ContainerProfile
portableSerializedBytes(profile): number
combinatorialBoundBytes(n, universe): number
```

`measureBuild` takes `{ settleGc, warmUp }`, both on by default, and the warm-up applies only to the heap-based counters since compiled code is not an ArrayBuffer. They are switches at all because this harness demonstrates its own failure modes by reproducing them, and a reading taken with either turned off comes back marked rather than clean.

Constants worth naming: `DEFAULT_PANEL`, `PANEL_IDS`, `SORTED_ARRAY_CROSSOVER` (23), `ELIMINATION_MARGIN` (3), `CONTAINER_WIDTH` (65,536), `BITMAP_CONTAINER_BYTES` (8,192), `ARRAY_TO_BITMAP` (4,096), and `SUMMABLE`, the only pair of counters this package will add.

### Command line

```
-w, --workload <spec>    Workload, repeatable. Default: the seven-shape panel.
-p, --panel <spec>       Subject, repeatable, written as the report prints it.
-o, --op <name>          and, or, andNot, xor, cardinality, checksum. Default: and, or.
    --memory-only        Skip the throughput axis.
    --replicates <n>     Separate processes behind each timing. Default: 5.
                         One process prints medians and ranks nothing.
    --out <file>         Write the markdown report here instead of stdout.
    --svg <file>         Also write the memory chart here, one panel per counter.
    --timeout <ms>       Give up on one measurement. Default: 120000.
    --max-old-space <mb> Cap the child's heap, so an OOM is a cell and not a crash.
    --list               Print the workload and subject vocabulary, then exit.
-h, --help               This list.
```

The exit code is part of the interface: 0 when every reading settled, 1 when any did not, 2 for a bad argument. A cell that failed to complete does not fail the run, because the table says so and that is the result. A cell measured without a settled collector does, because the error there has no sign and a scripted run must not treat one as a measurement.

## Known limits, stated rather than hidden

- **The clock is an estimate and the memory axis is not.** A byte count is a function of the workload and comes out the same on a second run; a timing does not. Five separate processes, unanimity or no verdict, and both dispersions printed is what stands in for that, and it is weaker than exactness. Raise `--replicates` before quoting a close pair: at five, unanimity is p = 0.0625 per pair, and a table asking enough questions will hand out a free separation eventually. The report prints how many it expects.
- **Timings are comparable inside one race and nowhere else.** Arms are interleaved within a race and not across races, so an intersection and a union printed in adjacent tables are two runs rather than two columns.
- **There is no live-bytes instrument for wasm.** Those rows report serialized size, a lower bound on the live form and a different quantity from every other live figure in the table.
- **`own-counter` is quantized.** It reports what the allocator handed out, in capacity steps, so one figure covers a range of set sizes and a difference smaller than a step is not resolvable.
- **Only `array-buffers` is exact.** `heap-used` is accurate to a fraction of a percent and not to the byte, and `heap-and-buffers` is no better than its coarser half.
- **Exactness needs a quiet machine.** The counters are process-wide. The child isolates the subject from the harness, not from whatever else the box is running.
- **`--max-old-space` bounds `js-heap` subjects only.** ArrayBuffers are allocated outside the old space and sail straight past the cap, so to bound a typed-array backend, cap the workload instead.
- **The elimination threshold is chosen and not derived.** Rows under 3x the harness's own measured per-call floor are flagged, and the ratio is printed on every row so the line can be moved.
- **The combinatorial floor binds only on uniform draws.** On structured shapes the ratio is omitted rather than printed, because there a real encoding goes under it.
- **`verify:claims` compares, it does not measure.** It walks the memory rows of this README against `docs/REPORT.md` and fails on a disagreement. Regenerating the report is a separate job, and the committed run is memory-only, so the timing figures on this page are not under that check.

## License

MIT
