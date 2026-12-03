import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { z } from "zod";

const frame = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive().max(10000),
  height: z.number().positive().max(10000),
});
const inbound = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("placement"),
    covered: z.array(z.string()),
    projectId: z.string().nullable(),
    frame: frame.nullable(),
  }),
  z.object({ type: z.literal("open"), agentId: z.string().min(1) }),
]);
export type BubblePlacement = Omit<Extract<z.infer<typeof inbound>, { type: "placement" }>, "type">;
export interface BubbleRequest {
  key: string;
  projectId: string;
  agentId: string;
}

export function connectProjectBubbles(
  serverId: string,
  callbacks: {
    ready(): void;
    placement(value: BubblePlacement | null): void;
    open(agentId: string): void;
  },
) {
  let socket: Socket | undefined;
  let sent = "";
  let stopped = false;
  function connect() {
    if (stopped || socket || process.platform !== "darwin") return;
    const directory = `/tmp/paseo-bubbles-${process.getuid?.()}`;
    const hash = createHash("sha256").update(serverId).digest("hex").slice(0, 32);
    const endpoint = `${directory}/${hash}.sock`;
    try {
      const stat = lstatSync(directory, { throwIfNoEntry: false });
      if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077) return;
      if (!lstatSync(endpoint, { throwIfNoEntry: false })?.isSocket()) return;
    } catch {
      return;
    }
    const connection = createConnection(endpoint);
    socket = connection;
    connection.once("connect", callbacks.ready);
    connection.on("error", () => {});
    connection.once("close", () => {
      socket = undefined;
      sent = "";
      if (!stopped) callbacks.placement(null);
    });
    const reader = createInterface({ input: connection });
    // Readline re-emits socket errors. The socket's close handler resets the placement.
    reader.on("error", () => {});
    reader.on("line", (line) => {
      try {
        const result = inbound.safeParse(JSON.parse(line));
        if (!result.success) return;
        if (result.data.type === "open") callbacks.open(result.data.agentId);
        else callbacks.placement(result.data);
      } catch {
        // Ignore an invalid helper message.
      }
    });
  }
  connect();
  const retry = setInterval(connect, 1000);
  return {
    send(requests: BubbleRequest[]) {
      const value = JSON.stringify({ requests }) + "\n";
      if (socket?.readyState !== "open" || sent === value) return;
      sent = value;
      socket.write(value);
    },
    collapse() {
      if (socket?.readyState === "open") socket.write('{"collapse":true}\n');
    },
    close() {
      stopped = true;
      clearInterval(retry);
      socket?.destroy();
    },
  };
}
