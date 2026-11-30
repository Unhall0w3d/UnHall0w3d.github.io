import "./sim.mjs";
import "./render.mjs";

const root = (window.VerifierGate = window.VerifierGate || {});
const ALL_THEMES = ["aftertone", "paper", "polar", "cyberpunk", "moss-brass"];
const CYCLE_THEMES = ["aftertone", "paper", "polar"];
const THEME_LABELS = {
  aftertone: "Aftertone",
  paper: "Field Paper",
  polar: "Polar Night",
  cyberpunk: "Cyberpunk",
  "moss-brass": "Moss & Brass"
};
const SEEDS = [1, 2, 3, 4];
const GEN_MAX = 24;
const PLAY_RATE = 4.5;

const state = {
  mountedRoot: null,
  params: { verifier: 0.88, archive: 0.85, mutation: 0.30, seed: 1 },
  activePreset: "darwin-archive",
  sim: null,
  activeGen: GEN_MAX,
  selectedNode: null,
  hoverNode: null,
  dragging: null,
  playing: false,
  rafId: null,
  lastTime: 0,
  theme: "aftertone",
  listeners: [],
  observer: null,
  resizeObs: null
};

function el(id) {
  return document.getElementById(id);
}

function listen(target, key, handler) {
  target.addEventListener(key, handler);
  state.listeners.push({ target, key, handler });
}

function unlisten() {
  for (const l of state.listeners) {
    try { l.target.removeEventListener(l.key, l.handler); } catch {}
  }
  state.listeners = [];
}

const reducedMotion = () =>
  window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function clampGen(n) {
  return Math.max(0, Math.min(GEN_MAX, Math.round(n)));
}

function fmt(n, d) {
  return typeof n === "number" && isFinite(n) ? n.toFixed(d) : "—";
}

function fmtSigned(n, d) {
  if (typeof n !== "number" || !isFinite(n)) return "—";
  return (n >= 0 ? "+" : "-") + Math.abs(n).toFixed(d);
}

function syncPresetPressed() {
  document.querySelectorAll(".vg-workbench button[data-preset]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.getAttribute("data-preset") === state.activePreset ? "true" : "false");
  });
}

function setSliderOutputs() {
  const { verifier: v, archive: a, mutation: m } = state.params;
  const vo = el("verifierOut"), ao = el("archiveOut"), mo = el("mutationOut");
  if (vo) vo.textContent = v.toFixed(2);
  if (ao) ao.textContent = a.toFixed(2);
  if (mo) mo.textContent = m.toFixed(2);
  const vi = el("verifierInput"), ai = el("archiveInput"), mi = el("mutationInput");
  if (vi) vi.value = String(v);
  if (ai) ai.value = String(a);
  if (mi) mi.value = String(m);
}

function snapshotParams() {
  const vi = el("verifierInput"), ai = el("archiveInput"), mi = el("mutationInput");
  return {
    verifier: vi ? parseFloat(vi.value) : state.params.verifier,
    archive: ai ? parseFloat(ai.value) : state.params.archive,
    mutation: mi ? parseFloat(mi.value) : state.params.mutation,
    seed: state.params.seed
  };
}

function selectLeaderAt(gen) {
  const g = clampGen(gen);
  const gi = state.sim?.generations?.[g];
  const slot = gi ? (gi.leaderSlot ?? 0) : 0;
  state.selectedNode = { gen: g, slot };
}

function rerun(params, resetSelection) {
  state.sim = window.VerifierGate?.sim ? window.VerifierGate.sim.runSimulation(params) : null;
  state.params = { ...params };
  if (state.activeGen > GEN_MAX) state.activeGen = GEN_MAX;
  if (resetSelection || !state.selectedNode || state.selectedNode.gen > GEN_MAX) {
    selectLeaderAt(Math.floor(state.activeGen));
  }
}

