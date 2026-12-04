---
title: "Tuning llama.cpp ROCm/HIP Kernels for Navi 21 (gfx1030) on an RX 6900 XT"
description: "Fourteen ggml-cuda HIP patches for AMD RDNA 2 (gfx1030) on an RX 6900 XT: Wave32 FA, v_dot8_u32_u4, Qwen3.5 GDN/SSM fusion, and RADV numbers."
pubDate: 2026-12-04T13:00:00-05:00
pillar: "local-ai-agents"
tags: ["local-llm", "llama-cpp", "gpu-tuning"]
validation:
  posture: "lab-verified"
  testedOn: "RX 6900 XT (Navi 21, gfx1030, 16 GiB GDDR6), ROCm 7.2 & Mesa RADV, llama.cpp ee46715..4e7c7f2, Qwen3.5-9B-MTP (UD-Q4_K_XL, UD-IQ3_XXS) & Qwen3.5-27B-MTP (UD-IQ3_XXS)"
  limits: "Validated on one consumer RX 6900 XT (gfx1030); gfx1031/gfx1032 share Wave32/v_dot4/v_dot8 ISA but were not physically tested, and gfx1010 stays on upstream RDNA1 paths. Server draft-mtp runs are single-request (r=1, cache_prompt=false), and multi-warp FP32 reduction reordering shifts borderline greedy trajectories (DIFF!)."
---

In yesterday's post I documented [three CUDA patches for my secondary GTX 1070 FE](/2026/12/03/pascal-sm61-cuda-optimizations-for-llama-cpp.html). Meanwhile, the primary GPU in that same Ryzen 7 5800X workstation, the 16 GiB Radeon RX 6900 XT (`gfx1030`, Navi 21) from my [November 16 baseline](/2026/11/16/running-local-llms-on-a-ryzen-5800x-navi-21-and-a-gtx-1070.html) and [December 2 Qwen3.8-27B speculative decoding study](/2026/12/02/speculative-decoding-qwen38-27b-mtp-vs-dflash2.html), had been living on Mesa RADV (`Vulkan0`) for a blunt reason: on stock upstream `llama.cpp` (`ee46715` / `ROCm 7.2`), HIP trailed RADV on 18 out of 18 single-token decode (`tg128`) cells by -6% to -14%.

