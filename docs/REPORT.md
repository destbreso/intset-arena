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
| sorted-array | 3.7 | 1.00x | 3.1% | 0.5% | 75x |
| set | 5.6 | 1.48x | 3.7% | 3.0% | 111x |
| roaring-wasm/bulk | 20.2 | 5.40x | 2.9% | 0.8% | 404x |
| roaring/range-aware | 79.0 | 21.12x | 3.0% | 1.3% | 1579x |
| roaring/bulk+runOptimize | 79.2 | 21.17x, not ordered against roaring/range-aware | 2.9% | 0.9% | 1583x |
| roaring/bulk | 80.0 | 21.38x, not ordered against roaring/bulk+runOptimize | 2.5% | 1.3% | 1599x |
| sparse-typedfastbitset | 57071.1 | 15261.28x | 1.1% | 2.3% | 1141422x |
| bitset | 59892.4 | 16015.71x | 3.3% | 4.3% | 1197847x |
| typedfastbitset | 83785.5 | 22404.94x | 2.0% | 3.9% | 1675710x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 43.8 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 22.1 | 1.00x | 7.5% | 4.7% | 505x |
| set | 35.6 | 1.61x | 5.7% | 2.2% | 813x |
| roaring/bulk+runOptimize | 46.7 | 2.11x | 3.5% | 1.6% | 1067x |
| roaring/bulk | 47.0 | 2.12x, not ordered against roaring/bulk+runOptimize | 3.4% | 2.4% | 1074x |
| roaring/range-aware | 47.8 | 2.16x, not ordered against roaring/bulk | 3.0% | 1.5% | 1092x |
| sorted-array | 322.7 | 14.60x | 4.1% | 4.8% | 7377x |
| bitset | 63390.4 | 2867.53x | 2.5% | 18.2% | 1448923x |
| sparse-typedfastbitset | 71842.5 | 3249.87x, not ordered against bitset | 1.7% | 3.6% | 1642114x |
| typedfastbitset | 90758.4 | 4105.55x | 1.6% | 1.7% | 2074478x |

> The replicates order **66 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 66 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/bulk+runOptimize against roaring/bulk, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **and**: roaring/range-aware against roaring/bulk, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: bitset against sparse-typedfastbitset, 4 of 5 replicates one way, median ratio 1.13x
> unordered on **or**: roaring/bulk+runOptimize against roaring/bulk, 4 of 5 replicates one way, median ratio 1.01x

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

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 47.9 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| sorted-array | 3.7 | 1.00x | 4.7% | 0.5% | 78x |
| set | 5.4 | 1.44x | 2.4% | 1.7% | 113x |
| roaring-wasm/bulk | 19.6 | 5.25x | 2.3% | 1.4% | 409x |
| roaring/range-aware | 76.8 | 20.55x | 3.1% | 1.0% | 1604x |
| roaring/bulk | 77.8 | 20.81x | 3.7% | 1.1% | 1624x |
| roaring/bulk+runOptimize | 78.2 | 20.94x, not ordered against roaring/bulk | 3.7% | 1.8% | 1634x |
| sparse-typedfastbitset | 55830.4 | 14937.89x | 1.1% | 1.9% | 1165561x |
| bitset | 62631.0 | 16757.45x | 1.5% | 1.3% | 1307536x |
| typedfastbitset | 64783.6 | 17333.41x, not ordered against bitset | 2.3% | 2.7% | 1352476x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 45.8 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 22.6 | 1.00x | 7.5% | 2.6% | 494x |
| set | 35.7 | 1.58x | 10.1% | 7.9% | 779x |
| roaring/bulk+runOptimize | 45.2 | 2.00x | 1.7% | 2.2% | 986x |
| roaring/range-aware | 46.0 | 2.03x, not ordered against roaring/bulk+runOptimize | 3.1% | 1.7% | 1003x |
| roaring/bulk | 46.3 | 2.05x, not ordered against roaring/range-aware | 3.5% | 1.2% | 1011x |
| sorted-array | 304.4 | 13.46x | 6.0% | 2.4% | 6647x |
| bitset | 52945.7 | 2340.79x | 6.4% | 3.0% | 1156019x |
| sparse-typedfastbitset | 70642.8 | 3123.20x | 1.6% | 2.3% | 1542419x |
| typedfastbitset | 70870.2 | 3133.25x, not ordered against sparse-typedfastbitset | 1.0% | 1.7% | 1547385x |