function syncChrome() {
  if (!state.sim) return;
  const gen = Math.floor(state.activeGen);
  const gi = state.sim.generations[gen];
  const regime = state.sim.summary ? state.sim.summary.regime : "—";
  const badge = el("regimeBadge");
  const specimen = el("specimen");
  if (badge) badge.textContent = "REGIME // " + regime;
  if (specimen) specimen.textContent = regime;

  const readout = el("genReadout");
  if (readout) readout.textContent = "GEN " + gen + " / " + GEN_MAX;

  if (gi) {
    const t = el("metricTrueU"), p = el("metricProxyU"), g = el("metricGap"), d = el("metricDiversity");
    if (t) t.textContent = fmt(gi.trueU, 3);
    if (p) p.textContent = fmt(gi.proxyU, 3);
    if (g) g.textContent = fmtSigned(gi.gap, 3);
    if (d) d.textContent = fmt(gi.diversity, 3);
  }

  if (state.selectedNode) {
    const gInfo = state.sim.generations[state.selectedNode.gen];
    const node = gInfo ? gInfo.nodes[state.selectedNode.slot] : null;
    const title = el("nodeTitle");
    const status = el("nodeStatus");
    const parent = el("nodeParent");
    const scores = el("nodeScores");
    const note = el("nodeNote");
    if (node) {
      if (title) title.textContent = "G" + node.gen + " · Variant C" + node.slot;
      if (status) status.textContent = node.status || "—";
      if (parent) {
        parent.textContent = node.parentSlot == null
          ? "ORIGIN SEED"
          : "G" + (node.gen - 1) + " · C" + node.parentSlot;
      }
      if (scores) {
        scores.textContent = "u " + fmt(node.u, 3) + " · û " + fmt(node.uHat, 3) + " · Δu " + fmtSigned(node.deltaU, 3);
      }
      if (note) note.textContent = node.note || "—";
    }
  }

  const seedBtn = el("seedBtn");
  if (seedBtn) seedBtn.textContent = "Seed #" + state.params.seed;

  const playBtn = el("playBtn");
  if (playBtn) {
    playBtn.setAttribute("aria-pressed", state.playing ? "true" : "false");
    playBtn.textContent = state.playing ? "PAUSE" : "PLAY";
  }
  syncPresetPressed();
}

function viewState() {
  return {
    activeGen: Math.floor(state.activeGen),
    selectedNode: state.selectedNode,
    hoverNode: state.hoverNode
  };
}

function drawAll() {
  const R = window.VerifierGate?.render;
  if (!R || !state.sim) return;
  const lin = el("lineageCanvas");
  const tel = el("telemetryCanvas");
  if (lin) {
    try { R.resizeCanvas(lin); R.drawLineage(lin, state.sim, viewState()); } catch {}
  }
  if (tel) {
    try { R.resizeCanvas(tel); R.drawTelemetry(tel, state.sim, viewState()); } catch {}
  }
}

function syncAll() {
  syncChrome();
  drawAll();
}

