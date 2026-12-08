import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { WebSocket, type RawData } from "ws";
import {
  decodeFileTransferFrame,
  FileTransferOpcode,
} from "@getpaseo/protocol/binary-frames/index";
import { createTestPaseoDaemon, type TestPaseoDaemon } from "./test-utils/index.js";
import {
  WSOutboundMessageSchema,
  type WSHelloMessage,
  type WSOutboundMessage,
} from "./messages.js";
import { readLocalCredential } from "./local-credential.js";

const TEST_TIMEOUT_MS = 30_000;
const FILE_SIZE = 8 * 1024 * 1024 + 123;

let daemon: TestPaseoDaemon | undefined;
const temporaryDirectories: string[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await daemon?.close();
  daemon = undefined;
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

test(
  "a large file stays ordered, source-scoped, and does not block another socket",
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), "paseo-large-file-transfer-"));
    temporaryDirectories.push(cwd);
    const expected = Buffer.alloc(FILE_SIZE);
    for (let index = 0; index < expected.length; index += 1) expected[index] = index % 251;
    writeFileSync(join(cwd, "large.bin"), expected);

    daemon = await createTestPaseoDaemon();
    const source = await connectSocket(daemon.port, "shared-file-client");
    const unrelated = await connectSocket(daemon.port, "shared-file-client");
    sockets.push(source, unrelated);

    let unrelatedBinaryFrames = 0;
    unrelated.on("message", (_data, isBinary) => {
      if (isBinary) unrelatedBinaryFrames += 1;
    });

    const transfer = receiveFileTransfer(source, "req-large-file");
    source.send(
      JSON.stringify({
        type: "session",
        message: {
          type: "file_explorer_request",
          cwd,
          path: "large.bin",
          mode: "file",
          acceptBinary: true,
          requestId: "req-large-file",
        },
      }),
    );

    await sendAndWait(
      unrelated,
      {
        type: "session",
        message: { type: "ping", requestId: "req-unrelated", clientSentAt: 1 },
      },
      (message) =>
        message.type === "session" &&
        message.message.type === "pong" &&
        message.message.payload.requestId === "req-unrelated",
    );

    const frames = await transfer;
    const chunks = frames.flatMap((frame) =>
      frame.opcode === FileTransferOpcode.FileChunk ? [frame.payload] : [],
    );
    expect(frames[0]?.opcode).toBe(FileTransferOpcode.FileBegin);
    expect(frames.at(-1)?.opcode).toBe(FileTransferOpcode.FileEnd);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.byteLength <= 256 * 1024)).toBe(true);
    expect(Buffer.compare(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))), expected)).toBe(
      0,
    );
    expect(source.readyState).toBe(WebSocket.OPEN);
    expect(unrelated.readyState).toBe(WebSocket.OPEN);
    expect(unrelatedBinaryFrames).toBe(0);
  },
  TEST_TIMEOUT_MS,
);

