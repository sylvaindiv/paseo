import type { PluginClientContext } from "@getpaseo/plugin/client";
import { getLauncherShortcut } from "./client/shortcut.web.js";

const DEFAULT_COMBO = "Cmd+Alt+Space";
const STORAGE_KEY = "launch-shortcut";

export default function contribute(client: PluginClientContext) {
  const shortcut = getLauncherShortcut();
  if (!shortcut) return () => {};
  const token = Math.random().toString(36).slice(2);
  let stopped = false;
  const mounted = client.localStorage.getItem(STORAGE_KEY).then((saved) => {
    if (stopped) return;
    return shortcut("mount", token, saved === "disabled" ? null : (saved ?? DEFAULT_COMBO));
  });
  void mounted.catch((error) => console.error("Agent launcher shortcut setup failed", error));

  const remove = client.addKeyboardShortcut?.({
    id: "launch",
    label: "Lancer un agent",
    combo: DEFAULT_COMBO,
    context: "agent-launcher",
    global: true,
    async apply(combo) {
      await mounted;
      const error = await shortcut("set", token, combo);
      if (!error) await client.localStorage.setItem(STORAGE_KEY, combo ?? "disabled");
      return error;
    },
  });
  return () => {
    stopped = true;
    remove?.();
    void mounted
      .then(() => shortcut("unmount", token))
      .catch((error) => console.error("Agent launcher shortcut cleanup failed", error));
  };
}
