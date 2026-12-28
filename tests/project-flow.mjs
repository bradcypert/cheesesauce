// The rail stays visible during a save, but switching views is guarded until
// the desktop has persisted the project and unmounted the settings screen.
export async function saveProject(win) {
  const editor = win.getByRole("region", {
    name: "Project settings",
    exact: true,
  });
  await editor.getByRole("button", { name: "Save locally" }).click();
  await editor.waitFor({ state: "detached", timeout: 15000 });
}