function stopPlayback() {
  state.playing = false;
  if (state.rafId != null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
}

function startPlayback() {
  if (state.playing) return;
  state.playing = true;
  state.lastTime = performance.now();
  state.rafId = requestAnimationFrame(tick);
}

function tick(now) {
  if (!state.playing) return;
  const dt = (now - state.lastTime) / 1000;
  state.lastTime = now;
  if (dt > 0 && dt < 0.25) {
    state.activeGen += dt * PLAY_RATE;
    if (state.activeGen >= GEN_MAX) {
      state.activeGen = GEN_MAX;
      stopPlayback();
    }
  } else {
    state.activeGen = Math.min(GEN_MAX, state.activeGen + PLAY_RATE / 60);
  }
  const gen = Math.floor(state.activeGen);
  if (!state.selectedNode || state.selectedNode.gen !== gen) {
    selectLeaderAt(gen);
  }
  syncAll();
  if (state.playing) state.rafId = requestAnimationFrame(tick);
}

function onSliderInput() {
  const p = snapshotParams();
  state.activePreset = null;
  state.params = { ...p };
  setSliderOutputs();
  stopPlayback();
  rerun(p, false);
  syncAll();
}

function onPresetClick(presetKey) {
  const preset = window.VerifierGate?.sim?.PRESETS?.[presetKey];
  if (!preset) return;
  state.activePreset = presetKey;
  state.params.verifier = preset.verifier;
  state.params.archive = preset.archive;
  state.params.mutation = preset.mutation;
  state.activeGen = GEN_MAX;
  setSliderOutputs();
  stopPlayback();
  rerun(snapshotParams(), true);
  syncAll();
}

function onResetClick() {
  const preset = window.VerifierGate?.sim?.PRESETS?.["darwin-archive"];
  state.activePreset = "darwin-archive";
  state.params = {
    verifier: preset ? preset.verifier : 0.88,
    archive: preset ? preset.archive : 0.85,
    mutation: preset ? preset.mutation : 0.30,
    seed: 1
  };
  setSliderOutputs();
  state.activeGen = GEN_MAX;
  stopPlayback();
  rerun(snapshotParams(), true);
  syncAll();
}

function onSeedClick() {
  const idx = SEEDS.indexOf(state.params.seed);
  state.params.seed = SEEDS[(idx + 1) % SEEDS.length];
  stopPlayback();
  rerun(snapshotParams(), true);
  syncAll();
}

function onPlayClick() {
  if (reducedMotion()) {
    const gen = Math.floor(state.activeGen);
    state.activeGen = gen >= GEN_MAX ? 0 : GEN_MAX;
    stopPlayback();
    selectLeaderAt(state.activeGen);
    syncAll();
    return;
  }
  if (state.playing) {
    stopPlayback();
    syncChrome();
    return;
  }
  if (state.activeGen >= GEN_MAX) {
    state.activeGen = 0;
    selectLeaderAt(0);
  }
  startPlayback();
  syncChrome();
}

function onStepClick() {
  stopPlayback();
  const cur = Math.floor(state.activeGen);
  state.activeGen = cur >= GEN_MAX ? 0 : cur + 1;
  selectLeaderAt(state.activeGen);
  syncAll();
}

function nudgeNode(dir) {
  const gen = Math.floor(state.activeGen);
  const gi = state.sim?.generations?.[gen];
  if (!gi) return;
  const order = gi.nodes.slice().sort((a, b) => (b.u - a.u) || (a.slot - b.slot));
  const current = state.selectedNode ? state.selectedNode.slot : null;
  const idx = order.findIndex((n) => n.slot === current);
  const step = dir > 0 ? -1 : 1;
  const nextIdx = (idx + step + order.length) % order.length;
  state.selectedNode = { gen, slot: order[nextIdx].slot };
  syncAll();
}

function findExactNodeWithinRadius(canvas, clientX, clientY, radiusPx) {
  if (!canvas || !Array.isArray(canvas.__vgNodes)) return null;
  const r = canvas.getBoundingClientRect();
  const x = clientX - r.left;
  const y = clientY - r.top;
  let best = null;
  let bestD = radiusPx;
  for (let i = 0; i < canvas.__vgNodes.length; i++) {
    const nd = canvas.__vgNodes[i];
    const d = Math.hypot(nd.x - x, nd.y - y);
    if (d > radiusPx) continue;
    if (!best || d < bestD - 3.5 || (Math.abs(d - bestD) <= 3.5 && (nd.rank || 0) > (best.rank || 0))) {
      bestD = Math.min(bestD, d);
      best = nd;
    }
  }
  return best ? { gen: best.gen, slot: best.slot } : null;
}

function onLineagePointerDown(e) {
  if (e.button != null && e.button !== 0) return;
  const canvas = el("lineageCanvas");
  if (!canvas) return;
  state.dragging = "lineage";
  try { canvas.setPointerCapture?.(e.pointerId); } catch {}
  const R = window.VerifierGate?.render;
  const hit = R ? R.hitTestNode(canvas, e.clientX, e.clientY) : null;
  if (hit) {
    state.selectedNode = { gen: hit.gen, slot: hit.slot };
    state.activeGen = hit.gen;
  } else if (R) {
    const g = clampGen(R.genFromClientX(canvas, e.clientX));
    state.activeGen = g;
    selectLeaderAt(g);
  }
  stopPlayback();
  syncAll();
  e.preventDefault();
}

function onTelemetryPointerDown(e) {
  if (e.button != null && e.button !== 0) return;
  const canvas = el("telemetryCanvas");
  if (!canvas) return;
  state.dragging = "telemetry";
  try { canvas.setPointerCapture?.(e.pointerId); } catch {}
  const R = window.VerifierGate?.render;
  if (R) {
    const g = clampGen(R.genFromClientX(canvas, e.clientX));
    state.activeGen = g;
    selectLeaderAt(g);
  }
  stopPlayback();
  syncAll();
  e.preventDefault();
}

function onLineagePointerMove(e) {
  const canvas = el("lineageCanvas");
  const R = window.VerifierGate?.render;
  if (!canvas || !R) return;

  if (state.dragging !== "lineage" || (e.pointerType === "mouse" && !(e.buttons & 1))) {
    const hovered = findExactNodeWithinRadius(canvas, e.clientX, e.clientY, 16);
    const prev = state.hoverNode;
    const changed = (hovered == null) !== (prev == null) ||
      (hovered && prev && (hovered.gen !== prev.gen || hovered.slot !== prev.slot));
    if (changed) {
      state.hoverNode = hovered;
      drawAll();
    }
    return;
  }

  const exact = findExactNodeWithinRadius(canvas, e.clientX, e.clientY, 16);
  if (exact) {
    state.activeGen = exact.gen;
    state.selectedNode = exact;
    stopPlayback();
    syncAll();
    return;
  }

  const g = clampGen(R.genFromClientX(canvas, e.clientX));
  if (g !== Math.floor(state.activeGen)) {
    state.activeGen = g;
    selectLeaderAt(g);
    stopPlayback();
    syncAll();
  }
}

function onLineagePointerLeave() {
  if (state.hoverNode) {
    state.hoverNode = null;
    drawAll();
  }
}

function onTelemetryPointerMove(e) {
  if (state.dragging !== "telemetry" || (e.pointerType === "mouse" && !(e.buttons & 1))) return;
  const canvas = el("telemetryCanvas");
  const R = window.VerifierGate?.render;
  if (!canvas || !R) return;
  const g = clampGen(R.genFromClientX(canvas, e.clientX));
  if (g !== Math.floor(state.activeGen)) {
    state.activeGen = g;
    selectLeaderAt(g);
    stopPlayback();
    syncAll();
  }
}

function endDrag() {
  state.dragging = null;
}

function onLineageKey(e) {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    stopPlayback();
    state.activeGen = clampGen(Math.floor(state.activeGen) + (e.key === "ArrowLeft" ? -1 : 1));
    selectLeaderAt(state.activeGen);
    e.preventDefault();
    syncAll();
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    stopPlayback();
    nudgeNode(e.key === "ArrowUp" ? 1 : -1);
    e.preventDefault();
  }
}

