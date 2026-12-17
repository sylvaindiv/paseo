import { describe, expect, it } from "vitest";
import {
  AgentNavigationInbox,
  parseAgentDeepLinkFromArgv,
  workspaceRouteFromArgv,
} from "./agent-navigation.js";

describe("desktop agent navigation", () => {
  it("finds an agent deep link among Electron launch arguments", () => {
    expect(
      parseAgentDeepLinkFromArgv([
        "/Applications/Paseo.app/Contents/MacOS/Paseo",
        "--no-sandbox",
        "paseo://h/server-1/agent/agent-2",
      ]),
    ).toEqual({ serverId: "server-1", agentId: "agent-2" });
  });

  it("routes an explicit workspace without opening an agent", () => {
    expect(workspaceRouteFromArgv(["electron", "paseo://h/srv_1/workspace/wks_2"])).toBe(
      "/h/srv_1/workspace/wks_2",
    );
    expect(workspaceRouteFromArgv(["paseo://h/srv_1/workspace/wks_2?open=agent%3Aa"])).toBeNull();
    expect(workspaceRouteFromArgv(["paseo://h/srv_1/workspace/%2e%2e"])).toBeNull();
  });

  it("holds navigation until the existing renderer is ready", () => {
    const inbox = new AgentNavigationInbox();
    const target = { serverId: "server-1", agentId: "agent-2" };

    expect(inbox.deliverOrQueue(7, target)).toBeNull();
    expect(inbox.windowReady(7)).toEqual(target);
    expect(inbox.deliverOrQueue(7, target)).toEqual(target);
  });

  it("returns only the newest navigation queued during startup", () => {
    const inbox = new AgentNavigationInbox();

    inbox.deliverOrQueue(7, { serverId: "server-1", agentId: "agent-1" });
    inbox.deliverOrQueue(7, { serverId: "server-1", agentId: "agent-2" });

    expect(inbox.windowReady(7)).toEqual({ serverId: "server-1", agentId: "agent-2" });
    expect(inbox.windowReady(7)).toBeNull();
  });
});