> The replicates order **65 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 65 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: bitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.03x
> unordered on **and**: roaring/bulk against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.01x
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: roaring/bulk+runOptimize against roaring/range-aware, 3 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: sparse-typedfastbitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.01x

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
| roaring/bulk | 102.8 | 1.00x | 3.3% | 2.0% | 1701x |
| roaring/bulk+runOptimize | 105.0 | 1.02x | 3.9% | 0.8% | 1737x |
| roaring/range-aware | 108.5 | 1.05x, not ordered against roaring/bulk+runOptimize | 3.5% | 2.2% | 1794x |
| roaring-wasm/bulk | 122.2 | 1.19x | 3.6% | 2.4% | 2021x |
| sorted-array | 356.2 | 3.46x | 27.6% | 2.1% | 5893x |
| bitset | 855.5 | 8.32x | 18.6% | 1.3% | 14152x |
| sparse-typedfastbitset | 888.9 | 8.64x | 10.2% | 2.1% | 14705x |
| typedfastbitset | 1187.7 | 11.55x | 11.5% | 3.6% | 19648x |
| set | 2247.7 | 21.85x | 7.8% | 2.6% | 37183x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 54.1 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring-wasm/bulk | 121.0 | 1.00x | 7.1% | 1.5% | 2234x |
| roaring/bulk | 125.0 | 1.03x | 4.9% | 2.4% | 2309x |
| roaring/bulk+runOptimize | 129.7 | 1.07x | 3.3% | 1.3% | 2395x |
| roaring/range-aware | 132.6 | 1.10x | 2.3% | 1.1% | 2449x |
| bitset | 1023.5 | 8.46x | 5.7% | 1.1% | 18900x |
| sparse-typedfastbitset | 1075.6 | 8.89x | 1.3% | 0.9% | 19864x |
| typedfastbitset | 1258.5 | 10.40x | 1.3% | 0.6% | 23241x |
| sorted-array | 1394.3 | 11.52x | 7.5% | 8.2% | 25749x |
| set | 6691.0 | 55.30x | 1.6% | 1.5% | 123563x |

> The replicates order **71 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 71 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/bulk+runOptimize against roaring/range-aware, 4 of 5 replicates one way, median ratio 1.04x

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

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 68.8 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 533.8 | 1.00x | 8.6% | 4.4% | 7764x |
| roaring/bulk+runOptimize | 550.7 | 1.03x, not ordered against roaring/range-aware | 6.6% | 2.0% | 8010x |
| roaring/bulk | 583.1 | 1.09x | 4.1% | 2.2% | 8481x |
| typedfastbitset | 678.5 | 1.27x | 1.9% | 0.5% | 9869x |
| sparse-typedfastbitset | 761.5 | 1.43x | 3.0% | 0.9% | 11076x |
| bitset | 994.4 | 1.86x | 2.6% | 1.1% | 14464x |
| roaring-wasm/bulk | 2214.1 | 4.15x | 1.4% | 1.3% | 32205x |
| sorted-array | 4019.8 | 7.53x | 1.4% | 0.4% | 58470x |
| set | 42265.9 | 79.18x | 5.1% | 3.0% | 614777x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 77.1 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk | 129.3 | 1.00x | 6.4% | 4.1% | 1677x |
| roaring/bulk+runOptimize | 136.9 | 1.06x | 5.1% | 1.3% | 1776x |
| roaring/range-aware | 419.3 | 3.24x | 4.2% | 4.9% | 5438x |
| bitset | 715.6 | 5.53x | 5.8% | 3.5% | 9281x |
| typedfastbitset | 728.8 | 5.64x, not ordered against bitset | 1.1% | 1.5% | 9453x |
| sparse-typedfastbitset | 1045.9 | 8.09x | 2.4% | 1.1% | 13565x |
| roaring-wasm/bulk | 1686.1 | 13.04x | 1.8% | 1.1% | 21869x |
| sorted-array | 12557.1 | 97.12x | 6.1% | 1.4% | 162868x |
| set | 97318.2 | 752.71x | 6.4% | 3.0% | 1262233x |

