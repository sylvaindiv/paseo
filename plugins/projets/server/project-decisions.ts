import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { registerSequence } from "./sequence.js";

const toolName = "consigner_decision";
const serverName = "things_project_decisions";
const enabledFile = "projets-decisions.enabled";
const tokenEnv = "PASEO_PROJECT_DECISIONS_TOKEN";
const instruction =
  "Quand une décision de projet est actée par l’utilisateur ou selon une délégation explicite, " +
  "utilise consigner_decision. Note ce qui est décidé et la raison si elle aide à reprendre le projet. " +
  "Ne consigne ni proposition en attente, ni PR, commit, test ou compte rendu d’exécution.";
const description = "Consigne une décision actée dans le projet Things Local lié à cette session.";
const decision = z.object({ text: z.string().trim().min(1).max(500) }).strict();
const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});
const call = z.object({ name: z.literal(toolName), arguments: decision });
const providers: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
};
interface Session {
  workspaceId: string;
  projectId: string;
  target: { library: string; thingsProjectId: string };
  agentId?: string;
  provider: string;
}

interface DecisionContext {
  home: string;
  readLink: (projectId: string) => (Session["target"] & { canWrite: boolean }) | null;
  recordDecision: ReturnType<typeof registerSequence>["recordDecision"];
}

function decisionId(projectId: string, text: string) {
  const match = createHash("sha256")
    .update(
      JSON.stringify([
        projectId,
        text.normalize("NFC").replace(/\s+/gu, " ").toLocaleLowerCase("fr"),
      ]),
    )
    .digest("hex")
    .match(/^(........)(....).(...).(...)(............)/);
  if (!match) throw new Error("Identifiant de décision indisponible.");
  return `${match[1]}-${match[2]}-8${match[3]}-8${match[4]}-${match[5]}`;
}

async function recordDecisionCall(context: DecisionContext, session: Session, params: unknown) {
  const { home, readLink, recordDecision } = context;
  const input = call.parse(params);
  const link = readLink(session.projectId);
  if (
    !session.agentId ||
    !link?.canWrite ||
    link.library !== session.target.library ||
    link.thingsProjectId !== session.target.thingsProjectId
  ) {
    throw new Error("Le lien ou l’autorisation Things Local a changé.");
  }
  const serverId = (await readFile(join(home, "server-id"), "utf8")).trim();
  if (!serverId) throw new Error("Session Paseo indisponible.");
  const source = `paseo://h/${encodeURIComponent(serverId)}/agent/${encodeURIComponent(session.agentId)}`;
  const requestId = decisionId(link.thingsProjectId, input.arguments.text);
  const result = await recordDecision(
    link.thingsProjectId,
    link.library,
    requestId,
    `Agent · ${providers[session.provider]} — ${input.arguments.text}\n${source}`,
  );
  if (result.error || !result.projectEdit?.id) {
    throw new Error(result.error ?? "Projet Things Local indisponible.");
  }
  return "Décision consignée.";
}

function decisionErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return "Décision invalide.";
  if (error instanceof Error) return error.message;
  return "Décision indisponible.";
}

export function registerProjectDecisions(server: PluginServerContext, context: DecisionContext) {
  const { home, readLink } = context;
  const sessions = new Map<string, Session>();
  const http = createServer(async (req, res) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    const session = token ? sessions.get(token) : undefined;
    if (req.url !== "/mcp" || !session) {
      res.writeHead(401).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    let body = "";
    try {
      for await (const chunk of req.setEncoding("utf8")) {
        body += chunk;
        if (body.length > 8_192) {
          res.writeHead(413).end();
          return;
        }
      }
      const message = rpc.parse(JSON.parse(body));
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const respond = (payload: object) =>
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }));
      switch (message.method) {
        case "initialize":
          respond({
            result: {
              protocolVersion: "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: { name: serverName, version: "1.0.0" },
              instructions: instruction,
            },
          });
          break;
        case "ping":
          respond({ result: {} });
          break;
        case "tools/list":
          respond({
            result: {
              tools: [
                {
                  name: toolName,
                  description: description + " " + instruction,
                  inputSchema: {
                    type: "object",
                    properties: {
                      text: { type: "string", minLength: 1, maxLength: 500 },
                    },
                    required: ["text"],
                    additionalProperties: false,
                  },
                },
              ],
            },
          });
          break;
        case "tools/call": {
          let text: string;
          let isError = false;
          try {
            text = await recordDecisionCall(context, session, message.params);
          } catch (error) {
            text = decisionErrorMessage(error);
            isError = true;
          }
          respond({ result: { content: [{ type: "text", text }], isError } });
          break;
        }
        default:
          respond({ error: { code: -32601, message: "Méthode inconnue." } });
      }
    } catch {
      res.writeHead(400).end();
    }
  });
  let listening: Promise<number> | undefined;
  const beforeCreate = server.before("agent.create", async ({ request }, { paseo }) => {
    if (
      process.platform !== "darwin" ||
      request.config.internal ||
      request.config.mcpServers?.[serverName] ||
      request.config.writePolicy === "read_only" ||
      !request.workspaceId ||
      !Object.hasOwn(providers, request.config.provider)
    )
      return;
    if ((await readFile(join(home, enabledFile), "utf8").catch(() => "")).trim() !== "true") return;
    const workspace = await paseo.workspaces.ref(request.workspaceId).refresh();
    if (!workspace?.projectId) return;
    const target = readLink(workspace.projectId);
    if (!target?.canWrite) return;
    listening ??= new Promise<number>((resolve, reject) => {
      http.once("error", reject);
      http.listen(0, "127.0.0.1", () => {
        http.removeListener("error", reject);
        resolve((http.address() as AddressInfo).port);
      });
    });
    let port: number;
    try {
      port = await listening;
    } catch {
      listening = undefined;
      return;
    }
    const token = randomUUID();
    sessions.set(token, {
      workspaceId: request.workspaceId,
      projectId: workspace.projectId,
      target: {
        library: target.library,
        thingsProjectId: target.thingsProjectId,
      },
      provider: request.config.provider,
    });
    return {
      ...request,
      env: { ...request.env, [tokenEnv]: token },
      config: {
        ...request.config,
        systemPrompt: [request.config.systemPrompt, instruction].filter(Boolean).join("\n\n"),
        mcpServers: {
          ...request.config.mcpServers,
          [serverName]: {
            type: "http",
            url: `http://127.0.0.1:${port}/mcp`,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
    };
  });
  const beforeOpen = server.before("agent.session_open", ({ request }) => {
    const session = sessions.get(request.env[tokenEnv] ?? "");
    if (
      request.purpose === "interactive" &&
      session &&
      session.workspaceId === request.workspaceId &&
      session.provider === request.provider &&
      (!session.agentId || session.agentId === request.agentId)
    ) {
      session.agentId = request.agentId;
      const { [tokenEnv]: _, ...env } = request.env;
      return { ...request, env };
    }
  });
  const onArchive = server.on("agent.archived", ({ agent }) => {
    for (const [token, session] of sessions)
      if (session.agentId === agent.id) sessions.delete(token);
  });
  return () => {
    beforeCreate();
    beforeOpen();
    onArchive();
    sessions.clear();
    http.close();
    http.closeAllConnections();
  };
}
