import { compareRegion, namedControls, contrastCheck } from "./visual.mjs";
import assert from "node:assert/strict";

export async function designFlow(win, app) {
  await contrastCheck(win);
  const button = (name) => win.getByRole("button", { name, exact: true });
  await win.getByLabel("Message", { exact: true }).press("Shift+Slash");
  assert.equal(await win.getByRole("dialog").count(), 0);
  await win.getByLabel("Message", { exact: true }).fill("");
  await button("Keyboard shortcuts").focus();
  await win.keyboard.press("Shift+Slash");
  await win.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
  await button("Appearance").click();
  await win.getByLabel("Compact", { exact: true }).check();
  await win.getByLabel("Ambient motion").uncheck();
  await win.keyboard.press("Escape");
  await win.reload();
  await button("Keyboard shortcuts").click();
  await button("Appearance").click();
  assert.equal(
    await win.getByLabel("Compact", { exact: true }).isChecked(),
    true,
  );
  assert.equal(await win.getByLabel("Ambient motion").isChecked(), false);
  await win.getByLabel("Comfortable").check();
  await win.getByLabel("Ambient motion").check();
  await win.keyboard.press("Escape");
  await win.keyboard.press(
    process.platform === "darwin" ? "Meta+k" : "Control+k",
  );
  await button("Actions").click();
  await win.getByText("Component gallery", { exact: true }).click();
  const gallery = win.getByRole("dialog", { name: "Component gallery" });
  await gallery.getByText("Project overview").waitFor();
  await win.screenshot({ path: "release/gallery.png", scale: "css" });
  const original = await win.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
  }));
  await namedControls(gallery);
  await win.setViewportSize({ width: 1440, height: 900 });
  const zoom = (factor) =>
    app.evaluate(
      ({ BrowserWindow }, f) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f),
      factor,
    );
  try {
    await zoom(1.25);
    await win.waitForFunction(
      () =>
        document.querySelector(".ds-gallery").getBoundingClientRect().right <=
        innerWidth,
    );
    await win.screenshot({ path: "release/gallery-zoom.png", scale: "css" });
  } finally {
    await zoom(1);
  }
  await win.setViewportSize({ width: 800, height: 600 });
  await button("Night").click();
  assert.equal(await button("Night").getAttribute("aria-pressed"), "true");
  const ink = async (name) =>
    button(name).evaluate((el) => getComputedStyle(el).color);
  assert.equal(await ink("Night"), await ink("Foundations"));
  await win.mouse.move(0, 0);
  await gallery.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  await win.screenshot({ path: "release/gallery-night.png", scale: "css" });
  await win.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
  assert.equal(
    await gallery
      .locator("nav button")
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    "0s",
  );
  await contrastCheck(win);
  assert.equal(
    await gallery
      .locator(".scene-clouds")
      .evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
  await win.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
    contrast: null,
  });
  await button("Dusk").focus();
  await win.keyboard.press("Tab");
  assert.ok(
    await button("Night").evaluate(
      (el) =>
        el === document.activeElement &&
        el.matches(":focus-visible") &&
        parseFloat(getComputedStyle(el).outlineWidth) >= 2,
    ),
  );
  await win.emulateMedia({
    reducedMotion: "reduce",
    contrast: null,
    forcedColors: null,
  });
  await button("Night").click();
  await win.mouse.move(0, 0);
  for (const name of ["City", "Peaks", "Coast"]) {
    await gallery.getByLabel("Landscape", { exact: true }).selectOption(name);
    await gallery.locator('[data-landscape="' + name + '"]').waitFor();
    await compareRegion(
      gallery.locator(".ds-specimen"),
      "scene-" + name.toLowerCase(),
    );
  }
  await win.screenshot({ path: "release/gallery-coast.png", scale: "css" });
  for (const page of ["Controls", "Feedback", "Workflow", "Agent", "States"]) {
    await button(page).click();
    await namedControls(gallery);
    assert.ok(
      await gallery.evaluate((d) =>
        [d, d.querySelector(".ds-demo")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
      page + " overflows",
    );
    if (page === "Controls") {
      const busy = gallery.locator("button[aria-busy=true]");
      assert.equal(await busy.isDisabled(), true);
      await button("Discard draft").click();
      await win
        .getByRole("dialog", { name: "Discard example draft?" })
        .waitFor();
      await win.keyboard.press("Escape");
      assert.equal(
        await gallery.getByLabel("Example title").inputValue(),
        "Index project files",
      );
    } else if (page === "Feedback") {
      await button("Retry example").click();
      await gallery.getByText("All 12 checks passed.").waitFor();
    } else if (page === "Workflow") {
      const track = gallery.getByRole("group", { name: "Feature tasks" });
      const completed = track.locator("[data-done=true]");
      assert.equal(await completed.count(), 0);
      await track.getByRole("button").nth(1).click();
      assert.equal(await button("Accept task").isDisabled(), true);
      assert.equal(await completed.count(), 0);
      await button("Reset").click();
      await button("Accept task").click();
      assert.equal(await completed.count(), 1);
      assert.equal(
        await gallery.getByRole("progressbar").evaluate((el) => el.value),
        1,
      );
      await win.mouse.move(0, 0);
      await compareRegion(gallery.locator(".ds-demo"), "workflow-compact");
      await win.screenshot({
        path: "release/gallery-workflow.png",
        scale: "css",
      });
    } else if (page === "States") {
      await gallery.getByText("All pull requests merged").waitFor();
      assert.equal(
        await gallery
          .locator(".feature-finish .mascot")
          .evaluate((el) => getComputedStyle(el).animationName),
        "none",
      );
    } else {
      await compareRegion(gallery.locator(".ds-composer"), "agent-compact");
      await gallery.getByText("Example activity").click();
      await gallery.getByRole("list", { name: "Agent activity" }).waitFor();
      const box = gallery.getByLabel("Example message");
      await box.fill("First line");
      await box.dispatchEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
      });
      assert.equal(await box.inputValue(), "First line");
      await box.press("Shift+Enter");
      await box.pressSequentially("Second");
      assert.equal(await box.inputValue(), "First line\nSecond");
      await box.press("Enter");
      assert.equal(
        await gallery.getByRole("status").textContent(),
        "First line\nSecond",
      );
      assert.equal(await box.inputValue(), "");
    }
  }
  await win.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  await win.emulateMedia({ reducedMotion: null, contrast: null });
  await win.setViewportSize(original);
}