> The replicates order **70 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 70 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.01x
> unordered on **or**: bitset against typedfastbitset, 4 of 5 replicates one way, median ratio 1.02x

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

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 70.8 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 11.2 | 1.00x | 4.0% | 2.7% | 158x |
| roaring/bulk+runOptimize | 11.4 | 1.02x, not ordered against roaring/range-aware | 3.2% | 1.1% | 160x |
| roaring/bulk | 194.1 | 17.34x | 4.4% | 5.2% | 2742x |
| bitset | 613.3 | 54.79x | 2.7% | 2.2% | 8663x |
| typedfastbitset | 729.8 | 65.19x | 2.0% | 0.8% | 10307x |
| sparse-typedfastbitset | 742.3 | 66.31x, not ordered against typedfastbitset | 2.9% | 2.0% | 10485x |
| roaring-wasm/bulk | 1478.7 | 132.10x | 0.8% | 0.9% | 20886x |
| sorted-array | 6632.5 | 592.52x | 2.7% | 2.2% | 93680x |
| set | 75181.1 | 6716.35x | 2.0% | 3.5% | 1061880x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 58.4 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 13.1 | 1.00x | 2.3% | 0.9% | 225x |
| roaring/bulk+runOptimize | 13.3 | 1.01x | 3.4% | 0.5% | 228x |
| roaring/bulk | 486.1 | 37.08x | 2.4% | 2.3% | 8331x |
| bitset | 581.3 | 44.34x | 4.8% | 2.4% | 9962x |
| typedfastbitset | 767.3 | 58.54x | 1.0% | 0.8% | 13150x |
| sparse-typedfastbitset | 928.7 | 70.85x | 1.5% | 0.7% | 15916x |
| roaring-wasm/bulk | 1744.4 | 133.08x | 1.1% | 1.0% | 29896x |
| sorted-array | 7686.3 | 586.37x | 2.8% | 2.3% | 131727x |
| set | 64549.4 | 4924.32x | 4.7% | 1.7% | 1106246x |

> The replicates order **70 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 70 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: typedfastbitset against sparse-typedfastbitset, 4 of 5 replicates one way, median ratio 1.01x
> unordered on **and**: roaring/range-aware against roaring/bulk+runOptimize, 4 of 5 replicates one way, median ratio 1.02x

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

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 68.8 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 1.1 | 1.00x | 3.7% | 3.4% | 16x |
| roaring/bulk+runOptimize | 1.2 | 1.04x | 3.6% | 2.2% | 17x |
| roaring/bulk | 10.3 | 9.19x | 8.4% | 13.9% | 150x |
| sparse-typedfastbitset | 64.1 | 57.09x | 31.2% | 7.9% | 932x |
| typedfastbitset | 64.3 | 57.28x, not ordered against sparse-typedfastbitset | 32.7% | 9.5% | 936x |
| bitset | 140.7 | 125.32x | 48.8% | 75.8% | 2047x |
| roaring-wasm/bulk | 183.0 | 162.94x, not ordered against bitset | 2.5% | 1.1% | 2661x |
| sorted-array | 7010.1 | 6242.84x | 7.3% | 2.5% | 101965x |
| set | 80443.1 | 71638.72x | 3.1% | 1.9% | 1170082x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 58.3 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/range-aware | 1.1 | 1.00x | 3.6% | 2.5% | 19x |
| roaring/bulk+runOptimize | 1.2 | 1.07x | 3.2% | 1.2% | 20x |
| roaring/bulk | 10.5 | 9.61x | 19.1% | 5.7% | 180x |
| typedfastbitset | 89.0 | 81.33x | 1.8% | 0.6% | 1526x |
| sparse-typedfastbitset | 100.3 | 91.72x | 2.0% | 0.9% | 1721x |
| bitset | 157.7 | 144.20x | 4.2% | 2.0% | 2705x |
| roaring-wasm/bulk | 179.9 | 164.51x | 2.8% | 0.8% | 3086x |
| sorted-array | 7847.4 | 7174.78x | 4.0% | 1.2% | 134604x |
| set | 68123.2 | 62284.05x | 2.4% | 1.5% | 1168494x |

