import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { board, manifest } from "../shared/whiteboard.js";
import { activePreview, pagePreview } from "./whiteboard-previews.js";

const exec = promisify(execFile);

export function registerWhiteboard(server: PluginServerContext) {
  server.handle(board, async ({ workspaceId, retry = false }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace?.workspaceDirectory) return null;
    const cwd = workspace.workspaceDirectory;
    let data: string;
    try {
      data = await readFile(join(cwd, ".paseo", "board.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const config = manifest.parse(JSON.parse(data));
    const folder = join(cwd, ".paseo", "artifacts", "board");
    const [active, branch, { list }] = await Promise.all([
      activePreview(folder),
      exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, timeout: 1500 }).then(
        ({ stdout }) => stdout.trim(),
        () => "Branche inconnue",
      ),
      paseo.workspaces.todos.get(workspaceId),
    ]);

    const lanes = await Promise.all(
      config.lanes.map(async (lane) => ({
        id: lane.id,
        title: lane.title,
        linked: lane.linked,
        cards: await Promise.all(
          lane.cards.map(async (card) => {
            if (!card.route) return card;
            const url = active && new URL(card.route, active.origin).href;
            // Include the route in the fingerprint so changing a card's destination refreshes its preview.
            const target =
              active && url
                ? { url, branch, revision: `${active.revision}:${branch}:${card.route}` }
                : undefined;
            const fallback = card.fallback && join(cwd, ".paseo", "artifacts", card.fallback);
            return {
              ...card,
              url,
              ...(await pagePreview(join(folder, `${card.id}.json`), fallback, target, retry)),
            };
          }),
        ),
      })),
    );

    return {
      workspace: workspace.title ?? workspace.name,
      branch,
      online: Boolean(active),
      lanes,
      tasks: list.tasks.map(({ id, title, status }) => ({ id, title, status })),
    };
  });
}
