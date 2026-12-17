import type {
  WidgetSnapshot,
  WidgetActionResult,
  WidgetActionDelivery,
} from "@getpaseo/protocol/desktop-agent-widget";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { BrowserKeyboardPolicy } from "./features/browser-keyboard/index.js";
import type { DesktopWindowChromeMode } from "./window/chrome.js";

// This preload runs in Electron's sandbox and is tsc-compiled (not bundled), so it MUST
// NOT emit any runtime module load other than "electron" — a require() of a local or
// third-party module throws and aborts the preload before exposeInMainWorld runs, leaving
// window.paseoDesktop undefined (the 0.1.108 regression, #2103). Keep this literal in sync
// with PASEO_BROWSER_PROFILE_PARTITION in features/browser-profile.ts; preload-sandbox.test.ts
// guards both the no-local-import rule and this drift. Type-only imports are fine (erased at emit).
const PASEO_BROWSER_PROFILE_PARTITION = "persist:paseo-browser";

type EventHandler = (payload: unknown) => void;

function readWindowChromeMode(): DesktopWindowChromeMode {
  const prefix = "--paseo-window-chrome-mode=";
  const value = process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
  if (value === "native-mac" || value === "custom-windows" || value === "custom-linux") {
    return value;
  }
  // COMPAT(windowChromeMode): added in v0.5.3; remove after 2026-11-25.
  if (process.platform === "darwin") return "native-mac";
  return process.platform === "linux" ? "custom-linux" : "custom-windows";
}

interface AttachedBrowserRegistration {
  browserId: string;
  workspaceId: string;
  webContentsId: number;
}

