import { matchLocalShortcut, type LocalShortcutState } from "@/keyboard/local-shortcut";
import { queryClient } from "@/data/query-client";
import { useRef } from "react";
import type { PluginKeyboardShortcut } from "@getpaseo/plugin/client";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import { type KeyboardShortcutInput, type ShortcutOverrides } from "@/keyboard/keyboard-shortcuts";
import { getShortcutOs } from "@/utils/shortcut-platform";

export function pluginKeyboardShortcutId(pluginId: string, localId: string): string {
  return `plugin:${pluginId}:${localId}`;
}

export function effectivePluginCombo(
  overrides: ShortcutOverrides,
  pluginId: string,
  shortcut: PluginKeyboardShortcut,
): string | null {
  const id = pluginKeyboardShortcutId(pluginId, shortcut.id);
  return Object.hasOwn(overrides, id) ? (overrides[id] ?? null) : shortcut.combo;
}

export function usePluginKeyboardShortcutMatcher(
  pluginId: string,
  shortcuts: readonly PluginKeyboardShortcut[],
) {
  const { overrides } = useKeyboardShortcutOverrides(queryClient);
  const states = useRef<LocalShortcutState>(new Map());
  const isMac = getShortcutOs() === "mac";
  return (id: string, event: KeyboardShortcutInput): boolean => {
    const shortcut = shortcuts.find((item) => item.id === id);
    if (!shortcut || event.repeat) return false;
    const combo = effectivePluginCombo(overrides, pluginId, shortcut);
    if (!combo) return false;
    const match = matchLocalShortcut(states.current, id, combo, event, isMac);
    if (match === "matched") return true;
    if (
      match === "prefix" &&
      "preventDefault" in event &&
      typeof event.preventDefault === "function"
    ) {
      event.preventDefault();
    }
    return false;
  };
}
