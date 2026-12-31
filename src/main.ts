import { Ideas } from "./ideas/service";
import { Companion } from "./phone/companion";
import { ProjectMemory } from "./memory/service";
import { Dependencies } from "./dependencies/service";
import { VerifiedStore } from "./dependencies/store";
import { NpmToolchain } from "./tasks/toolchains";
import { Projects } from "./projects/service";
import {
  powerMonitor,
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  Menu,
} from "electron";
import { RepositoryPicker, verifyRepository } from "./explore/repository";
import type {
  Owner,
  Request as ExploreRequest,
  Result as ExploreResult,
} from "./explore/types";
import { PlanOffers } from "./phone/offers";
import { PhoneServer } from "./phone/server";
import path from "node:path";
import { Deliveries } from "./delivery/service";
import { Reading } from "./reading/service";
import { GitHubReviews } from "./reading/github";
import { Discovery } from "./workspace/discovery";
import { GitHubHost } from "./delivery/github";
import { Backlog } from "./backlog/service";
import { Sharing } from "./features/sharing";
import { Tasks } from "./tasks/service";
import { IsolatedChecks } from "./tasks/checks";
import { Linear } from "./issues/linear";
import { GitHub } from "./issues/github";
import { IssueDesk } from "./issues/desk";
import { storage } from "./storage";
import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { Action, Attachment } from "./shared";
import { describe, Sessions } from "./session";
import { ClaudeProvider } from "./claude/provider";
import { CodexProvider } from "./codex/provider";
import { initial } from "./codex/auth";
import { executable } from "./codex/runtime";

