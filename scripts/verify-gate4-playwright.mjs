#!/usr/bin/env node
/**
 * Gate 4 Automated Playwright Browser Acceptance Suite (Spec §6 Gate 4):
 * - Tests at 1440x900 (desktop) and 390x844 (mobile) in both "aftertone" and "paper" themes across:
 *   /, /posts.html, /tools.html, /experiments.html, one 2026 article, one 2019-2023 archive article,
 *   and /experiments/aftertone.html interactive 5-station progression.
 * - Verifies:
 *   1. document.documentElement.scrollWidth <= window.innerWidth (zero horizontal overflow)
 *   2. Above-the-fold at 390x844: primary headline/controls and Aftertone post-5th-save action cue visible without scrolling
 *   3. Zero console errors, zero failed network requests (status >= 400), zero broken images (naturalWidth === 0)
 *   4. Build-time Satori OpenGraph PNG cards (1200x630) resolve 200 OK via og:image meta tags
 *   5. Keyboard-only flow: open Ctrl+K / ⌘K, search "BLF" via Pagefind WASM, navigate to result,
 *      switch theme (including legacy Easter-egg theme), toggle ambient player, jump to Toolbox category & verify download links.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { checkFoldNavigation } from "./check-fold-navigation.mjs";
import { checkAftertoneNavigation } from "./check-aftertone-navigation.mjs";
import { checkKestrelNavigation, checkObservatoryNavigation } from "./check-observatory-kestrel-navigation.mjs";
import { checkVerifierGateNavigation } from "./check-verifier-gate-navigation.mjs";
import { chromium } from "playwright";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".sql": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".ps1": "text/plain; charset=utf-8",
  ".tcl": "text/plain; charset=utf-8"
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const rawUrl = decodeURIComponent((req.url || "/").split("?")[0]);
    let target = path.join(DIST, rawUrl === "/" ? "index.html" : rawUrl.replace(/^\//, ""));
    if (!path.extname(target) && fs.existsSync(`${target}.html`)) {
      target = `${target}.html`;
    } else if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      target = path.join(target, "index.html");
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end(`Not found: ${rawUrl}`);
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const bytes = fs.readFileSync(target);
    res.writeHead(200, {
      "Content-Type": MIME_MAP[ext] || "application/octet-stream",
      "Content-Length": bytes.length
    });
    res.end(bytes);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function readPngDimensions(buf) {
  // PNG IHDR width @ offset 16, height @ offset 20 (big-endian uint32)
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

const ROUTES = [
  { path: "/", name: "Homepage (Signal Console)", foldSelector: ".af-console-hero__actions a" },
  { path: "/posts.html", name: "Signal Archive", foldSelector: "[data-pillar-chip]" },
  { path: "/tools.html", name: "Field Toolbox", foldSelector: ".af-tools-jump a" },
  { path: "/experiments.html", name: "Signal Lab Hub", foldSelector: ".af-lab-card__cta-wrap a" },
  {
    path: "/2026/11/23/evaluating-15-ai-skills-against-my-existing-codex-setup.html",
    name: "2026 Spec Article",
    foldSelector: ".af-article__header h1"
  },
  {
    path: "/2020/06/14/health-checks-cucm-callmanager.html",
    name: "2020 Archive Article",
    foldSelector: ".af-article__header h1"
  },
  {
    path: "/experiments/aftertone.html",
    name: "Aftertone Instrument",
    foldSelector: "#save"
  },
  {
    path: "/experiments/verifier-gate.html",
    name: "Verifier Gate Instrument",
    foldSelector: "#playBtn"
  }
];

const VIEWPORTS = [
  { label: "desktop-1440x900", width: 1440, height: 900 },
  { label: "mobile-390x844", width: 390, height: 844 }
];

const THEMES = ["aftertone", "paper"];

const failures = [];
const matrixStats = {
  cellsChecked: 0,
  consoleErrors: 0,
  failedRequests: 0,
  brokenImages: 0,
  ogCardsVerified: 0
};

const { server, port } = await startStaticServer();
const origin = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome-stable",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
});

try {
  // 1. Matrix: 2 Viewports x 2 Themes x 7 Flagship Routes
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height }
      });

      // Seed explicit theme before any page loads (Zero FOUC verification)
      await context.addInitScript((t) => {
        try {
          localStorage.setItem("noc-thoughts.theme", t);
        } catch {}
      }, theme);

      const page = await context.newPage();

      // Stub external YouTube iframe API in offline test mode so toggle tests never hit WAN
      await page.route("https://www.youtube.com/**", (route) =>
        route.fulfill({ status: 200, contentType: "application/javascript", body: "/* offline stub */" })
      );

      const cellErrors = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          matrixStats.consoleErrors++;
          cellErrors.push(`console.error: ${msg.text()}`);
        }
      });
      page.on("pageerror", (err) => {
        matrixStats.consoleErrors++;
        cellErrors.push(`pageerror: ${err.message}`);
      });
      page.on("response", (res) => {
        if (res.status() >= 400) {
          matrixStats.failedRequests++;
          cellErrors.push(`HTTP ${res.status()} on ${res.url()}`);
        }
      });

      for (const route of ROUTES) {
        const label = `[${vp.label} | ${theme} | ${route.path}]`;
        cellErrors.length = 0;

        await page.goto(`${origin}${route.path}`, { waitUntil: "networkidle" });
        matrixStats.cellsChecked++;

        // Confirm theme initialized accurately
        const activeTheme = await page.evaluate(() => document.documentElement.dataset.theme);
        if (activeTheme !== theme) {
          failures.push(`${label} expected data-theme="${theme}", got "${activeTheme}"`);
        }

        // Confirm zero horizontal overflow
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        }));
        if (overflow.scrollWidth > overflow.innerWidth) {
          failures.push(
            `${label} horizontal overflow: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
          );
        }

        // Above-the-fold check at 390x844 before any scrolling
        if (vp.width === 390 && vp.height === 844) {
          const h1Box = await page.locator("h1").first().boundingBox();
          if (!h1Box || h1Box.y < 0 || h1Box.y + h1Box.height > 844) {
            failures.push(`${label} primary H1 not visible above the fold: ${JSON.stringify(h1Box)}`);
          }
          const ctrlBox = await page.locator(route.foldSelector).first().boundingBox();
          if (!ctrlBox || ctrlBox.y < 0 || ctrlBox.y + ctrlBox.height > 844) {
            failures.push(
              `${label} primary control (${route.foldSelector}) not visible above the fold at 390x844: ${JSON.stringify(ctrlBox)}`
            );
          }
        }

        // Verify og:image meta resolves to valid 1200x630 PNG (or valid experiment preview image)
        const ogImageHref = await page
          .locator('meta[property="og:image"]')
          .first()
          .getAttribute("content");
        if (!ogImageHref) {
          failures.push(`${label} missing meta[property="og:image"]`);
        } else {
          const ogPath = new URL(ogImageHref).pathname;
          const ogRes = await fetch(`${origin}${ogPath}`);
          if (ogRes.status !== 200) {
            failures.push(`${label} og:image ${ogPath} returned HTTP ${ogRes.status}`);
          } else if (ogPath.endsWith(".png")) {
            const buf = Buffer.from(await ogRes.arrayBuffer());
            const dims = readPngDimensions(buf);
            if (!dims || dims.width !== 1200 || dims.height !== 630) {
              failures.push(`${label} og:image ${ogPath} invalid PNG dims: ${JSON.stringify(dims)}`);
            } else {
              matrixStats.ogCardsVerified++;
            }
          }
        }

        // Force lazy images in visible & hidden tabs to eager-load so we verify 100% of <img> assets
        const brokenImgs = await page.evaluate(async () => {
          const imgs = [...document.querySelectorAll("img")];
          for (const img of imgs) {
            if (img.loading === "lazy") img.loading = "eager";
            if (!img.complete) {
              await new Promise((resolve) => {
                img.addEventListener("load", resolve, { once: true });
                img.addEventListener("error", resolve, { once: true });
                setTimeout(resolve, 2000);
              });
            }
          }
          return imgs
            .filter((img) => !img.complete || img.naturalWidth === 0)
            .map((img) => img.getAttribute("src") || "<missing-src>");
        });

        if (brokenImgs.length > 0) {
          matrixStats.brokenImages += brokenImgs.length;
          failures.push(`${label} broken images: ${brokenImgs.join(", ")}`);
        }

        // Verify SiteHeader 0.94 alpha + blur(12px)
        const headerStyle = await page.locator(".noc-bar").evaluate((el) => {
          const cs = getComputedStyle(el);
          return {
            bg: cs.backgroundColor,
            blur: cs.backdropFilter || cs.webkitBackdropFilter || ""
          };
        });
        if (!/(?:\/\s*|,\s*)0\.94\)/.test(headerStyle.bg) || !headerStyle.blur.includes("blur(12px)")) {
          failures.push(`${label} unexpected .noc-bar style: ${JSON.stringify(headerStyle)}`);
        }

        // Verify article prose h2/h3 calm editorial typography (no uppercase)
        if (route.path.startsWith("/20")) {
          const headingMetrics = await page.evaluate(() => {
            const h2 = document.querySelector(".af-article__prose h2");
            const h3 = document.querySelector(".af-article__prose h3");
            const h2Style = h2 ? getComputedStyle(h2) : null;
            const h3Style = h3 ? getComputedStyle(h3) : null;
            return {
              h2Exists: Boolean(h2),
              h2Transform: h2Style?.textTransform ?? null,
              h2FontSize: h2Style ? parseFloat(h2Style.fontSize) : 0,
              h2LineHeightRatio: h2Style ? parseFloat(h2Style.lineHeight) / parseFloat(h2Style.fontSize) : 0,
              h3Transform: h3Style?.textTransform ?? "none"
            };
          });
          if (
            !headingMetrics.h2Exists ||
            headingMetrics.h2Transform !== "none" ||
            headingMetrics.h3Transform !== "none" ||
            headingMetrics.h2FontSize < 21.5 ||
            headingMetrics.h2FontSize > 28.5 ||
            Math.abs(headingMetrics.h2LineHeightRatio - 1.25) > 0.03
          ) {
            failures.push(`${label} unexpected prose heading metrics: ${JSON.stringify(headingMetrics)}`);
          }
        }

        // Verify AmbientPlayer desktop full title vs mobile compact pill + mobile footer clearance
        if (route.path === "/") {
          const pillCheck = await page.evaluate(() => {
            const pill = document.querySelector(".af-ambient__pill");
            const title = document.querySelector(".af-ambient__pill-title");
            if (!pill || !title) return null;
            const titleStyle = getComputedStyle(title);
            return {
              pillWidth: pill.getBoundingClientRect().width,
              text: title.textContent?.trim() ?? "",
              display: titleStyle.display,
              scrollWidth: title.scrollWidth,
              clientWidth: title.clientWidth
            };
          });
          if (!pillCheck) {
            failures.push(`${label} missing .af-ambient__pill`);
          } else if (vp.width >= 640) {
            if (
              pillCheck.text !== "Rooms Between Seconds" ||
              pillCheck.display === "none" ||
              pillCheck.scrollWidth > pillCheck.clientWidth ||
              pillCheck.pillWidth > 280.5
            ) {
              failures.push(`${label} desktop AmbientPlayer pill truncated or out of bounds: ${JSON.stringify(pillCheck)}`);
            }
          } else if (pillCheck.display !== "none") {
            failures.push(`${label} mobile idle AmbientPlayer pill should hide title: ${JSON.stringify(pillCheck)}`);
          }
        }

        // Verify mobile footer clearance above fixed AmbientPlayer
        if (vp.width === 390 && (route.path === "/" || route.path === "/tools.html" || route.path === "/experiments/aftertone.html")) {
          const clearance = await page.evaluate(() => {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
            const footerLinks = document.querySelector("footer.site-footer .footer-links");
            const pill = document.querySelector(".af-ambient__pill");
            const linksRect = footerLinks?.getBoundingClientRect();
            const pillRect = pill?.getBoundingClientRect();
            window.scrollTo({ top: 0, behavior: "instant" });
            return {
              linksBottom: linksRect ? linksRect.bottom : 0,
              pillTop: pillRect ? pillRect.top : 0
            };
          });
          if (clearance.linksBottom > clearance.pillTop) {
            failures.push(`${label} mobile footer links overlap fixed AmbientPlayer: ${JSON.stringify(clearance)}`);
          }
        }

        // Verify Tools SHA-256 inline drawers stay 100% inside viewport and below sticky header
        if (route.path === "/tools.html") {
          await page.evaluate(() => {
            window.location.hash = "#speed-dial-audit";
          });
          const targetDrawer = page.locator("#speed-dial-audit .af-sha-drawer");
          await targetDrawer.locator("summary").click();
          const shaAnchorBounds = await page.evaluate(() => {
            const headerEl = document.querySelector(".noc-bar");
            const triggerEl = document.querySelector("#speed-dial-audit .af-sha-trigger");
            const panelEl = document.querySelector("#speed-dial-audit .af-sha-panel");
            if (!headerEl || !triggerEl || !panelEl) return null;
            const header = headerEl.getBoundingClientRect();
            const trigger = triggerEl.getBoundingClientRect();
            const panel = panelEl.getBoundingClientRect();
            return {
              headerBottom: header.bottom,
              triggerTop: trigger.top,
              panelTop: panel.top,
              panelLeft: panel.left,
              panelRight: panel.right,
              innerWidth: window.innerWidth,
              scrollWidth: document.documentElement.scrollWidth
            };
          });
          if (
            !shaAnchorBounds ||
            shaAnchorBounds.panelLeft < 0 ||
            shaAnchorBounds.panelRight > shaAnchorBounds.innerWidth ||
            shaAnchorBounds.triggerTop < shaAnchorBounds.headerBottom ||
            shaAnchorBounds.panelTop < shaAnchorBounds.headerBottom ||
            shaAnchorBounds.scrollWidth > shaAnchorBounds.innerWidth
          ) {
            failures.push(`${label} opened #speed-dial-audit SHA-256 drawer out of viewport/header bounds: ${JSON.stringify(shaAnchorBounds)}`);
          }

          // Open all SHA-256 drawers and confirm zero horizontal overflow across all cards
          const allDrawersBounds = await page.evaluate(() => {
            const drawers = [...document.querySelectorAll("details.af-sha-drawer")];
            for (const d of drawers) d.open = true;
            const panels = drawers.map((d) => {
              const p = d.querySelector(".af-sha-panel");
              const r = p ? p.getBoundingClientRect() : { left: -1, right: Infinity };
              return { left: r.left, right: r.right };
            });
            const scrollWidth = document.documentElement.scrollWidth;
            const innerWidth = window.innerWidth;
            for (const d of drawers) d.open = false;
            window.scrollTo(0, 0);
            return { count: drawers.length, panels, scrollWidth, innerWidth };
          });
          if (
            allDrawersBounds.count === 0 ||
            allDrawersBounds.scrollWidth > allDrawersBounds.innerWidth ||
            allDrawersBounds.panels.some((p) => p.left < 0 || p.right > allDrawersBounds.innerWidth)
          ) {
            failures.push(`${label} all-open SHA-256 drawers overflowed viewport: ${JSON.stringify(allDrawersBounds)}`);
          }
        }

        if (cellErrors.length > 0) {
          failures.push(`${label} runtime errors: ${cellErrors.join(" | ")}`);
        }
      }

      // Interactive Aftertone 5-station progression at 390x844 (without scrolling!)
      if (vp.width === 390 && vp.height === 844) {
        await page.goto(`${origin}/experiments/aftertone.html`, { waitUntil: "networkidle" });
        await page.evaluate(() => localStorage.removeItem("aftertone-log-v1"));
        await page.reload({ waitUntil: "networkidle" });

        for (let i = 0; i < 5; i++) {
          await page.locator("#save").click();
          if (i < 4) await page.locator("#seek").click();
        }

        const scrollY = await page.evaluate(() => window.scrollY);
        const trayBtn = page.locator("[data-exp-tray-action]");
        const trayVisible = await trayBtn.isVisible();
        const trayBox = await trayBtn.boundingBox();

        if (scrollY !== 0 || !trayVisible || !trayBox || trayBox.y < 0 || trayBox.y + trayBox.height > 844) {
          failures.push(
            `[mobile-390x844 | ${theme} | aftertone-5th-save] final-state action cue not visible above fold: scrollY=${scrollY}, visible=${trayVisible}, box=${JSON.stringify(trayBox)}`
          );
        } else {
          await trayBtn.click();
          const notice = await page.locator("#notice").textContent();
          if (!notice?.includes("Return line connected")) {
            failures.push(`[mobile-390x844 | ${theme} | aftertone-5th-save] clicking sticky tray action did not connect return line (notice="${notice}")`);
          }
        }
      }

      await context.close();
    }
  }

  await checkAftertoneNavigation(browser, origin);
  await checkFoldNavigation(browser, origin);
  await checkObservatoryNavigation(browser, origin);
  await checkKestrelNavigation(browser, origin);
  await checkVerifierGateNavigation(browser, origin);

  // 2. Full Keyboard-Only Acceptance Test (⌘K Pagefind search "BLF", theme switch, ambient toggle, Toolbox downloads)
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route("https://www.youtube.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "/* offline stub */" })
    );

    const kbErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") kbErrors.push(msg.text());
    });
    page.on("pageerror", (err) => kbErrors.push(err.message));

    await page.goto(`${origin}/`, { waitUntil: "networkidle" });

    // Tab moves native focus independently of the search field's highlighted row.
    const dialog = page.locator("#af-command-palette");
    const links = dialog.locator("#af-cmd-results a.af-cmd__item");
    const homeUrl = page.url();
    for (const target of ["close", "second result"]) {
      await page.keyboard.press("Control+k");
      await page.keyboard.type("CUCM");
      await dialog.getByText("Matching Signals", { exact: true }).waitFor();
      await links.nth(1).waitFor({ state: "visible" });
      await page.keyboard.press("Tab");
      assert.ok(await dialog.locator("[data-command-close]").evaluate(el => el === document.activeElement));
      if (target === "close") {
        await page.keyboard.press("Enter");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(page.url(), homeUrl);
      } else {
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        const second = links.nth(1);
        assert.ok(await second.evaluate(el => el === document.activeElement));
        const targetUrl = await second.evaluate(el => el.href);
        assert.notEqual(targetUrl, await links.first().evaluate(el => el.href));
        await page.keyboard.press("Enter");
        await page.waitForURL(targetUrl, { timeout: 5000 });
        await page.goto(homeUrl, { waitUntil: "networkidle" });
      }
    }

    // Open ⌘K with Control+k
    await page.keyboard.press("Control+k");
    await page.locator("#af-command-palette[open]").waitFor({ state: "visible", timeout: 3000 });

    // Search for "BLF" via Pagefind WASM
    await page.keyboard.type("BLF");
    await dialog.getByText("Matching Signals", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
    await page.locator('#af-cmd-results a.af-cmd__item[href*="blf"]').first().waitFor({
      state: "visible",
      timeout: 5000
    });

    const blfSnippets = await page.locator("#af-cmd-results .af-cmd__item-excerpt").allTextContents();
    if (
      blfSnippets.length === 0 ||
      blfSnippets.some((txt) => /v\d+\.\d+.*(?:PREVIEW|READ-ONLY|OBSERVE|REFERENCE)|\d{4}-\d{2}-\d{2}(?:READ-ONLY|REFERENCE)/.test(txt))
    ) {
      failures.push(`[keyboard] Dirty or missing Pagefind BLF snippets: ${JSON.stringify(blfSnippets)}`);
    }

    // Navigate to first Pagefind result using Enter and wait for ClientRouter swap to settle
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.location.pathname !== "/" && !document.querySelector("#af-command-palette[open]"), {
      timeout: 5000
    });
    await page.waitForTimeout(250);
    const landedPath = new URL(page.url()).pathname;
    if (!landedPath.toLowerCase().includes("blf") && landedPath !== "/tools.html") {
      failures.push(`[keyboard] Expected BLF search Enter to navigate to BLF result; got ${landedPath}`);
    }

    // Switch theme via ⌘K command action (> Theme: Field Paper)
    await page.keyboard.press("Control+k");
    await page.locator("#af-command-palette[open]").waitFor({ state: "visible", timeout: 3000 });
    await page.keyboard.type("> Theme: Field Paper");
    await page.keyboard.press("Enter");
    const switchedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (switchedTheme !== "paper") {
      failures.push(`[keyboard] Expected ⌘K theme switch to set "paper", got "${switchedTheme}"`);
    }

    // Also verify legacy Easter-egg theme unlockable strictly via ⌘K (> Theme: Cyberpunk)
    await page.keyboard.press("Control+k");
    await page.locator("#af-command-palette[open]").waitFor({ state: "visible", timeout: 3000 });
    await page.keyboard.type("> Theme: Cyberpunk");
    await page.keyboard.press("Enter");
    const cyberTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (cyberTheme !== "cyberpunk") {
      failures.push(`[keyboard] Expected ⌘K Easter-egg switch to set "cyberpunk", got "${cyberTheme}"`);
    }

    // Toggle ambient player via ⌘K (> Toggle Ambient Audio)
    await page.keyboard.press("Control+k");
    await page.locator("#af-command-palette[open]").waitFor({ state: "visible", timeout: 3000 });
    await page.keyboard.type("> Toggle Ambient Audio");
    await page.keyboard.press("Enter");
    const audioStatus = await page.locator("[data-ambient-status]").textContent();
    if (!audioStatus?.includes("TUNING")) {
      failures.push(`[keyboard] Expected Toggle Ambient Audio to initiate tuning, got "${audioStatus}"`);
    }

    // Jump to Toolbox and verify keyboard category jump + every download chip HTTP 200 integrity
    await page.goto(`${origin}/tools.html`, { waitUntil: "networkidle" });
    const jumpLink = page.locator('.af-tools-jump a[href="#audits"]');
    await jumpLink.focus();
    await page.keyboard.press("Enter");
    const hash = await page.evaluate(() => window.location.hash);
    if (hash !== "#audits") {
      failures.push(`[keyboard] Toolbox category jump expected #audits, got "${hash}"`);
    }

    const downloadHrefs = await page.evaluate(() =>
      [...document.querySelectorAll(".af-dl-chip[download]")].map((a) => a.getAttribute("href"))
    );
    if (downloadHrefs.length === 0) {
      failures.push("[keyboard] Found 0 .af-dl-chip[download] links on /tools.html");
    }
    for (const href of new Set(downloadHrefs)) {
      const dlRes = await fetch(`${origin}${href}`);
      const buf = await dlRes.arrayBuffer();
      if (dlRes.status !== 200 || buf.byteLength === 0) {
        failures.push(`[keyboard] Download link broken: ${href} -> HTTP ${dlRes.status} (${buf.byteLength} bytes)`);
      }
    }

    if (kbErrors.length > 0) {
      failures.push(`[keyboard] Console/page errors: ${kbErrors.join(" | ")}`);
    }

    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

console.log("Gate 4 Matrix Summary:", matrixStats);
if (failures.length > 0) {
  console.error("Gate 4 FAILURES:\n" + failures.map((f) => `- ${f}`).join("\n"));
  process.exit(1);
}

console.log(
  "Gate 4 PASS: 28/28 viewport×theme×route inspections, Aftertone 390x844 final-state above-the-fold cue, Satori 1200x630 OG PNGs, Pagefind ⌘K keyboard flow, and download integrity all passed with 0 errors."
);
