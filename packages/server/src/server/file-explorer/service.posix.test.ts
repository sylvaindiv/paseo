// POSIX-only: symlink fixtures
/* eslint-disable max-nested-callbacks */
import { chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getDownloadableFileInfo,
  getExplorerFileVersion,
  listDirectoryEntries,
  readExplorerFile,
  streamExplorerFile,
  writeExplorerFile,
} from "./service.js";
import { isPlatform } from "../../test-utils/platform.js";

async function createTempDir(prefix: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

describe.skipIf(isPlatform("win32"))("service POSIX-only", () => {
  it("lists directory entries even when a dangling symlink exists", async () => {
    const root = await createTempDir("paseo-file-explorer-");

    try {
      await mkdir(path.join(root, "packages", "server"), { recursive: true });
      const serverDir = path.join(root, "packages", "server");
      await writeFile(path.join(serverDir, "README.md"), "# server\n", "utf-8");
      await symlink("CLAUDE.md", path.join(serverDir, "AGENTS.md"));

      const result = await listDirectoryEntries({
        root,
        relativePath: "packages/server",
      });

      expect(result.path).toBe("packages/server");
      const names = result.entries.map((entry) => entry.name);
      expect(names).toContain("README.md");
      expect(names).not.toContain("AGENTS.md");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects symlinked files that resolve outside the workspace", async () => {
    const root = await createTempDir("paseo-file-explorer-");
    const outsideRoot = await createTempDir("paseo-file-explorer-outside-");

    try {
      const externalFile = path.join(outsideRoot, "secret.txt");
      await writeFile(externalFile, "top secret\n", "utf-8");
      await symlink(externalFile, path.join(root, "secret-link.txt"));

      await expect(
        readExplorerFile({
          root,
          relativePath: "secret-link.txt",
        }),
      ).rejects.toThrow("Access outside of workspace is not allowed");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it("skips listed symlink entries that resolve outside the workspace", async () => {
    const root = await createTempDir("paseo-file-explorer-");
    const outsideRoot = await createTempDir("paseo-file-explorer-outside-");

    try {
      await writeFile(path.join(root, "visible.txt"), "visible\n", "utf-8");
      const externalFile = path.join(outsideRoot, "secret.txt");
      await writeFile(externalFile, "top secret\n", "utf-8");
      await symlink(externalFile, path.join(root, "secret-link.txt"));

      const result = await listDirectoryEntries({ root });

      const names = result.entries.map((entry) => entry.name);
      expect(names).toContain("visible.txt");
      expect(names).not.toContain("secret-link.txt");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it("can browse, read and download external files without allowing edits", async () => {
    const root = await createTempDir("paseo-file-explorer-");
    const outsideRoot = await createTempDir("paseo-file-explorer-outside-");

    try {
      const file = path.join(outsideRoot, "audit.md");
      const blocked = path.join(outsideRoot, "blocked.md");
      await writeFile(file, "# Audit\n");
      await writeFile(blocked, "blocked");
      await chmod(blocked, 0);
      await symlink(outsideRoot, path.join(root, "client"));
      await symlink("missing.md", path.join(outsideRoot, "broken.md"));
      const relativePath = "client/audit.md";
      const read = { root, relativePath, allowExternalRead: true };

      expect((await listDirectoryEntries({ root, allowExternalRead: true })).entries).toEqual([
        expect.objectContaining({ name: "client", kind: "directory" }),
      ]);
      const directory = await listDirectoryEntries({ ...read, relativePath: "client" });
      expect(directory.entries.map((entry) => entry.name).sort()).toEqual([
        "audit.md",
        "blocked.md",
      ]);
      expect(await readExplorerFile(read)).toMatchObject({ content: "# Audit\n", readOnly: true });
      expect(await readExplorerFile({ ...read, relativePath: file })).toMatchObject({
        content: "# Audit\n",
        readOnly: true,
      });
      await streamExplorerFile(read, async ({ readOnly, chunks }) => {
        expect(readOnly).toBe(true);
        const content = [];
        for await (const chunk of chunks) content.push(chunk);
        expect(Buffer.concat(content).toString()).toBe("# Audit\n");
      });
      await expect(
        readExplorerFile({ ...read, relativePath: "client/broken.md" }),
      ).rejects.toMatchObject({
        code: "ENOENT",
      });
      if (process.getuid?.() !== 0) {
        await expect(readExplorerFile({ ...read, relativePath: blocked })).rejects.toMatchObject({
          code: "EACCES",
        });
      }
      expect((await getDownloadableFileInfo(read)).absolutePath).toBe(await realpath(file));
      const version = await getExplorerFileVersion(read);
      expect(version.status).toBe("ready");
      if (version.status !== "ready") throw new Error("Missing file version");
      const edit = { content: "# Changed\n", expectedModifiedAt: version.modifiedAt };
      expect(await writeExplorerFile({ root, relativePath, ...edit })).toMatchObject({
        status: "error",
        error: "Access outside of workspace is not allowed",
      });
      await writeFile(path.join(root, "local.md"), "# Local\n");
      const local = await getExplorerFileVersion({ root, relativePath: "local.md" });
      if (local.status !== "ready") throw new Error("Missing file version");
      expect(
        await writeExplorerFile({
          root,
          relativePath: "local.md",
          ...edit,
          expectedModifiedAt: local.modifiedAt,
        }),
      ).toMatchObject({ status: "written" });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it("uses canonical paths for downloadable symlink targets inside the workspace", async () => {
    const root = await createTempDir("paseo-file-explorer-");

    try {
      const target = path.join(root, "safe.txt");
      const link = path.join(root, "safe-link.txt");
      await writeFile(target, "safe\n", "utf-8");
      await symlink("safe.txt", link);

      const file = await readExplorerFile({
        root,
        relativePath: "safe-link.txt",
      });
      const info = await getDownloadableFileInfo({
        root,
        relativePath: "safe-link.txt",
      });

      expect(file.path).toBe("safe-link.txt");
      expect(file.content).toBe("safe\n");
      expect(info.path).toBe("safe-link.txt");
      expect(info.fileName).toBe("safe-link.txt");
      expect(info.absolutePath).toBe(await realpath(target));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
