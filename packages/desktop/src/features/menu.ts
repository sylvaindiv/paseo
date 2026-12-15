import { app, Menu, BrowserWindow, ipcMain } from "electron";
import { getActivePaseoBrowserWebContentsForHostWindow } from "./browser-webviews/index.js";

interface ShowContextMenuInput {
  kind?: "terminal";
  hasSelection?: boolean;
}

interface ApplicationMenuOptions {
  onNewWindow: () => void;
  capture?: {
    permissions(): void;
    setShortcut(modifiers: number, restoring: boolean): boolean;
    suspendShortcut(suspended: boolean): void;
  };
}

function withBrowserWindow(
  callback: (win: BrowserWindow) => void,
): (_item: Electron.MenuItem, baseWin: Electron.BaseWindow | undefined) => void {
  return (_item, baseWin) => {
    const win = baseWin instanceof BrowserWindow ? baseWin : BrowserWindow.getFocusedWindow();
    if (win) callback(win);
  };
}

interface ReloadableWebContents {
  isLoadingMainFrame(): boolean;
  stop(): void;
  reload(): void;
  reloadIgnoringCache(): void;
}

interface ReloadableWindow {
  webContents: ReloadableWebContents & { id: number };
}

interface ReloadActiveBrowserOrWindowInput {
  win: ReloadableWindow;
  getActiveBrowserContentsForHostWindow: (
    hostWebContentsId: number,
  ) => ReloadableWebContents | null;
  ignoreCache?: boolean;
}

export function reloadActiveBrowserOrWindow({
  win,
  getActiveBrowserContentsForHostWindow,
  ignoreCache = false,
}: ReloadActiveBrowserOrWindowInput): void {
  const browserContents = getActiveBrowserContentsForHostWindow(win.webContents.id);
  if (browserContents) {
    if (ignoreCache) {
      browserContents.reloadIgnoringCache();
      return;
    }
    if (browserContents.isLoadingMainFrame()) {
      browserContents.stop();
      return;
    }
    browserContents.reload();
    return;
  }

  if (ignoreCache) {
    win.webContents.reloadIgnoringCache();
    return;
  }
  win.webContents.reload();
}

function buildApplicationMenuTemplate(
  options: ApplicationMenuOptions,
): Electron.MenuItemConstructorOptions[] {
  const isMac = process.platform === "darwin";

  return [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          id: "menu-new-window",
          accelerator: "CmdOrCtrl+Shift+N",
          click: () => {
            options.onNewWindow();
          },
        },
        ...(isMac && options.capture
          ? [{ label: "Autoriser la capture", click: () => options.capture?.permissions() }]
          : []),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Zoom In",
          id: "menu-zoom-in",
          accelerator: "CmdOrCtrl+=",
          click: withBrowserWindow((win) => {
            win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5);
          }),
        },
        {
          label: "Zoom Out",
          id: "menu-zoom-out",
          accelerator: "CmdOrCtrl+-",
          click: withBrowserWindow((win) => {
            win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5);
          }),
        },
        {
          label: "Actual Size",
          id: "menu-actual-size",
          accelerator: "CmdOrCtrl+0",
          click: withBrowserWindow((win) => {
            win.webContents.setZoomLevel(0);
          }),
        },
        { type: "separator" },
        {
          label: "Reload",
          id: "menu-reload",
          accelerator: "CmdOrCtrl+R",
          click: withBrowserWindow((win) => {
            reloadActiveBrowserOrWindow({
              win,
              getActiveBrowserContentsForHostWindow: getActivePaseoBrowserWebContentsForHostWindow,
            });
          }),
        },
        {
          label: "Force Reload",
          id: "menu-force-reload",
          accelerator: "CmdOrCtrl+Shift+R",
          click: withBrowserWindow((win) => {
            reloadActiveBrowserOrWindow({
              win,
              getActiveBrowserContentsForHostWindow: getActivePaseoBrowserWebContentsForHostWindow,
              ignoreCache: true,
            });
          }),
        },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? [{ type: "separator" as const }, { role: "front" as const }]
          : [{ role: "close" as const }]),
      ],
    },
  ];
}

const MAC_ROLE_SHORTCUTS: Partial<Record<string, string>> = {
  hide: "Cmd+H",
  hideOthers: "Cmd+Alt+H",
  quit: "Cmd+Q",
  undo: "Cmd+Z",
  redo: "Cmd+Shift+Z",
  cut: "Cmd+X",
  copy: "Cmd+C",
  paste: "Cmd+V",
  selectAll: "Cmd+A",
  toggleDevTools: "Cmd+Alt+I",
  togglefullscreen: "Ctrl+Cmd+F",
  minimize: "Cmd+M",
};

