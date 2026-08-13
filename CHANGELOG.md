# Changelog

## 0.3.1

**The sign test's footnote overstated its own multiplicity.** It said a table of this size "expects N separations by chance alone". That is the count under the COMPLETE null, meaning if no pair in the table actually differed, and most pairs in a real panel do differ. So the figure is a ceiling on how many of the separations are noise, not a forecast of how many are, and stating it flatly claimed more than the arithmetic supports.

It now says which it is, and prints the replicate count that would put that ceiling under one, because on a wide panel the honest answer to a close pair is more processes rather than a closer reading of the medians. `cache-arena` 0.5.0 says the same thing the same way; the two harnesses had drifted apart on a sentence they should share.

No measurement changed. `docs/REPORT.md` is regenerated because the tool that writes it changed, and a committed artifact that no longer matches its own generator is the drift this package spends `verify:claims` on.

## 0.3.0

**The throughput axis runs in five separate processes and refuses to rank a pair they disagree about.** Until now it timed everything in one process and printed a min-to-max spread across rounds. That spread varies only what a single process can vary, and what a process cannot vary is most of what moves, so the most flattering dispersion available was standing where the uncertainty of the figure beside it should have been.

A replicate is a separate process with its own JIT history and its own moment in time, which is what a reader gets by running the command again. They run sequentially, because replicates in parallel compete for the same cores and are slower together, which is the one thing pairing cannot correct for. Two subjects are called apart only when every replicate agreed on the direction: under the null that they are equally fast each replicate is a coin flip, so unanimity across k has p = 2^(1-k), which is 0.0625 at five.

That rule earns its place immediately. On `uniform n=2000 U=100000`, `set` and `typedfastbitset` came out in **opposite orders on two consecutive runs of the same command**, at median gaps of 1.01x and 1.06x, and the sign test declined both times. The old report would have named a winner twice and a different one each time. A row the replicates could not order now says so in its own cell, not only in a note underneath, because a reader scanning a sorted column does not read notes.

Every table carries two dispersion columns, `within` and `run to run`, and neither bounds the other: on the panel's own output one subject read 14.8% within and 7.3% across while its neighbour read 3.3% and 2.5%. They are not one quantity measured twice.

**This closes the defect the report used to print about itself.** Every workload's races shared one process, so a workload measured late inherited the heap the earlier ones left, and that did not fall equally: identical code read 75.6 microseconds with its workload placed first and 191.0 placed third. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything. The paragraph announcing the bias is gone because the bias is.

**A run that times nothing now says why.** It did not: the built binary shipped without `timing-entry` in the bundle, every child died on startup, and the report came out with no throughput section and no reason, indistinguishable from `--memory-only`. The entry point is in the build, an empty axis is reported as a failure rather than as a decision, and each lost replicate is named with its cause.

The cost is real and worth stating: the throughput axis takes about five times as long, and regenerating `docs/REPORT.md` over the full panel is a job measured in tens of minutes. `--replicates` is the lever, and one process is allowed for a fast local loop, where the report says plainly that it has ordered nothing.

New API: `timeAcrossProcesses`, `poolReplicates`, `pairwise`, `separate`, `fingerprint`, `timingsFor`, `DEFAULT_REPLICATES`, and the `ReplicatedTiming`, `ClockSummary` and `Separation` types. `OpTiming` gains `samples`, the per-round figures a parent needs in order to pair anything. `WorkloadReport` gains `clock` and `lostReplicates`.

## 0.2.4

Documentation. Adds an API section and collects the limits where a reader finds them, the one-process throughput bias in particular.

## 0.2.3

**Two figures in the README did not reproduce on the machine the README names.** `Set` on the thin workload was printed as 31,216 bytes and the tool reads 20,640, a 51% overstatement; `bitset` on the dense one was printed as 378,752 against a real 349,504. Both were heap-used rows, on the counter the README's own table calls accurate to a fraction of a percent. Corrected from a fresh run.

They survived because nothing could disagree with them: the tables were transcribed by hand from a run that was never committed. That run is committed now at `docs/REPORT.md`, which also ships in the tarball, and `npm run verify:claims` walks every memory figure in the README and demands the report agree. It was checked against the original defect and it catches it. `prepublishOnly` runs it.

**The README was silent about a defect the tool itself declares.** All throughput races share one process, so a multi-workload run is biased toward subjects allocating outside the V8 heap: identical code measured 75.6 microseconds in one position and 191.0 in another. The changelog said so and the page a reader lands on did not. It does now, next to the timing numbers it affects.

Also: `DEFAULT_PANEL` never containing a package by this harness's author was true and untested, which is one careless import away from being false in silence. There is a test. And `.gitignore` still carried `cache-arena-report/`, a copy-paste from the sibling package, while this tool's own output directory was not ignored.

## 0.2.2

- **KNOWN DEFECT now printed on every multi-workload report, because it is real and not yet fixed.** The throughput races for all workloads share one process, so a workload measured late inherits the heap the earlier ones left, and that cost does not fall equally on every subject. Identical code, same subject, same workload: a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it went 10.3 to 11.4. Settling the collector between workloads does not recover it, so the state is heap growth and compilation rather than garbage. Until each workload's race gets its own process the way each memory cell already does, a multi-workload run is biased toward subjects that allocate outside the V8 heap, and only a single-workload run gives an unbiased throughput figure.

