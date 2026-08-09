# intset-arena

Every memory figure carries the counter that produced it. Figures from different counters measure different quantities and are never ranked against each other.

## thinly spread n=1000 U=1000000000

roughly one member per container, where a sorted array beats a compressed bitmap

- members: 1,000 over a universe of 1,000,000,000
- containers: 998 array containers
- mean members per container: 1.0
- portable encoding: 9,992 bytes
- information floor: 2,671 bytes, and the encoding lands at 3.74x of it

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| sorted-array | 4,000 | 1.50x |
| sparse-typedfastbitset | 128,209,704 | 48000.74x |
| typedfastbitset | 189,646,168 | 71002.09x |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| set | 20,640 | 7.73x |
| bitset | 343,703,792 | 128680.09x |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| roaring/bulk | 43,360 | 16.23x |
| roaring/bulk+runOptimize | 43,360 | 16.23x |
| roaring/range-aware | 43,360 | 16.23x |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 2000 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 9,992 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 50.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| sorted-array | 3.8 | 1.00x | 5.9% | 2.2% | 76x |
| set | 5.5 | 1.46x | 4.3% | 2.3% | 111x |
| roaring-wasm/bulk | 20.8 | 5.48x | 3.5% | 4.1% | 417x |
| roaring/range-aware | 78.7 | 20.72x | 4.7% | 2.8% | 1575x |
| roaring/bulk+runOptimize | 79.1 | 20.82x, not ordered against roaring/range-aware | 4.5% | 1.7% | 1582x |
| roaring/bulk | 80.6 | 21.22x | 3.3% | 2.6% | 1613x |
| sparse-typedfastbitset | 59169.3 | 15570.87x | 6.3% | 2.0% | 1183386x |
| bitset | 71991.4 | 18945.10x | 5.6% | 6.7% | 1439827x |
| typedfastbitset | 89262.1 | 23490.03x | 5.2% | 3.6% | 1785242x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 52.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 24.0 | 1.00x | 16.5% | 5.0% | 460x |
| set | 38.8 | 1.62x | 8.9% | 10.9% | 746x |
| roaring/range-aware | 51.0 | 2.13x | 4.8% | 4.3% | 979x |
| roaring/bulk+runOptimize | 51.6 | 2.15x, not ordered against roaring/range-aware | 3.6% | 6.1% | 991x |
| roaring/bulk | 52.4 | 2.19x, not ordered against roaring/bulk+runOptimize | 7.5% | 5.4% | 1006x |
| sorted-array | 355.3 | 14.83x | 10.2% | 8.8% | 6826x |
| bitset | 73116.9 | 3052.63x | 9.1% | 14.5% | 1404743x |
| sparse-typedfastbitset | 74570.9 | 3113.34x, not ordered against bitset | 6.8% | 4.8% | 1432679x |
| typedfastbitset | 99090.0 | 4137.01x | 4.8% | 4.1% | 1903746x |

> The replicates order **66 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **and**: roaring/range-aware against roaring/bulk, 4 of 5 replicates one way, median ratio 1.02x
> unordered on **or**: bitset against sparse-typedfastbitset, 3 of 5 replicates one way, median ratio 1.02x
> unordered on **or**: roaring/bulk+runOptimize against roaring/bulk, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **or**: roaring/range-aware against roaring/bulk, 4 of 5 replicates one way, median ratio 1.03x

## uniform n=1000 U=1000000000

no structure to exploit, so this is where a compressor should look worst

