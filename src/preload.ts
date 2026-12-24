import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, Snapshot } from "./shared";
const api: Bridge = {
  phone: (a) => ipcRenderer.invoke("phone", a),
  tasks: {
    act: (action) => ipcRenderer.invoke("task", action),
    subscribe(listener) {
      const cb = (_: unknown, tasks: import("./tasks/types").Task[]) =>
        listener(tasks);
      ipcRenderer.on("tasks", cb);
      return () => {
        ipcRenderer.removeListener("tasks", cb);
      };
    },
  },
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