- **The warm-up introduced the failure the warm-up was supposed to prevent, and this closes it.** Building once and discarding leaves that build's bytes alive until the collector takes them, and three fixed passes did not always take 131,072 bytes of external backing store. The collection then landed inside the measurement window and freed exactly as much as the measured build had just allocated, so the counter read a net **zero** for sixteen bitmap containers: one cell printed 2,304 bytes for a set occupying 131,072, with the same subject on two other insertion paths printing 131,072 correctly in the rows beside it. Three answers under one protocol is a window that is not quiescent, not a subject that varies. The pre-measurement settle is now a fixed point on the counter about to be read rather than a fixed number of passes, and a reading taken from a window that never went quiet says NOT QUIESCENT on the cell.

## 0.2.1

- **Throughput rows are labeled by the panel spec, not by the subject's self-reported name.** A subject names itself, and two panel entries can resolve to the same name while being genuinely different arms: two builds of one package raced against each other, one library at two versions, a module under two configurations it does not reflect in its name. The report was printing two rows under one label, which is worse than not running the comparison, because it still looks like a result. Found on the first A/B run anyone attempted with this harness. The memory tables were already labeled this way, so the two tables now line up as a side effect.

## 0.2.0

Two measurement errors and one closed door, all three found by pointing the arena at a subject it had never seen.

- **`mixed` storage and the `heap-and-buffers` counter.** A pure-JavaScript container model keeps its payload in typed arrays and its per-container bookkeeping in ordinary objects, so no single counter sees the set. Filed under one anyway it does not read approximately: ten thousand values spread over a billion land in ten thousand blocks of one or two members, V8 keeps a small typed array's 216-byte wrapper on the heap and allocates no backing store worth counting, and `arrayBuffers` reports **zero** for a set costing 2.25 MB. This is the one sum the package permits and it is argued rather than assumed: the two counters cover disjoint regions and are read as deltas across the same settled window. It is not exact and says so.
- **Heap readings no longer charge a subject for the code that builds it.** The first call through a build path compiles it and installs its inline caches, all of which land on the heap and survive a collection. The same million-value set read 94,536 bytes on the first build in a process and 1,992 on the second, and the arena had been printing 91,736 for that cell. The cost is **fixed**, which is why it hid: 2.46x the true figure for the smallest set and 1.01x for the largest, so it slandered whichever subject was holding the least, which in an arena for compressed sets is the subject that is winning. Heap-based readings now build once and throw that away first. `array-buffers` is untouched, since compiled code is not an ArrayBuffer.
- **The counter's own drift is measured rather than assumed**, in the same process, immediately before the reading. A figure inside a small multiple of it is reported as not resolvable instead of being printed to the byte.
- **The throughput tables now say what they are not.** Arms are interleaved within a race and not across races, so two operations timed one after another are not comparable. Believing otherwise cost an afternoon: a subject read 115 us for intersection and 423 for union in adjacent tables, which looks like a defect in the union path, and interleaved properly its four operations all landed between 358 and 390.
- **Subjects the arena has never heard of can enter it.** A panel spec can name any module Node can import, measured under the same protocol. The built-in panel is the field as it stood, not a claim that the field is closed, and a benchmark only its author can add subjects to is a leaderboard. It is also the only honest way for me to weigh my own libraries here: a harness that ships its author's package in the default panel has become an advertisement, so mine walk in from outside like anyone else's.

## 0.1.0

First release.

- **Memory measured per storage class, with the counter named in every cell.** `array-buffers` for typed arrays, `heap-used` for the JS heap, the library's own accounting for a native addon, serialized size for wasm where no live-bytes instrument exists. Figures from different counters are reported in separate groups and never ranked against each other.
- **One process per measurement.** The counters are process-wide, so exactness is a property of an isolated child rather than of the counter. Inside a test runner the same reading came out 169 bytes over with the runner idle.
- **The collector is settled around every reading**, and a reading taken without settling is marked and refused for ranking. Skipping it does not simply overstate: the same build read 1.50x, 2.00x and 0.95x of truth on different runs, so the error has no sign.
- **A container cost model derived from the format**, not guessed: array at 2 bytes per member, bitmap at 8,192 flat, run at 4 bytes per run plus a 2-byte header. It predicts roaring's container counts and its portable serialized size byte for byte across the workload panel.
- **The information-theoretic floor is used only where it binds.** `log2(C(u,n))` bounds the average over all subsets of a size, not any individual one, so on structured data a real encoding goes under it and the ratio is omitted rather than printed.
- **Throughput timed with arms interleaved inside every round**, reported as medians with their spread, every result consumed into a sink, and every row given as a multiple of the harness's own measured per-call floor.
- **A workload panel that includes the shapes where compressed representations lose**, because a benchmark that never visits the region where its subject loses is advertising.
- CLI, markdown report, and an SVG chart that survives a README renderer.
