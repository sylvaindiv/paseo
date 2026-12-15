import { Platform } from "react-native";

type LauncherShortcut = (
  action: "mount" | "set" | "unmount",
  token: string,
  combo?: string | null,
) => Promise<string | null>;

declare const window: { paseoDesktop?: { agentLauncherShortcut?: LauncherShortcut } } | undefined;

export function getLauncherShortcut(): LauncherShortcut | undefined {
  return Platform.OS === "web" && typeof window !== "undefined"
    ? window.paseoDesktop?.agentLauncherShortcut
    : undefined;
}