- members: 1,000 over a universe of 1,000,000,000
- containers: 962 array containers
- mean members per container: 1.0
- portable encoding: 9,704 bytes
- information floor: 2,671 bytes, and the encoding lands at 3.63x of it

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| sorted-array | 4,000 | 1.50x |
| sparse-typedfastbitset | 126,586,528 | 47393.04x |
| typedfastbitset | 144,699,872 | 54174.53x |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| set | 20,640 | 7.73x |
| bitset | 343,701,736 | 128679.32x |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| roaring/bulk | 42,208 | 15.80x |
| roaring/bulk+runOptimize | 42,208 | 15.80x |
| roaring/range-aware | 42,208 | 15.80x |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 2000 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 9,704 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 52.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| sorted-array | 4.0 | 1.00x | 8.9% | 4.7% | 77x |
| set | 5.8 | 1.44x | 2.8% | 2.7% | 111x |
| roaring-wasm/bulk | 21.9 | 5.44x | 11.3% | 4.6% | 420x |
| roaring/bulk+runOptimize | 77.2 | 19.20x | 4.4% | 3.8% | 1484x |
| roaring/range-aware | 78.6 | 19.54x, not ordered against roaring/bulk+runOptimize | 7.1% | 4.4% | 1509x |
| roaring/bulk | 79.5 | 19.76x, not ordered against roaring/range-aware | 4.1% | 3.9% | 1527x |
| sparse-typedfastbitset | 58811.3 | 14626.77x | 4.9% | 8.0% | 1129900x |
| typedfastbitset | 74774.0 | 18596.80x | 9.4% | 8.4% | 1436581x |
| bitset | 76622.7 | 19056.59x, not ordered against typedfastbitset | 13.0% | 14.7% | 1472099x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 50.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 24.2 | 1.00x | 10.3% | 1.6% | 485x |
| set | 40.2 | 1.66x | 10.4% | 5.0% | 804x |
| roaring/bulk+runOptimize | 49.2 | 2.03x | 10.5% | 2.2% | 983x |
| roaring/range-aware | 49.4 | 2.04x, not ordered against roaring/bulk+runOptimize | 6.0% | 1.3% | 988x |
| roaring/bulk | 51.4 | 2.12x, not ordered against roaring/range-aware | 12.7% | 3.8% | 1029x |
| sorted-array | 346.0 | 14.27x | 7.7% | 6.7% | 6919x |
| bitset | 65671.1 | 2709.25x | 12.7% | 7.7% | 1313422x |
| sparse-typedfastbitset | 73532.2 | 3033.56x | 3.6% | 11.7% | 1470645x |
| typedfastbitset | 76684.7 | 3163.61x, not ordered against sparse-typedfastbitset | 4.1% | 8.3% | 1533694x |

> The replicates order **66 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: typedfastbitset against bitset, 3 of 5 replicates one way, median ratio 1.06x
> unordered on **and**: roaring/range-aware against roaring/bulk, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **and**: roaring/bulk+runOptimize against roaring/range-aware, 4 of 5 replicates one way, median ratio 1.02x
> unordered on **or**: roaring/bulk+runOptimize against roaring/range-aware, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: sparse-typedfastbitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.03x

## uniform n=100000 U=10000000

no structure to exploit, so this is where a compressor should look worst

- members: 99,499 over a universe of 10,000,000
- containers: 153 array containers
- mean members per container: 650.3
- portable encoding: 200,230 bytes
- information floor: 100,575 bytes, and the encoding lands at 1.99x of it

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| sorted-array | 397,996 | 3.96x |
| sparse-typedfastbitset | 1,786,000 | 17.76x |
| typedfastbitset | 2,338,312 | 23.25x |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| set | 2,621,600 | 26.07x |
| bitset | 2,649,688 | 26.35x |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| roaring/bulk | 240,128 | 2.39x |
| roaring/bulk+runOptimize | 240,128 | 2.39x |
| roaring/range-aware | 241,664 | 2.40x |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 198998 bytes
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 200252 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 200,230 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 60.5 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk | 100.8 | 1.00x | 3.2% | 2.0% | 1668x |
| roaring/bulk+runOptimize | 105.5 | 1.05x | 4.1% | 1.2% | 1745x |
| roaring/range-aware | 110.1 | 1.09x | 3.7% | 1.9% | 1821x |
| roaring-wasm/bulk | 122.0 | 1.21x | 3.1% | 1.1% | 2018x |
| sorted-array | 358.2 | 3.55x | 26.4% | 1.1% | 5926x |
| bitset | 869.1 | 8.62x | 18.7% | 3.7% | 14377x |
| sparse-typedfastbitset | 904.5 | 8.97x | 9.3% | 2.4% | 14963x |
| typedfastbitset | 1187.0 | 11.77x | 10.9% | 4.4% | 19636x |
| set | 2218.9 | 22.01x | 9.6% | 2.1% | 36706x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 52.1 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 124.2 | 1.00x | 6.2% | 3.9% | 2385x |
| roaring/bulk | 129.4 | 1.04x | 2.6% | 2.0% | 2483x |
| roaring/bulk+runOptimize | 134.5 | 1.08x | 3.2% | 1.7% | 2581x |
| roaring/range-aware | 138.4 | 1.11x | 3.6% | 1.7% | 2656x |
| bitset | 1040.6 | 8.38x | 7.5% | 6.3% | 19972x |
| sparse-typedfastbitset | 1092.7 | 8.80x, not ordered against bitset | 1.3% | 0.5% | 20973x |
| typedfastbitset | 1273.7 | 10.25x | 1.8% | 0.9% | 24448x |
| sorted-array | 1468.5 | 11.82x | 6.6% | 4.0% | 28186x |
| set | 6981.5 | 56.19x | 1.9% | 3.3% | 134001x |

