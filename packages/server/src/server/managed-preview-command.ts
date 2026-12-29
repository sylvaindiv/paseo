import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export interface ManagedPreviewCommand {
  framework: "vite" | "next";
  executable: string;
  fixedPort?: number;
  args: string[];
}

function readPackage(file: string): {
  scripts?: Record<string, string>;
  bin?: string | Record<string, string>;
} {
  return JSON.parse(readFileSync(file, "utf8"));
}

// A shell pipeline or npm lifecycle hook may own other processes. Only move commands
// whose complete invocation we understand, so the public port stays with the proxy.
export function resolveManagedPreviewCommand(
  cwd: string,
  command: string,
  configuredPort?: number,
): ManagedPreviewCommand | null {
  try {
    const packageFile = path.join(cwd, "package.json");
    const npm = /^npm run ([\w:-]+)$/.exec(command.trim());
    if (npm?.[1]) {
      const scripts = readPackage(packageFile).scripts;
      const name = npm[1];
      if (!scripts?.[name] || scripts[`pre${name}`] || scripts[`post${name}`]) return null;
      command = scripts[name];
    }
    const preview = parsePreviewCommand(command);
    if (!preview) return null;
    const { framework, args } = preview;
    let fixedPort = configuredPort ?? preview.fixedPort;
    if (fixedPort === undefined && framework === "vite") {
      // Vite ignores PORT. Keep the default URL when the project has no config
      // that could select another port, and require a known port otherwise.
      const hasViteConfig = ["js", "ts", "mjs", "mts", "cjs", "cts"].some((extension) =>
        existsSync(path.join(cwd, `vite.config.${extension}`)),
      );
      if (hasViteConfig) return null;
      fixedPort = 5173;
    }
    const require = createRequire(packageFile);
    const dependencyFile = require.resolve(`${framework}/package.json`);
    const { bin } = readPackage(dependencyFile);
    const executable = typeof bin === "string" ? bin : bin?.[framework];
    if (!executable) return null;
    return {
      framework,
      executable: "node",
      fixedPort,
      args: [path.resolve(path.dirname(dependencyFile), executable), ...args],
    };
  } catch {
    return null;
  }
}

function parsePreviewCommand(command: string) {
  const tokens = command.trim().split(/ +/);
  const [binary, subcommand] = tokens;
  if (binary !== "vite" && binary !== "next") return null;
  if (binary === "next" && subcommand !== "dev") return null;
  const framework = binary;
  const optionTokens = tokens.slice(subcommand === "dev" ? 2 : 1);
  const args = framework === "next" ? ["dev"] : [];
  let fixedPort: number | undefined;
  while (optionTokens.length > 0) {
    const option = optionTokens.shift() ?? "";
    if (/^(?:--port|-p)$/.test(option)) {
      fixedPort = parseFixedPort(optionTokens.shift());
      if (fixedPort === undefined) return null;
    } else if (/^(?:--host|--hostname|-H)$/.test(option)) {
      if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(optionTokens[0] ?? ""))
        optionTokens.shift();
    } else if (framework === "next" && /^--(?:turbo|turbopack|webpack)$/.test(option)) {
      args.push(option);
    } else if (framework !== "vite" || option !== "--strictPort") {
      return null;
    }
  }
  return { framework, fixedPort, args } as const;
}

function parseFixedPort(value: string | undefined): number | undefined {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined;
}
