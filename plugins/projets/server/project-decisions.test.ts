import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginBeforeRequests, PluginServerContext } from "@getpaseo/plugin/server";
import { expect, test, vi } from "vitest";
import { registerProjectDecisions } from "./project-decisions.js";

test.skipIf(process.platform !== "darwin")(
  "records decisions only for the authorized linked project",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "project-decisions-"));
    await writeFile(join(home, "projets-decisions.enabled"), "true");
    await writeFile(join(home, "server-id"), "test-host");
    const hooks = new Map<string, Function>();
    const server = {
      before(name: string, handler: Function) {
        hooks.set(name, handler);
        return () => hooks.delete(name);
      },
      on: () => () => {},
    } as unknown as PluginServerContext;
    const target = {
      library: "library",
      thingsProjectId: "things",
      canWrite: true,
    };
    const write = vi.fn(async () => ({ projectEdit: { id: "stored" } }));
    const stop = registerProjectDecisions(server, {
      home,
      readLink: () => target,
      recordDecision: write,
    });
    const create = hooks.get("agent.create")!;
    const open = hooks.get("agent.session_open")!;
    const context = {
      paseo: {
        workspaces: {
          ref: () => ({ refresh: async () => ({ projectId: "paseo" }) }),
        },
      },
    };
    const request: PluginBeforeRequests["agent.create"] = {
      config: { provider: "codex", cwd: home },
      workspaceId: "workspace",
    };

    try {
      expect(
        await create(
          {
            request: {
              ...request,
              config: { ...request.config, internal: true },
            },
          },
          context,
        ),
      ).toBeUndefined();
      target.canWrite = false;
      expect(await create({ request }, context)).toBeUndefined();
      target.canWrite = true;
      const configured = await create({ request }, context);
      const { url, headers } = configured.config.mcpServers.things_project_decisions;
      const send = async (method: string, params?: unknown, auth = headers) => {
        const response = await fetch(url, {
          method: "POST",
          headers: auth,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return response.ok ? response.json() : response.status;
      };
      expect(await send("tools/list", undefined, {})).toBe(401);
      expect(await send("tools/list")).toMatchObject({
        result: { tools: [{ name: "consigner_decision" }] },
      });
      expect(write).not.toHaveBeenCalled();
      const params = {
        name: "consigner_decision",
        arguments: { text: "L’e-mail devient obligatoire." },
      };
      expect(await send("tools/call", params)).toMatchObject({
        result: { isError: true },
      });
      open({
        request: {
          ...configured,
          agentId: "agent-42",
          workspaceId: "workspace",
          purpose: "interactive",
          provider: "codex",
        },
      });
      expect(await send("tools/call", params)).toMatchObject({
        result: { isError: false },
      });
      expect(await send("tools/call", params)).toMatchObject({
        result: { isError: false },
      });
      expect(write).toHaveBeenLastCalledWith(
        "things",
        "library",
        expect.any(String),
        "Agent · Codex — L’e-mail devient obligatoire.\npaseo://h/test-host/agent/agent-42",
      );
      expect(write.mock.calls[0]).toEqual(write.mock.calls[1]);
      target.canWrite = false;
      expect(await send("tools/call", params)).toMatchObject({
        result: { isError: true },
      });
      target.canWrite = true;
      target.thingsProjectId = "other-project";
      expect(await send("tools/call", params)).toMatchObject({
        result: { isError: true },
      });
      expect(write).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      await rm(home, { recursive: true, force: true });
    }
  },
);
