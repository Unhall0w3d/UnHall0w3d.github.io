import assert from "node:assert/strict";

const labPath = "/experiments.html";
const foldPath = "/experiments/fold-register.html";

export async function checkFoldNavigation(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  try {
    await page.goto(new URL(labPath, origin).href);
    await page.evaluate(() => { window.foldNavigation = {}; });
    const enter = async () => {
      await page.locator(`main a[href="${foldPath}"]`).first().click();
      await page.waitForURL(new URL(foldPath, origin).href);
      await page.waitForFunction(() => document.querySelector("#reading")?.textContent.startsWith("Δ "));
      assert.equal(await page.locator("#controls input[type=range]").count(), 3);
      assert.equal(await page.locator("#steps button").count(), 4);
      assert.ok(await page.evaluate(() => Boolean(window.foldNavigation)), "entry should use client navigation");
    };

    await enter();
    const pleat = page.getByRole("slider", { name: "Pleat strength" });
    const initialPleat = await pleat.inputValue();
    await pleat.press("End");
    assert.equal(await pleat.inputValue(), "1");
    assert.equal(await page.locator("#specimen").textContent(), "Custom fold");
    await page.getByRole("button", { name: "Play path" }).click();
    assert.equal(await page.locator("#play").getAttribute("aria-pressed"), "true");
    await page.evaluate(() => {
      const canvas = document.querySelector("#scene");
      const webgl = document.querySelector("#mode").textContent === "3D surface"
        ? canvas.getContext("webgl2")
        : null;
      Object.assign(window.foldNavigation, {
        canvas,
        webgl: webgl?.getExtension("WEBGL_lose_context") ? webgl : null,
        reset: document.querySelector("#reset"),
        specimen: document.querySelector("#specimen")
      });
    });

    await page.locator(`#noc-nav a[href="${labPath}"]`).click();
    await page.waitForURL(new URL(labPath, origin).href);
    assert.ok(await page.evaluate(() => Boolean(window.foldNavigation)), "exit should use client navigation");
    await page.waitForFunction(() => {
      const { canvas, webgl } = window.foldNavigation;
      return !canvas.isConnected && (!webgl || webgl.isContextLost());
    }, null, { timeout: 5000 });
    const oldControlsInactive = await page.evaluate(() => {
      const { reset, specimen } = window.foldNavigation;
      reset.click();
      return specimen.textContent === "Tracing weights";
    });
    assert.ok(oldControlsInactive, "leaving should detach the old controls");

    await enter();
    assert.equal(await pleat.inputValue(), initialPleat);
    assert.ok(await page.evaluate(() => document.querySelector("#scene") !== window.foldNavigation.canvas));
    await page.getByRole("button", { name: "Compare origin" }).click();
    assert.equal(await page.locator("#compare").getAttribute("aria-pressed"), "true");
    await page.getByText("Inspect weight edits", { exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#scale")?.textContent.includes("Max |Δw|"));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
