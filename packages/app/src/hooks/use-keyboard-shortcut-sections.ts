import { useInstalledPlugins } from "@/plugins/registry";
import { effectivePluginCombo, pluginKeyboardShortcutId } from "@/plugins/keyboard-shortcuts";
import { useFetchQuery } from "@/data/query";
import { getDesktopHost } from "@/desktop/host";
import {
  buildEffectiveBindings,
  buildKeyboardShortcutHelpSections,
  type KeyboardShortcutHelpSection,
  type ShortcutOverrides,
} from "@/keyboard/keyboard-shortcuts";
import { comboStringToShortcutKeys } from "@/keyboard/shortcut-string";

export function useKeyboardShortcutSections(
  platform: { isMac: boolean; isDesktop: boolean },
  overrides: ShortcutOverrides,
) {
  const listShortcuts =
    platform.isMac && platform.isDesktop ? getDesktopHost()?.menu?.listShortcuts : undefined;
  const { data: nativeShortcuts } = useFetchQuery({
    queryKey: ["desktop-shortcut-catalog"],
    queryFn: () => listShortcuts?.() ?? [],
    enabled: Boolean(listShortcuts),
    dataShape: "list",
    immutableWhen: (shortcuts) => shortcuts.length > 0,
  });
  const sections: KeyboardShortcutHelpSection[] = buildKeyboardShortcutHelpSections(
    platform,
    buildEffectiveBindings(overrides),
    true,
  );
  const installations = useInstalledPlugins();
  const pluginShortcuts = Array.from(
    new Map(
      installations.flatMap((plugin) =>
        (plugin.keyboardShortcuts ?? []).map((shortcut) => {
          const id = pluginKeyboardShortcutId(plugin.id, shortcut.id);
          return [
            id,
            {
              ...shortcut,
              id,
              combo: effectivePluginCombo(overrides, plugin.id, shortcut),
              defaultCombo: shortcut.combo,
              pluginId: plugin.id,
            },
          ] as const;
        }),
      ),
    ).values(),
  );
  if (pluginShortcuts.length) {
    sections.push({
      id: "plugins",
      title: "Plugins",
      titleKey: "settings.plugins.title",
      rows: pluginShortcuts.map(({ id, label, combo, global }) => ({
        id,
        bindingId: id,
        label,
        labelKey: label,
        chord: combo ? combo.split(" ").map(comboStringToShortcutKeys) : null,
        ...(global ? { note: "Global", noteKey: "settings.shortcuts.globalNote" } : {}),
      })),
    });
  }
  if (nativeShortcuts?.length) {
    sections.push({
      id: "desktop",
      title: "Window menu",
      titleKey: "settings.shortcuts.windowMenu",
      rows: nativeShortcuts.map(({ id, label, combo, kind }) => {
        const effectiveCombo = Object.hasOwn(overrides, id) ? overrides[id] : combo;
        const noteKey = kind === "hold" ? "settings.shortcuts.globalNote" : undefined;
        return {
          id,
          label,
          bindingId: id,
          labelKey: `settings.shortcuts.native.${id}`,
          chord: effectiveCombo ? [comboStringToShortcutKeys(effectiveCombo)] : null,
          ...(noteKey
            ? { note: noteKey, noteKey, capturePromptKey: "settings.shortcuts.holdPrompt" }
            : {}),
        };
      }),
    });
  }
  return { sections, nativeShortcuts, pluginShortcuts };
}