const devSession = process.argv.includes("--paseo-dev-session");
const launcherWindow = process.argv.includes("--paseo-agent-launcher");
const launcherShownChannel = "paseo:agent-launcher:shown";
let launcherWasShown = false;
if (launcherWindow) {
  ipcRenderer.once(launcherShownChannel, () => {
    launcherWasShown = true;
  });
}
contextBridge.exposeInMainWorld("paseoDesktop", {
  ...(launcherWindow && {
    agentLauncher: {
      simulate: process.argv.includes("--paseo-agent-launcher-simulate"),
      hide: (): Promise<void> => ipcRenderer.invoke("paseo:agent-launcher:hide"),
      ignoreMouse: (ignore: boolean) =>
        ipcRenderer.send("paseo:agent-launcher:ignore-mouse", ignore),
      onShown: (handler: () => void) => {
        const listener = () => handler();
        ipcRenderer.on(launcherShownChannel, listener);
        if (launcherWasShown) handler();
        return () => ipcRenderer.removeListener(launcherShownChannel, listener);
      },
    },
  }),
  ...(process.platform === "darwin" &&
    !launcherWindow &&
    !devSession && {
      agentLauncherShortcut: (
        action: "mount" | "set" | "unmount",
        token: string,
        combo?: string | null,
      ): Promise<string | null> =>
        ipcRenderer.invoke("paseo:agent-launcher:shortcut", action, token, combo),
    }),
  localUpdate: {
    buildId: process.argv.find((arg) => arg.startsWith("--paseo-build-id="))?.slice(17) ?? "",
    ready: (id: string) => ipcRenderer.invoke("paseo:local-update:ready", id),
    activity: () => ipcRenderer.invoke("paseo:local-update:activity"),
    postpone: () => ipcRenderer.invoke("paseo:local-update:postpone"),
    onStatus: (handler: (value: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: unknown) => handler(value);
      ipcRenderer.on("paseo:local-update:status", listener);
      return () => ipcRenderer.removeListener("paseo:local-update:status", listener);
    },
    onPrepare: (handler: () => Promise<boolean>) => {
      const listener = (_event: Electron.IpcRendererEvent, token: string) => {
        void handler()
          .then((ok) => ipcRenderer.invoke("paseo:local-update:prepared", token, { ok }))
          .catch(() => ipcRenderer.invoke("paseo:local-update:prepared", token, { ok: false }));
      };
      ipcRenderer.on("paseo:local-update:prepare", listener);
      return () => ipcRenderer.removeListener("paseo:local-update:prepare", listener);
    },
  },
  desktopCapture: devSession
    ? undefined
    : {
        present: () => ipcRenderer.invoke("paseo:desktop-capture:present"),
        onGesture: (handler: (value: unknown) => void) => {
          const listener = (_event: Electron.IpcRendererEvent, value: unknown) => handler(value);
          ipcRenderer.on("paseo:desktop-capture:gesture", listener);
          return () => ipcRenderer.removeListener("paseo:desktop-capture:gesture", listener);
        },
        device: () => ipcRenderer.invoke("paseo:desktop-capture:device"),
        execute: (request: unknown) => ipcRenderer.invoke("paseo:desktop-capture:execute", request),
        revoke: (sessionId: string) =>
          ipcRenderer.invoke("paseo:desktop-capture:revoke", sessionId),
        onStop: (handler: () => void) => {
          const listener = () => handler();
          ipcRenderer.on("paseo:desktop-capture:stopped", listener);
          return () => ipcRenderer.removeListener("paseo:desktop-capture:stopped", listener);
        },
        getDraft: () => ipcRenderer.invoke("paseo:desktop-capture:get"),
        cancel: () => ipcRenderer.invoke("paseo:desktop-capture:cancel"),
        onUpdate: (handler: (value: unknown) => void) => {
          const listener = (_event: Electron.IpcRendererEvent, value: unknown) => handler(value);
          ipcRenderer.on("paseo:desktop-capture:update", listener);
          return () => ipcRenderer.removeListener("paseo:desktop-capture:update", listener);
        },
      },
  agentWidget: devSession
    ? undefined
    : {
        publish: (snapshot: WidgetSnapshot) =>
          ipcRenderer.invoke("paseo:agent-widget:publish", snapshot),
        result: (result: WidgetActionResult) =>
          ipcRenderer.invoke("paseo:agent-widget:result", result),
        progress: (operationId: string) =>
          ipcRenderer.invoke("paseo:agent-widget:progress", { operationId }),
        onAction: (handler: (delivery: WidgetActionDelivery) => void) => {
          const listener = (_event: Electron.IpcRendererEvent, delivery: WidgetActionDelivery) =>
            handler(delivery);
          ipcRenderer.on("paseo:agent-widget:action", listener);
          return () => ipcRenderer.removeListener("paseo:agent-widget:action", listener);
        },
      },
  platform: process.platform,
  windowChromeMode: readWindowChromeMode(),
  invoke: (command: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke("paseo:invoke", command, args),
  getPendingOpenProject: () =>
    ipcRenderer.invoke("paseo:get-pending-open-project") as Promise<string | null>,
  openMotion: {
    open: () =>
      ipcRenderer.invoke("paseo:openmotion:open") as Promise<{ url: string; restarted: boolean }>,
    takeRequest: () => ipcRenderer.invoke("paseo:openmotion:take-request") as Promise<boolean>,
  },
  agentNavigation: {
    ready: () =>
      ipcRenderer.invoke("paseo:agent-navigation:ready") as Promise<{
        serverId: string;
        agentId: string;
      } | null>,
  },
  events: {
    on: (event: string, handler: EventHandler): Promise<() => void> => {
      const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
        handler(payload);
      };
      ipcRenderer.on(`paseo:event:${event}`, listener);
      return Promise.resolve(() => {
        ipcRenderer.removeListener(`paseo:event:${event}`, listener);
      });
    },
  },
  window: {
    openNew: (options?: { pendingOpenProjectPath?: string | null }) =>
      ipcRenderer.invoke("paseo:window:openNew", options),
    getCurrentWindow: () => ({
      minimize: () => ipcRenderer.invoke("paseo:window:minimize"),
      close: () => ipcRenderer.invoke("paseo:window:close"),
      toggleMaximize: () => ipcRenderer.invoke("paseo:window:toggleMaximize"),
      isMaximized: () => ipcRenderer.invoke("paseo:window:isMaximized"),
      setFullscreen: (fullscreen: boolean) =>
        ipcRenderer.invoke("paseo:window:setFullscreen", fullscreen),
      isFullscreen: () => ipcRenderer.invoke("paseo:window:isFullscreen"),
      updateChrome: (update: { backgroundColor?: string; trafficLightOffsetY?: number }) =>
        ipcRenderer.invoke("paseo:window:updateChrome", update),
      onResized: (handler: EventHandler): (() => void) => {
        const listener = (_ipcEvent: Electron.IpcRendererEvent, payload: unknown) => {
          handler(payload);
        };
        ipcRenderer.on("paseo:window:resized", listener);
        return () => {
          ipcRenderer.removeListener("paseo:window:resized", listener);
        };
      },
      setBadgeCount: (count?: number) => ipcRenderer.invoke("paseo:window:setBadgeCount", count),
    }),
  },
  dialog: {
    ask: (message: string, options?: Record<string, unknown>) =>
      ipcRenderer.invoke("paseo:dialog:ask", message, options),
    askWithCheckbox: (message: string, options: Record<string, unknown>) =>
      ipcRenderer.invoke("paseo:dialog:askWithCheckbox", message, options),
    open: (options?: Record<string, unknown>) => ipcRenderer.invoke("paseo:dialog:open", options),
  },
  notification: {
    isSupported: () => ipcRenderer.invoke("paseo:notification:isSupported"),
    sendNotification: (payload: {
      title: string;
      body?: string;
      data?: Record<string, unknown>;
      agentSoundHandled?: boolean;
    }) => ipcRenderer.invoke("paseo:notification:send", payload),
    toggleSound: () => ipcRenderer.invoke("paseo:notification:toggleSound"),
    availableSounds: () => ipcRenderer.invoke("paseo:notification:availableSounds"),
    playSound: (sound: string, eventId?: string) =>
      ipcRenderer.invoke("paseo:notification:playSound", { sound, eventId }),
  },
  opener: {
    openUrl: (url: string) => ipcRenderer.invoke("paseo:opener:openUrl", url),
    openDirectory: (path: string) => ipcRenderer.invoke("paseo:opener:openDirectory", path),
  },
  editor: {
    listTargets: () => ipcRenderer.invoke("paseo:editor:listTargets"),
    openTarget: (input: {
      editorId: string;
      workspacePath: string;
      filePath?: string;
      line?: number;
      column?: number;
    }) => ipcRenderer.invoke("paseo:editor:openTarget", input),
  },
  webUtils: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
  },
  menu: {
    showContextMenu: (input?: Record<string, unknown>) =>
      ipcRenderer.invoke("paseo:menu:showContextMenu", input),
    listShortcuts: () => ipcRenderer.invoke("paseo:menu:list-shortcuts"),
    applyShortcuts: (overrides: Record<string, string | null>, restoring: boolean) =>
      ipcRenderer.invoke("paseo:menu:apply-shortcuts", overrides, restoring),
    setCapturingShortcut: (capturing: boolean) =>
      ipcRenderer.invoke("paseo:menu:set-capturing-shortcut", capturing),
  },
  browser: {
    servicePreview: {
      open: (browserId: string, origin: string) =>
        ipcRenderer.invoke("paseo:preview:open", browserId, origin),
      close: (browserId: string) => ipcRenderer.invoke("paseo:preview:close", browserId),
      onExchange: (handler: (input: unknown) => void) => {
        const listener = (_event: unknown, input: unknown) => handler(input);
        ipcRenderer.on("paseo:preview:exchange", listener);
        return () => ipcRenderer.removeListener("paseo:preview:exchange", listener);
      },
      reply: (id: string, result: unknown) => ipcRenderer.send("paseo:preview:reply", id, result),
    },
    onDiscarded: (listener: (payload: { browserId: string; url: string }) => void) => {
      const handler = (_event: unknown, payload: { browserId: string; url: string }) =>
        listener(payload);
      ipcRenderer.on("paseo:browser:discarded", handler);
      return () => ipcRenderer.removeListener("paseo:browser:discarded", handler);
    },
    setPresented: (input: { browserId: string; presented: boolean }) =>
      ipcRenderer.invoke("paseo:browser:set-presented", input),
    setShortcutPolicy: (input: BrowserKeyboardPolicy) =>
      ipcRenderer.invoke("paseo:browser:set-shortcut-policy", input),
    profilePartition: PASEO_BROWSER_PROFILE_PARTITION,
    registerAttachedBrowser: (input: AttachedBrowserRegistration) =>
      ipcRenderer.invoke("paseo:browser:register-attached", input),
    unregisterWorkspaceBrowser: (browserId: string) =>
      ipcRenderer.invoke("paseo:browser:unregister-workspace-browser", browserId),
    setWorkspaceActiveBrowser: (input: { workspaceId: string; browserId: string | null }) =>
      ipcRenderer.invoke("paseo:browser:set-workspace-active-browser", input),
    focus: (browserId: string) => ipcRenderer.invoke("paseo:browser:focus", browserId),
    openDevTools: (browserId: string) =>
      ipcRenderer.invoke("paseo:browser:open-devtools", browserId),
    listCometProfiles: () => ipcRenderer.invoke("paseo:browser:list-comet-profiles"),
    importCometProfile: (input: { profileId: string }) =>
      ipcRenderer.invoke("paseo:browser:import-comet-profile", input),
    clearProfile: (legacyBrowserIds: string[]) =>
      ipcRenderer.invoke("paseo:browser:clear-profile", legacyBrowserIds),
    executeAutomationCommand: (request: Record<string, unknown>) =>
      ipcRenderer.invoke("paseo:browser:execute-automation-command", request),
    captureElement: (
      browserId: string,
      rect: { x: number; y: number; width: number; height: number },
    ) => ipcRenderer.invoke("paseo:browser:capture-element", browserId, rect),
    copyElement: (payload: { text?: string; imageDataUrl?: string }) =>
      ipcRenderer.invoke("paseo:browser:copy-element", payload),
  },
});

window.addEventListener(
  "DOMContentLoaded",
  () => {
    let previousViews = new Set<string>();
    let releasedViews = 0;
    setInterval(() => {
      const views = new Set(
        Array.from(document.querySelectorAll('[data-testid^="workspace-deck-entry-"]')).map(
          (view) => view.getAttribute("data-testid")!,
        ),
      );
      releasedViews += [...previousViews].filter((id) => !views.has(id)).length;
      previousViews = views;
      void ipcRenderer
        .invoke("paseo:resources:sample", {
          views: views.size,
          releasedViews,
          pages: document.querySelectorAll("webview[data-paseo-browser-id]").length,
        })
        .catch(() => undefined);
    }, 30_000);
  },
  { once: true },
);
