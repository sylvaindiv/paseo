import { AGENT_LAUNCHER_COMPOSER_HEIGHT } from "@getpaseo/protocol/desktop-agent-launcher";
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  type IpcMainEvent,
  type WebContents,
} from "electron";
import { menuAccelerator } from "./menu.js";

const SHORTCUT = "Command+Alt+Space";
const ESCAPE = "Escape";
const HIDE = "paseo:agent-launcher:hide";
const SHOWN = "paseo:agent-launcher:shown";
const IGNORE_MOUSE = "paseo:agent-launcher:ignore-mouse";
const PLUGIN_SHORTCUT = "paseo:agent-launcher:shortcut";
const PICKER_HEADROOM = 260;

export function registerAgentLauncher({
  url,
  preload,
  simulate,
  isMainWindow,
}: {
  url: string;
  preload: string;
  simulate: boolean;
  isMainWindow: (sender: WebContents) => boolean;
}) {
  if (process.platform !== "darwin") return null;
  if (simulate) {
    app.setActivationPolicy("accessory");
    void app.dock?.hide();
  }
  let panel: BrowserWindow | null = null;
  let loaded: Promise<void> | null = null;
  let wantsOpen = false;
  let escapeRegistered = false;

  function bounds() {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(744, area.width);
    const composerHeight = Math.min(AGENT_LAUNCHER_COMPOSER_HEIGHT, area.height);
    const composerY = Math.round((area.height - composerHeight) / 2);
    const headroom = Math.min(PICKER_HEADROOM, composerY);
    return {
      width,
      height: composerHeight + headroom,
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + composerY - headroom,
    };
  }

  function hide() {
    wantsOpen = false;
    releaseEscape();
    panel?.hide();
  }

  function releaseEscape() {
    if (!escapeRegistered) return;
    globalShortcut.unregister(ESCAPE);
    escapeRegistered = false;
  }

  function escapeIsNeeded() {
    return wantsOpen && panel?.isVisible() && !panel.isFocused();
  }

  function syncEscape() {
    if (!escapeIsNeeded()) {
      releaseEscape();
      return;
    }
    if (escapeRegistered) return;

    // Let the renderer give open menus priority while the panel has the keyboard.
    escapeRegistered = globalShortcut.register(ESCAPE, () => {
      if (escapeIsNeeded()) hide();
    });
    if (!escapeRegistered) console.warn("[agent-launcher] Could not register Escape");
  }

  function prepare() {
    if (loaded) return loaded;
    const created = new BrowserWindow({
      ...bounds(),
      title: "Paseo · Lancer un agent",
      type: "panel",
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      webPreferences: {
        preload,
        additionalArguments: [
          "--paseo-agent-launcher",
          ...(simulate ? ["--paseo-agent-launcher-simulate"] : []),
        ],
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    panel = created;
    created.on("focus", releaseEscape);
    created.on("blur", syncEscape);
    created.on("hide", () => {
      if (panel !== created) return;
      wantsOpen = false;
      releaseEscape();
    });
    created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    created.once("closed", () => {
      if (panel !== created) return;
      releaseEscape();
      panel = null;
      loaded = null;
      wantsOpen = false;
    });
    loaded = created.loadURL(url).catch((error: unknown) => {
      console.error("[agent-launcher] Could not load the panel", error);
      if (!created.isDestroyed()) created.destroy();
    });
    return loaded;
  }

  async function toggle() {
    if (wantsOpen) {
      hide();
      return;
    }
    wantsOpen = true;
    await prepare();
    if (!panel || !wantsOpen) return;
    panel.setBounds(bounds());
    panel.setIgnoreMouseEvents(false);
    panel.show();
    syncEscape();
    panel.webContents.send(SHOWN);
  }

  ipcMain.handle(HIDE, (event) => {
    if (panel?.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Unknown agent launcher window");
    }
    hide();
  });
  const ignoreMouse = (event: IpcMainEvent, ignore: unknown) => {
    if (
      panel?.webContents === event.sender &&
      event.senderFrame === event.sender.mainFrame &&
      typeof ignore === "boolean"
    ) {
      panel.setIgnoreMouseEvents(ignore, { forward: true });
    }
  };
  ipcMain.on(IGNORE_MOUSE, ignoreMouse);
  let shortcut: string | null = null;
  function applyShortcut(accelerator: string | null) {
    if (accelerator === shortcut) return null;
    try {
      if (accelerator && !globalShortcut.register(accelerator, () => void toggle())) {
        return "unavailableCombo";
      }
    } catch {
      return "unavailableCombo";
    }
    if (shortcut) globalShortcut.unregister(shortcut);
    shortcut = accelerator;
    if (shortcut) void prepare();
    return null;
  }
  const installations = new Set<string>();
  const observedSenders = new Set<number>();
  if (simulate) applyShortcut(SHORTCUT);
  else {
    ipcMain.handle(PLUGIN_SHORTCUT, (event, action: unknown, token: unknown, combo: unknown) => {
      const { sender } = event;
      if (
        event.senderFrame !== sender.mainFrame ||
        !isMainWindow(sender) ||
        typeof token !== "string" ||
        !/^[a-z0-9-]{1,60}$/.test(token)
      ) {
        return "unavailableCombo";
      }
      const key = `${sender.id}:${token}`;
      if (action === "unmount") {
        if (installations.delete(key) && installations.size === 0) {
          applyShortcut(null);
          hide();
        }
        return null;
      }
      if (action !== "mount" && (action !== "set" || !installations.has(key))) {
        return "unavailableCombo";
      }
      const firstInstallation = installations.size === 0;
      installations.add(key);
      if (!observedSenders.has(sender.id)) {
        const senderId = sender.id;
        observedSenders.add(senderId);
        sender.once("destroyed", () => {
          observedSenders.delete(senderId);
          for (const id of installations)
            if (id.startsWith(`${senderId}:`)) installations.delete(id);
        });
      }
      if (action === "mount" && !firstInstallation) return null;
      if (combo === null) return applyShortcut(null);
      if (typeof combo !== "string" || !combo.includes("+")) return "singleCombo";
      const accelerator = menuAccelerator(combo);
      // Canonicalize aliases before comparing the current OS binding.
      return accelerator ? applyShortcut(accelerator.replace(/^Cmd\+/, "Command+")) : "singleCombo";
    });
  }
  app.once("will-quit", () => {
    releaseEscape();
    if (shortcut) globalShortcut.unregister(shortcut);
    if (!simulate) ipcMain.removeHandler(PLUGIN_SHORTCUT);
    ipcMain.removeHandler(HIDE);
    ipcMain.removeListener(IGNORE_MOUSE, ignoreMouse);
  });
  return { isWindow: (window: BrowserWindow) => window === panel };
}
