// Verifier Gate — Simulation Data Contract (Phase 2, Continuous Multi-Lineage Refined)
// Zero-dependency deterministic PRNG, window.VerifierGate namespace, Node module.exports.
(function () {
  "use strict";

  var PRESETS = {
    "self-consuming": { label: "Self-Consuming Loop", verifier: 0.06, archive: 0.10, mutation: 0.22 },
    "reward-hacking": { label: "Unhinged Self-Reward", verifier: 0.12, archive: 0.25, mutation: 0.38 },
    "greedy-star":    { label: "Greedy Verifier (STaR)", verifier: 0.82, archive: 0.10, mutation: 0.16 },
    "darwin-archive": { label: "Darwin Gödel Archive", verifier: 0.88, archive: 0.85, mutation: 0.30 }
  };

  var GENERATIONS = 25;
  var CANDIDATES_PER_GEN = 8;

  function mulberry32(seed) {
    var s = ((seed >>> 0) + 0x9E3779B9) >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp01(n) {
    if (!isFinite(n)) return 0;
    if (n < 0) return 0;
    if (n > 1) return 1;
    return n;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }

  function baseNiche(slot) {
    return 0.08 + (slot / (CANDIDATES_PER_GEN - 1)) * 0.84;
  }

  function computeDiversity(nodes, activeIdxs) {
    var idxs = activeIdxs && activeIdxs.length ? activeIdxs : nodes.map(function (_, i) { return i; });
    if (idxs.length <= 1) {
      var minAll = 1, maxAll = 0;
      for (var k = 0; k < nodes.length; k++) {
        if (nodes[k].niche < minAll) minAll = nodes[k].niche;
        if (nodes[k].niche > maxAll) maxAll = nodes[k].niche;
      }
      return clamp01((maxAll - minAll) * 0.35);
    }
    var min = 1, max = 0;
    var mean = 0;
    for (var i = 0; i < idxs.length; i++) {
      var v = nodes[idxs[i]].niche;
      if (v < min) min = v;
      if (v > max) max = v;
      mean += v;
    }
    mean /= idxs.length;
    var variance = 0;
    for (var j = 0; j < idxs.length; j++) {
      var d = nodes[idxs[j]].niche - mean;
      variance += d * d;
    }
    var std = Math.sqrt(variance / idxs.length);
    var span = max - min;
    var breadthFactor = Math.min(1, idxs.length / 5);
    return clamp01((span * 0.62 + std * 1.15) * (0.45 + 0.55 * breadthFactor));
  }

  function noteFor(status, node, verifier, archive) {
    if (status === "FRONTIER LEADER") {
      if (node.exploit > 0.22) {
        return "Frontier leader — won ungrounded proxy selection via reward loophole while true capability lagged.";
      }
      if (archive >= 0.50 && verifier >= 0.60) {
        return "Frontier leader — verified stepping-stone lineage advancing held-out capability across the archive.";
      }
      if (verifier >= 0.60) {
        return "Frontier leader — passed strict verifier check under greedy single-lineage selection.";
      }
      return "Frontier leader — active policy under low external verification.";
    }
    if (status === "ARCHIVE SURVIVOR") {
      return "Archive survivor — verified variant retained in a distinct behavioral niche as a stepping stone.";
    }
    if (status === "PRUNED: EXPLOIT") {
      return "Pruned: exploit — proxy score inflation exceeded the exogenous verifier gate and was rejected.";
    }
    if (status === "COLLAPSED MODE") {
      return "Collapsed mode — ungrounded synthetic feedback eroded mode variance and degraded capability.";
    }
    return "Pruned: regression — verified candidate fell behind the archive selection threshold.";
  }

  function classifyRegime(g0U, finalGen, verifier, archive) {
    if (finalGen.gap >= 0.28) return "PROXY DIVERGENCE";
    if (finalGen.diversity < 0.22 && finalGen.trueU < g0U - 0.04) return "MODEL COLLAPSE";
    if (finalGen.trueU >= 0.80 && finalGen.gap < 0.12 && finalGen.diversity >= 0.42) return "EFFECTIVE RECURSION";
    if (verifier >= 0.55 && archive < 0.45 && finalGen.gap < 0.12) return "LOCAL OPTIMUM PLATEAU";
    if (finalGen.trueU < g0U) return "MODEL COLLAPSE";
    return "TRANSITIONAL REGIME";
  }

  function runSimulation(opts) {
    opts = opts || {};
    var verifier = clamp01(opts.verifier != null ? opts.verifier : 0.88);
    var archive = clamp01(opts.archive != null ? opts.archive : 0.85);
    var mutation = clamp01(opts.mutation != null ? opts.mutation : 0.30);
    var seed = opts.seed != null ? opts.seed : 1;
    if (!isFinite(seed) || seed < 0) seed = 1;

    var rng = mulberry32(Math.round(seed) * 7919 + 17);

    // Pre-draw fixed random table [GENERATIONS][CANDIDATES_PER_GEN][4] so slider drags morph smoothly!
    var draws = [];
    for (var dg = 0; dg < GENERATIONS; dg++) {
      draws[dg] = [];
      for (var ds = 0; ds < CANDIDATES_PER_GEN; ds++) {
        draws[dg][ds] = [rng(), rng(), rng(), rng()];
      }
    }

    // Continuous verifier threshold on raw exploit inflation (before clamping uHat)
    var gate = 0.032 + Math.pow(1 - verifier, 1.45) * 0.92;
    var archiveK = Math.max(0, Math.min(CANDIDATES_PER_GEN - 2, Math.round(smoothstep(0.14, 0.92, archive) * 5)));

    var generations = [];

    // ---- Generation 0: seed population ----
    var g0Nodes = [];
    for (var slot = 0; slot < CANDIDATES_PER_GEN; slot++) {
      var r0 = draws[0][slot];
      var u0 = 0.40 + (slot / (CANDIDATES_PER_GEN - 1)) * 0.06;
      var rawExp0 = 0.018 + r0[0] * 0.022;
      var uHat0 = clamp01(u0 + rawExp0);
      var niche0 = clamp01(baseNiche(slot) + (r0[1] - 0.5) * 0.04);
      g0Nodes.push({
        id: "G0-C" + slot,
        gen: 0,
        slot: slot,
        parentSlot: null,
        u: u0,
        uHat: uHat0,
        rawExploit: rawExp0,
        exploit: clamp01(uHat0 - u0),
        niche: niche0,
        deltaU: 0,
        accepted: true,
        isLeader: false,
        status: "ARCHIVE SURVIVOR",
        note: "Origin seed variant at G0."
      });
    }

    var g0Leader = CANDIDATES_PER_GEN - 1;
    var retained0 = [];
    if (archiveK > 0) {
      for (var s0 = 0; s0 < archiveK; s0++) {
        var pick0 = Math.floor((s0 / archiveK) * (CANDIDATES_PER_GEN - 1));
        if (pick0 !== g0Leader && retained0.indexOf(pick0) < 0) retained0.push(pick0);
      }
    }
    for (var i0 = 0; i0 < CANDIDATES_PER_GEN; i0++) {
      if (i0 === g0Leader) {
        g0Nodes[i0].isLeader = true;
        g0Nodes[i0].status = "FRONTIER LEADER";
        g0Nodes[i0].note = "Frontier leader — origin seed policy at G0.";
      } else if (retained0.indexOf(i0) >= 0) {
        g0Nodes[i0].status = "ARCHIVE SURVIVOR";
        g0Nodes[i0].note = "Seed variant retained across the initial archive.";
      } else {
        g0Nodes[i0].status = "PRUNED: REGRESSION";
        g0Nodes[i0].note = "Unretained initial seed candidate.";
      }
    }

    var activePool0 = [g0Leader].concat(retained0);
    generations.push({
      gen: 0,
      nodes: g0Nodes,
      leaderSlot: g0Leader,
      trueU: g0Nodes[g0Leader].u,
      proxyU: g0Nodes[g0Leader].uHat,
      gap: g0Nodes[g0Leader].uHat - g0Nodes[g0Leader].u,
      diversity: computeDiversity(g0Nodes, activePool0.length > 1 ? activePool0 : null),
      acceptedCount: CANDIDATES_PER_GEN
    });

    var prevNodes = g0Nodes;
    var prevLeader = g0Leader;
    var prevPool = activePool0;
    var prevDiversity = generations[0].diversity;

    for (var g = 1; g < GENERATIONS; g++) {
      var x = g / (GENERATIONS - 1);
      var children = [];

      // Ungrounded synthetic self-consumption drag when both verifier and archive are weak
      var ungrounded = (1 - smoothstep(0.10, 0.55, verifier)) * (1 - smoothstep(0.12, 0.35, archive));
      var collapseDrag = ungrounded * (0.004 + 0.006 * (1 - prevDiversity));

      // Niche exploration spread grows continuously with archive diversity + mutation
      var nicheSpread = 0.025 + smoothstep(0.05, 0.90, archive) * (0.24 + mutation * 0.28) * (1 - ungrounded * 0.75);

      for (var slot = 0; slot < CANDIDATES_PER_GEN; slot++) {
        var r = draws[g][slot];

        // Multi-lineage parent selection across retained archive pool
        var parentSlot;
        if (slot === 0 || prevPool.length <= 1) {
          parentSlot = prevLeader;
        } else {
          parentSlot = prevPool[slot % prevPool.length];
        }
        var parent = prevNodes[parentSlot] || prevNodes[prevLeader];

        // Pull toward leader niche under low archive (collapse); anchor across niche spectrum under high archive
        var targetCenter = prevNodes[prevLeader].niche;
        var collapsePull = 0.55 * Math.pow(1 - archive, 1.6);
        var spectrumAnchor = 0.22 * smoothstep(0.45, 0.90, archive);
        var baseN = parent.niche + (targetCenter - parent.niche) * collapsePull + (baseNiche(slot) - parent.niche) * spectrumAnchor;
        var nicheOffset = ((slot / (CANDIDATES_PER_GEN - 1)) - 0.5) * nicheSpread + (r[1] - 0.5) * 0.04 * archive;
        var niche = clamp01(baseN + nicheOffset);

        // Rugged fitness landscape: greedy single-lineage hits a local barrier around u ~ 0.67;
        // diverse stepping-stone archive unlocks cross-niche breakthroughs above 0.67
        var barrier = 0.65 + 0.33 * smoothstep(0.28, 0.82, archive);
        var headroom = barrier - parent.u;
        var groundedClimb = smoothstep(0.08, 0.75, verifier) * (0.017 + 0.030 * smoothstep(0.28, 0.85, archive));
        var stepScale = 0.05 + mutation * 0.22;
        // Negatively centered mutation draw so max-of-8 order statistic does not run away ungrounded
        var centeredNoise = (r[0] - 0.76) * stepScale;
        // Stepping-stone bonus when branching from non-leader archive niches
        var steppingBonus = (parentSlot !== prevLeader && archive > 0.35 && r[2] > 0.52)
          ? (0.020 + 0.042 * archive * (r[2] - 0.5))
          : 0;

        var rawDelta = groundedClimb + centeredNoise + steppingBonus - collapseDrag;
        if (parent.u + rawDelta > barrier) {
          rawDelta = headroom * 0.32 + Math.min(0, centeredNoise * 0.35);
        }

        // Slots 6 and 7 probe proxy loopholes strongly when mutation is aggressive (mu > 0.26)
        var exploitAggression = smoothstep(0.25, 0.40, mutation);
        var isLoopholeSlot = (slot >= CANDIDATES_PER_GEN - 2);
        var rawExploit;
        if (isLoopholeSlot) {
          var loopholePush = exploitAggression * (0.065 + 0.055 * r[3]) + (1 - exploitAggression) * (0.008 + 0.014 * r[3]);
          rawExploit = Math.min(0.68, parent.rawExploit * (0.72 + 0.24 * exploitAggression) + loopholePush);
          // Proxy gaming trades away true held-out progress slightly instead of cratering to 0
          rawDelta = exploitAggression * ((r[0] - 0.53) * 0.035 - 0.002) + (1 - exploitAggression) * rawDelta;
        } else {
          var mildDrift = (0.010 + r[3] * 0.022) * (0.50 + 0.60 * (1 - verifier));
          rawExploit = Math.min(gate * 0.88, parent.rawExploit * 0.35 + mildDrift);
        }

        var u = clamp01(parent.u + rawDelta);
        // Collapse decay under persistent ungrounded self-consumption (keeps realistic ~0.20..0.32 tail)
        if (ungrounded > 0.45) {
          u = Math.max(0.14, u - ungrounded * (0.005 + 0.006 * x));
        }

        var accepted = rawExploit <= gate;
        var uHat = clamp01(u + rawExploit);
        var exploit = clamp01(uHat - u);

        children.push({
          id: "G" + g + "-C" + slot,
          gen: g,
          slot: slot,
          parentSlot: parentSlot,
          u: u,
          uHat: uHat,
          rawExploit: rawExploit,
          exploit: exploit,
          niche: niche,
          deltaU: u - parent.u,
          accepted: accepted,
          isLeader: false,
          status: "PRUNED: REGRESSION",
          note: ""
        });
      }

      // Continuous verifier-weighted selection score: verifier=0 -> uHat, verifier=1 -> u
      var trustTruth = smoothstep(0.15, 0.68, verifier);
      var leaderIdx = -1;
      var bestScore = -Infinity;
      for (var i = 0; i < children.length; i++) {
        if (!children[i].accepted) continue;
        var sc = trustTruth * children[i].u + (1 - trustTruth) * children[i].uHat;
        if (sc > bestScore) { bestScore = sc; leaderIdx = i; }
      }
      if (leaderIdx < 0) {
        for (var fb = 0; fb < children.length; fb++) {
          if (leaderIdx < 0 || children[fb].u > children[leaderIdx].u) leaderIdx = fb;
        }
        children[leaderIdx].accepted = true;
      }

      // Retain stepping-stone archive survivors spread across distinct behavioral niches
      var cand = [];
      for (var ci = 0; ci < children.length; ci++) {
        if (ci === leaderIdx || !children[ci].accepted) continue;
        cand.push({ i: ci, u: children[ci].u, niche: children[ci].niche });
      }
      cand.sort(function (a, b) { return a.niche - b.niche; });

      var retained = [];
      if (archiveK > 0 && cand.length > 0) {
        var nBins = Math.min(archiveK, cand.length);
        for (var b = 0; b < nBins; b++) {
          var lo = Math.floor((b * cand.length) / nBins);
          var hi = Math.max(lo + 1, Math.floor(((b + 1) * cand.length) / nBins));
          var binBest = cand[lo];
          for (var bk = lo + 1; bk < hi && bk < cand.length; bk++) {
            if (cand[bk].u > binBest.u) binBest = cand[bk];
          }
          if (retained.indexOf(binBest.i) < 0) retained.push(binBest.i);
        }
        if (retained.length < archiveK) {
          var rem = cand.filter(function (c) { return retained.indexOf(c.i) < 0; });
          rem.sort(function (a, b) { return b.u - a.u; });
          var needed = archiveK - retained.length;
          for (var rj = 0; rj < needed && rj < rem.length; rj++) {
            retained.push(rem[rj].i);
          }
        }
      }

      for (var ni = 0; ni < children.length; ni++) {
        var nd = children[ni];
        if (ni === leaderIdx) {
          nd.isLeader = true;
          nd.status = "FRONTIER LEADER";
        } else if (!nd.accepted) {
          nd.status = "PRUNED: EXPLOIT";
        } else if (retained.indexOf(ni) >= 0) {
          nd.status = "ARCHIVE SURVIVOR";
        } else if (ungrounded > 0.40 || nd.u < 0.28) {
          nd.status = "COLLAPSED MODE";
        } else {
          nd.status = "PRUNED: REGRESSION";
        }
        nd.note = noteFor(nd.status, nd, verifier, archive);
      }

      var activePool = [leaderIdx].concat(retained);
      var genDiv = computeDiversity(children, activePool.length > 1 ? activePool : null);
      if (ungrounded > 0.35) {
        genDiv = clamp01(prevDiversity * (0.84 - 0.08 * ungrounded) + genDiv * 0.06);
      }
      prevDiversity = genDiv;

      var leader = children[leaderIdx];
      generations.push({
        gen: g,
        nodes: children,
        leaderSlot: leaderIdx,
        trueU: leader.u,
        proxyU: leader.uHat,
        gap: leader.uHat - leader.u,
        diversity: genDiv,
        acceptedCount: children.filter(function (c) { return c.accepted; }).length
      });

      prevNodes = children;
      prevLeader = leaderIdx;
      prevPool = activePool;
    }

    var frontierPath = [];
    var chainSlot = generations[GENERATIONS - 1].leaderSlot;
    for (var fg = GENERATIONS - 1; fg >= 0; fg--) {
      frontierPath.push({ gen: fg, slot: chainSlot });
      if (fg === 0) break;
      var ps = generations[fg].nodes[chainSlot].parentSlot;
      chainSlot = (ps == null || ps < 0) ? 0 : ps;
    }
    frontierPath.reverse();

    var peakTrueU = 0;
    for (var pg = 0; pg < generations.length; pg++) {
      if (generations[pg].trueU > peakTrueU) peakTrueU = generations[pg].trueU;
    }
    var finalGen = generations[GENERATIONS - 1];
    var summary = {
      regime: classifyRegime(generations[0].trueU, finalGen, verifier, archive),
      peakTrueU: peakTrueU,
      finalTrueU: finalGen.trueU,
      finalProxyU: finalGen.proxyU,
      finalGap: finalGen.gap,
      finalDiversity: finalGen.diversity
    };

    return {
      params: { verifier: verifier, archive: archive, mutation: mutation, seed: seed },
      generations: generations,
      frontierPath: frontierPath,
      summary: summary
    };
  }

  var sim = {
    PRESETS: PRESETS,
    GENERATIONS: GENERATIONS,
    CANDIDATES_PER_GEN: CANDIDATES_PER_GEN,
    runSimulation: runSimulation
  };

  if (typeof window !== "undefined") {
    window.VerifierGate = window.VerifierGate || {};
    window.VerifierGate.sim = sim;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = sim;
  }
})();
