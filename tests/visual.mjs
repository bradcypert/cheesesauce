import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";

// Compare small RGB tiles in CSS pixels so that font hinting and backing scale
// differences across Electron platforms don't require separate golden images.
export async function compareRegion(locator, name) {
  const png = await locator.screenshot({
    scale: "css",
    animations: "disabled",
    caret: "hide",
    path: "release/" + name + ".png",
  });
  const actual = await locator.evaluate(async (_, encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const { width, height } = img;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    img.close();
    const { data } = context.getImageData(0, 0, width, height);
    const rows = [];
    const columns = 32,
      lines = Math.max(4, Math.min(16, Math.round(height / 15)));
    for (let row = 0; row < lines; row++) {
      const tile = [];
      for (let col = 0; col < columns; col++) {
        let count = 0;
        const rgb = [0, 0, 0];
        for (
          let y = Math.floor((row * height) / lines);
          y < Math.floor(((row + 1) * height) / lines);
          y++
        ) {
          for (
            let x = Math.floor((col * width) / columns);
            x < Math.floor(((col + 1) * width) / columns);
            x++
          ) {
            count++;
            for (let c = 0; c < 3; c++) rgb[c] += data[4 * (y * width + x) + c];
          }
        }
        tile.push(...rgb.map((v) => Math.round(v / count)));
      }
      rows.push(btoa(String.fromCharCode(...tile)));
    }
    return { width, height, rows };
  }, png.toString("base64"));
  // A sparse composer can vanish without moving the mean color much. Require
  // real variation across tiles even when recording new baselines.
  const decode = ({ rows }) =>
    Buffer.concat(rows.map((row) => Buffer.from(row, "base64")));
  const a = decode(actual);
  function range(rgb) {
    const values = Array.from(
      { length: rgb.length / 3 },
      (_, i) => (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3,
    ).sort((x, y) => x - y);
    return (
      values[Math.floor(values.length * 0.99)] -
      values[Math.floor(values.length * 0.1)]
    );
  }
  const message = "Inspect release/" + name + ".png";
  const spread = range(a);
  assert.ok(spread > 10, message + ". Image appears blank");
  const dir = new URL("./visual/", import.meta.url),
    file = new URL(name + ".json", dir);
  if (process.env.CHEESESAUCE_UPDATE_VISUALS === "1" && !process.env.CI) {
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(actual, null, 2) + "\n");
    return;
  }
  const expected = JSON.parse(await readFile(file, "utf8"));
  assert.ok(
    Math.abs(actual.width - expected.width) <= 18 &&
      Math.abs(actual.height - expected.height) <= 4,
    `${message}. Expected ${expected.width}×${expected.height}, got ${actual.width}×${actual.height}`,
  );
  const b = decode(expected);
  assert.equal(a.length, b.length, message);
  assert.ok(
    spread >= range(b) * 0.55,
    message + ". Foreground contrast dropped",
  );
  let sum = 0,
    changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    const delta =
      (Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2])) /
      3;
    sum += delta;
    if (delta > 22) changed++;
  }
  const count = a.length / 3;
  assert.ok(
    sum / count < 6 && changed / count < 0.08,
    `${message}. Mean color change ${(sum / count).toFixed(2)}, ${changed}/${count} tiles changed substantially`,
  );
}

export async function namedControls(container) {
  for (const role of [
    "button",
    "textbox",
    "combobox",
    "checkbox",
    "progressbar",
    "separator",
    "radio",
  ]) {
    const unnamed = container.getByRole(role, { name: "", exact: true });
    const nodes = await unnamed.evaluateAll((els) =>
      els
        .filter((el) => el.tabIndex >= 0 || el.tagName === "PROGRESS")
        .map((el) => el.outerHTML.slice(0, 150)),
    );
    assert.deepEqual(
      nodes,
      [],
      "Missing accessible name on " + role + ": " + nodes.join(", "),
    );
  }
}

export async function contrastCheck(win) {
  const pairs = await win.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    function luminance(token) {
      const el = document.createElement("span");
      el.style.color = css.getPropertyValue("--" + token);
      document.body.append(el);
      const values = getComputedStyle(el)
        .color.match(/[\d.]+/g)
        .map(Number);
      el.remove();
      const [r, g, b] = values.map((n) =>
        n / 255 <= 0.04045 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return [
      ["on-accent", "accent"],
      ...[
        "ink",
        "text",
        "muted",
        "agent",
        "accent",
        "danger",
        "success",
        "info",
      ].map((name) => [name, "slab"]),
    ].map(([fg, bg]) => {
      const a = luminance(fg),
        b = luminance(bg);
      return [fg, bg, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)];
    });
  });
  for (const [fg, bg, ratio] of pairs)
    assert.ok(ratio >= 4.5, `${fg} on ${bg} has contrast ${ratio}`);
}
