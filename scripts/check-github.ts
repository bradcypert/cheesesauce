import { GitHub } from "../src/issues/github";

async function check() {
  const github = new GitHub();
  const [actor, projects] = await Promise.all([
    github.identity(),
    github.projects(),
  ]);
  const name =
    process.argv[2] ??
    projects.items.find(
      (p) => !p.private && p.name.startsWith(actor.name + "/"),
    )?.name;
  if (!name) throw Error("Provide an accessible repository.");
  const project = await github.project(name);
  const [list, catalog] = await Promise.all([
    github.search(project, { text: "", mine: false, state: "all" }),
    github.catalog(project),
  ]);
  const first = list.items[0];
  if (first) {
    const detail = await github.get(project, first.key);
    if (detail.id !== first.id) throw Error("Issue mismatch");
    await github.comments(project, first.key);
    await github.search(project, { text: "test", mine: false, state: "all" });
  }
  console.log("Read-only GitHub check passed", {
    repositories: projects.items.length,
    issues: list.items.length,
    labels: catalog.labels.length,
    detail: !!first,
  });
}
check().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
