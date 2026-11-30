import assert from "node:assert/strict";

const labPath = "/experiments.html";
const vgPath = "/experiments/verifier-gate.html";

export async function checkVerifierGateNavigation(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  try {
    await page.goto(new URL(labPath, origin).href);
    await page.evaluate(() => { window.vgNavigation = {}; });

    const enter = async () => {
      await page.locator(`main a[href="${vgPath}"]`).first().click();
      await page.waitForURL(new URL(vgPath, origin).href);
      await page.waitForFunction(() => document.querySelector("#metricTrueU")?.textContent !== "0.000");
      assert.equal(await page.locator(".vg-workbench input[type=range]").count(), 3);
      assert.equal(await page.locator(".preset-bar button[data-preset]").count(), 4);
      assert.ok(await page.evaluate(() => Boolean(window.vgNavigation)), "entry should use client navigation");
    };

    await enter();
    assert.equal(await page.locator("#specimen").textContent(), "EFFECTIVE RECURSION");

    await page.locator('button[data-preset="self-consuming"]').click();
    const axisAgreement = await page.evaluate(() => {
      const c = document.getElementById("lineageCanvas");
      const r = c.getBoundingClientRect();
      const u = parseFloat(document.getElementById("metricTrueU").textContent);
      const leader = c.__vgNodes.slice().filter((n) => n.gen === 24).sort((a, b) => b.rank - a.rank)[0];
      const plottedU = 1 - (leader.y - 20) / (r.height - 48);
      return Math.abs(plottedU - u);
    });
    assert.ok(axisAgreement < 0.002, `lineage Y axis must match metricTrueU directly (diff=${axisAgreement})`);

    await page.locator('button[data-preset="reward-hacking"]').click();
    assert.equal(await page.locator("#specimen").textContent(), "PROXY DIVERGENCE");

    await page.evaluate(() => {
      Object.assign(window.vgNavigation, {
        canvas: document.querySelector("#lineageCanvas"),
        reset: document.querySelector("#resetBtn"),
        specimen: document.querySelector("#specimen")
      });
    });

    await page.locator(`#noc-nav a[href="${labPath}"]`).click();
    await page.waitForURL(new URL(labPath, origin).href);
    assert.ok(await page.evaluate(() => Boolean(window.vgNavigation)), "exit should use client navigation");
    await page.waitForFunction(() => !window.vgNavigation.canvas.isConnected, null, { timeout: 5000 });

    const oldControlsDetached = await page.evaluate(() => {
      const { reset, specimen } = window.vgNavigation;
      reset.click();
      return specimen.textContent === "PROXY DIVERGENCE";
    });
    assert.ok(oldControlsDetached, "leaving should detach old controls");

    await enter();
    assert.equal(await page.locator("#specimen").textContent(), "EFFECTIVE RECURSION");
    assert.ok(await page.evaluate(() => document.querySelector("#lineageCanvas") !== window.vgNavigation.canvas));

    await page.locator("#guideOpen").click();
    assert.equal(await page.evaluate(() => document.getElementById("guideDialog")?.open), true);
    await page.locator("#guideClose").click();
    assert.equal(await page.evaluate(() => Boolean(document.getElementById("guideDialog")?.open)), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