> The replicates order **71 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **or**: bitset against sparse-typedfastbitset, 4 of 5 replicates one way, median ratio 1.05x

## uniform n=1000000 U=10000000

no structure to exploit, so this is where a compressor should look worst

- members: 951,779 over a universe of 10,000,000
- containers: mixed: 0% array, 100% bitmap by members, across 153 containers
- mean members per container: 6220.8 (a summary only: the representation is chosen per container)
- portable encoding: 1,253,862 bytes
- information floor: 566,900 bytes, and the encoding lands at 2.21x of it

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| typedfastbitset | 1,376,248 | 2.43x |
| sparse-typedfastbitset | 1,540,088 | 2.72x |
| sorted-array | 3,807,116 | 6.72x |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| bitset | 2,649,688 | 4.67x |
| set | 20,971,680 | 36.99x |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| roaring/bulk | 1,259,056 | 2.22x |
| roaring/bulk+runOptimize | 1,259,056 | 2.22x |
| roaring/range-aware | 1,259,056 | 2.22x |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 1252630 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 1,253,862 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 75.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 553.2 | 1.00x | 8.3% | 6.1% | 7375x |
| roaring/bulk+runOptimize | 564.4 | 1.02x, not ordered against roaring/range-aware | 6.5% | 3.5% | 7526x |
| roaring/bulk | 601.6 | 1.09x | 6.0% | 4.4% | 8022x |
| typedfastbitset | 701.1 | 1.27x | 2.0% | 1.8% | 9348x |
| sparse-typedfastbitset | 804.7 | 1.45x | 9.4% | 7.2% | 10729x |
| bitset | 1050.4 | 1.90x | 9.6% | 3.2% | 14005x |
| roaring-wasm/bulk | 2217.2 | 4.01x | 1.2% | 2.2% | 29563x |
| sorted-array | 4071.3 | 7.36x | 8.4% | 2.6% | 54284x |
| set | 44622.3 | 80.67x | 7.1% | 16.5% | 594963x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 81.3 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk+runOptimize | 167.3 | 1.00x | 24.9% | 20.0% | 2059x |
| roaring/bulk | 186.1 | 1.11x, not ordered against roaring/bulk+runOptimize | 28.2% | 15.6% | 2290x |
| roaring/range-aware | 635.6 | 3.80x | 30.4% | 24.3% | 7823x |
| typedfastbitset | 770.9 | 4.61x | 6.2% | 3.3% | 9487x |
| bitset | 818.2 | 4.89x, not ordered against typedfastbitset | 12.9% | 6.6% | 10071x |
| sparse-typedfastbitset | 1101.4 | 6.58x | 5.8% | 6.0% | 13556x |
| roaring-wasm/bulk | 1738.4 | 10.39x | 2.2% | 2.5% | 21396x |
| sorted-array | 15396.4 | 92.05x | 10.4% | 6.0% | 189494x |
| set | 128784.8 | 769.93x | 6.9% | 12.2% | 1585044x |

> The replicates order **69 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.04x
> unordered on **or**: roaring/bulk+runOptimize against roaring/bulk, 3 of 5 replicates one way, median ratio 1.04x
> unordered on **or**: typedfastbitset against bitset, 4 of 5 replicates one way, median ratio 1.05x

## clustered 1000x1000 U=10000000

contiguous blocks, which a run container stores in a handful of bytes

