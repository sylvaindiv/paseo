import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export const managedCommands = [
  "paseo-heavy",
  "xcodebuild",
  "xcrun",
  "swift",
  "swiftc",
  "vitest",
  "playwright",
  "jest",
  "pytest",
  "next",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "bunx",
];

export const heavyWorkInstructions =
  "Paseo queues recognized long-running builds and test suites across projects. Prefer a specific test file or filter. " +
  "For a long command launched through an absolute path, a custom script, or a programmatic browser test, use paseo-heavy -- followed by the command. " +
  "Group iOS checks in one run. For a temporary simulator, use paseo-heavy simulator <source-device-UDID> -- <command>; use PASEO_SIMULATOR_UDID for the destination and an isolated test directory. " +
  "Use one test server and browser per test batch and reuse existing fixtures when available.";

interface Work {
  heavy: boolean;
  tune?: "xcode" | "vitest";
}

const light: Work = { heavy: false };
const heavy: Work = { heavy: true };
const packageManagers = new Set(["npm", "npx", "pnpm", "yarn", "bun", "bunx"]);
const execFlags = new Set(["-y", "--yes", "--no", "--quiet", "-q", "--"]);
const filters = new Set([
  "-t",
  "--testNamePattern",
  "--test-name-pattern",
  "-k",
  "-m",
  "--related",
  "related",
  "--grep",
  "-g",
  "--grep-invert",
  "--listTests",
  "--list",
  "--collect-only",
  "--findRelatedTests",
  "--changed",
]);
const optionValues = new Set([
  "--config",
  "-c",
  "--root",
  "--dir",
  "--project",
  "--pool",
  "--maxWorkers",
  "--max-workers",
  "--minWorkers",
  "--min-workers",
  "--workers",
  "--browser",
  "--reporter",
  "--output",
  "--timeout",
  "--retries",
  "--mode",
  "--coverage.provider",
]);
const testActions = new Set(["run", "watch", "test", "vitest", "pytest"]);
const testRoots = new Set([".", "./", "src", "./src", "test", "./test", "tests", "./tests"]);
const vitestWorkerFlags = new Set(["--maxWorkers", "--max-workers"]);

function hasOption(args: string[], names: Set<string>) {
  return args.some((arg) => names.has(arg.split("=")[0]!));
}

function hasTestFilter(args: string[]) {
  if (hasOption(args, filters)) return true;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg.startsWith("-")) {
      if (optionValues.has(arg)) index++;
    } else if (!testActions.has(arg) && !testRoots.has(arg.replace(/\/$/, ""))) {
      return true;
    }
  }
  return false;
}

function readPackageScript(cwd: string, name: string): string | undefined {
  for (let directory = cwd; ; directory = dirname(directory)) {
    try {
      const pkg = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
      return typeof pkg?.scripts?.[name] === "string" ? pkg.scripts[name] : undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
    }
    if (directory === dirname(directory)) return;
  }
}

const directoryFlags = new Set(["--prefix", "--dir", "-C", "--cwd"]);
const packageExecutors = new Set(["npx", "bunx"]);
const scriptActions = new Set(["run", "run-script"]);
const directPackageCommands = new Set(["pnpm", "yarn", "bun"]);
const packageExecActions = new Set(["exec", "dlx"]);

function inspectPackageCommand(
  command: string,
  args: string[],
  cwd: string,
  scripts: Set<string>,
): Work {
  let index = 0;
  while (directoryFlags.has(args[index] ?? "")) {
    const directory = args[index + 1];
    if (!directory) return light;
    cwd = resolve(cwd, directory);
    index += 2;
  }
  const action = args[index++];
  if (!action) return light;
  const directExec = packageExecutors.has(command);
  if (directExec || packageExecActions.has(action)) {
    if (directExec) index--;
    while (execFlags.has(args[index] ?? "")) index++;
    const executable = args[index];
    return executable
      ? inspectWork(executable.replace(/@[^/]+$/, ""), args.slice(index + 1), cwd, scripts)
      : light;
  }
  const name = scriptActions.has(action) ? args[index++] : action;
  if (!name || scripts.size >= 8 || scripts.has(cwd + ":" + name)) return light;
  const script = readPackageScript(cwd, name);
  if (script) {
    return inspectScript(script, args.slice(index), cwd, new Set([...scripts, cwd + ":" + name]));
  }
  return directPackageCommands.has(command)
    ? inspectWork(name, args.slice(index), cwd, scripts)
    : light;
}

