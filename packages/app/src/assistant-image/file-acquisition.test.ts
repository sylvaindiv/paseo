import { describe, expect, it } from "vitest";
import type { AttachmentMetadata } from "@/attachments/types";
import { resolveAssistantImageSource } from "@/utils/assistant-image-source";
import {
  createAssistantImageFileAcquisition,
  type AssistantImageFileAcquisitionPort,
} from "./file-acquisition";

class MemoryFileAcquisitionPort implements AssistantImageFileAcquisitionPort {
  readonly reads: Array<{ cwd: string; path: string }> = [];
  readonly errors = new Map<string, Error>();

  async readFile(cwd: string, path: string) {
    this.reads.push({ cwd, path });
    const error = this.errors.get(path);
    if (error) {
      throw error;
    }
    return {
      kind: "image" as const,
      path,
      mime: "image/png",
      size: 4,
      modifiedAt: "1",
      bytes: new Uint8Array([1, 2, 3, 4]),
    };
  }

  async persist(input: { id: string; mimeType: string; fileName: string | null }) {
    return {
      id: input.id,
      mimeType: input.mimeType,
      storageType: "web-indexeddb" as const,
      storageKey: input.id,
      fileName: input.fileName,
      byteSize: 4,
      createdAt: 1,
    } satisfies AttachmentMetadata;
  }
}

describe("assistant image file acquisition", () => {
  const literalPath = "/Studio%20Baguette/planches/fil.png";
  const decodedPath = "/Studio Baguette/planches/fil.png";
  const acquisition = (port: MemoryFileAcquisitionPort) =>
    createAssistantImageFileAcquisition({
      port,
      resolution: resolveAssistantImageSource({
        source: literalPath,
        workspaceRoot: "/Studio Baguette",
      }),
      serverId: "server",
      occurrenceKey: "agent:message:image",
      unavailableMessage: "Image unavailable",
    });

  it("uses the decoded target once when the literal file is missing", async () => {
    const port = new MemoryFileAcquisitionPort();
    port.errors.set(literalPath, new Error("ENOENT: no such file or directory"));
    await expect(acquisition(port)?.locate()).resolves.toMatchObject({ fileName: "fil.png" });
    expect(port.reads).toEqual([
      { cwd: "/", path: literalPath },
      { cwd: "/Studio Baguette", path: decodedPath },
    ]);
  });

  it("uses the literal file when its name contains an encoded-looking sequence", async () => {
    const port = new MemoryFileAcquisitionPort();
    await expect(acquisition(port)?.locate()).resolves.toMatchObject({ fileName: "fil.png" });
    expect(port.reads).toEqual([{ cwd: "/", path: literalPath }]);
  });

  it("reports the decoded read error when neither path exists", async () => {
    const port = new MemoryFileAcquisitionPort();
    const decodedError = new Error("ENOENT: decoded file missing");
    port.errors.set(literalPath, new Error("ENOENT: literal file missing"));
    port.errors.set(decodedPath, decodedError);
    await expect(acquisition(port)?.locate()).rejects.toBe(decodedError);
    expect(port.reads).toHaveLength(2);
  });

  it("preserves permission errors without trying the decoded target", async () => {
    const port = new MemoryFileAcquisitionPort();
    const error = new Error("EACCES: permission denied");
    port.errors.set(literalPath, error);
    await expect(acquisition(port)?.locate()).rejects.toBe(error);
    expect(port.reads).toEqual([{ cwd: "/", path: literalPath }]);
  });

  it("recreates the same acquisition with a live port after reconnect", async () => {
    const common = {
      resolution: { kind: "file_rpc" as const, cwd: "/workspace", path: "reconnect.png" },
      serverId: "server",
      occurrenceKey: "agent:message:reconnect-image",
      unavailableMessage: "Image unavailable",
    };
    const disconnected = createAssistantImageFileAcquisition({ ...common, port: null });
    const connectedPort = new MemoryFileAcquisitionPort();
    const connected = createAssistantImageFileAcquisition({ ...common, port: connectedPort });

    expect(disconnected?.key).toBe(connected?.key);
    await expect(disconnected?.locate()).rejects.toThrow("Image unavailable");
    await expect(connected?.locate()).resolves.toMatchObject({ mimeType: "image/png" });
    expect(connectedPort.reads).toEqual([{ cwd: "/workspace", path: "reconnect.png" }]);
  });
});
