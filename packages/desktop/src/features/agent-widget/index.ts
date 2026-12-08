import path from "node:path";
import { randomUUID } from "node:crypto";
import { app, BrowserWindow, ipcMain, screen, type WebContents } from "electron";
import {
  WidgetActionSchema,
  WidgetActionResultSchema,
  WidgetActionProgressSchema,
  WidgetSnapshotSchema,
  type WidgetAction,
  type WidgetActionResult,
  type WidgetDisplay,
  type WidgetSnapshot,
  type WidgetRequest,
} from "@getpaseo/protocol/desktop-agent-widget";
import { connectProjectBubbles, type BubblePlacement } from "./project-bubbles.js";
import { widgetDocument } from "./document.js";

interface Publisher {
  contents: WebContents;
  hosts: Map<string, WidgetSnapshot>;
}
interface PendingAction {
  owner: number;
  resolve(result: WidgetActionResult): void;
  timer: ReturnType<typeof setTimeout>;
}
interface OwnedRequest {
  owner: Publisher;
  request: WidgetRequest;
  online: boolean;
}

export function widgetBounds(
  area: Electron.Rectangle,
  reduced: boolean,
  contentHeight = area.height - 32,
): Electron.Rectangle {
  const width = Math.min(reduced ? 260 : 512, area.width);
  const height = reduced
    ? Math.min(80, area.height)
    : Math.max(1, Math.min(contentHeight, area.height - 32));
  return {
    x: area.x + Math.max(0, area.width - width - 16),
    y: area.y + Math.max(0, area.height - height - 16),
    width,
    height,
  };
}

