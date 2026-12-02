import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { z } from "zod";

const input = z.object({
  requests: z
    .array(z.object({ key: z.string(), projectId: z.string(), agentId: z.string() }))
    .optional(),
  collapse: z.boolean().optional(),
});
export type PlacementInput = z.infer<typeof input>;

export function servePlacement(serverId: string, receive: (value: PlacementInput) => void) {
  // Keep the address short enough for macOS Unix sockets, in a directory private to this user.
  const hash = createHash("sha256").update(serverId).digest("hex").slice(0, 32);
  const directory = `/tmp/paseo-bubbles-${process.getuid?.()}`;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw new Error("Private bubble socket directory unavailable");
  const path = `${directory}/${hash}.sock`;
  rmSync(path, { force: true });
  let desktop: Socket | null = null;
  let latestPlacement = "";
  const listener = createServer((socket) => {
    desktop?.destroy();
    desktop = socket;
    latestPlacement = "";
    socket.on("error", () => {});
    createInterface({ input: socket }).on("line", (line) => {
      if (desktop !== socket) return;
      try {
        const result = input.safeParse(JSON.parse(line));
        if (result.success) receive(result.data);
      } catch {
        // Ignore an invalid desktop message.
      }
    });
    socket.once("close", () => {
      if (desktop !== socket) return;
      desktop = null;
      receive({ requests: [] });
    });
  });
  listener.on("error", (error) => console.error("Placement des bulles", error.message));
  listener.listen(path);
  return {
    publish(line: string) {
      if (desktop && line !== latestPlacement) {
        latestPlacement = line;
        desktop.write(line + "\n");
      }
    },
    open(agentId: string) {
      if (!desktop) return false;
      desktop.write(JSON.stringify({ type: "open", agentId }) + "\n");
      return true;
    },
    close() {
      const socket = desktop;
      desktop = null;
      socket?.destroy();
      listener.close();
    },
  };
}
