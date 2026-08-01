# Changelog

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
