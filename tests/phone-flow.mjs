import assert from "node:assert/strict";
async function pair(app, win) {
  await win.getByText("Phone control", { exact: true }).click();
  const dialog = win.getByRole("dialog", { name: "Phone control" });
  await dialog.getByRole("combobox").selectOption("127.0.0.1");
  await dialog.getByText("Generate QR code").click();
  await dialog.getByText("Scan with your phone").waitFor();
  const session = await win.evaluate(
    async () => (await window.desktop.phone({ type: "state" })).session,
  );
  assert.ok(session.origin.startsWith("https://127.0.0.1:"));
  const other = app.waitForEvent("window", { timeout: 10000 });
  await app.evaluate(({ BrowserWindow }, { pairUrl, fingerprint }) => {
    const { X509Certificate } = process.getBuiltinModule("node:crypto");
    const device = new BrowserWindow({
      width: 390,
      height: 820,
      webPreferences: { partition: "phone-test", sandbox: true },
    });
    device.webContents.session.setCertificateVerifyProc((req, cb) => {
      cb(
        req.hostname === "127.0.0.1" &&
          new X509Certificate(req.certificate.data).fingerprint256 ===
            fingerprint
          ? 0
          : -2,
      );
    });
    globalThis.phoneTest = device;
    void device.loadURL(pairUrl);
  }, session);
  const phone = await other;
  phone.setDefaultTimeout(10000);
  await phone.getByText("Confirm on desktop").waitFor();
  await dialog.getByText("Do the numbers match?").waitFor();
  assert.equal(
    await phone.locator("strong").textContent(),
    await dialog.locator(".phone-code").textContent(),
  );
  assert.equal(await phone.evaluate(() => location.hash), "");
  assert.equal(await phone.getByText("Agent conversation").count(), 0);
  await dialog.getByText("Allow phone").click();
  await phone.getByRole("heading", { name: "Desktop activity" }).waitFor();
  return { phone, dialog };
}
export async function testPhone(app, win) {
  const { phone, dialog } = await pair(app, win);
  await phone.getByText("Agent conversation").waitFor();
  await phone.getByText("Stop run").click();
  await phone.screenshot({ path: "release/phone-live.png" });
  await phone.getByText("Confirm stop").click();
  await win.getByText("Response stopped.").waitFor();
  await dialog.getByText("Done").click();
}
export async function approveOnPhone(app, win) {
  const phone = app
    .windows()
    .find((w) => w !== win && w.url().startsWith("https://127.0.0.1:"));
  assert.ok(phone);
  await win.getByText("Send plan to phone").click();
  await phone.getByText("Review plan").click();
  await phone.getByText(/Keep changes minimal/).waitFor();
  await phone.getByText("node session.test.js", { exact: true }).waitFor();
  await phone.screenshot({
    path: "release/phone-plan.png",
    fullPage: true,
    scale: "css",
  });
  await phone.getByText("Approve & implement").click();
  await win.getByRole("dialog").waitFor({ state: "hidden" });
  await win.getByRole("button", { name: /Phone control/ }).click();
  const dialog = win.getByRole("dialog", { name: "Phone control" });
  await dialog.getByRole("button", { name: "Revoke access" }).click();
  await phone.getByRole("alert").waitFor();
  await app.evaluate(() => globalThis.phoneTest.close());
  await dialog.getByLabel("Close panel").click();
  console.log(
    "Paired a phone-sized browser on loopback, verified the certificate, stopped one response, approved an explicitly shared plan and revoked access.",
  );
}

export async function testReports(app, win) {
  const { phone, dialog } = await pair(app, win);
  const share = dialog.getByRole("checkbox", { name: /Orbit desktop/ });
  const other = dialog.getByRole("checkbox", { name: /Report CLI/ });
  assert.equal(await other.isChecked(), false);
  assert.equal(await phone.locator("button.row").count(), 0);
  await share.click();
  await dialog
    .getByRole("checkbox", { name: /Orbit desktop/, checked: true })
    .waitFor();
  const item = phone
    .locator("button.row")
    .filter({ hasText: "Check session coverage" })
    .filter({ hasText: "No changes" });
  await item.waitFor();
  await win.screenshot({ path: "release/phone-sharing.png", scale: "css" });
  await phone.screenshot({ path: "release/phone-activity.png", scale: "css" });
  await item.click();
  await phone.getByText("Agent summary", { exact: true }).waitFor();
  await phone.getByText("Recorded checks", { exact: true }).waitFor();
  assert.equal(
    await phone.getByText("Report CLI", { exact: false }).count(),
    0,
  );
  assert.ok(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await phone.screenshot({
    path: "release/phone-report.png",
    scale: "css",
    fullPage: true,
  });
  await share.click();
  await phone
    .getByText("Agent summary", { exact: true })
    .waitFor({ state: "detached" });
  assert.equal(await phone.locator("button.row").count(), 0);
  await dialog.getByRole("button", { name: "Revoke access" }).click();
  await phone.getByRole("alert").waitFor();
  await app.evaluate(() => globalThis.phoneTest.close());
  await dialog.getByLabel("Close panel").click();
  console.log(
    "Opened a shared routine report and withdrew access from the paired browser.",
  );
}
