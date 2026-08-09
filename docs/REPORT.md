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
