import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  type IpcMainEvent,
  type Rectangle,
  type WebContents,
} from "electron";
import { menuAccelerator } from "./menu.js";

const SHORTCUT = "Command+Alt+Space";
const HIDE = "paseo:agent-launcher:hide";
const SHOWN = "paseo:agent-launcher:shown";
const IGNORE_MOUSE = "paseo:agent-launcher:ignore-mouse";
const PICKER_EXPANSION = "paseo:agent-launcher:picker-expansion";
const PLUGIN_SHORTCUT = "paseo:agent-launcher:shortcut";
const EXPANDED_PICKER_HEADROOM = 260;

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
  let restingBounds: Rectangle | null = null;
  let pickerExpanded = false;

  function bounds() {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(744, area.width);
    const height = Math.min(288, area.height);
    return {
      width,
      height,
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + Math.round((area.height - height) / 2),
    };
  }

  function positionPanel() {
    if (!panel || !restingBounds) return;
    const { y, height } = restingBounds;
    const area = screen.getDisplayMatching(restingBounds).workArea;
    const headroom = pickerExpanded
      ? Math.min(EXPANDED_PICKER_HEADROOM, Math.max(0, y - area.y))
      : 0;
    // Keep the composer fixed on screen while the menu gains space above it.
    panel.setBounds({ ...restingBounds, y: y - headroom, height: height + headroom });
  }

  function hide() {
    wantsOpen = false;
    panel?.hide();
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
    created.on("hide", () => {
      if (panel === created) wantsOpen = false;
    });
    created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    created.once("closed", () => {
      if (panel !== created) return;
      panel = null;
      loaded = null;
      wantsOpen = false;
      pickerExpanded = false;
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
    restingBounds = bounds();
    positionPanel();
    panel.setIgnoreMouseEvents(false);
    panel.show();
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
  const setPickerExpanded = (event: IpcMainEvent, open: unknown) => {
    if (
      panel?.webContents === event.sender &&
      event.senderFrame === event.sender.mainFrame &&
      typeof open === "boolean" &&
      pickerExpanded !== open
    ) {
      pickerExpanded = open;
      positionPanel();
    }
  };
  ipcMain.on(PICKER_EXPANSION, setPickerExpanded);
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
    if (shortcut) globalShortcut.unregister(shortcut);
    if (!simulate) ipcMain.removeHandler(PLUGIN_SHORTCUT);
    ipcMain.removeHandler(HIDE);
    ipcMain.removeListener(IGNORE_MOUSE, ignoreMouse);
    ipcMain.removeListener(PICKER_EXPANSION, setPickerExpanded);
  });
  return { isWindow: (window: BrowserWindow) => window === panel };
}
