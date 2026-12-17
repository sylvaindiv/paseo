import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { digest, outputDigest, timed } from "./local-build-cache.mjs";

const root = resolve(import.meta.dirname, "..");
const app = join(root, "packages/app");
const cache = join(root, ".dev/local-build");
mkdirSync(cache, { recursive: true });
const commit = process.env.PASEO_LOCAL_RELEASE_COMMIT;
if (!/^[a-f0-9]{40}$/.test(commit ?? "")) throw new Error("Missing renderer release identity");

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const installMarker = join(root, "node_modules/.paseo-local-install");
const rendererEnvironment = Object.entries(process.env)
  .filter(([name]) => name.startsWith("EXPO_PUBLIC_"))
  .sort();
const toolchain = [
  process.version,
  process.arch,
  process.platform,
  existsSync(installMarker) ? readFileSync(installMarker, "utf8") : null,
  process.platform === "darwin"
    ? execFileSync("xcodebuild", ["-version"], { encoding: "utf8" })
    : "",
  git(
    "ls-tree",
    "HEAD",
    "package.json",
    "package-lock.json",
    "tsconfig.base.json",
    "scripts/build-local-bundle.mjs",
    "scripts/local-build-cache.mjs",
  ),
];
const rendererManifest = "renderer-release.json";
const force = process.env.PASEO_LOCAL_FORCE_REBUILD === "1";
const env = { ...process.env, CI: "1" };

async function run(args, cwd = root, childEnv = env) {
  const child = spawn("npm", args, { cwd, env: childEnv, stdio: "inherit" });
  const [code, signal] = await once(child, "exit");
  if (code !== 0) throw new Error(`npm ${args.join(" ")}: ${signal ?? code}`);
}

const keys = new Map();
async function workspace(
  name,
  { deps = [], inputs = [], output = "dist", args, exclude = [], build, environment = [] } = {},
) {
  const directory = `packages/${name}`;
  const target = join(root, directory, output);
  const marker = join(cache, `${name}.json`);
  const key = digest(
    JSON.stringify([
      toolchain,
      environment,
      git("ls-tree", "HEAD", directory, ...inputs),
      deps.map((dep) => keys.get(dep)),
    ]),
  );
  keys.set(name, key);
  if (!force) {
    try {
      const previous = JSON.parse(readFileSync(marker, "utf8"));
      if (previous.key === key && previous.output === outputDigest(target, exclude)) {
        console.log(`[local build] ${name}: cached`);
        return;
      }
    } catch {
      // A missing or unreadable output is regenerated below.
    }
  }
  rmSync(marker, { force: true });
  rmSync(target, { force: true, recursive: true });
  await timed(name, build ?? (() => run(args ?? ["run", "build", `--workspace=${directory}`])));
  const temporary = `${marker}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ key, output: outputDigest(target, exclude) }));
  renameSync(temporary, marker);
}

// Wait for both branches even after error so a retry never overlaps an old compiler.
async function together(...steps) {
  const results = await Promise.allSettled(steps);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

await together(
  workspace("protocol"),
  workspace("relay"),
  workspace("highlight"),
  workspace("expo-two-way-audio", { output: "build" }),
);
await workspace("client", {
  deps: ["protocol", "relay"],
  args: ["exec", "--", "tsc", "-p", "packages/client/tsconfig.json", "--incremental", "false"],
});
await workspace("plugin", { deps: ["client", "highlight"] });

async function exportRenderer() {
  const exportEnv = {
    ...env,
    PASEO_WEB_PLATFORM: "electron",
    EXPO_NO_DOTENV: "1",
    APP_VARIANT: "production",
  };
  const args = ["exec", "--", "expo", "export", "--platform", "web"];
  await workspace("app", {
    deps: ["client", "highlight", "plugin", "expo-two-way-audio"],
    exclude: [rendererManifest],
    environment: rendererEnvironment,
    build: async () => {
      try {
        await run(force ? [...args, "--clear"] : args, app, exportEnv);
      } catch (error) {
        if (force) throw error;
        console.log("[local build] Retrying Metro with a clean cache");
        await run([...args, "--clear"], app, exportEnv);
      }
    },
  });
  const dist = join(app, "dist");
  writeFileSync(
    join(dist, rendererManifest),
    JSON.stringify({
      commit,
      digest: outputDigest(dist, [rendererManifest]),
    }),
  );
}

async function compileDesktop() {
  await workspace("server", {
    deps: ["client", "highlight", "plugin", "protocol", "relay"],
    inputs: ["skills", "plugins"],
    exclude: ["server/server/local-release.json"],
  });
  await workspace("cli", { deps: ["server"] });
  await workspace("desktop", {
    deps: ["cli"],
    args: ["run", "build:main", "--workspace=packages/desktop"],
    exclude: ["local-build.json"],
  });
}
await together(exportRenderer(), compileDesktop());
await timed("Mac package", () =>
  run(["run", "package:local", "--workspace=packages/desktop"], root, {
    ...env,
    PASEO_LOCAL_PREBUILT_NATIVE: "1",
  }),
);
