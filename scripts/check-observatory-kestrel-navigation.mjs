import assert from "node:assert/strict";

const labPath = "/experiments.html";
const observatoryPath = "/experiments/observatory.html";
const kestrelPath = "/experiments/kestrel-sound.html";

export async function checkObservatoryNavigation(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  try {
    await page.goto(new URL(labPath, origin).href, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      window.observatoryNav = true;
    });

    const enter = async () => {
      await page.locator(`main a[href="${observatoryPath}"]`).first().click();
      await page.waitForURL(new URL(observatoryPath, origin).href);
      await page.locator("#clock").waitFor({ state: "visible" });
      assert.ok(await page.evaluate(() => Boolean(window.observatoryNav)), "entry should use client navigation");
    };

    await enter();
    assert.equal(await page.locator("#clock").textContent(), "00:00 / 01:24");

    // Start live requestAnimationFrame playback and leave mid-playback
    await page.locator("#play").click();
    assert.match(await page.locator("#play").textContent(), /Pause/);

    await page.locator(`#noc-nav a[href="${labPath}"]`).click();
    await page.waitForURL(new URL(labPath, origin).href);
    assert.ok(await page.evaluate(() => Boolean(window.observatoryNav)), "exit should use client navigation");

    // Trigger noc-theme-change and resize after swap to verify detached Observatory listeners were cleaned up
    await page.locator("[data-theme-cycle]").click();
    await page.setViewportSize({ width: 1020, height: 840 });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );

    // Re-enter Observatory and confirm clean fresh initialization
    await enter();
    assert.equal(await page.locator("#clock").textContent(), "00:00 / 01:24");
    await page.locator('[data-phase="4"]').click();
    assert.equal(await page.locator("#clock").textContent(), "00:34 / 01:24");
    assert.equal(await page.locator("#state").textContent(), "Rendering");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function checkKestrelNavigation(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  try {
    await page.goto(new URL(labPath, origin).href, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      window.kestrelNav = true;
    });

    const enter = async () => {
      await page.locator(`main a[href="${kestrelPath}"]`).first().click();
      await page.waitForURL(new URL(kestrelPath, origin).href);
      await page.locator("canvas.map").waitFor({ state: "visible" });
      assert.ok(await page.evaluate(() => Boolean(window.kestrelNav)), "entry should use client navigation");
    };

    await enter();
    assert.equal(await page.locator("#casts").textContent(), "00");

    // Trigger an active sonar sweep (requestAnimationFrame loop) and leave immediately
    await page.locator("canvas.map").click({ position: { x: 180, y: 160 } });
    assert.equal(await page.locator("#casts").textContent(), "01");

    await page.locator(`#noc-nav a[href="${labPath}"]`).click();
    await page.waitForURL(new URL(labPath, origin).href);
    assert.ok(await page.evaluate(() => Boolean(window.kestrelNav)), "exit should use client navigation");

    // Resize and cycle theme while sweep timer window would still have been active
    await page.setViewportSize({ width: 980, height: 820 });
    await page.locator("[data-theme-cycle]").click();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );

    // Re-enter Kestrel Sound and confirm clean fresh initialization
    await enter();
    assert.equal(await page.locator("#casts").textContent(), "00");
    await page.locator("canvas.map").click({ position: { x: 220, y: 200 } });
    assert.equal(await page.locator("#casts").textContent(), "01");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