> The replicates order **70 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 70 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: sparse-typedfastbitset against typedfastbitset, 3 of 5 replicates one way, median ratio 1.00x
> unordered on **and**: bitset against roaring-wasm/bulk, 4 of 5 replicates one way, median ratio 1.30x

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

**and**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 64.6 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk+runOptimize | 10.0 | 1.00x | 26.7% | 13.3% | 155x |
| roaring/bulk | 10.2 | 1.02x, not ordered against roaring/bulk+runOptimize | 6.2% | 7.7% | 158x |
| roaring/range-aware | 12.1 | 1.21x, not ordered against roaring/bulk | 25.8% | 13.5% | 188x |
| sparse-typedfastbitset | 54.4 | 5.43x | 32.4% | 2.5% | 842x |
| typedfastbitset | 62.2 | 6.22x | 32.9% | 2.1% | 963x |
| bitset | 84.1 | 8.40x | 34.9% | 17.0% | 1301x |
| roaring-wasm/bulk | 180.4 | 18.03x | 2.2% | 0.6% | 2793x |
| sorted-array | 2836.9 | 283.45x | 19.0% | 8.3% | 43914x |
| set | 22344.2 | 2232.56x | 2.1% | 2.4% | 345885x |

**or**, median of 7 interleaved rounds in each of 5 separate processes, against a measured harness floor of 54.2 ns per call

| subject | us per call | vs best | within | run to run | vs floor |
|---|---|---|---|---|---|
| roaring/bulk+runOptimize | 8.7 | 1.00x | 7.3% | 10.9% | 161x |
| roaring/range-aware | 8.9 | 1.02x, not ordered against roaring/bulk+runOptimize | 6.3% | 18.4% | 164x |
| roaring/bulk | 10.0 | 1.14x, not ordered against roaring/range-aware | 12.0% | 4.6% | 185x |
| sparse-typedfastbitset | 84.2 | 9.62x | 4.5% | 1.8% | 1553x |
| typedfastbitset | 87.4 | 9.99x | 1.9% | 1.1% | 1612x |
| bitset | 141.1 | 16.13x | 11.1% | 2.5% | 2604x |
| roaring-wasm/bulk | 178.5 | 20.40x | 2.4% | 1.4% | 3293x |
| sorted-array | 6150.2 | 703.04x | 1.5% | 1.1% | 113472x |
| set | 38011.2 | 4345.15x | 1.5% | 3.0% | 701313x |

> The replicates order **67 of 72** pairs. Two subjects are called apart only when every one of the 5 replicates agreed on the direction, which is p = 0.0625 per pair under the null that they are equally fast. If NO pair here actually differed, that rule would still separate about 4.5 of them, so read that as the ceiling on how many of the 67 are noise; 8 replicates would put the ceiling under one. The rest are unordered, which is a result and not a gap.
> unordered on **and**: roaring/bulk+runOptimize against roaring/bulk, 3 of 5 replicates one way, median ratio 1.03x
> unordered on **and**: roaring/bulk against roaring/range-aware, 4 of 5 replicates one way, median ratio 1.06x
> unordered on **and**: roaring/bulk+runOptimize against roaring/range-aware, 4 of 5 replicates one way, median ratio 1.08x
> unordered on **or**: roaring/range-aware against roaring/bulk, 4 of 5 replicates one way, median ratio 1.15x
> unordered on **or**: roaring/bulk+runOptimize against roaring/range-aware, 4 of 5 replicates one way, median ratio 1.01x
