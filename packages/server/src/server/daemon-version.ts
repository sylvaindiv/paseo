import { readFileSync } from "node:fs";
import { PackageVersionResolutionError, resolvePackageVersion } from "./package-version.js";

const SERVER_PACKAGE_NAME = "@getpaseo/server";

export class DaemonVersionResolutionError extends PackageVersionResolutionError {}

export function resolveDaemonVersion(moduleUrl: string = import.meta.url): string {
  try {
    return resolvePackageVersion({
      moduleUrl,
      packageName: SERVER_PACKAGE_NAME,
    });
  } catch (error) {
    if (error instanceof PackageVersionResolutionError) {
      throw new DaemonVersionResolutionError({
        moduleUrl,
        packageName: SERVER_PACKAGE_NAME,
      });
    }
    throw error;
  }
}

export function readDaemonBuildCommit(): string | undefined {
  try {
    const { commit } = JSON.parse(
      readFileSync(new URL("./local-release.json", import.meta.url), "utf8"),
    );
    return typeof commit === "string" && /^[a-f0-9]{40}$/.test(commit) ? commit : undefined;
  } catch {
    return undefined;
  }
}
