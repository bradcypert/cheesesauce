import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, Snapshot } from "./shared";
const api: Bridge = {
  ideas: (owner, action) =>
    ipcRenderer.invoke("ideas", owner, action).then((r) => {
      if (r.error) throw Error(r.error);
      return r.value;
    }),
  downloadProgress(approval, listener) {
    const handler = (_: unknown, key: string, count: number) => {
      if (key === approval) listener(count);
    };
    ipcRenderer.on("dependency-progress", handler);
    return () => {
      ipcRenderer.removeListener("dependency-progress", handler);
    };
  },
  memory: (o, id, identity, a) =>
    ipcRenderer.invoke("memory", o, id, identity, a),
  onMemory(fn) {
    const handler = (_: unknown, error?: string) => fn(error);
    ipcRenderer.on("memory-changed", handler);
    return () => {
      ipcRenderer.removeListener("memory-changed", handler);
    };
  },
  projects: (owner, request) =>
    ipcRenderer.invoke("projects", owner, request).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  reading: (owner, request) =>
    ipcRenderer.invoke("reading", owner, request).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  explore: (owner, request) =>
    ipcRenderer.invoke("explore", owner, request).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  workspace: {
    read: (owner) => ipcRenderer.sendSync("workspace-read", owner),
    save: (owner, key, value) =>
      ipcRenderer.send("workspace-save", owner, key, value),
    discover: (owner, force, includeTeams) =>
      ipcRenderer.invoke("workspace-discover", owner, force, includeTeams),
    open: (owner, id) => ipcRenderer.invoke("workspace-open", owner, id),
  },
  phone: (a) => ipcRenderer.invoke("phone", a),
  tasks: {
    act: (action) => ipcRenderer.invoke("task", action),
    subscribe(listener) {
      const cb = (
        _: unknown,
        tasks: import("./tasks/types").Task[],
        limit: number,
        routines: import("./schedules/model").Routine[],
      ) => listener(tasks, limit, routines);
      ipcRenderer.on("tasks", cb);
      return () => {
        ipcRenderer.removeListener("tasks", cb);
      };
    },
  },
  backlog: (owner, scope, request, ref) =>
    ipcRenderer.invoke("backlog", owner, scope, request, ref).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  sharing: (id, request) =>
    ipcRenderer.invoke("sharing", id, request).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  issues: (name, args, scope) =>
    ipcRenderer.invoke("issues", name, args, scope).then((result) => {
      if (result.error) throw Error(result.error);
      return result.value;
    }),
  invoke: (action) => ipcRenderer.invoke("desktop", action),
  subscribe(listener) {
    const callback = (_: unknown, state: Snapshot) => listener(state);
    ipcRenderer.on("update", callback);
    return () => {
      ipcRenderer.removeListener("update", callback);
    };
  },
};
contextBridge.exposeInMainWorld("desktop", api);