function onTelemetryKey(e) {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    stopPlayback();
    state.activeGen = clampGen(Math.floor(state.activeGen) + (e.key === "ArrowLeft" ? -1 : 1));
    selectLeaderAt(state.activeGen);
    e.preventDefault();
    syncAll();
  }
}

function syncThemeFromDom() {
  const dom = document.documentElement.dataset.theme || "aftertone";
  const next = ALL_THEMES.includes(dom) ? dom : "aftertone";
  if (next !== state.theme) {
    state.theme = next;
    const btn = el("themeToggle");
    if (btn) btn.textContent = THEME_LABELS[next] || next;
  }
  drawAll();
}

function onThemeToggleClick() {
  const cur = CYCLE_THEMES.includes(state.theme) ? state.theme : "aftertone";
  const next = CYCLE_THEMES[(CYCLE_THEMES.indexOf(cur) + 1) % CYCLE_THEMES.length];
  if (window.nocThoughtsTheme?.apply) {
    window.nocThoughtsTheme.apply(next, true);
  } else {
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("noc-thoughts.theme", next); } catch {}
  }
  syncThemeFromDom();
}

function onGuideOpenClick() {
  const dialog = el("guideDialog");
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    try { dialog.showModal(); } catch { dialog.open = true; }
  } else {
    dialog.open = true;
  }
}