async function attach(win: BrowserWindow): Promise<Attachment[]> {
  const { filePaths } = await dialog.showOpenDialog(win, {
    title: "Choose text files for the agent",
    properties: ["openFile", "multiSelections"],
  });
  if (filePaths.length > 6) throw Error("Choose up to six files.");
  let size = 0;
  const files: Attachment[] = [];
  for (const filename of filePaths) {
    const info = await stat(filename);
    size += info.size;
    if (!info.isFile() || size > 128 * 1024)
      throw Error("Select text files totaling at most 128 KB.");
    const bytes = await readFile(filename);
    if (bytes.includes(0)) throw Error("Choose UTF-8 text files.");
    files.push({
      name: path.basename(filename),
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    });
  }
  return files;
}
let phone: PhoneServer | undefined;
let taskService: Tasks | undefined;
let service: Sessions | undefined;
let issueDesk: IssueDesk | undefined;
let reader: Reading | undefined;
let win: BrowserWindow | undefined;
const index = path.join(__dirname, "index.html");
function openWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 792,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: "#191a20",
    title: "Cheesesauce",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, respond) =>
    respond(false),
  );
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.on("did-start-navigation", () => reader?.close());
  win.webContents.on("render-process-gone", () => {
    reader?.close();
    phone?.close();
  });
  win.on("closed", () => {
    reader?.close();
    phone?.close();
    win = undefined;
    service?.close();
    issueDesk?.close();
    taskService?.close();
  });
  void win.loadFile(index);
}
async function start() {
  const dir = app.getPath("userData");
  const {
    workspace,
    journal,
    openVault,
    issues,
    secret,
    tasks: taskStore,
    sharing: shareStore,
    backlog: backlogStore,
    memoryDb,
    projects: projectStore,
  } = storage(dir);
  const vault = openVault("codex", initial(), (data) => ({
    ...data,
    active: undefined,
    accounts: data.accounts.map(({ tokens, ...a }) => a),
  }));
  const vendor = app.isPackaged
    ? path.join(process.resourcesPath, "vendor")
    : path.join(
        app.getAppPath(),
        "node_modules",
        "@openai",
        "codex-" + process.platform + "-" + process.arch,
        "vendor",
      );
  const codex = new CodexProvider(
    vault,
    executable(vendor),
    path.join(dir, "codex"),
    (url) => shell.openExternal(url),
  );
  let scheduled = false;
  const update = () => {
    if (!scheduled) {
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        win?.webContents.send("update", sessions.snapshot());
      }, 35);
    }
  };
  const agents = [codex];
  const taskProviders = [new ClaudeProvider(undefined, update)];
  const memories = new ProjectMemory(
    memoryDb,
    projectStore,
    authorized,
    (error) => win?.webContents.send("memory-changed", error),
  );
  const sessions = new Sessions(
    agents,
    journal,
    update,
    taskProviders,
    memories,
  );
  const trackers = [new GitHub(), new Linear(secret("linear"))];
  const discovery = new Discovery(trackers, () => issues.read().drafts);
  const desk = new IssueDesk(trackers, issues, agents, (url) =>
    shell.openExternal(url),
  );
  let queued = false;
  const isolated = new IsolatedChecks(
    executable(vendor),
    path.join(dir, "checks"),
    app.isPackaged
      ? path.join(process.resourcesPath, "windows-check.exe")
      : undefined,
  );
  // Retain the original cache location so existing verified tarballs still work.
  const dependencies = new Dependencies(
    new VerifiedStore(undefined, undefined, path.join(dir, "verified-npm")),
  );
  const npm = new NpmToolchain(dependencies);
  dependencies.progress = (approval, count) =>
    win?.webContents.send("dependency-progress", approval, count);
  const projects = new Projects(
    projectStore,
    authorized,
    isolated,
    path.join(dir, "trials"),
    dependencies,
  );
  const tasks: Tasks = new Tasks(
    taskStore,
    agents,
    path.join(dir, "worktrees"),
    isolated,
    (scope, key) => desk.handle("detail", { key }, scope),
    () => {
      if (!queued) {
        queued = true;
        setTimeout(() => {
          queued = false;
          win?.webContents.send(
            "tasks",
            tasks.list(),
            tasks.limit,
            tasks.routines.list(),
          );
        }, 60);
      }
    },
    new Deliveries(new GitHubHost((url) => shell.openExternal(url))),
    npm,
    projects,
    taskProviders,
    memories,
  );
  taskService = tasks;
  let sleeping = false;
  const poll = (wake = false) => {
    if (win && !sleeping)
      void tasks
        .tick(wake)
        .catch(() => console.error("Could not update scheduled tasks."));
  };
  const timer = setInterval(() => poll(), 5000);
  powerMonitor.on("suspend", () => {
    sleeping = true;
  });
  powerMonitor.on("resume", () => {
    sleeping = false;
    poll(true);
  });
  app.on("before-quit", () => clearInterval(timer));
  void tasks.recover();
  issueDesk = desk;
  service = sessions;
  function trust(e: Electron.IpcMainInvokeEvent) {
    if (
      !win ||
      e.senderFrame !== win.webContents.mainFrame ||
      e.senderFrame.url !== pathToFileURL(index).href
    )
      throw Error("Untrusted window");
    return win;
  }
  function authorized(o: import("./workspace/model").Audience) {
    return agents.some(
      (a) =>
        a.info().id === o?.provider && (a.info().active ?? "") === o.account,
    );
  }
  const ideas = new Ideas(
    memoryDb,
    agents,
    projects,
    tasks,
    () => sessions.snapshot().sessions,
  );
  ipcMain.handle("ideas", async (e, o, a) => {
    trust(e);
    try {
      const value = await ideas.handle(o, a);
      if (!authorized(o)) throw Error("Account changed.");
      return { value };
    } catch (e) {
      return { error: describe(e) };
    }
  });
  const reading = new Reading(
    new Map([["github", new GitHubReviews()]]),
    () => tasks.list(),
    isolated,
    path.join(dir, "reading"),
    workspace,
    undefined,
    agents,
    authorized,
    tasks,
    memories,
  );
  reader = reading;
  app.on("before-quit", () => reading.close());
  ipcMain.handle("reading", async (e, owner, request) => {
    trust(e);
    try {
      if (!authorized(owner)) throw Error("Account changed.");
      const value = await reading.handle(owner, request);
      if (!authorized(owner)) {
        reading.close();
        throw Error("Account changed.");
      }
      if (value.link) {
        if (
          !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*(?:#pullrequestreview-[1-9]\d*)?$/.test(
            value.link,
          )
        )
          throw Error("Invalid review link.");
        await shell.openExternal(value.link);
      }
      return { value };
    } catch (error) {
      return { error: describe(error) };
    }
  });
  ipcMain.on("workspace-read", (e, o) => {
    trust(e);
    e.returnValue = authorized(o) ? workspace.read(o) : {};
  });
  ipcMain.on("workspace-save", (e, o, k, v) => {
    trust(e);
    if (authorized(o)) workspace.save(o, k, v);
  });
  ipcMain.handle("workspace-discover", async (e, o, force, includeTeams) => {
    trust(e);
    if (!authorized(o)) return [];
    const result = await discovery.discover(
      force === true,
      includeTeams === true,
    );
    const resumed = await reading.recent.revisit(o, result);
    return authorized(o) ? resumed : [];
  });
  ipcMain.handle("workspace-open", async (e, o, id) => {
    trust(e);
    if (!authorized(o)) throw Error("Account changed");
    const url = (await reading.recent.link(o, id)) ?? (await discovery.url(id));
    if (authorized(o)) await shell.openExternal(url);
  });
  phone = new PhoneServer(
    () => sessions.remoteStatus(),
    (run) => sessions.stopRemote(run) || tasks.stopRemote(run),
    {
      js: await readFile(path.join(__dirname, "mobile.js"), "utf8"),
      css: await readFile(path.join(__dirname, "mobile.css"), "utf8"),
    },
    new PlanOffers(tasks),
    Date.now,
    () =>
      new Companion(tasks, () =>
        agents.flatMap((a) => {
          const { id: provider, active: account } = a.info();
          return account
            ? projectStore
                .list({ provider, account })
                .map((project: import("./projects/model").Project) => ({
                  provider,
                  account,
                  project,
                }))
            : [];
        }),
      ),
  );
  ipcMain.handle("phone", (e, a) => {
    trust(e);
    return phone!.handle(a);
  });
  ipcMain.handle("memory", (e, o, id, identity, a) => {
    trust(e);
    return memories.manage(o, id, identity, a);
  });
  ipcMain.handle("projects", async (e, owner, request) => {
    const w = trust(e);
    try {
      const value = await projects.handle(
        owner,
        request,
        async (inputs) => {
          const result = await dialog.showOpenDialog(w, {
            title: inputs
              ? "Choose a dedicated offline package directory"
              : "Choose a trusted project checkout",
            properties: ["openDirectory"],
          });
          return result.canceled ? undefined : result.filePaths[0];
        },
        (repo) => tasks.selectProject(repo),
      );
      if (!authorized(owner)) throw Error("Account changed.");
      if (request.type === "list")
        value.sessionProjects = sessions.projectSessions(owner, value.projects);
      return { value };
    } catch (error) {
      return { error: describe(error) };
    }
  });
  const backlog = new Backlog(
    trackers,
    agents,
    backlogStore,
    tasks.features,
    () => tasks.list(),
  );
  ipcMain.handle("backlog", async (e, owner, scope, req, ref) => {
    const w = trust(e);
    try {
      const saved =
        req.type === "choose" && req.project
          ? await projects.checkout(owner, req.project.id, req.project.version)
          : undefined;
      const value = await backlog.handle(owner, scope, req, ref, async () => {
        if (saved) return saved.root;
        const picked = await dialog.showOpenDialog(w, {
          title: "Choose the checkout for this feature",
          properties: ["openDirectory"],
        });
        return picked.canceled ? undefined : picked.filePaths[0];
      });
      if (saved && value.repo) value.repo.branches = saved.branches;
      if (!authorized(owner)) throw Error("Account changed.");
      return { value };
    } catch (error) {
      return { error: describe(error) };
    }
  });
  const sharing = new Sharing(
    (id) => tasks.features.get(id),
    () => tasks.list(),
    shareStore,
    trackers,
    agents,
    (url) => shell.openExternal(url),
  );
  ipcMain.handle("sharing", async (e, id, request) => {
    trust(e);
    try {
      return { value: await sharing.handle(id, request) };
    } catch (error) {
      return { error: describe(error) };
    }
  });
  ipcMain.handle("issues", async (e, name, args, scope) => {
    trust(e);
    try {
      const value = await desk.handle(name, args, scope);
      if (name === "configure" || name === "connect") discovery.invalidate();
      return { value };
    } catch (error) {
      return { error: describe(error) };
    }
  });
  const picker = new RepositoryPicker();
  ipcMain.handle(
    "explore",
    async (e, owner: Owner, request: ExploreRequest) => {
      const w = trust(e);
      try {
        const prior = sessions.context(owner);
        const value: ExploreResult = {};
        switch (request.type) {
          case "choose": {
            let root = prior?.root;
            const saved =
              !root && request.project
                ? await projects.checkout(
                    owner,
                    request.project.id,
                    request.project.version,
                  )
                : undefined;
            root ??= saved?.root;
            if (!root) {
              const result = await dialog.showOpenDialog(w, {
                title: "Choose a trusted Git repository to explore",
                properties: ["openDirectory"],
              });
              if (result.canceled) return { value };
              root = result.filePaths[0];
            }
            value.preview = await picker.choose(owner, root, prior);
            if (saved)
              value.preview = await picker.preview(
                owner,
                value.preview.ticket,
                "branch:" + saved.branches[0].name,
              );
            break;
          }
          case "preview":
            value.preview = await picker.preview(
              owner,
              request.ticket,
              request.ref,
            );
            break;
          case "bind": {
            const context = picker.take(owner, request.ticket, request.paths);
            await verifyRepository(context);
            value.session = sessions.bind(owner, context);
            break;
          }
          case "planFeature":
            value.plan = await sessions.propose(
              owner,
              request.messages,
              request.instruction,
              "feature",
            );
            value.root = prior?.root;
            value.compatible = tasks
              .list()
              .filter(
                (t) =>
                  t.checkoutIdentity === prior?.identity &&
                  t.root === prior?.root &&
                  t.provider === owner.provider &&
                  t.account === owner.account &&
                  t.base.sha === prior?.info.base.sha &&
                  !t.feature &&
                  !t.combined &&
                  !t.fix,
              )
              .map((t) => t.id);
            break;
          case "saveFeature":
            if (
              !owner.session ||
              !prior ||
              prior.info.version !== request.version
            )
              throw Error(
                "The selected repository changed. Generate a fresh breakdown.",
              );
            await verifyRepository(prior);
            if (sessions.context(owner) !== prior)
              throw Error("Reopen the original discussion.");
            value.feature = await tasks.features.create(owner, prior, request);
            break;
          case "propose":
            await sessions.propose(
              owner,
              request.messages,
              request.instruction,
              request.single ? "task" : "mixed",
            );
            break;
          case "keep":
            await sessions.keep(owner, request.item, async (record, item) => {
              const source = {
                session: record.id,
                message: record.batch!.messages.at(-1)!,
              };
              const body =
                item.goal + "\n\n## Acceptance criteria\n\n" + item.criteria;
              if (item.kind === "local") {
                const context = record.repository!;
                await verifyRepository(context);
                await tasks.defer(
                  item.id,
                  context.root,
                  context.info.base,
                  owner,
                  item.title,
                  body,
                  {
                    ...source,
                    edits: context.files.length,
                    identity: context.identity,
                  },
                );
              } else {
                if (request.scope?.provider !== item.kind)
                  throw Error("Choose the issue destination.");
                await desk.saveFromSession(
                  item.id,
                  request.scope,
                  { title: item.title, body },
                  source,
                );
                discovery.invalidate();
              }
            });
            break;
          default:
            throw Error("Unknown repository action.");
        }
        if (!authorized(owner)) throw Error("Account changed.");
        return { value };
      } catch (e) {
        return { error: describe(e) };
      }
    },
  );
  ipcMain.handle("task", async (e, a) => {
    const w = trust(e);
    try {
      if (a.type === "choose") {
        const { canceled, filePaths } = await dialog.showOpenDialog(w, {
          title: "Choose a trusted Git repository",
          properties: ["openDirectory"],
        });
        return {
          tasks: tasks.list(),
          repository: canceled ? undefined : await tasks.choose(filePaths[0]),
        };
      }
      return await tasks.handle(a, (folder) => shell.openPath(folder));
    } catch (error) {
      return { tasks: tasks.list(), error: describe(error) };
    }
  });
  ipcMain.handle("desktop", async (e, a: Action) => {
    const window = trust(e);
    try {
      if (a.type === "attach")
        return { state: sessions.snapshot(), files: await attach(window) };
      if (
        (tasks.busy || projects.busy) &&
        (a.type === "login" || a.type === "logout")
      )
        throw Error("Stop running tasks before switching accounts.");
      const changing = a.type === "login" || a.type === "logout";
      if (changing) {
        tasks.changeAccount();
        phone?.close();
      }

      try {
        await sessions.act(a);
      } finally {
        if (changing) {
          phone?.close();
          discovery.invalidate();
        }
        // A connection may be saved even if loading the model list fails.
        if (changing && win) void tasks.recover();
      }
      if (a.type === "login") win?.focus();
      return { state: sessions.snapshot() };
    } catch (error) {
      return { state: sessions.snapshot(), error: describe(error) };
    }
  });
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  openWindow();
  app.on("activate", () => {
    if (!win) {
      void tasks.recover();
      openWindow();
    }
  });
}
if (process.platform !== "win32") process.umask(0o077);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => win?.focus());
  app.on("before-quit", () => service?.close());
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox("Cheesesauce could not start", describe(e));
      app.quit();
    });
}