test.skipIf(process.platform === "win32")(
  "external files and their download tokens belong to the authenticated desktop socket",
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), "paseo-local-workspace-"));
    const outside = mkdtempSync(join(tmpdir(), "paseo-external-files-"));
    temporaryDirectories.push(cwd, outside);
    writeFileSync(join(outside, "audit.md"), "# Audit\n");
    symlinkSync(outside, join(cwd, "client"));
    daemon = await createTestPaseoDaemon({ desktopManaged: true, allowExternalFileReads: true });
    const token = readLocalCredential(daemon.paseoHome);
    if (!token) throw new Error("Missing local desktop credential");
    const local = await connectSocket(daemon.port, "same-client", {
      kind: "localCredential",
      token,
    });
    const other = await connectSocket(daemon.port, "same-client");
    sockets.push(local, other);

    const file = {
      type: "file_explorer_request",
      mode: "file",
      cwd,
      path: "client/audit.md",
      requestId: "read-external",
    };
    const matchesFile = (message: WSOutboundMessage) =>
      message.type === "session" && message.message.type === "file_explorer_response";
    expect(await sendAndWait(other, { type: "session", message: file }, matchesFile)).toMatchObject(
      {
        message: { payload: { error: "Access outside of workspace is not allowed" } },
      },
    );
    expect(await sendAndWait(local, { type: "session", message: file }, matchesFile)).toMatchObject(
      {
        message: { payload: { file: { content: "# Audit\n", readOnly: true }, error: null } },
      },
    );

    const subscription = {
      type: "fs.file.subscribe.request",
      cwd,
      path: file.path,
      requestId: "observe-external",
      subscriptionId: "external-file",
    };
    const matchesSubscription = (message: WSOutboundMessage) =>
      message.type === "session" && message.message.type === "fs.file.subscribe.response";
    expect(
      await sendAndWait(other, { type: "session", message: subscription }, matchesSubscription),
    ).toMatchObject({
      message: { payload: { initial: { status: "error" } } },
    });
    expect(
      await sendAndWait(local, { type: "session", message: subscription }, matchesSubscription),
    ).toMatchObject({
      message: { payload: { initial: { status: "ready" } } },
    });

    const download = {
      type: "file_download_token_request",
      cwd,
      path: join(outside, "audit.md"),
      requestId: "download-external",
    };
    const matchesDownload = (message: WSOutboundMessage) =>
      message.type === "session" && message.message.type === "file_download_token_response";
    expect(
      await sendAndWait(other, { type: "session", message: download }, matchesDownload),
    ).toMatchObject({
      message: { payload: { token: null, error: "Access outside of workspace is not allowed" } },
    });
    const otherReplies: WSOutboundMessage[] = [];
    other.on("message", (data, binary) => {
      if (binary) return;
      const reply = WSOutboundMessageSchema.safeParse(JSON.parse(data.toString()));
      if (reply.success && matchesDownload(reply.data)) otherReplies.push(reply.data);
    });
    const result = await sendAndWait(
      local,
      { type: "session", message: download },
      matchesDownload,
    );
    if (result.type !== "session" || result.message.type !== "file_download_token_response") {
      throw new Error("Expected download token");
    }
    const downloadToken = result.message.payload.token;
    expect(downloadToken).toBeTruthy();
    const response = await fetch(
      `http://127.0.0.1:${daemon.port}/api/files/download?token=${downloadToken}`,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("# Audit\n");
    expect(otherReplies).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

async function connectSocket(
  port: number,
  clientId: string,
  auth?: WSHelloMessage["auth"],
): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  await sendAndWait(
    socket,
    { type: "hello", clientId, clientType: "browser", protocolVersion: 1, auth },
    (message) =>
      message.type === "session" &&
      message.message.type === "status" &&
      message.message.payload.status === "server_info",
  );
  return socket;
}

function receiveFileTransfer(source: WebSocket, requestId: string) {
  return new Promise<NonNullable<ReturnType<typeof decodeFileTransferFrame>>[]>(
    (resolve, reject) => {
      const frames: NonNullable<ReturnType<typeof decodeFileTransferFrame>>[] = [];
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for file transfer"));
      }, TEST_TIMEOUT_MS);
      const onMessage = (data: RawData, isBinary: boolean) => {
        if (!isBinary) return;
        const frame = decodeFileTransferFrame(new Uint8Array(data as Buffer));
        if (!frame || frame.requestId !== requestId) return;
        frames.push(frame);
        if (frame.opcode === FileTransferOpcode.FileEnd) {
          cleanup();
          resolve(frames);
        }
      };
      const onClose = () => {
        cleanup();
        reject(new Error("Socket closed during file transfer"));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        source.off("message", onMessage);
        source.off("close", onClose);
      };
      source.on("message", onMessage);
      source.on("close", onClose);
    },
  );
}

function sendAndWait(
  socket: WebSocket,
  message: unknown,
  matches: (message: WSOutboundMessage) => boolean,
): Promise<WSOutboundMessage> {
  const response = new Promise<WSOutboundMessage>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for WebSocket message"));
    }, TEST_TIMEOUT_MS);
    const onMessage = (data: RawData, isBinary: boolean) => {
      if (isBinary) return;
      const parsed = WSOutboundMessageSchema.safeParse(JSON.parse(data.toString()));
      if (!parsed.success || !matches(parsed.data)) return;
      cleanup();
      resolve(parsed.data);
    };
    const cleanup = () => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
    };
    socket.on("message", onMessage);
  });
  socket.send(JSON.stringify(message));
  return response;
}
