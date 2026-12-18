import { describe, expect, it } from "vitest";

import { resolveAssistantImageSource } from "./assistant-image-source";

describe("resolveAssistantImageSource", () => {
  it("passes through direct image URIs", () => {
    expect(resolveAssistantImageSource({ source: "https://example.com/image.png" })).toEqual({
      kind: "direct",
      uri: "https://example.com/image.png",
    });
    expect(resolveAssistantImageSource({ source: "data:image/png;base64,abc" })).toEqual({
      kind: "direct",
      uri: "data:image/png;base64,abc",
    });
  });

  it("uses the workspace root for relative paths", () => {
    expect(
      resolveAssistantImageSource({
        source: "screenshots/output.png",
        workspaceRoot: "/Users/test/project",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "/Users/test/project",
      path: "screenshots/output.png",
    });
  });

  it("uses the workspace root for absolute paths inside the workspace", () => {
    expect(
      resolveAssistantImageSource({
        source: "/Users/test/project/screenshots/output.png",
        workspaceRoot: "/Users/test/project",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "/Users/test/project",
      path: "/Users/test/project/screenshots/output.png",
    });
  });

  it.each([
    {
      source: "/Users/test/Studio%20Baguette/planches/fil.png",
      workspaceRoot: "/Users/test/Studio Baguette",
      exactCwd: "/",
      decoded: {
        cwd: "/Users/test/Studio Baguette",
        path: "/Users/test/Studio Baguette/planches/fil.png",
      },
    },
    {
      source: "captures/%C3%A9tat%20final.png",
      workspaceRoot: "/Users/test/project",
      exactCwd: "/Users/test/project",
      decoded: { cwd: "/Users/test/project", path: "captures/état final.png" },
    },
    {
      source: "/Users/test/Other%20Project/image.png",
      workspaceRoot: "/Users/test/project",
      exactCwd: "/",
      decoded: { cwd: "/", path: "/Users/test/Other Project/image.png" },
    },
  ])("offers the decoded path after the literal path for $source", (input) => {
    expect(resolveAssistantImageSource(input)).toEqual({
      kind: "file_rpc",
      cwd: input.exactCwd,
      path: input.source,
      decodedTarget: input.decoded,
    });
  });

  it.each(["file:///tmp/image%2520.png", "/tmp/image%ZZ.png"])(
    "keeps a single read target for %s",
    (source) => {
      expect(resolveAssistantImageSource({ source })).toEqual({
        kind: "file_rpc",
        cwd: "/",
        path: source.startsWith("file:") ? "/tmp/image%20.png" : source,
      });
    },
  );

  it("falls back to filesystem root for absolute paths outside the workspace", () => {
    expect(
      resolveAssistantImageSource({
        source: "/tmp/paseo-codex-screenshot.png",
        workspaceRoot: "/Users/test/project",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "/",
      path: "/tmp/paseo-codex-screenshot.png",
    });
  });

  it("uses the same home-root target as file previews for tilde paths", () => {
    expect(
      resolveAssistantImageSource({
        source: "~/.paseo/screenshots/output.png",
        workspaceRoot: "/Users/test/project",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "~",
      path: "~/.paseo/screenshots/output.png",
    });
  });

  it("normalizes file URIs into file RPC requests", () => {
    expect(
      resolveAssistantImageSource({
        source: "file:///tmp/paseo-codex-screenshot.png",
        workspaceRoot: "/Users/test/project",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "/",
      path: "/tmp/paseo-codex-screenshot.png",
    });
  });

  it("normalizes markdown-encoded Windows paths into file RPC requests", () => {
    expect(
      resolveAssistantImageSource({
        source: "C:%5CUsers%5Chanse%5CAppData%5CLocal%5CTemp%5Cpaseo-attachments%5Cimage.png",
        workspaceRoot: "C:/Users/hanse/eatingkat",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "C:/",
      path: "C:/Users/hanse/AppData/Local/Temp/paseo-attachments/image.png",
    });
  });

  it("falls back to the drive root for Windows absolute paths", () => {
    expect(
      resolveAssistantImageSource({
        source: "C:/Users/test/Desktop/screenshot.png",
        workspaceRoot: "D:/repo",
      }),
    ).toEqual({
      kind: "file_rpc",
      cwd: "C:/",
      path: "C:/Users/test/Desktop/screenshot.png",
    });
  });
});
