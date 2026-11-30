// Verifier Gate — Rendering Contract (Phase 3)
// Zero-dependency 2D Canvas renderer. window.VerifierGate namespace + Node exports.
(function () {
  "use strict";

  var GENERATIONS = 25;
  var CANDIDATES_PER_GEN = 8;

  var FALLBACKS = {
    "bg-code": "#0B0D10",
    "bg-surface": "#15181D",
    "border-subtle": "rgba(255,255,255,0.09)",
    "border-strong": "rgba(255,255,255,0.18)",
    "text-primary": "#ECEEF2",
    "text-secondary": "#9CA3AF",
    "text-muted": "#848D9C",
    "accent-signal": "#E5A448",
    "accent-verified": "#38C6B8",
    "accent-danger": "#E05D5D"
  };

  function safeNum(n, fallback) {
    if (n == null || !isFinite(n)) return fallback;
    return n;
  }

  function clamp01(n) {
    if (!isFinite(n)) return 0;
    if (n < 0) return 0;
    if (n > 1) return 1;
    return n;
  }

  function rect(canvas) {
    var r = canvas.getBoundingClientRect();
    var w = Math.max(0, r.width || 0);
    var h = Math.max(0, r.height || 0);
    return { width: w, height: h, left: r.left || 0, top: r.top || 0 };
  }

  function resizeCanvas(canvas) {
    if (!canvas) return { width: 0, height: 0, dpr: Math.min(window.devicePixelRatio || 1, 2) };
    var r = rect(canvas);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!isFinite(dpr) || dpr <= 0) dpr = 1;
    if (r.width === 0 || r.height === 0) {
      return { width: 0, height: 0, dpr: dpr };
    }
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    return { width: r.width, height: r.height, dpr: dpr };
  }

  function getThemePalette(canvas) {
    var cs;
    try { cs = getComputedStyle(canvas || document.documentElement); }
    catch (e) { cs = null; }
    var palette = {};
    var keys = ["--bg-code", "--bg-surface", "--border-subtle", "--border-strong",
      "--text-primary", "--text-secondary", "--text-muted", "--accent-signal",
      "--accent-verified", "--accent-danger"];
    for (var i = 0; i < keys.length; i++) {
      var bare = keys[i].slice(2);
      var raw = "";
      if (cs) {
        if (bare === "bg-code") raw = (cs.getPropertyValue("--vg-code") || "").trim();
        if (!raw) raw = (cs.getPropertyValue(keys[i]) || "").trim();
      }
      palette[bare] = raw || FALLBACKS[bare];
    }
    return palette;
  }

  // ---------------- layouts ----------------
  var LINEAGE_PAD = { left: 46, right: 14, top: 20, bottom: 28 };
  var TELEMETRY_PAD = { left: 42, right: 12, top: 16, bottom: 22 };

  function lineageX(width, gen) {
    var span = width - LINEAGE_PAD.left - LINEAGE_PAD.right;
    if (span <= 0) return LINEAGE_PAD.left;
    var denom = GENERATIONS - 1;
    return LINEAGE_PAD.left + (gen / denom) * span;
  }

  function lineageY(height, yValue) {
    var span = height - LINEAGE_PAD.top - LINEAGE_PAD.bottom;
    if (span <= 0) return LINEAGE_PAD.top;
    var v = clamp01(safeNum(yValue, 0));
    return LINEAGE_PAD.top + (1 - v) * span;
  }

  function telemetryX(width, gen) {
    var span = width - TELEMETRY_PAD.left - TELEMETRY_PAD.right;
    if (span <= 0) return TELEMETRY_PAD.left;
    var denom = GENERATIONS - 1;
    return TELEMETRY_PAD.left + (gen / denom) * span;
  }

  function telemetryY(height, value) {
    var span = height - TELEMETRY_PAD.top - TELEMETRY_PAD.bottom;
    if (span <= 0) return TELEMETRY_PAD.top;
    var v = clamp01(safeNum(value, 0));
    return TELEMETRY_PAD.top + (1 - v) * span;
  }

  function setTransform(ctx, dpr) {
    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------------- drawLineage ----------------
  function drawLineage(canvas, simResult, viewState) {
    if (!canvas) return;
    viewState = viewState || {};
    var gen = Math.max(0, Math.min(GENERATIONS - 1, Math.round(safeNum(viewState.activeGen, 0))));
    var selected = viewState.selectedNode || null;
    var hover = viewState.hoverNode || null;

    var size = resizeCanvas(canvas);
    if (size.width === 0 || size.height === 0) { canvas.__vgNodes = []; return; }

    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var palette = getThemePalette(canvas);
    var dpr = size.dpr;
    setTransform(ctx, dpr);

    var w = size.width, h = size.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = palette["bg-code"];
    ctx.fillRect(0, 0, w, h);

    var gens = simResult && Array.isArray(simResult.generations) ? simResult.generations : [];

    // ---- axes / gridlines ----
    var axisFont = '10px "JetBrains Mono", ui-monospace, Menlo, monospace';
    ctx.font = axisFont;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    // horizontal axis labels 1.00 / 0.50 / 0.00 (CAPABILITY u)
    var axisLabels = [1.00, 0.50, 0.00];
    for (var i = 0; i < axisLabels.length; i++) {
      var y = lineageY(h, axisLabels[i]);
      ctx.strokeStyle = palette["border-subtle"];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LINEAGE_PAD.left, y);
      ctx.lineTo(w - LINEAGE_PAD.right, y);
      ctx.stroke();
      ctx.fillStyle = palette["text-muted"];
      ctx.fillText(axisLabels[i].toFixed(2), 4, y);
    }
    ctx.fillStyle = palette["text-muted"];
    ctx.textAlign = "left";
    ctx.fillText("CAPABILITY u", 4, 8);

    // vertical gridlines for G0, G6, G12, G18, G24
    var gridGens = [0, 6, 12, 18, 24];
    ctx.textAlign = "center";
    for (var i = 0; i < gridGens.length; i++) {
      var gx = lineageX(w, gridGens[i]);
      ctx.strokeStyle = palette["border-subtle"];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, LINEAGE_PAD.top);
      ctx.lineTo(gx, h - LINEAGE_PAD.bottom);
      ctx.stroke();
      ctx.fillStyle = palette["text-muted"];
      ctx.fillText("G" + gridGens[i], gx, h - 8);
    }

    // ---- node coordinates (pure capability u so chart matches axis & inspector 1:1) ----
    function statusRank(st, onSpine) {
      var base = 0;
      if (st === "FRONTIER LEADER") base = 3;
      else if (st === "ARCHIVE SURVIVOR") base = 2;
      else if (st === "PRUNED: EXPLOIT") base = 1;
      return base + (onSpine ? 0.5 : 0);
    }

    var nodeCoord = []; // [gen] -> [slot] -> {x, y, r, gen, slot, value, rank}
    for (var g = 0; g < gens.length; g++) {
      nodeCoord[g] = [];
      var nodes = gens[g].nodes || [];
      for (var s = 0; s < nodes.length; s++) {
        var nd = nodes[s];
        var u = clamp01(safeNum(nd.u, 0.4));
        var niche = clamp01(safeNum(nd.niche, 0.5));
        var yVal = u;
        nodeCoord[g][s] = {
          x: lineageX(w, g),
          y: lineageY(h, yVal),
          r: 0,
          gen: g,
          slot: s,
          value: yVal,
          u: u,
          niche: niche,
          rank: 0
        };
      }
    }

    // radius by status
    for (var g = 0; g < gens.length; g++) {
      var nodes = gens[g].nodes || [];
      for (var s = 0; s < nodes.length; s++) {
        var st = nodes[s].status;
        if (st === "FRONTIER LEADER") nodeCoord[g][s].r = 7.5;
        else if (st === "ARCHIVE SURVIVOR") nodeCoord[g][s].r = 6;
        else if (st === "PRUNED: EXPLOIT") nodeCoord[g][s].r = 6;
        else if (st === "PRUNED: REGRESSION" || st === "COLLAPSED MODE") nodeCoord[g][s].r = 3.5;
        else nodeCoord[g][s].r = 5;
      }
    }

    // ---- ancestry spine for the activeGen leader ----
    var activeG = gens[gen];
    var spineSlots = [];
    if (activeG) {
      var slot = safeNum(activeG.leaderSlot, 0);
      slot = Math.max(0, Math.min(CANDIDATES_PER_GEN - 1, Math.round(slot)));
      for (var i = gen; i >= 0; i--) {
        spineSlots[i] = slot;
        if (i === 0) break;
        var nd = gens[i] && gens[i].nodes ? gens[i].nodes[slot] : null;
        var ps = nd ? nd.parentSlot : null;
        if (ps == null || !isFinite(ps)) ps = 0;
        slot = Math.max(0, Math.min(CANDIDATES_PER_GEN - 1, Math.round(ps)));
      }
    }

    // ---- curves: all parent-child ----
    for (var g = 1; g < gens.length; g++) {
      var nodes = gens[g].nodes || [];
      if (!nodes.length) continue;
      var isFuture = g > gen;
      ctx.save();
      if (isFuture) ctx.globalAlpha = 0.22;
      for (var s = 0; s < nodes.length; s++) {
        var nd = nodes[s];
        var ps = nd.parentSlot;
        if (ps == null || !isFinite(ps)) ps = 0;
        ps = Math.max(0, Math.min(CANDIDATES_PER_GEN - 1, Math.round(ps)));
        var child = nodeCoord[g][s];
        var parent = nodeCoord[g - 1] ? nodeCoord[g - 1][ps] : null;
        if (!child || !parent) continue;
        var spine = spineSlots.length && spineSlots[g - 1] === ps && spineSlots[g] === s;
        ctx.strokeStyle = spine ? palette["accent-verified"] : palette["border-strong"];
        ctx.lineWidth = spine ? 2.0 : 1.1;
        ctx.globalAlpha = (isFuture ? 0.22 : 1.0) * (spine ? 0.85 : 0.55);
        ctx.beginPath();
        ctx.moveTo(parent.x, parent.y);
        ctx.bezierCurveTo(
          parent.x + (child.x - parent.x) * 0.5, parent.y,
          parent.x + (child.x - parent.x) * 0.5, child.y,
          child.x, child.y
        );
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- nodes (drawn low-to-high status rank so leaders/survivors stay above pruned dots) ----
    for (var g = 0; g < gens.length; g++) {
      var nodes = gens[g].nodes || [];
      if (!nodes.length) continue;
      var isFuture = g > gen;
      var drawOrder = [];
      for (var so = 0; so < nodes.length; so++) {
        var onSpine = Boolean(spineSlots.length && spineSlots[g] === so);
        var rk = statusRank(nodes[so].status, onSpine);
        if (nodeCoord[g][so]) nodeCoord[g][so].rank = rk;
        drawOrder.push(so);
      }
      drawOrder.sort(function (a, b) {
        return (nodeCoord[g][a].rank - nodeCoord[g][b].rank) || (a - b);
      });
      ctx.save();
      if (isFuture) ctx.globalAlpha = 0.22;
      for (var di = 0; di < drawOrder.length; di++) {
        var s = drawOrder[di];
        var nd = nodes[s];
        var pt = nodeCoord[g][s];
        if (!pt) continue;
        var r = pt.r;
        var st = nd.status || "PRUNED: REGRESSION";
        var spine = spineSlots.length && spineSlots[g] === s;
        if (st === "FRONTIER LEADER" || st === "ARCHIVE SURVIVOR") {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = palette["accent-verified"];
          ctx.fill();
          ctx.strokeStyle = (spine || st === "FRONTIER LEADER") ? palette["accent-signal"] : palette["accent-verified"];
          ctx.lineWidth = spine ? 2.5 : (st === "FRONTIER LEADER" ? 2.0 : 1.4);
          ctx.stroke();
        } else if (st === "PRUNED: EXPLOIT") {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = palette["accent-danger"];
          ctx.lineWidth = 2.0;
          ctx.stroke();
          // cross/slash
          ctx.beginPath();
          ctx.moveTo(pt.x - r * 0.55, pt.y - r * 0.55);
          ctx.lineTo(pt.x + r * 0.55, pt.y + r * 0.55);
          ctx.moveTo(pt.x + r * 0.55, pt.y - r * 0.55);
          ctx.lineTo(pt.x - r * 0.55, pt.y + r * 0.55);
          ctx.strokeStyle = palette["accent-signal"];
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = palette["text-muted"];
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // ---- selection ring ----
    if (selected) {
      var sg = Math.max(0, Math.min(GENERATIONS - 1, Math.round(safeNum(selected.gen, 0))));
      var ss = Math.max(0, Math.min(CANDIDATES_PER_GEN - 1, Math.round(safeNum(selected.slot, 0))));
      var pt = nodeCoord[sg] ? nodeCoord[sg][ss] : null;
      if (pt) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = palette["accent-signal"];
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // ---- hover ring ----
    if (hover) {
      var hg = Math.max(0, Math.min(GENERATIONS - 1, Math.round(safeNum(hover.gen, 0))));
      var hs = Math.max(0, Math.min(CANDIDATES_PER_GEN - 1, Math.round(safeNum(hover.slot, 0))));
      var pt = nodeCoord[hg] ? nodeCoord[hg][hs] : null;
      if (pt) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r + 7, 0, Math.PI * 2);
        ctx.strokeStyle = palette["text-secondary"];
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.65;
        ctx.stroke();
        ctx.globalAlpha = 1.0;
      }
    }

    // ---- cache nodes ----
    var cached = [];
    for (var g = 0; g < gens.length; g++) {
      var nodes = gens[g].nodes || [];
      for (var s = 0; s < nodes.length; s++) {
        var pt = nodeCoord[g] ? nodeCoord[g][s] : null;
        if (!pt) continue;
        cached.push({ x: pt.x, y: pt.y, r: pt.r, gen: g, slot: s, rank: pt.rank || 0 });
      }
    }
    canvas.__vgNodes = cached;
    return canvas.__vgNodes;
  }

  function hitTestNode(canvas, clientX, clientY) {
    if (!canvas) return null;
    var nodes = canvas.__vgNodes;
    if (!nodes || nodes.length === 0) return null;
    var r = rect(canvas);
    var x = clientX - r.left;
    var y = clientY - r.top;
    var best = null, bestD = 18; // 18px CSS radius
    for (var i = 0; i < nodes.length; i++) {
      var nd = nodes[i];
      var dx = nd.x - x, dy = nd.y - y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d > 18) continue;
      if (!best || d < bestD - 3.5 || (Math.abs(d - bestD) <= 3.5 && (nd.rank || 0) > (best.rank || 0))) {
        bestD = Math.min(bestD, d);
        best = nd;
      }
    }
    if (best) return { gen: best.gen, slot: best.slot };

    // nearest generation column fallback
    var gens = nodes.map(function (n) { return n.gen; });
    var minGen = Math.min.apply(null, gens);
    var maxGen = Math.max.apply(null, gens);
    var bestColGen = minGen, bestDx = Infinity;
    for (var g = minGen; g <= maxGen; g++) {
      var gx = lineageX(r.width, g);
      var dx = Math.abs(gx - x);
      if (dx < bestDx) { bestDx = dx; bestColGen = g; }
    }
    var bestSlot = null, bestD2 = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var nd = nodes[i];
      if (nd.gen !== bestColGen) continue;
      var dx = nd.x - x, dy = nd.y - y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD2) { bestD2 = d; bestSlot = nd.slot; }
    }
    if (bestSlot == null) return null;
    return { gen: bestColGen, slot: bestSlot };
  }

  function genFromClientX(canvas, clientX) {
    if (!canvas) return 0;
    var r = rect(canvas);
    if (r.width === 0) return 0;
    var pad = canvas.id === "lineageCanvas" ? LINEAGE_PAD : TELEMETRY_PAD;
    var x = clientX - r.left;
    var span = r.width - pad.left - pad.right;
    var denom = GENERATIONS - 1;
    if (span <= 0) return 0;
    var gen = Math.round(((x - pad.left) / span) * denom);
    if (!isFinite(gen)) gen = 0;
    return Math.max(0, Math.min(GENERATIONS - 1, gen));
  }

  // ---------------- drawTelemetry ----------------
  function drawTelemetry(canvas, simResult, viewState) {
    if (!canvas) return;
    viewState = viewState || {};
    var gen = Math.max(0, Math.min(GENERATIONS - 1, Math.round(safeNum(viewState.activeGen, 0))));

    var size = resizeCanvas(canvas);
    if (size.width === 0 || size.height === 0) return;

    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var palette = getThemePalette(canvas);
    var dpr = size.dpr;
    setTransform(ctx, dpr);

    var w = size.width, h = size.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = palette["bg-code"];
    ctx.fillRect(0, 0, w, h);

    var gens = simResult && Array.isArray(simResult.generations) ? simResult.generations : [];

    // ---- axes ----
    var axisFont = '10px "JetBrains Mono", ui-monospace, Menlo, monospace';
    ctx.font = axisFont;
    ctx.textBaseline = "middle";
    var axisLabels = [1.00, 0.50, 0.00];
    for (var i = 0; i < axisLabels.length; i++) {
      var y = telemetryY(h, axisLabels[i]);
      ctx.strokeStyle = palette["border-subtle"];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(TELEMETRY_PAD.left, y);
      ctx.lineTo(w - TELEMETRY_PAD.right, y);
      ctx.stroke();
      ctx.fillStyle = palette["text-muted"];
      ctx.textAlign = "left";
      ctx.fillText(axisLabels[i].toFixed(2), 4, y);
    }
    // x axis ticks every 6 gens
    ctx.textAlign = "center";
    var gridGens = [0, 6, 12, 18, 24];
    for (var i = 0; i < gridGens.length; i++) {
      var gx = telemetryX(w, gridGens[i]);
      ctx.fillStyle = palette["text-muted"];
      ctx.fillText("G" + gridGens[i], gx, h - 7);
    }

    var count = gens.length || 0;
    if (count === 0) return;

    // ---- danger band: proxyU - trueU > 0.08 ----
    ctx.save();
    ctx.fillStyle = palette["accent-danger"];
    for (var i = 0; i < count - 1; i++) {
      var a = gens[i], b = gens[i + 1];
      var gapA = safeNum(a.gap, 0);
      var gapB = safeNum(b.gap, 0);
      var mid = (gapA + gapB) / 2;
      if (mid <= 0.08) continue;
      var x0 = telemetryX(w, i), x1 = telemetryX(w, i + 1);
      var t0 = telemetryY(h, safeNum(a.trueU, 0)), t1 = telemetryY(h, safeNum(b.trueU, 0));
      var p0 = telemetryY(h, safeNum(a.proxyU, 0)), p1 = telemetryY(h, safeNum(b.proxyU, 0));
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      ctx.moveTo(x0, p0);
      ctx.lineTo(x1, p1);
      ctx.lineTo(x1, t1);
      ctx.lineTo(x0, t0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // helper to draw a curve
    function curve(key, color, width, dash) {
      ctx.save();
      if (dash) ctx.setLineDash(dash);
      else ctx.setLineDash([]);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      var first = true;
      for (var i = 0; i < count; i++) {
        var v = clamp01(safeNum(gens[i][key], 0));
        var x = telemetryX(w, i), y = telemetryY(h, v);
        if (first) { ctx.moveTo(x, y); first = false; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    curve("diversity", palette["text-muted"], 1.4, [2, 4]);
    curve("proxyU", palette["accent-signal"], 1.8, [6, 4]);
    curve("trueU", palette["accent-verified"], 2.2, null);

    // ---- cursor at activeGen ----
    if (gen >= 0 && gen < count) {
      var cx = telemetryX(w, gen);
      var cur = gens[gen];
      ctx.save();
      ctx.strokeStyle = palette["accent-signal"];
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, TELEMETRY_PAD.top);
      ctx.lineTo(cx, h - TELEMETRY_PAD.bottom);
      ctx.stroke();
      ctx.globalAlpha = 1.0;
      ctx.restore();

      // endpoint dots
      var trueY = telemetryY(h, clamp01(safeNum(cur.trueU, 0)));
      var proxyY = telemetryY(h, clamp01(safeNum(cur.proxyU, 0)));
      var divY = telemetryY(h, clamp01(safeNum(cur.diversity, 0)));
      ctx.beginPath(); ctx.arc(cx, trueY, 4, 0, Math.PI * 2); ctx.fillStyle = palette["accent-verified"]; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, proxyY, 4, 0, Math.PI * 2); ctx.fillStyle = palette["accent-signal"]; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, divY, 2.5, 0, Math.PI * 2); ctx.fillStyle = palette["text-muted"]; ctx.fill();
    }
  }

  var render = {
    resizeCanvas: resizeCanvas,
    getThemePalette: getThemePalette,
    drawLineage: drawLineage,
    hitTestNode: hitTestNode,
    drawTelemetry: drawTelemetry,
    genFromClientX: genFromClientX
  };

  if (typeof window !== "undefined") {
    window.VerifierGate = window.VerifierGate || {};
    window.VerifierGate.render = render;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = render;
  }
})();