- members: 949,124 over a universe of 10,000,000
- containers: 153 run containers
- mean members per container: 6203.4
- portable encoding: 5,234 bytes
- information floor: 565,821 bytes, NOT APPLICABLE here. A real encoding of this set takes 5,234 bytes, below the floor, which is possible because the floor bounds the average over all subsets of this size and not this one. Ratios against it are omitted.

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes |
|---|---|
| typedfastbitset | 1,446,856 |
| sparse-typedfastbitset | 1,446,856 |
| sorted-array | 3,796,496 |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes |
|---|---|
| bitset | 2,649,680 |
| set | 20,971,680 |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring/bulk+runOptimize | 10,240 |
| roaring/range-aware | 10,528 |
| roaring/bulk | 1,218,096 |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 3986 bytes
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 1193806 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 1,195,038 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 75.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 11.9 | 1.00x | 5.1% | 3.9% | 159x |
| roaring/bulk+runOptimize | 12.1 | 1.01x | 3.4% | 3.3% | 161x |
| roaring/bulk | 231.7 | 19.42x | 19.9% | 4.5% | 3090x |
| bitset | 686.9 | 57.55x | 7.0% | 5.6% | 9159x |
| typedfastbitset | 779.7 | 65.33x | 3.0% | 1.4% | 10396x |
| sparse-typedfastbitset | 780.9 | 65.43x, not ordered against typedfastbitset | 5.1% | 2.6% | 10412x |
| roaring-wasm/bulk | 1553.3 | 130.14x | 3.4% | 1.3% | 20710x |
| sorted-array | 8860.4 | 742.36x | 15.1% | 3.7% | 118138x |
| set | 99399.7 | 8328.14x | 6.8% | 4.7% | 1325329x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 66.7 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 14.2 | 1.00x | 5.4% | 3.1% | 212x |
| roaring/bulk+runOptimize | 14.2 | 1.00x, not ordered against roaring/range-aware | 7.3% | 5.8% | 213x |
| roaring/bulk | 529.0 | 37.38x | 9.0% | 3.4% | 7938x |
| bitset | 629.9 | 44.51x | 24.6% | 31.2% | 9451x |
| typedfastbitset | 809.9 | 57.23x, not ordered against bitset | 2.2% | 1.8% | 12152x |
| sparse-typedfastbitset | 1001.6 | 70.78x | 5.2% | 2.6% | 15028x |
| roaring-wasm/bulk | 1807.0 | 127.68x | 6.1% | 7.2% | 27111x |
| sorted-array | 9167.2 | 647.76x | 11.5% | 7.1% | 137542x |
| set | 83428.2 | 5895.11x | 13.5% | 7.5% | 1251736x |

> The replicates order **69 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: typedfastbitset against sparse-typedfastbitset, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **or**: roaring/range-aware against roaring/bulk+runOptimize, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: bitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.29x

## solid run n=1000000 U=10000000

the degenerate best case, where a ratio against a combinatorial bound stops meaning anything

- members: 1,000,000 over a universe of 10,000,000
- containers: 16 run containers
- mean members per container: 62500.0
- portable encoding: 230 bytes
- information floor: 586,243 bytes, NOT APPLICABLE here. A real encoding of this set takes 230 bytes, below the floor, which is possible because the floor bounds the average over all subsets of this size and not this one. Ratios against it are omitted.

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes |
|---|---|
| typedfastbitset | 163,832 |
| sparse-typedfastbitset | 163,832 |
| sorted-array | 4,000,000 |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes |
|---|---|
| bitset | 349,504 |
| set | 20,971,680 |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring/bulk+runOptimize | 1,008 |
| roaring/range-aware | 1,024 |
| roaring/bulk | 131,824 |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 96 bytes
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 131072 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 131,208 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 73.0 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 1.1 | 1.00x | 6.4% | 2.6% | 16x |
| roaring/bulk+runOptimize | 1.2 | 1.08x | 6.4% | 4.9% | 17x |
| roaring/bulk | 20.2 | 17.57x | 29.2% | 9.3% | 276x |
| typedfastbitset | 72.9 | 63.49x | 46.5% | 14.3% | 999x |
| sparse-typedfastbitset | 78.4 | 68.28x, not ordered against typedfastbitset | 31.7% | 15.0% | 1075x |
| bitset | 159.6 | 139.00x | 118.7% | 101.1% | 2187x |
| roaring-wasm/bulk | 189.4 | 165.00x, not ordered against bitset | 4.0% | 2.9% | 2596x |
| sorted-array | 8612.8 | 7502.75x | 12.6% | 12.3% | 118064x |
| set | 108300.4 | 94342.45x | 13.0% | 8.3% | 1484584x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 60.4 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 1.1 | 1.00x | 4.0% | 2.5% | 19x |
| roaring/bulk+runOptimize | 1.3 | 1.13x | 10.5% | 4.6% | 21x |
| roaring/bulk | 20.5 | 17.83x | 37.8% | 13.3% | 339x |
| typedfastbitset | 95.3 | 83.01x | 16.6% | 3.4% | 1578x |
| sparse-typedfastbitset | 106.8 | 93.01x | 2.4% | 4.0% | 1768x |
| bitset | 170.3 | 148.36x | 15.5% | 5.4% | 2820x |
| roaring-wasm/bulk | 191.0 | 166.43x | 3.3% | 10.0% | 3163x |
| sorted-array | 9717.0 | 8464.99x | 19.5% | 8.1% | 160877x |
| set | 97275.1 | 84741.79x | 9.4% | 3.3% | 1610515x |

> The replicates order **70 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: sparse-typedfastbitset against typedfastbitset, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **and**: bitset against roaring-wasm/bulk, 4 of 5 replicates one way, median ratio 1.18x

## dense 50% U=1000000

high density, where the compressed representations should lose and must be shown losing