const CAPTURE_SHORTCUT = "desktop-capture-hold";
const CAPTURE_DEFAULT = "Ctrl+Alt";
const CAPTURE_FLAGS: Record<string, number> = {
  Shift: 1 << 17,
  Ctrl: 1 << 18,
  Alt: 1 << 19,
  Cmd: 1 << 20,
};
const MENU_KEY_NAMES: Record<string, string> = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowDown: "Down",
  ArrowUp: "Up",
};

export function menuAccelerator(combo: string): string | null {
  const keys = combo.split("+");
  const key = keys.pop();
  if (
    !key ||
    !(
      ("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,;='[]/\\`-".includes(key) && key.length === 1) ||
      /^(?:Space|Enter|Escape|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Insert|Arrow(?:Left|Right|Up|Down)|F(?:[1-9]|1[0-2]))$/.test(
        key,
      )
    )
  )
    return null;
  if (keys.some((part) => !["Cmd", "Ctrl", "Alt", "Shift", "Mod"].includes(part))) return null;
  return [...keys.map((part) => (part === "Mod" ? "Cmd" : part)), MENU_KEY_NAMES[key] ?? key].join(
    "+",
  );
}

function captureFlags(combo: string | null): number | null {
  if (combo === null) return 0;
  const keys = new Set(combo.split("+"));
  if (keys.size < 2 || [...keys].some((key) => !Object.hasOwn(CAPTURE_FLAGS, key))) return null;
  return [...keys].reduce((mask, key) => mask | CAPTURE_FLAGS[key]!, 0);
}

type NativeOverrides = Record<string, string | null>;

function shortcutForItem(item: Electron.MenuItemConstructorOptions) {
  const combo =
    item.accelerator?.replace("CmdOrCtrl", "Cmd") ??
    (item.role ? MAC_ROLE_SHORTCUTS[item.role] : undefined);
  return combo ? { id: item.id ?? `menu-${item.role}`, label: item.label, combo } : null;
}

function applyMenuOverrides(
  items: Electron.MenuItemConstructorOptions[],
  overrides: NativeOverrides,
  capturing: boolean,
): Electron.MenuItemConstructorOptions[] {
  return items.map((item) => {
    if (Array.isArray(item.submenu)) {
      return { ...item, submenu: applyMenuOverrides(item.submenu, overrides, capturing) };
    }
    const shortcut = shortcutForItem(item);
    if (!shortcut) return item;
    if (capturing) return { ...item, accelerator: "", registerAccelerator: false };
    if (!Object.hasOwn(overrides, shortcut.id)) return { ...item, id: shortcut.id };
    const combo = overrides[shortcut.id] ?? null;
    return {
      ...item,
      id: shortcut.id,
      accelerator: combo === null ? "" : (menuAccelerator(combo) ?? ""),
      registerAccelerator: combo !== null,
    };
  });
}

function collectMenuShortcuts(
  items: Electron.MenuItemConstructorOptions[],
): NonNullable<ReturnType<typeof shortcutForItem>>[] {
  return items.flatMap((item) => {
    if (Array.isArray(item.submenu)) return collectMenuShortcuts(item.submenu);
    const shortcut = shortcutForItem(item);
    return shortcut ? [shortcut] : [];
  });
}
let applicationMenuOptions: ApplicationMenuOptions | null = null;
let capturingShortcut = false;
const capturingWindows = new Set<number>();
let nativeOverrides: NativeOverrides = {};

function rebuildApplicationMenu(): void {
  if (!applicationMenuOptions) return;
  const template = buildApplicationMenuTemplate(applicationMenuOptions);
  if (process.platform !== "darwin" && capturingShortcut) {
    const view = template.find((item) => item.label === "View");
    if (view && Array.isArray(view.submenu)) {
      for (const child of view.submenu) {
        if (child.id?.startsWith("menu-zoom") || child.id === "menu-actual-size")
          child.enabled = false;
      }
    }
  }
  const menu = Menu.buildFromTemplate(
    process.platform === "darwin"
      ? applyMenuOverrides(template, nativeOverrides, capturingShortcut)
      : template,
  );
  Menu.setApplicationMenu(menu);
}

const BROWSER_ADDRESS_ID = "browser-focus-address";
const BROWSER_ADDRESS_DEFAULT = "Cmd+L";