export function registerAgentWidget(
  localUpdate?: { active: string; attach(window: BrowserWindow, popup: boolean): void } | null,
  openAgent?: (target: { serverId: string; agentId: string }) => void,
) {
  const publishers = new Map<number, Publisher>();
  const pending = new Map<string, PendingAction>();
  const runningKeys = new Set<string>();
  const completed = new Set<string>();
  let requestKeys = new Set<string>();
  let requestGeneration = 0;
  let window: BrowserWindow | null = null;
  let reduced = false;
  let contentHeight = 400;
  let hidden = false;
  let quitting = false;
  const bubbles = new Map<
    string,
    {
      bridge: ReturnType<typeof connectProjectBubbles>;
      placement: BubblePlacement | null;
    }
  >();
  let anchor: { serverId: string; frame: Electron.Rectangle } | null = null;
  let latestDisplay = "";
  let presentation: WidgetDisplay | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let deferFallback = false;

  function syncBubbles(entries: OwnedRequest[]) {
    if (process.platform !== "darwin") return;
    const activeHosts = hosts();
    for (const [serverId, entry] of bubbles) {
      if (!activeHosts.has(serverId)) {
        entry.bridge.close();
        bubbles.delete(serverId);
      }
    }
    for (const serverId of activeHosts.keys()) {
      if (!bubbles.has(serverId)) {
        const bridge = connectProjectBubbles(serverId, {
          ready: update,
          placement(placement) {
            const entry = bubbles.get(serverId);
            if (!entry || quitting) return;
            entry.placement = placement;
            update();
          },
          open: (agentId) => openAgent?.({ serverId, agentId }),
        });
        bubbles.set(serverId, { bridge, placement: null });
      }
      bubbles
        .get(serverId)
        ?.bridge.send(
          entries.flatMap(({ request, online }) =>
            online && request.serverId === serverId && request.projectId
              ? [{ key: request.key, projectId: request.projectId, agentId: request.agentId }]
              : [],
          ),
        );
    }
  }

  function hosts() {
    const selected = new Map<string, { owner: Publisher; snapshot: WidgetSnapshot }>();
    for (const owner of publishers.values()) {
      for (const [id, snapshot] of owner.hosts) {
        const previous = selected.get(id);
        if (!previous || (!previous.snapshot.online && snapshot.online))
          selected.set(id, { owner, snapshot });
      }
    }
    return selected;
  }
  function requests(): OwnedRequest[] {
    const result: OwnedRequest[] = [];
    for (const { owner, snapshot } of hosts().values()) {
      for (const request of snapshot.requests) {
        if (!completed.has(request.key)) result.push({ owner, request, online: snapshot.online });
      }
    }
    return result;
  }
  function completeAction(action: WidgetAction, generation: number) {
    completed.add(action.key);
    if (anchor || requestGeneration !== generation) return;
    if (action.type === "approve" && requests().length > 0) return;
    setReduced(true);
  }
  function display(entries: OwnedRequest[]): WidgetDisplay | null {
    const first = hosts().values().next().value;
    if (!first) return null;
    const anchored = [...bubbles.entries()].filter(
      ([serverId, { placement }]) =>
        placement?.frame &&
        entries.some(
          ({ request }) =>
            request.serverId === serverId &&
            request.projectId === placement.projectId &&
            placement.covered.includes(request.key),
        ),
    );
    const match = anchored.find(([serverId]) => serverId === anchor?.serverId) ?? anchored[0];
    const placement = match?.[1].placement;
    anchor = match && placement?.frame ? { serverId: match[0], frame: placement.frame } : null;
    const visible = entries.filter(({ request }) =>
      anchor
        ? request.serverId === anchor.serverId &&
          request.projectId === placement?.projectId &&
          placement?.covered.includes(request.key)
        : !bubbles.get(request.serverId)?.placement?.covered.includes(request.key),
    );
    return {
      labels: first.snapshot.labels,
      anchored: !!anchor,
      retainedKeys: entries.map(({ request }) => request.key),
      requests: visible.map(({ request, online }) => Object.assign({}, request, { online })),
    };
  }
  function position() {
    if (!window || window.isDestroyed()) return;
    const current = window.getBounds();
    const area = screen.getDisplayMatching(anchor?.frame ?? current).workArea;
    if (anchor) {
      const rail = anchor.frame;
      const width = Math.min(608, area.width - 16);
      const height = Math.min(contentHeight, area.height - 16);
      const left = rail.x - width + 10;
      const right = rail.x + rail.width - 10;
      const x = Math.max(
        area.x,
        Math.min(
          left >= area.x || rail.x - area.x > area.x + area.width - right ? left : right,
          area.x + area.width - width,
        ),
      );
      const y = Math.max(area.y + 8, Math.min(rail.y, area.y + area.height - height - 8));
      const next = { x, y, width, height };
      if (
        Object.entries(next).some(([key, value]) => current[key as keyof typeof current] !== value)
      )
        window.setBounds(next);
      return;
    }
    const bounds = widgetBounds(area, reduced, contentHeight);
    const next = {
      ...bounds,
      x: Math.max(area.x, Math.min(current.x, area.x + area.width - bounds.width)),
      y: Math.max(area.y, Math.min(current.y, area.y + area.height - bounds.height)),
    };
    if (Object.entries(next).some(([key, value]) => current[key as keyof typeof current] !== value))
      window.setBounds(next);
  }
  function setReduced(value: boolean) {
    const next = value || !requests().length;
    if (reduced === next) return;
    reduced = next;
    position();
    if (window && !window.isDestroyed())
      window.webContents.send("paseo:agent-widget:reduced", reduced);
  }
  function hide() {
    if (anchor) {
      const entry = bubbles.get(anchor.serverId);
      entry?.bridge.collapse();
      if (entry?.placement) entry.placement = { ...entry.placement, frame: null, projectId: null };
      update();
      return;
    }
    hidden = true;
    window?.hide();
  }
  function update() {
    if (quitting) return;
    const entries = requests();
    syncBubbles(entries);
    const value = display(entries);
    presentation = value;
    const nextKeys = new Set(entries.map(({ request }) => request.key));
    const arrived = [...nextKeys].some((key) => !requestKeys.has(key));
    requestKeys = nextKeys;
    if (arrived) {
      requestGeneration++;
      hidden = false;
      if (process.platform === "darwin" && entries.some(({ request }) => request.projectId)) {
        clearTimeout(fallbackTimer);
        deferFallback = true;
        fallbackTimer = setTimeout(() => {
          deferFallback = false;
          update();
        }, 180);
      }
      setReduced(false);
    }
    if (anchor && reduced) setReduced(false);
    if (!value?.requests.length) {
      publishDisplay(value);
      window?.hide();
      return;
    }
    if (!anchor && deferFallback && !window?.isVisible()) return;
    if (!window) createWindow();
    publishDisplay(value);
    position();
    if (window && (anchor || !hidden) && !window.isVisible() && !window.webContents.isLoading())
      window.showInactive();
  }
  function createWindow() {
    window = new BrowserWindow({
      ...widgetBounds(screen.getPrimaryDisplay().workArea, reduced, contentHeight),
      ...(process.platform === "darwin" ? { type: "panel" as const } : {}),
      title: "Paseo",
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      minimizable: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        additionalArguments: [`--paseo-build-id=${localUpdate?.active ?? ""}`],
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    localUpdate?.attach(window, true);
    window.setAlwaysOnTop(true, "floating");
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      hide();
    });
    window.on("moved", position);
    window.on("closed", () => {
      window = null;
      latestDisplay = "";
    });
    const created = window;
    void created
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(widgetDocument)}`)
      .then(() => {
        if (!created.isDestroyed()) update();
        return;
      })
      .catch((error) => console.error("[agent-widget] Failed to load window", error));
  }
  function publishDisplay(value: WidgetDisplay | null) {
    if (!window || window.isDestroyed()) return;
    const encoded = JSON.stringify(value);
    if (encoded === latestDisplay) return;
    latestDisplay = encoded;
    window.webContents.send("paseo:agent-widget:update", value);
  }
  function settle(operationId: string, error: string | null) {
    const operation = pending.get(operationId);
    if (!operation) return;
    clearTimeout(operation.timer);
    pending.delete(operationId);
    operation.resolve({ operationId, error });
  }
  function renew(operationId: string, owner: number) {
    const operation = pending.get(operationId);
    if (!operation || operation.owner !== owner) return;
    clearTimeout(operation.timer);
    operation.timer = setTimeout(
      () => settle(operationId, "No confirmation received. Check the agent before retrying."),
      30000,
    );
  }
  function assertWidget(sender: WebContents) {
    if (sender !== window?.webContents) throw new Error("Unknown widget window.");
  }
  ipcMain.handle("paseo:agent-widget:publish", (event, raw: unknown) => {
    const owner = publishers.get(event.sender.id);
    if (!owner) throw new Error("Unknown application window.");
    const snapshot = WidgetSnapshotSchema.parse(raw);
    if (snapshot.requests.some((request) => request.serverId !== snapshot.serverId))
      throw new Error("Invalid host request.");
    owner.hosts.set(snapshot.serverId, snapshot);
    update();
  });
  ipcMain.handle("paseo:agent-widget:ready", (event) => {
    assertWidget(event.sender);
    window?.webContents.send("paseo:agent-widget:reduced", reduced);
    return presentation;
  });
  ipcMain.handle("paseo:agent-widget:reduce", (event, value: unknown) => {
    assertWidget(event.sender);
    if (typeof value !== "boolean") throw new Error("Invalid widget size.");
    if (anchor && value) hide();
    else setReduced(value);
  });
  ipcMain.handle("paseo:agent-widget:height", (event, value: unknown) => {
    assertWidget(event.sender);
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
      throw new Error("Invalid widget height.");
    if (contentHeight === value) return;
    contentHeight = value;
    position();
  });
  ipcMain.handle("paseo:agent-widget:hide", (event) => {
    assertWidget(event.sender);
    hide();
  });
  ipcMain.handle("paseo:agent-widget:act", async (event, raw: unknown) => {
    assertWidget(event.sender);
    const action = WidgetActionSchema.parse(raw);
    const entry = presentation?.requests.some((item) => item.key === action.key)
      ? requests().find(({ request }) => request.key === action.key)
      : undefined;
    if (!entry?.online || entry.owner.contents.isDestroyed())
      throw new Error("This request is unavailable. Reconnect or open the agent.");
    if (
      action.type === "handoff" &&
      (entry.request.handoffDisabledReason ||
        entry.request.planCallId !== action.planCallId ||
        entry.request.planText !== action.planText)
    )
      throw new Error(entry.request.handoffDisabledReason ?? "This plan has been replaced.");
    if (
      action.type === "handoff" &&
      (!action.profileId ||
        !entry.request.handoffProfiles?.some((profile) => profile.id === action.profileId))
    )
      throw new Error("Choose an available agent profile to hand off this plan.");
    if (runningKeys.has(action.key)) throw new Error("A response is already being sent.");
    runningKeys.add(action.key);
    const generation = requestGeneration;
    const operationId = randomUUID();
    try {
      const result = await new Promise<WidgetActionResult>((resolve) => {
        const timer = setTimeout(
          () => settle(operationId, "No confirmation received. Check the agent before retrying."),
          30000,
        );
        pending.set(operationId, { owner: entry.owner.contents.id, resolve, timer });
        entry.owner.contents.send("paseo:agent-widget:action", {
          operationId,
          serverId: entry.request.serverId,
          action,
        });
      });
      if (!result.error) completeAction(action, generation);
      return result;
    } finally {
      runningKeys.delete(action.key);
      update();
    }
  });
  ipcMain.handle("paseo:agent-widget:result", (event, raw: unknown) => {
    const result = WidgetActionResultSchema.parse(raw);
    if (pending.get(result.operationId)?.owner !== event.sender.id) return;
    settle(result.operationId, result.error);
  });
  ipcMain.handle("paseo:agent-widget:progress", (event, raw: unknown) => {
    const { operationId } = WidgetActionProgressSchema.parse(raw);
    renew(operationId, event.sender.id);
  });
  screen.on("display-metrics-changed", position);
  screen.on("display-added", position);
  screen.on("display-removed", position);
  app.on("before-quit", () => {
    quitting = true;
    clearTimeout(fallbackTimer);
    for (const { bridge } of bubbles.values()) bridge.close();
    window?.destroy();
  });

  return {
    isWindow: (candidate: BrowserWindow) => candidate === window,
    attach(ownerWindow: BrowserWindow) {
      const contents = ownerWindow.webContents;
      publishers.set(contents.id, { contents, hosts: new Map() });
      const clear = () => {
        publishers.get(contents.id)?.hosts.clear();
        for (const [id, action] of pending)
          if (action.owner === contents.id) settle(id, "The application window disconnected.");
        update();
      };
      contents.on("did-start-navigation", (_event, _url, sameDocument, mainFrame) => {
        if (mainFrame && !sameDocument) clear();
      });
      contents.on("render-process-gone", clear);
      ownerWindow.on("closed", () => {
        clear();
        publishers.delete(contents.id);
        if (!publishers.size) {
          window?.destroy();
          window = null;
        }
      });
    },
  };
}
