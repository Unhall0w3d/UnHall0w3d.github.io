#!/usr/bin/env node
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4321").origin;
const routes = [
  {
    path: "/2026/08/25/finding-active-phone-extensions-and-voicemail-profiles-using-cucm-sql.html",
    block: ".frame:not(.is-terminal) pre[data-language=sql]",
    name: "SQL editor",
    testUnframed: true
  },
  {
    path: "/2026/09/11/updating-cucm-blf-labels-with-python.html",
    block: ".frame.is-terminal pre[data-language=sh]",
    name: "shell terminal",
    testPreview: true
  }
];

const plainBackgrounds = {
  aftertone: "rgb(11, 13, 16)",
  paper: "rgb(23, 25, 28)",
  polar: "rgb(5, 8, 14)",
  cyberpunk: "rgb(5, 7, 14)",
  "moss-brass": "rgb(12, 17, 14)"
};

function luminance(color) {
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  assert.ok(rgb, `Expected an opaque RGB color, got ${color}`);
  const weights = [0.2126, 0.7152, 0.0722];
  return rgb.slice(1).reduce((value, channel, index) => {
    const srgb = Number(channel) / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    return value + weights[index] * linear;
  }, 0);
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_EXECUTABLE ?? "/usr/bin/google-chrome-stable"
});

const failures = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );

  for (const { path, block, name, testUnframed = false, testPreview = false } of routes) {
    const response = await page.goto(new URL(path, origin).href, { waitUntil: "load" });
    assert.ok(response?.ok(), `Could not load ${path}`);
    const blocks = page.locator(`.expressive-code ${block}`);
    const framedCount = await blocks.count();
    assert.ok(framedCount, `Missing highlighted fixture in ${path}`);
    if (testUnframed) {
      // Keep the generated token and stylesheet markup while exercising frame=none.
      await blocks.first().evaluate((element) => {
        const clone = element.cloneNode(true);
        clone.dataset.testUnframed = "";
        element.closest(".expressive-code").append(clone);
      });
    }

    for (const [theme, plainBackground] of Object.entries(plainBackgrounds)) {
      await page.evaluate((name) => window.nocThoughtsTheme.apply(name), theme);
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);

      const metrics = await page
        .locator(`.expressive-code ${block}, .expressive-code pre[data-test-unframed]`)
        .evaluateAll((elements) =>
          elements.map((element) => ({
            background: getComputedStyle(element).backgroundColor,
            tokens: [...element.querySelectorAll(".ec-line span[style]")]
              .filter((span) => span.textContent.trim() !== "")
              .map((span) => ({
                foreground: getComputedStyle(span).color,
                background: getComputedStyle(span).backgroundColor
              }))
          }))
        );
      const expectedCount = framedCount + Number(testUnframed);
      assert.equal(metrics.length, expectedCount);
      const expectedBackground = theme === "paper" ? "rgb(255, 255, 255)" : "rgb(11, 13, 16)";
      for (const [index, { background, tokens }] of metrics.entries()) {
        const label = `${theme}, ${index === framedCount ? "unframed SQL" : name} ${index + 1}`;
        assert.ok(tokens.length, `${label} must contain highlighted tokens`);
        const minContrast = Math.min(...tokens.map((token) => contrast(
          token.foreground,
          token.background === "rgba(0, 0, 0, 0)" ? background : token.background
        )));
        console.log(`${label}: ${minContrast.toFixed(2)}:1 on ${background}`);
        if (background !== expectedBackground || minContrast < 4.5) {
          failures.push(`${label} expected ${expectedBackground} and contrast ≥ 4.5:1`);
        }
      }

      if (testPreview) {
        const preview = page.locator(".code-preview pre").first();
        assert.equal(
          await preview.evaluate((element) => getComputedStyle(element).backgroundColor),
          plainBackground,
          `${theme} plain code preview should retain its palette background`
        );
      }
    }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