export function matchesMacBrowserShortcut(
  input: Electron.Input,
  action: "reload" | "force-reload" | "focus-url",
): boolean {
  if (capturingShortcut) return false;
  const id = action === "focus-url" ? BROWSER_ADDRESS_ID : `menu-${action}`;
  const defaultCombo = {
    "focus-url": BROWSER_ADDRESS_DEFAULT,
    "force-reload": "Cmd+Shift+R",
    reload: "Cmd+R",
  }[action];
  const combo = nativeOverrides[id];
  if (combo === null) return false;
  const parts = (combo ?? defaultCombo).split("+");
  const key = parts.pop()?.toLowerCase();
  const actualKey = input.key.toLowerCase();
  return (
    input.type === "keyDown" &&
    (key === actualKey || key === input.code.toLowerCase()) &&
    input.meta === (parts.includes("Cmd") || parts.includes("Mod")) &&
    input.control === parts.includes("Ctrl") &&
    input.alt === parts.includes("Alt") &&
    input.shift === parts.includes("Shift")
  );
}

export function setupApplicationMenu(options: ApplicationMenuOptions): void {
  applicationMenuOptions = options;
  rebuildApplicationMenu();

  const availableShortcuts =
    process.platform === "darwin"
      ? collectMenuShortcuts(buildApplicationMenuTemplate(options))
      : [];
  ipcMain.handle("paseo:menu:list-shortcuts", () => [
    ...availableShortcuts.map((shortcut) => ({
      ...shortcut,
      label: shortcut.label ?? Menu.getApplicationMenu()?.getMenuItemById(shortcut.id)?.label,
      kind: "menu",
    })),
    ...(process.platform === "darwin"
      ? [
          {
            id: BROWSER_ADDRESS_ID,
            kind: "browser",
            label: "Focus browser address",
            combo: BROWSER_ADDRESS_DEFAULT,
          },
        ]
      : []),
    ...(process.platform === "darwin" && options.capture
      ? [{ id: CAPTURE_SHORTCUT, kind: "hold", label: "Capture Mac", combo: CAPTURE_DEFAULT }]
      : []),
  ]);
  ipcMain.handle("paseo:menu:apply-shortcuts", (event, raw: unknown, restoring: unknown) => {
    if (
      process.platform !== "darwin" ||
      !BrowserWindow.fromWebContents(event.sender) ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof raw !== "object" ||
      raw === null
    )
      return "unavailableCombo";
    const next: NativeOverrides = {};
    for (const id of [...availableShortcuts.map((shortcut) => shortcut.id), BROWSER_ADDRESS_ID]) {
      if (!Object.hasOwn(raw, id)) continue;
      const combo = (raw as Record<string, unknown>)[id];
      if (combo !== null && (typeof combo !== "string" || !menuAccelerator(combo))) {
        return "singleCombo";
      }
      next[id] = combo;
    }
    if (options.capture) {
      const combo = Object.hasOwn(raw, CAPTURE_SHORTCUT)
        ? (raw as Record<string, unknown>)[CAPTURE_SHORTCUT]
        : CAPTURE_DEFAULT;
      if (combo !== null && typeof combo !== "string") return "unavailableCombo";
      const flags = captureFlags(combo);
      if (flags === null) return "unavailableCombo";
      const current = Object.hasOwn(nativeOverrides, CAPTURE_SHORTCUT)
        ? nativeOverrides[CAPTURE_SHORTCUT]
        : CAPTURE_DEFAULT;
      if (combo !== current && !options.capture.setShortcut(flags, restoring === true)) {
        return "keyboardPermission";
      }
      if (Object.hasOwn(raw, CAPTURE_SHORTCUT)) next[CAPTURE_SHORTCUT] = combo;
    }
    nativeOverrides = next;
    rebuildApplicationMenu();
    return null;
  });

  ipcMain.handle("paseo:menu:showContextMenu", (event, input?: ShowContextMenuInput) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return;
    }

    if (input?.kind !== "terminal") {
      return;
    }

    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Copy",
        role: "copy",
        enabled: input.hasSelection === true,
      },
      {
        label: "Paste",
        role: "paste",
      },
      {
        type: "separator",
      },
      {
        label: "Select All",
        role: "selectAll",
      },
    ]);

    contextMenu.popup({ window: win });
  });

  // Keep the native menu and the global hold gesture out of the recorder.
  function setCapturingWindow(id: number, capturing: boolean) {
    if (capturing) capturingWindows.add(id);
    else capturingWindows.delete(id);
    const next = capturingWindows.size > 0;
    if (next === capturingShortcut) return;
    capturingShortcut = next;
    options.capture?.suspendShortcut(next);
    rebuildApplicationMenu();
  }
  ipcMain.handle("paseo:menu:set-capturing-shortcut", (event, capturing?: boolean) => {
    if (
      event.senderFrame === event.sender.mainFrame &&
      BrowserWindow.fromWebContents(event.sender)
    ) {
      setCapturingWindow(event.sender.id, capturing === true);
    }
  });
  app.on("browser-window-created", (_event, win) => {
    const id = win.webContents.id;
    win.webContents.on("did-finish-load", () => setCapturingWindow(id, false));
    win.webContents.once("destroyed", () => setCapturingWindow(id, false));
  });
}