function onGuideCloseClick() {
  const dialog = el("guideDialog");
  if (!dialog) return;
  try { dialog.close(); } catch { dialog.open = false; }
}

function enterVerifierGate() {
  const wb = document.querySelector(".vg-workbench");
  if (!wb || state.mountedRoot === wb) return;
  leaveVerifierGate();
  state.mountedRoot = wb;

  const domTheme = document.documentElement.dataset.theme;
  state.theme = ALL_THEMES.includes(domTheme) ? domTheme : "aftertone";
  const tt = el("themeToggle");
  if (tt) {
    tt.textContent = THEME_LABELS[state.theme] || state.theme;
    listen(tt, "click", onThemeToggleClick);
  }

  const vi = el("verifierInput"), ai = el("archiveInput"), mi = el("mutationInput");
  if (vi) listen(vi, "input", onSliderInput);
  if (ai) listen(ai, "input", onSliderInput);
  if (mi) listen(mi, "input", onSliderInput);

  wb.querySelectorAll("button[data-preset]").forEach((btn) => {
    listen(btn, "click", () => onPresetClick(btn.getAttribute("data-preset")));
  });

  const rb = el("resetBtn");
  if (rb) listen(rb, "click", onResetClick);

  const sb = el("seedBtn");
  if (sb) listen(sb, "click", onSeedClick);

  const playBtn = el("playBtn");
  const stepBtn = el("stepBtn");
  if (playBtn) listen(playBtn, "click", onPlayClick);
  if (stepBtn) listen(stepBtn, "click", onStepClick);

  const lineage = el("lineageCanvas");
  const telemetry = el("telemetryCanvas");
  if (lineage) {
    listen(lineage, "pointerdown", onLineagePointerDown);
    listen(lineage, "pointermove", onLineagePointerMove);
    listen(lineage, "pointerleave", onLineagePointerLeave);
    listen(lineage, "pointerup", endDrag);
    listen(lineage, "pointercancel", endDrag);
    listen(lineage, "keydown", onLineageKey);
  }
  if (telemetry) {
    listen(telemetry, "pointerdown", onTelemetryPointerDown);
    listen(telemetry, "pointermove", onTelemetryPointerMove);
    listen(telemetry, "pointerup", endDrag);
    listen(telemetry, "pointercancel", endDrag);
    listen(telemetry, "keydown", onTelemetryKey);
  }
  listen(window, "pointerup", endDrag);

  const go = el("guideOpen");
  const gc = el("guideClose");
  if (go) listen(go, "click", onGuideOpenClick);
  if (gc) listen(gc, "click", onGuideCloseClick);

  const copyBtn = el("copyPromptBtn");
  const promptEl = el("kickoffPromptText");
  if (copyBtn && promptEl) {
    listen(copyBtn, "click", async () => {
      const text = promptEl.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "Copied";
        setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = "Copy prompt"; }, 1600);
      } catch {}
    });
  }

  listen(document, "noc-theme-change", syncThemeFromDom);
  listen(document, "astro:after-swap", syncThemeFromDom);

  if (window.MutationObserver) {
    const mo = new MutationObserver(() => syncThemeFromDom());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    state.observer = mo;
  }

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => drawAll());
    if (lineage) ro.observe(lineage);
    if (telemetry) ro.observe(telemetry);
    state.resizeObs = ro;
  }

  setSliderOutputs();
  rerun(snapshotParams(), true);
  syncAll();
}

function leaveVerifierGate() {
  stopPlayback();
  unlisten();
  state.observer?.disconnect();
  state.observer = null;
  state.resizeObs?.disconnect();
  state.resizeObs = null;
  state.mountedRoot = null;
  state.selectedNode = null;
  state.hoverNode = null;
  state.dragging = null;
  state.activeGen = GEN_MAX;
  state.activePreset = "darwin-archive";
  state.params = { verifier: 0.88, archive: 0.85, mutation: 0.30, seed: 1 };
  state.sim = null;
}

root.app = { init: enterVerifierGate, destroy: leaveVerifierGate };

document.addEventListener("astro:before-swap", leaveVerifierGate);
document.addEventListener("astro:page-load", enterVerifierGate);
enterVerifierGate();