- members: 500,010 over a universe of 1,000,000
- containers: 16 bitmap containers
- mean members per container: 31250.6
- portable encoding: 131,208 bytes
- information floor: 124,999 bytes, and the encoding lands at 1.05x of it

### memory

**array-buffers**: live bytes, integer-exact. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| sparse-typedfastbitset | 139,256 | 1.11x |
| typedfastbitset | 163,832 | 1.31x |
| sorted-array | 2,000,040 | 16.00x |

**heap-used**: live bytes, accurate to a fraction of a percent but not to the byte. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| bitset | 349,504 | 2.80x |
| set | 10,485,920 | 83.89x |
> built once and discarded before this reading, so it is the set and not the first-call compilation of the code that builds it

**own-counter**: live bytes as the library's own allocator reports them, quantized to capacity steps. Comparable within this group only.

| subject | bytes | vs floor |
|---|---|---|
| roaring/bulk | 131,824 | 1.05x |
| roaring/bulk+runOptimize | 131,824 | 1.05x |
| roaring/range-aware | 131,824 | 1.05x |
> allocator delta, which moves in capacity steps rather than continuously, so differences smaller than one step are not resolvable; container payload alone is 131072 bytes

**serialized-size**: bytes a write to disk would occupy, which is a different quantity from what is held. Comparable within this group only.

| subject | bytes |
|---|---|
| roaring-wasm/bulk | 131,208 |
> no live-bytes instrument exists for linear memory, so this is the serialized size, a lower bound on the live form; the process reserves 20840448 bytes of linear memory in total and did not grow building this set

### throughput

Arms are interleaved within a race and not across races, so a figure is comparable to the others **in its own table** and to nothing else. Reading one operation as cheaper than another across these tables is not a comparison this harness made.

Each workload's races now run in their own processes, which removes a bias this report used to carry and describe. When every workload was timed in one process, one measured late inherited the heap the earlier ones left, and that did not fall equally on every subject: on identical code, a pure-JavaScript arm read 75.6 us with its workload placed first and 191.0 us placed third, while the native arm beside it moved from 10.3 to 11.4. Settling the collector between workloads did not recover it. A replicate is a fresh process that times one workload and exits, so position in the panel no longer buys a subject anything.

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 66.7 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 16.9 | 1.00x | 50.3% | 30.0% | 253x |
| roaring/bulk | 18.0 | 1.07x, not ordered against roaring/range-aware | 44.1% | 35.8% | 270x |
| roaring/bulk+runOptimize | 20.7 | 1.23x, not ordered against roaring/bulk | 52.5% | 28.9% | 311x |
| sparse-typedfastbitset | 74.5 | 4.41x | 44.9% | 13.6% | 1118x |
| typedfastbitset | 83.5 | 4.95x, not ordered against sparse-typedfastbitset | 44.5% | 17.0% | 1253x |
| bitset | 128.1 | 7.59x | 53.1% | 6.7% | 1922x |
| roaring-wasm/bulk | 190.0 | 11.25x | 7.1% | 2.1% | 2850x |
| sorted-array | 3629.1 | 214.93x | 19.5% | 12.9% | 54450x |
| set | 37449.5 | 2217.86x | 12.2% | 11.2% | 561883x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 60.5 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk+runOptimize | 21.8 | 1.00x | 77.0% | 32.8% | 360x |
| roaring/bulk | 23.9 | 1.10x, not ordered against roaring/bulk+runOptimize | 73.2% | 43.0% | 396x |
| roaring/range-aware | 25.5 | 1.17x, not ordered against roaring/bulk | 79.6% | 24.4% | 421x |
| sparse-typedfastbitset | 89.4 | 4.11x | 6.6% | 1.1% | 1479x |
| typedfastbitset | 96.0 | 4.41x | 7.3% | 2.6% | 1589x |
| bitset | 164.4 | 7.56x | 51.9% | 5.9% | 2720x |
| roaring-wasm/bulk | 186.5 | 8.57x | 1.7% | 3.9% | 3085x |
| sorted-array | 7165.7 | 329.36x | 10.4% | 5.3% | 118539x |
| set | 54368.1 | 2498.96x | 9.4% | 8.0% | 899389x |

> The replicates order **66 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast, so a table this size expects 4.50 separations by chance alone. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/bulk against roaring/bulk+runOptimize, 3 of 5 replicates one way, median ratio 1.29x
> unordered on **and**: roaring/bulk against roaring/range-aware, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 3 of 5 replicates one way, median ratio 1.22x
> unordered on **and**: sparse-typedfastbitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.12x
> unordered on **or**: roaring/bulk+runOptimize against roaring/bulk, 3 of 5 replicates one way, median ratio 1.19x
