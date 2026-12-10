import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/constants/platform", () => ({ isWeb: true, getIsElectron: () => true }));
vi.mock("@/workspace-tabs/browser", () => ({ openWorkspaceBrowser: vi.fn(() => ({ ok: true })) }));
vi.mock("@/utils/open-external-url", () => ({ openExternalUrl: vi.fn(async () => {}) }));
vi.mock("@/desktop/daemon/desktop-daemon", () => ({
  getDesktopDaemonStatus: async () => ({ serverId: "macbook" }),
}));
import { openWorkspaceBrowser } from "@/workspace-tabs/browser";
import { openExternalUrl } from "@/utils/open-external-url";
import { openWebUrl } from "./open-web-url";
import { resolveWorkspaceServicePreview } from "./workspace-service-preview";
import { normalizeBrowserUrl } from "@/desktop/browser/store/state";

describe("workspace web link routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("window", { location: { pathname: "/h/host/workspace/work" } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens an ordinary click inside the current workspace", async () => {
    await openWebUrl("https://example.com/page");
    expect(openWorkspaceBrowser).toHaveBeenCalledWith({
      workspaceKey: "host:work",
      url: "https://example.com/page",
      intent: "reveal",
    });
    expect(openExternalUrl).not.toHaveBeenCalled();
  });
  it.each([
    {
      host: "mini",
      preview: { serverId: "mini", workspaceId: "work", origin: "http://localhost:5173" },
    },
    { host: "macbook", preview: null },
  ])("keeps the localhost destination tied to $host", async ({ host, preview }) => {
    window.location.pathname = `/h/${host}/workspace/work`;
    await openWebUrl("http://localhost:5173/app");
    expect(openWorkspaceBrowser).toHaveBeenCalledWith({
      workspaceKey: `${host}:work`,
      url: "http://localhost:5173/app",
      intent: "reveal",
      ...(preview ? { servicePreview: preview } : {}),
    });
  });
  it("preserves the service hostname, port and path for a remote workspace", async () => {
    window.location.pathname = "/h/mini/workspace/work";
    const origin = "http://apercus--whatsapp-padel-cc5443ec.localhost:6767";
    const url = `${origin}/accueil-joueurs/#code`;
    await openWebUrl(url);
    expect(openWorkspaceBrowser).toHaveBeenCalledWith({
      workspaceKey: "mini:work",
      url,
      intent: "reveal",
      servicePreview: { serverId: "mini", workspaceId: "work", origin },
    });
  });
  it("routes an address entered without a scheme using the browser pane's workspace", async () => {
    window.location.pathname = "/h/macbook/workspace/another-workspace";
    const url = normalizeBrowserUrl("localhost:54566/");
    await expect(
      resolveWorkspaceServicePreview(url, { serverId: "mini", workspaceId: "work" }),
    ).resolves.toEqual({ serverId: "mini", workspaceId: "work", origin: "http://localhost:54566" });
    await expect(
      resolveWorkspaceServicePreview(url, { serverId: "macbook", workspaceId: "local" }),
    ).resolves.toBeUndefined();
  });
  it.each([{ metaKey: true }, { nativeEvent: { metaKey: true } }])(
    "captures Command from the click",
    async (event) => {
      await openWebUrl("https://example.com/page", event);
      expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/page");
      expect(openWorkspaceBrowser).not.toHaveBeenCalled();
    },
  );
  it("uses the system browser outside a workspace even after a workspace was open", async () => {
    window.location.pathname = "/settings";
    await openWebUrl("https://example.com/page");
    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/page");
    expect(openWorkspaceBrowser).not.toHaveBeenCalled();
  });
  it.each(["file:///tmp/test", "/h/host", "javascript:alert(1)"])(
    "preserves non HTTP routing: %s",
    async (url) => {
      await openWebUrl(url);
      expect(openExternalUrl).not.toHaveBeenCalled();
      expect(openWorkspaceBrowser).not.toHaveBeenCalled();
    },
  );
});