Rather than settling for a split between Vulkan's faster decode and ROCm/HIP's stronger prompt and verification scaling, I ran a five-phase `ggml-cuda` tuning pass targeting AMD RDNA 2 (`gfx1030`) under `ROCm 7.2`. That produced 14 atomic MIT-licensed patches across 28 files strictly inside `ggml/src/ggml-cuda/`. All patches, `rocprofv3` hardware tables, the HSACO spill auditor, and the fail-closed A/B harness are published at [s1mply-parad0x1cal/llama-cpp-navi21-optimizations](https://github.com/s1mply-parad0x1cal/llama-cpp-navi21-optimizations).<!--more-->

## Why Navi 21 (`gfx1030`) Left So Much Performance Behind

On paper an RX 6900 XT looks straightforward: 512 GB/s of GDDR6, 128 MB of Infinity Cache (`MALL`), 80 Compute Units arranged as 40 dual-CU WGPs, 64 KiB LDS per CU, and Wave32 SIMD32 execution. A baseline static HSACO audit and `rocprofv3` trace turned up five structural bottlenecks in stock upstream `llama.cpp`:

1. **Single-warp `MMVQ_PARAMETERS_RDNA2` fallback (0/18 decode wins vs. RADV):** Stock upstream routed `gfx1030` onto `nwarps = 1, rpb = 1`, capping Wave32 residency at 16/32 waves per CU instead of 32/32 and giving up -6% to -14% on every `tg128` case.
2. **3,470 spilling HSACO kernels out of 7,632:** Static `.hip_fatbin` inspection of `libggml-hip.so` showed 45.5% of compiled kernels carrying private scratch or VGPR spills (273 in FlashAttention and 1,299 in MMQ/MMQ-few alone), including disabled `NO_DEVICE_CODE;` stubs dragging `abort()` hostcall scratch into device code.
3. **Quantized-KV FlashAttention `FP16` staging buffers (`pp >= 3`):** Because `gfx1030` has no WMMA Matrix Cores, upstream forced `B = 1..8` quantized-KV FlashAttention through standalone `dequantize_block_*_f16` passes plus `flash_attn_tile`. That thrashed Infinity Cache and kept `F16` draft-head attention (`Qwen3.5` MTP) off the vector path.
4. **Misreported WGP count (`nsm = 40` vs. 80 physical CUs):** Around `pp=64`, `J=64` MMQ grids shrank to 16–48 threadblocks, leaving 40% to 80% of the 80 physical CUs idle on dense `Gate+Up` projections.
5. **Unfused `Qwen3.5` hybrid control flow and AQL launch gaps:** On the `9B` MTP-2 server trace (`req2`), inter-kernel AQL dispatch gaps burned 215.84 ms (31.0% of wall time) across thin `Gated-DeltaNet` projections, `SSM_CONV -> SiLU -> L2 norm`, `RMSNorm`, and 3,688 standalone `quantize_q8_1` dispatches.

## Five Phases, Fourteen Atomic Patches (`ee46715..4e7c7f2`)

Every change is gated to `RDNA2` / `GGML_CUDA_CC_IS_RDNA2(cc)` so non-RDNA2 HIP, NVIDIA CUDA, Vulkan, and CPU code paths stay untouched.

### Phase 1: `MMVQ_PARAMETERS_RDNA2` and Native Wave32 DPP (`0001..0002`)
- Decoupled `MMVQ_PARAMETERS_RDNA2` from `MMVQ_PARAMETERS_RDNA3_5` and enabled `should_halve_iters` (`B = 1`: 2 warps by default, promoted to 4 warps / 32 waves per CU on low-VGPR K-quants with bounded tail idleness; `B = 2..4`: `nwarps = 4, rpb = 2` on simple/K-quants and `2, 2` on LUT IQ types).
- Wired RDNA Wave32 `update_dpp`, `__builtin_amdgcn_permlanex16` (`v_permlanex16_b32`), and `v_pk_max_f16` (`ggml_cuda_hmax2`) in `vendors/hip.h` and `common.cuh` while opting out three spill-sensitive `flash_attn_tile` call sites (`allow_permlane=false`).

### Phase 2: Zero-Scratch FlashAttention and Wave32 `flash_attn_ext_rdna2` (`0003..0004`)
- Eliminated all 273/273 FlashAttention spill and scratch kernels via `#if defined(GGML_USE_HIP) __builtin_trap()` stub replacement, RDNA2-sized `fattn-tile` configs, branchless global zero-page selection, and compile-time `sinks` indexing.
- Built `flash_attn_ext_rdna2` (`fattn-rdna2.cuh`, `D in {64, 128, 256}`, `B = 1..8`, `Q8_0`/`Q4_0`/`Q4_1` KV) with bijective block-owner `Q8_1` register caching, 8 `v_dot4_i32_i8` ops per block, conflict-free padded LDS staging, `v_pk_fma_f16` accumulators, and exact `ncols1 in {1,2,3,4}` GQA tiling (zero dummy verify columns). In `rocprofv3`, active GPU time dropped -15.9% on 9B (`pp=4`, `d=16384`) and -16.4% on 27B (`pp=4`, `d=16384`), while `KV Dequant Stage` dispatches on the 9B MTP-2 server trace fell -92% (400 to 32).

### Phase 3: Bit-Parallel IQ, Context `Q8_1` Cache, and Zero-Spill MMQ (`0005..0006`)
- Exploited `[1, 62]` IQ grid bounds for carry-free two's-complement `v_xad_u32` + `v_perm_b32` (`s_bcnt1_i32_b32`) sign negation across `IQ2`/`IQ3_XXS`/`IQ3_S`, gated cooperative LDS LUTs to `B >= 2`, added context `q8_1_cache_*` reuse (-40 `quantize_q8_1`/tok on 9B, -80/tok on 27B), and hoisted `B = 1` `Gate+Up` IQ activations (`mmvq_dot_iq3xxs_with_y`).
- Eliminated all 1,299 MMQ/MMQ-few spills (3,196 down to 1,897 remaining legacy spills across unrelated ops like RWKV and Conv2D) using hybrid RDNA2 `mmq-config-rdna2.cuh` tile shapes (`(128/256, 2, 32/64/128, J)` and `(512, 1, 32)` for `Q2_K J=64`).

### Phase 4: Lossless `v_dot8_u32_u4` FA and 80-CU `J=32` Saturation (`0007..0008`)
- Added `GGML_HIP_DOT8_AVAILABLE` intrinsics (`__builtin_amdgcn_udot8` plus nibble-plane packing) and deployed lossless `v_dot8_u32_u4` inside `flash_attn_ext_rdna2` for `Q4_0`/`Q4_1` KV (`((uhi << 4) + ulo) - (sw << 7)`). Packing `Q` once in the `O(1)` prologue amortizes across up to 16K KV tokens with zero `v_dot4` fallbacks, zero spills, and -32.2% FA kernel active time vs. `q8_0` at `d=16384`.
- Added an 80-CU (`2 * nsm`) guard in `mmq.cu` keeping `J=32` when `J=64` would under-fill 80 CUs, pushing 9B `UD-Q4_K_XL` `pp=64` (`d=0`) ahead of Mesa RADV (1.005x–1.011x).

### Phase 5: `Qwen3.5` GDN/SSM Fusion, `Q8_1` Epilogues, and `F16` KV FA (`0009..0014`)
- Routed thin RDNA2 F32/F16/BF16 matmuls (`ne11 <= 64`, `src0_ne[1] <= 128`) onto `mmvf` instead of `rocBLAS`, lifting `pp=16..64` by +10.1% to +34.7%.
- Fused `mm_alpha -> add(dt_bias) -> softplus * ssm_a -> mm_beta -> sigmoid` into `fused_gdn_gate_beta_f32` (`ggml_nrows <= 64`), and fused `SSM_CONV` + state scatter + `SiLU` + split-head `Q`/`K` L2 norm into `ssm_conv_silu_qkl2_f32` with a `std::rotate` graph-grouping pre-pass.
- Promoted inline `Q8_1` cache epilogues into `rms_norm_f32` (8-lane DPP) and `unary_gated_op_kernel` (Wave32) via 16-node lookahead, cutting standalone `quantize_q8_1` dispatches by -75.2% on decode (129 to 32) and -73.7% on the 9B MTP-2 server trace (3,688 to 970).
- Switched `S_v == 128` Gated-DeltaNet to `cols_per_warp = 1, vec4_col = true` (`float4` state I/O across 80 CUs) and added native `GGML_TYPE_F16` KV streaming (`uint2` LDS + `v_dot2_f32_f16`) to `flash_attn_ext_rdna2`. That moved all 68/68 draft-head FA dispatches off `flash_attn_tile` and lifted direct `-ctk f16 -ctv f16` (`d=8192`) by +6.3% to +22.2%.

## What Regressed or Broke Along the Way

Every candidate that failed the zero-spill audit, `test-backend-ops`, 6-chunk KLD parity, or paired ablations was diagnosed and reverted or fixed before landing:

1. **Non-temporal (`__builtin_nontemporal_load` / `slc=1`) MMVQ loads (Phase 3):** Bypassing `L2`/`MALL` on weight reads broke multi-warp cache reuse and crushed `tg128` across every model (9B `UD-Q4_K_XL`: 68.88 -> 53.21 tok/s, -22%; 9B `UD-IQ3_XXS`: -13%; 27B `UD-IQ3_XXS`: -10%). Reverted immediately.
2. **MMVQ `Gate+Up` activation fusion above `B = 1` (Phase 3):** Raising `FUSE_MAX_NCOLS` to 8 inflated multi-column VGPRs from 101 to 175 and collapsed `pp=8` by -30% to -37%. Capped at `1`.
3. **Signed `v_dot8_i32_i4` (`sdot8`) FA and per-loop `udot8` MMVQ/MMQ (Phase 4):** On RDNA 2, `v_dot8` runs at the same 1 op/cycle SIMD32 rate as `v_dot4`. Clamping `Q` to `[-119, +119]` for signed `sdot8` failed KLD parity on 9B `UD-Q4_K_XL` `q4_0` (`Mean KLD = 0.001653 > 0.001`, `Same top p = 98.301%`), while per-block `udot8` packing inside MMVQ/MMQ pushed VGPRs from 104 to 114, spilled `J=64`, and doubled `s_waitcnt` counts (37–38 to 84–85, dropping `pp=16..32` by -13.3% to -17.5%). Both were reverted; lossless `udot8` belongs strictly where `O(1)` prologue packing amortizes over long KV tiles.
4. **`SSM_CONV` causal summation order bug (Phase 5, fixed pre-commit):** Accumulating `x_new * w[k1]` before `hist[0..k1-1]` shifted 9B `UD-Q4_K_XL` `q4_0 ub=4` `Mean KLD` to 0.001784. Restoring chronological `hist[0..k1-1]` before `x_new` brought `Mean KLD` back to -0.000000 (`Same top p = 100.000%`).
5. **`GGML_CUDA_GRAPH_CHUNK_SIZE` 1024 and 0 (Phase 5):** Both slowed the 9B MTP-2 server run compared to the default 512 (99.67 and 98.45 vs. 100.20 tok/s); kept 512.

## The Numbers (`RX 6900 XT`, `ROCm 7.2` vs. Mesa RADV)

All benchmarks compared stock upstream `ee46715` (Phase 0 `P0` HIP and Mesa `RADV`) against the final patched `4e7c7f2` stack (Phase 5 `P5` HIP) on three Unsloth `Qwen3.5` MTP models: 9B `UD-Q4_K_XL` (5.8 GiB), 9B `UD-IQ3_XXS` (4.1 GiB), and 27B `UD-IQ3_XXS` (11.36 GiB).

### Isolated Kernel and Verification Throughput (`llama-bench`, `r = 3`, `-fa 1`)

Cells show `P0 Stock HIP -> P5 Patched HIP (P5 vs P0 HIP | P5 HIP vs Mesa RADV)`:

| Workload | KV | `9B UD-Q4_K_XL` | `9B UD-IQ3_XXS` | `27B UD-IQ3_XXS` |
| --- | --- | ---: | ---: | ---: |
| `tg=128` (`d=0`) | `q8_0` | 65.92 -> 70.25 (+6.6% \| 0.962x) | 83.91 -> 94.11 (+12.2% \| 0.982x) | 30.69 -> 32.81 (+6.9% \| 0.982x) |
| `tg=128` (`d=16384`) | `q8_0` | 62.37 -> 66.56 (+6.7% \| 0.981x) | 79.11 -> 85.74 (+8.4% \| 0.989x) | 28.59 -> 29.48 (+3.1% \| 0.953x) |
| `tg=128` (`d=0`) | `q4_0` | 65.87 -> 71.15 (+8.0% \| 1.000x) | 84.15 -> 93.01 (+10.5% \| 0.974x) | 30.68 -> 32.22 (+5.0% \| 0.987x) |
| `tg=128` (`d=16384`) | `q4_0` | 62.99 -> 68.05 (+8.0% \| 1.006x) | 80.51 -> 88.77 (+10.2% \| 1.019x) | 29.16 -> 30.81 (+5.7% \| 0.993x) |
| `pp=2` (`d=8192`) | `q8_0` | 99.71 -> 112.50 (+12.8% \| 1.559x) | 113.15 -> 140.21 (+23.9% \| 2.021x) | 46.87 -> 52.74 (+12.5% \| 1.342x) |
| `pp=4` (`d=8192`) | `q8_0` | 192.10 -> 229.13 (+19.3% \| 1.684x) | 220.06 -> 281.68 (+28.0% \| 2.147x) | 78.75 -> 104.92 (+33.2% \| 1.596x) |
| `pp=8` (`d=8192`) | `q8_0` | 283.26 -> 347.39 (+22.6% \| 1.824x) | 310.91 -> 459.77 (+47.9% \| 2.227x) | 105.65 -> 161.14 (+52.5% \| 1.795x) |
| `pp=4` (`d=16384`) | `q4_0` | 182.08 -> 226.82 (+24.6% \| 1.786x) | 214.79 -> 278.10 (+29.5% \| 2.283x) | 75.63 -> 97.62 (+29.1% \| 1.547x) |
| `pp=8` (`d=16384`) | `q4_0` | 270.75 -> 340.85 (+25.9% \| 1.511x) | 305.74 -> 442.56 (+44.8% \| 2.177x) | 101.62 -> 152.38 (+49.9% \| 1.788x) |
| `pp=16` (`d=0`)* | `q8_0` | 626.13 (+34.7% vs P4 \| 2.265x) | 629.68 (+34.6% vs P4 \| 1.907x) | 223.99 (+34.3% vs P4 \| 2.011x) |
| `pp=512` (`d=0`) | `q8_0` | 1634.35 -> 1656.87 (+1.4% \| 1.031x) | 1951.65 -> 2004.62 (+2.7% \| 1.401x) | 585.44 -> 604.19 (+3.2% \| 1.427x) |

*\*`pp=16 (d=0)` came from the supplementary short-prompt sweep (`pp=16..64`) added in Phase 4, so its HIP delta is measured from Phase 4 (`P4`) to Phase 5 (`P5`).*

### End-to-End `llama-server` (`draft-mtp`, `r = 1`, `cache_prompt: false`)

Selected rows from the 15-prompt server matrix (full table in [`benchmarks/phase5_comparison.md`](https://github.com/s1mply-parad0x1cal/llama-cpp-navi21-optimizations/blob/main/benchmarks/phase5_comparison.md)):

| Model (`draft-mtp`) | Case (`pp` / `tg`) | P0 -> P5 `tg` (Accept) | `tg` vs P0 / RADV | P0 -> P5 Wall (RADV) | Wall vs P0 | Parity |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `27B UD-IQ3_XXS` (`n=3`) | `short_temp07` (70 / 256) | 43.71 (52.4%) -> 56.92 (56.0%) | 1.302x / 1.276x | 6.03s -> 4.67s (6.05s) | 1.290x (+29.0%) | `diff(sampling)` |
| `27B UD-IQ3_XXS` (`n=3`) | `ctx4k_greedy` (6775 / 192) | 44.25 (56.7%) -> 55.56 (58.5%) | 1.256x / 1.071x | 16.92s -> 15.62s (21.57s) | 1.083x (+8.3%) | `DIFF!` |
| `9B UD-IQ3_XXS` (`n=2`) | `ctx4k_greedy` (6775 / 192) | 105.70 (60.5%) -> 123.66 (66.9%) | 1.170x / 1.050x | 5.78s -> 5.36s (7.17s) | 1.080x (+8.0%) | `DIFF!` |
| `9B UD-Q4_K_XL` (`n=3`) | `ctx4k_greedy` (6775 / 192) | 95.18 (60.9%) -> 108.31 (61.5%) | 1.138x / 1.088x | 6.54s -> 6.29s (6.88s) | 1.040x (+4.0%) | `DIFF!` |
| `9B UD-Q4_K_XL` (`n=2`) | `short_greedy` (70 / 256) | 90.65 (56.7%) -> 99.84 (58.5%) | 1.101x / 1.005x | 2.89s -> 2.81s (2.68s) | 1.028x (+2.8%) | `DIFF!` |
| `9B UD-IQ3_XXS` (`n=2`) | `short_greedy` (70 / 256) | 114.36 (60.4%) -> 112.57 (49.8%) | 0.984x / 0.978x | 2.30s -> 2.50s (2.35s) | 0.919x (-8.1%) | `DIFF!` |

Across 13 matched `rocprofv3` hardware traces (Phase 4 to Phase 5), `Scratch_Size` remained 0 on every dispatch, decode kernels per pass dropped -37.1% to -37.3% (779 to 490 on 9B, 1,546 to 969 on 27B), `pp=16` active GPU time fell -22.4% to -26.2%, and 9B MTP-2 server dispatches fell -24.7% (29,717 to 22,366) with -34.6% lower AQL dispatch gaps (215.84 to 141.25 ms). Peak VRAM on the server runs also dropped 309 to 752 MiB relative to Phase 0 stock HIP (15,482.9 down to 14,730.6 MiB on 27B `UD-IQ3_XXS` MTP-3).

## Scope and Caveats Worth Reading Before Judging the Headlines

1. **Isolated verification vs. full HTTP request wall time:** The +12.5% to +52.5% jump measures isolated `pp=2..8` verification steps. On uncached 6,775-token server requests (`ctx4k_greedy`), uncached prefill eats most of the elapsed seconds, turning a +17% to +26% `tg` win into +4.0% to +8.3% full-request speedup over stock HIP (and up to 1.38x faster than RADV's 21.57s on 27B MTP-3). Multi-turn conversations with warm KV prefix reuse capture far more of the verification and decode gain.
2. **Cold first-request warmup (`short_greedy` vs. `short_temp07`):** With `--no-warmup`, `short_greedy` is the first 70-token call after server startup and pays initial graph reallocations plus first `rocBLAS` Tensile load (270.6–297.2 tok/s on 9B vs. immediate warm `short_temp07` at 868.8–1,035.7 tok/s), inflating its wall time relative to `tg` speed.
3. **KLD parity vs. greedy `DIFF!` acceptance swings:** `test-backend-ops` (7/7 op suites) passed 100%, and 6-chunk WikiText-2 KLD hit `Mean KLD = 0.000000` (`Same top p = 100.000%` on `ub=512` and `q4_0 ub=4`). Even so, multi-warp reduction reordering nudges borderline greedy tokens (`DIFF!`), dropping 9B `UD-IQ3_XXS` MTP-2 `short_greedy` acceptance by -10.6 percentage points (0.984x `tg`) while lifting `ctx4k_greedy` by +6.4 percentage points (1.170x `tg`).
4. **Remaining pure-`q8_0` margin vs. RADV:** Patched HIP ties or edges RADV on 9B `q4_0` decode (1.000x–1.006x) and 9B `UD-IQ3_XXS` `q4_0` at 8K/16K (1.008x–1.019x), while pure `q8_0` `tg128` sits within 0.953x–0.989x. That small single-token margin trades against HIP's 1.34x–2.28x verify and 1.03x–1.44x prefill lead.

## Relationship to Existing RDNA / Navi 21 Forks

Both [`sixvolts/llama-navi21-furnace`](https://github.com/sixvolts/llama-navi21-furnace) and [`stew675/llama-cpp-rdna-boosts`](https://github.com/stew675/llama-cpp-rdna-boosts) solve real AMD HIP problems, but from very different angles:

- **`sixvolts/llama-navi21-furnace`** is a full `llama.cpp` fork (136 changed files across server, speculative decoding, graph builders, and deployment recipes) built around 32 GB datacenter Radeon PRO V620 cards (`Q4_K_XL`, `NVFP4`, adaptive draft length, `d2t` draft vocabs). It fixes HIP's `max_blocks_per_sm` occupancy assert inside `flash_attn_tile` and reads `Q` from global memory while converting quantized KV tiles to `FP16`, leaving `fattn-vec` (`+2/-1`) and `f32` `gated_delta_net.cu` (`+2/-2`) essentially upstream.
- **`stew675/llama-cpp-rdna-boosts`** is an 18-block RDNA 3/3.5/4 (`gfx1100`/`gfx1151`/`gfx1201`) fork (~700+ files across `ggml` core, scheduler, `moe-expert-cache`, loader, server, plus Apache-2.0 `libr4d` BF16 WMMA GDN ports) that treats `gfx1030` as best-effort rather than a primary delivery gate.
- **`llama-cpp-navi21-optimizations`** stays a drop-in 14-patch `ggml/src/ggml-cuda/` stack (28 files, zero core/model/server edits, MIT-licensed) gated on a consumer 16 GiB RX 6900 XT against Mesa RADV. It adds Wave32-native `flash_attn_ext_rdna2` (holding raw `Q8_0`/`Q4_0`/`Q4_1`/`F16` KV in LDS with 0 B FP16 staging and lossless `v_dot8_u32_u4`), `v_xad_u32`+`v_perm_b32` `IQ3_XXS` tuning for fitting 27B + 16K context inside 16 GiB, 80-CU `J=32` MMQ saturation, and `Qwen3.5` `GDN`/`SSM_CONV`/`Q8_1`-epilogue fusions.

## Trying It Yourself

Grab the patches, `docs/TECHNICAL_DOSSIER.md`, fail-closed A/B harness (`scripts/bench_ab.sh` + `scripts/parse_results.py`), `.hip_fatbin` Wave32 spill auditor (`scripts/audit_hip_resources.py`), and `AGENT_ADOPT_PROMPT.md` from [s1mply-parad0x1cal/llama-cpp-navi21-optimizations](https://github.com/s1mply-parad0x1cal/llama-cpp-navi21-optimizations):

```bash
# 1. Create an isolated worktree on upstream llama.cpp ee46715 and apply all 14 patches
git -C /path/to/llama.cpp worktree add -b gfx1030-opt /path/to/worktree ee46715
git -C /path/to/worktree am -3 /path/to/llama-cpp-navi21-optimizations/patches/00*.patch

# 2. Build Release for gfx1030
cmake -S /path/to/worktree -B /path/to/worktree/build-gfx1030 -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_HIP_COMPILER=/opt/rocm/llvm/bin/clang++ \
  -DGGML_HIP=ON -DAMDGPU_TARGETS=gfx1030 -DGPU_TARGETS=gfx1030 \
  -DGGML_ROCM_NO_VMM=ON -DGGML_CUDA_FA_ALL_QUANTS=ON \
  -DGGML_NATIVE=ON -DGGML_CPU_REPACK=ON
cmake --build /path/to/worktree/build-gfx1030 --target llama-bench llama-server llama-perplexity test-backend-ops

# 3. Audit Wave32 / zero-spill telemetry and run HIP unit tests
./scripts/audit_hip_resources.py /path/to/worktree/build-gfx1030/bin/libggml-hip.so \
  --out-json gate_a.json --out-md gate_a.md --arch gfx1030
HIP_VISIBLE_DEVICES=0 ROCR_VISIBLE_DEVICES=0 CUDA_VISIBLE_DEVICES="" \
  /path/to/worktree/build-gfx1030/bin/test-backend-ops test -b ROCm0 \
  -o FLASH_ATTN_EXT,MUL_MAT,MUL_MAT_ID,RMS_NORM,SOFT_MAX,GATED_DELTA_NET,SSM_CONV

# 4. Run matched read-only A/B benchmarks
./scripts/bench_ab.sh hip /path/to/baseline-build baseline "/path/to/your-model.gguf" quick
./scripts/bench_ab.sh hip /path/to/worktree/build-gfx1030 gfx1030 "/path/to/your-model.gguf" quick
./scripts/parse_results.py baseline gfx1030
```

## Workflow Notes

Like yesterday's Pascal pass, this five-phase campaign split architectural planning, Navi 21 occupancy modeling, and negative-ablation review (Gemini 4 Carbon) from HIP kernel authoring, `audit_hip_resources.py`/`llvm-objdump` ISA checks, `rocprofv3` profiling loops, and verification runs (Gemini 4 Hydrogen execution subagents). Keeping strict zero-spill, KLD, and paired A/B gates caught every dead end (non-temporal `MALL` loads, `FUSE_MAX_NCOLS > 1`, `sdot8`/`udot8` inside MMVQ/MMQ, non-chronological `SSM_CONV` reduction order, and graph chunk size tweaks) before it could touch a finished commit.

Next up is soaking the published patch stack under daily workloads and comparing real-world warm-cache throughput across HIP and Mesa RADV before deciding which runtime bits get promoted permanently on this workstation.