function inspectScript(script: string, args: string[], cwd: string, scripts: Set<string>): Work {
  // Inspect recognizable shell segments without evaluating project code.
  const segments = script.split(/\s*(?:&&|\|\||;)\s*/);
  let result = light;
  for (const [index, segment] of segments.entries()) {
    const tokens =
      segment
        .match(/"[^"]*"|'[^']*'|[^\s]+/g)
        ?.map((word) => word.replace(/^(['"])(.*)\1$/, "$2")) ?? [];
    while (tokens[0] && /^(?:env$|cross-env$|\w+=)/.test(tokens[0])) tokens.shift();
    const [executable, ...scriptArgs] = tokens;
    if (!executable) continue;
    const passThrough = index === segments.length - 1 ? args.filter((arg) => arg !== "--") : [];
    const work = inspectWork(executable, [...scriptArgs, ...passThrough], cwd, scripts);
    if (work.heavy) result = work;
  }
  return result;
}

const xcodeInfoFlags = new Set([
  "-list",
  "-showBuildSettings",
  "-showBuildSettingsForIndex",
  "-showdestinations",
  "-showsdks",
  "-showTestPlans",
  "-license",
  "-checkFirstLaunchStatus",
  "-runFirstLaunch",
]);
const classifyXcode = (args: string[]): Work =>
  hasOption(args, xcodeInfoFlags) ? light : { heavy: true, tune: "xcode" };

function classifyXcrun(args: string[]): Work {
  let index = 0;
  while (["--sdk", "-sdk", "--toolchain", "-toolchain"].includes(args[index] ?? "")) index += 2;
  const tool = args[index];
  if (tool === "xcodebuild") return classifyXcode(args.slice(index + 1));
  return tool === "simctl" &&
    ["boot", "bootstatus", "clone", "create", "erase"].includes(args[index + 1] ?? "")
    ? heavy
    : light;
}

function classifyVitest(args: string[]): Work {
  if (
    args.includes("--watch") ||
    args.includes("--ui") ||
    args[0] === "watch" ||
    args[0] === "list"
  )
    return light;
  if (hasTestFilter(args)) return light;
  return hasOption(args, vitestWorkerFlags) ? heavy : { heavy: true, tune: "vitest" };
}

const classifyTest = (args: string[]) =>
  !hasTestFilter(args) && !args.includes("--watch") && !args.includes("--watchAll") ? heavy : light;
const classifyBuild = (args: string[]) => (args[0] === "build" ? heavy : light);
const rules = new Map<string, (args: string[]) => Work>([
  ["xcodebuild", classifyXcode],
  ["xcrun", classifyXcrun],
  ["swift", (args) => (["build", "test", "run"].includes(args[0] ?? "") ? heavy : light)],
  ["swiftc", (args) => (args.some((arg) => arg.endsWith(".swift")) ? heavy : light)],
  ["next", classifyBuild],
  ["vite", classifyBuild],
  ["nuxt", classifyBuild],
  ["tsc", (args) => (args.includes("-b") || args.includes("--build") ? heavy : light)],
  ["vitest", classifyVitest],
  [
    "playwright",
    (args) =>
      args[0] === "test" && !args.some((arg) => ["--ui", "--debug", "--list"].includes(arg))
        ? heavy
        : light,
  ],
  ["jest", classifyTest],
  ["pytest", classifyTest],
]);

export function inspectWork(
  command: string,
  args: string[],
  cwd: string,
  scripts = new Set<string>(),
): Work {
  const name = basename(command);
  if (args.some((arg) => ["--help", "-h", "--version", "-version"].includes(arg))) return light;
  if (packageManagers.has(name)) return inspectPackageCommand(name, args, cwd, scripts);
  return rules.get(name)?.(args) ?? light;
}

export function tuneWork(command: string, args: string[], work: Work, env: NodeJS.ProcessEnv) {
  const name = basename(command);
  if (
    work.tune === "xcode" &&
    (name === "xcodebuild" || name === "xcrun") &&
    !args.some((arg) => /^-jobs(?:=|$)/.test(arg))
  ) {
    return { args: [...args, "-jobs", "4"], env };
  }
  if (work.tune === "vitest" && !env.VITEST_MAX_WORKERS) {
    if (name === "vitest" && !hasOption(args, vitestWorkerFlags)) {
      return { args: [...args, "--maxWorkers=2"], env };
    }
    // Package managers prepend node_modules/.bin and can bypass the direct shim.
    if (packageManagers.has(name) && !hasOption(args, vitestWorkerFlags)) {
      return { args, env: { ...env, VITEST_MAX_WORKERS: "2" } };
    }
  }
  return { args, env };
}
