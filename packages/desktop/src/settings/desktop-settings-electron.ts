import { app, BrowserWindow } from "electron";

import {
  createDesktopSettingsStore,
  type DesktopSettings,
  type DesktopSettingsStore,
} from "./desktop-settings.js";

const listeners = new Set<(settings: DesktopSettings) => void>();

export function onDesktopSettingsChanged(
  listener: (settings: DesktopSettings) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let desktopSettingsStore: DesktopSettingsStore | null = null;

export function getDesktopSettingsStore(): DesktopSettingsStore {
  desktopSettingsStore ??= createDesktopSettingsStore({
    userDataPath: app.getPath("userData"),
    onChange(settings) {
      for (const listener of listeners) listener(settings);
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) {
          window.webContents.send("paseo:event:desktop-settings-changed", settings);
        }
      }
    },
  });
  return desktopSettingsStore;
}
