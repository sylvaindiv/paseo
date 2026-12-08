import { execFileSync } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const home = homedir();
const root = join(home, "Applis/Perso/openmotion");
const label = "sh.paseo.openmotion";
const runtime = join(root, ".paseo");
const worker = join(runtime, "supervisor.mjs");
const installFile = join(root, "install.json");
const agents = join(home, "Library/LaunchAgents");
const plist = join(agents, `${label}.plist`);
const domain = `gui/${userInfo().uid}`;
const launchctl = (args, options = {}) =>
  execFileSync("/bin/launchctl", args, { stdio: "pipe", ...options });
const xml = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

// The studio is installed separately using the pinned official installer.
await mkdir(runtime, { recursive: true, mode: 0o700 });
await copyFile(new URL("./openmotion-supervisor.mjs", import.meta.url), worker);
await mkdir(agents, { recursive: true });
const args = [
  process.execPath,
  "--experimental-strip-types",
  worker,
  installFile,
  join(runtime, "control.sock"),
];
await writeFile(
  plist,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join("")}</array>
<key>AbandonProcessGroup</key><true/>
<key>StandardErrorPath</key><string>${xml(join(runtime, "supervisor.log"))}</string>
</dict></plist>
`,
  { mode: 0o600 },
);
execFileSync("/usr/bin/plutil", ["-lint", plist]);
try {
  launchctl(["print", `${domain}/${label}`]);
} catch {
  launchctl(["bootstrap", domain, plist]);
}

const contents = join(home, "Applications/OpenMotion.app/Contents");
await mkdir(join(contents, "MacOS"), { recursive: true });
await writeFile(
  join(contents, "Info.plist"),
  `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>sh.paseo.openmotion-launcher</string>
<key>CFBundleName</key><string>OpenMotion</string>
<key>CFBundleExecutable</key><string>OpenMotion</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
`,
);
await writeFile(
  join(contents, "MacOS/OpenMotion"),
  `#!/bin/sh
exec /usr/bin/open -a "$HOME/Applications/Paseo Local.app" "paseo-local://openmotion"
`,
  { mode: 0o755 },
);
