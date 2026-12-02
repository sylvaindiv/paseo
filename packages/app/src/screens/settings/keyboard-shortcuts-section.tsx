import { useStableEvent } from "@/hooks/use-stable-event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View, Text, type PressableStateCallbackType } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { MoreHorizontal, Pencil, Undo2, X } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { settingsStyles } from "@/styles/settings";
import { SettingsSection } from "@/components/settings/headings/settings-section";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Shortcut } from "@/components/ui/shortcut";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import {
  DEFAULT_BINDINGS,
  findShortcutConflict,
  parseBindingChord,
  shortcutChordsConflict,
  type KeyboardShortcutHelpRow,
} from "@/keyboard/keyboard-shortcuts";
import {
  comboStringToShortcutKeys,
  heldModifiersFromEvent,
  keyboardEventToComboString,
} from "@/keyboard/shortcut-string";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { getShortcutOs } from "@/utils/shortcut-platform";
import { getIsElectronRuntime } from "@/constants/layout";
import { isNative } from "@/constants/platform";
import { getDesktopHost } from "@/desktop/host";
import { useKeyboardShortcutSections } from "@/hooks/use-keyboard-shortcut-sections";
import { withOverride } from "@/keyboard/shortcut-override-store";

const EMPTY_CAPTURED_COMBOS: string[] = [];

const ThemedMoreHorizontal = withUnistyles(MoreHorizontal);
const ThemedPencil = withUnistyles(Pencil);
const ThemedUndo2 = withUnistyles(Undo2);
const ThemedX = withUnistyles(X);

const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const bindLeadingIcon = <ThemedPencil size={14} uniProps={foregroundMutedColorMapping} />;
const clearLeadingIcon = <ThemedX size={14} uniProps={foregroundMutedColorMapping} />;
const resetLeadingIcon = <ThemedUndo2 size={14} uniProps={foregroundMutedColorMapping} />;

function ShortcutSequence({
  chord,
  heldModifiers,
  capturePromptKey,
}: {
  capturePromptKey?: string;
  chord: string[] | null;
  heldModifiers: string | null;
}) {
  const { t } = useTranslation();
  const displayChord = useMemo(() => {
    const combos = [...(chord ?? [])];
    if (heldModifiers) {
      combos.push(heldModifiers);
    }
    return combos.map(comboStringToShortcutKeys);
  }, [chord, heldModifiers]);

  if ((!chord || chord.length === 0) && !heldModifiers) {
    return (
      <Text style={styles.capturingText}>
        {t(capturePromptKey ?? "settings.shortcuts.capturePrompt")}
      </Text>
    );
  }

  return <Shortcut chord={displayChord} />;
}

interface ShortcutRowContainerProps {
  row: KeyboardShortcutHelpRow;
  bindingId: string | null;
  displayChord: ShortcutKey[][] | null;
  hasOverride: boolean;
  isCapturing: boolean;
  capturedCombos: string[];
  heldModifiers: string | null;
  onStartCapture: (bindingId: string) => void;
  onSaveCapture: () => void;
  onCancelCapture: () => void;
  onClearOverride: (bindingId: string) => void;
  onRemoveOverride: (bindingId: string) => void;
}

function ShortcutRowContainer({
  row,
  bindingId,
  displayChord,
  hasOverride,
  isCapturing,
  capturedCombos,
  heldModifiers,
  onStartCapture,
  onSaveCapture,
  onCancelCapture,
  onClearOverride,
  onRemoveOverride,
}: ShortcutRowContainerProps) {
  const handleRebind = useCallback(() => {
    if (bindingId) onStartCapture(bindingId);
  }, [bindingId, onStartCapture]);

  const handleClear = useCallback(() => {
    if (bindingId) onClearOverride(bindingId);
  }, [bindingId, onClearOverride]);

  const handleReset = useCallback(() => {
    if (bindingId) onRemoveOverride(bindingId);
  }, [bindingId, onRemoveOverride]);

  return (
    <ShortcutRow
      row={row}
      bindingId={bindingId}
      displayChord={displayChord}
      hasOverride={hasOverride}
      isCapturing={isCapturing}
      capturedCombos={capturedCombos}
      heldModifiers={heldModifiers}
      onRebind={handleRebind}
      onDone={onSaveCapture}
      onCancel={onCancelCapture}
      onClear={handleClear}
      onReset={handleReset}
    />
  );
}

function ShortcutRowKeys({
  displayChord,
  isCapturing,
  capturedCombos,
  heldModifiers,
  capturePromptKey,
}: {
  capturePromptKey?: string;
  displayChord: ShortcutKey[][] | null;
  isCapturing: boolean;
  capturedCombos: string[];
  heldModifiers: string | null;
}) {
  const { t } = useTranslation();

  if (isCapturing) {
    return (
      <ShortcutSequence
        chord={capturedCombos}
        heldModifiers={heldModifiers}
        capturePromptKey={capturePromptKey}
      />
    );
  }
  if (displayChord === null) {
    return <Text style={styles.unassignedText}>{t("settings.shortcuts.unassigned")}</Text>;
  }
  return <Shortcut chord={displayChord} />;
}

function ShortcutActionsMenu({
  row,
  bindLabel,
  showClear,
  showReset,
  onRebind,
  onClear,
  onReset,
}: {
  row: KeyboardShortcutHelpRow;
  bindLabel: "bind" | "rebind";
  showClear: boolean;
  showReset: boolean;
  onRebind: () => void;
  onClear: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const triggerStyle = useCallback(
    ({
      pressed,
      hovered,
      open,
    }: PressableStateCallbackType & { hovered?: boolean; open?: boolean }) => [
      styles.menuButton,
      (hovered || open) && styles.menuButtonHovered,
      pressed && styles.menuButtonPressed,
    ],
    [],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        hitSlop={8}
        style={triggerStyle}
        accessibilityRole="button"
        accessibilityLabel={t("settings.shortcuts.actions.menu", {
          name: t(row.labelKey, { defaultValue: row.label }),
        })}
        testID={`shortcut-actions-${row.id}`}
      >
        {({ hovered, open }) => (
          <ThemedMoreHorizontal
            size={14}
            uniProps={hovered || open ? foregroundColorMapping : foregroundMutedColorMapping}
          />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width={220}>
        <DropdownMenuItem
          leading={bindLeadingIcon}
          onSelect={onRebind}
          testID={`shortcut-bind-${row.id}`}
        >
          {t(`settings.shortcuts.actions.${bindLabel}`)}
        </DropdownMenuItem>
        {showClear && (
          <DropdownMenuItem
            leading={clearLeadingIcon}
            onSelect={onClear}
            testID={`shortcut-clear-${row.id}`}
          >
            {t("settings.shortcuts.actions.clear")}
          </DropdownMenuItem>
        )}
        {showReset && (
          <DropdownMenuItem
            leading={resetLeadingIcon}
            onSelect={onReset}
            testID={`shortcut-reset-${row.id}`}
          >
            {t("settings.shortcuts.actions.reset")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ShortcutRow({
  row,
  bindingId,
  displayChord,
  hasOverride,
  isCapturing,
  capturedCombos,
  heldModifiers,
  onRebind,
  onDone,
  onCancel,
  onClear,
  onReset,
}: {
  row: KeyboardShortcutHelpRow;
  bindingId: string | null;
  displayChord: ShortcutKey[][] | null;
  hasOverride: boolean;
  isCapturing: boolean;
  capturedCombos: string[];
  heldModifiers: string | null;
  onRebind: () => void;
  onDone: () => void;
  onCancel: () => void;
  onClear: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const rowStyle = useMemo(() => [styles.row, isCapturing && styles.rowCapturing], [isCapturing]);

  const isBindable = bindingId !== null;
  const showDone = isCapturing && capturedCombos.length > 0;
  const showClear = displayChord !== null;
  const showReset = hasOverride;
  // Nothing is bound in the unassigned state, so there is nothing to *re*-bind.
  const bindLabel = displayChord === null ? "bind" : "rebind";

  return (
    <View style={rowStyle}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{t(row.labelKey, { defaultValue: row.label })}</Text>
        {row.noteKey && row.noteKey === "settings.shortcuts.globalNote" ? (
          <Text style={styles.unassignedText}>{t(row.noteKey)}</Text>
        ) : null}
      </View>
      <View style={styles.rowActions}>
        <View style={styles.rowKeys}>
          <ShortcutRowKeys
            capturePromptKey={row.capturePromptKey}
            displayChord={displayChord}
            isCapturing={isCapturing}
            capturedCombos={capturedCombos}
            heldModifiers={heldModifiers}
          />
        </View>
        {isCapturing ? (
          <>
            {showDone && (
              <Button variant="ghost" size="sm" onPress={onDone}>
                {t("settings.shortcuts.actions.done")}
              </Button>
            )}
            {isBindable && (
              <Button variant="ghost" size="sm" onPress={onCancel}>
                {t("settings.shortcuts.actions.cancel")}
              </Button>
            )}
          </>
        ) : (
          // Fixed slot, occupied or not, so the keys column keeps one rail on
          // every row instead of sliding with whatever actions the row offers.
          <View style={styles.menuSlot}>
            {isBindable && (
              <ShortcutActionsMenu
                row={row}
                bindLabel={bindLabel}
                showClear={showClear}
                showReset={showReset}
                onRebind={onRebind}
                onClear={onClear}
                onReset={onReset}
              />
            )}
          </View>
        )}
      </View>
    </View>
  );
}

export function KeyboardShortcutsSection() {
  const { t } = useTranslation();
  const [capturingBindingId, setCapturingBindingId] = useState<string | null>(null);
  const [capturedCombos, setCapturedCombos] = useState<string[]>([]);
  const [heldModifiers, setHeldModifiers] = useState<string | null>(null);
  const { overrides, hasOverrides, setOverride, clearOverride, removeOverride, resetAll } =
    useKeyboardShortcutOverrides();
  const setCapturingShortcut = useKeyboardShortcutsStore((s) => s.setCapturingShortcut);
  const capturing = useKeyboardShortcutsStore((s) => s.capturingShortcut);

  const isFocused = useIsFocused();
  const isMac = getShortcutOs() === "mac";
  const isDesktopApp = getIsElectronRuntime();
  const platform = useMemo(() => ({ isMac, isDesktop: isDesktopApp }), [isMac, isDesktopApp]);
  const { sections, nativeShortcuts, pluginShortcuts } = useKeyboardShortcutSections(
    platform,
    overrides,
  );
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const holdCapture = nativeShortcuts?.some(
    ({ id, kind }) => id === capturingBindingId && kind === "hold",
  );

  const cancelCapture = useCallback(() => {
    setError(null);
    setCapturedCombos([]);
    setHeldModifiers(null);
    setCapturingBindingId(null);
    setCapturingShortcut(false);
  }, [setCapturingShortcut]);

  const startCapture = useCallback(
    (bindingId: string) => {
      setError(null);
      setCapturedCombos([]);
      setHeldModifiers(null);
      setCapturingBindingId(bindingId);
      setCapturingShortcut(true);
    },
    [setCapturingShortcut],
  );

  function findConflict({
    bindingId,
    value,
    combo,
    next,
  }: {
    bindingId: string;
    value: string | null | undefined;
    combo: string | null | undefined;
    next: typeof overrides;
  }) {
    const native = nativeShortcuts?.find(({ id }) => id === bindingId);
    if (!combo || native?.kind === "hold") return null;
    const plugin = pluginShortcuts.find(({ id }) => id === bindingId);
    const chord = parseBindingChord(combo);
    const conflict =
      ((plugin || native?.kind === "browser") && value === undefined
        ? null
        : findShortcutConflict(
            bindingId,
            combo,
            next,
            platform,
            native?.kind === "browser" ? "browser" : undefined,
          )) ??
      (plugin
        ? pluginShortcuts.find(
            (other) =>
              other.id !== plugin.id &&
              other.pluginId === plugin.pluginId &&
              other.context === plugin.context &&
              other.combo &&
              shortcutChordsConflict(chord, parseBindingChord(other.combo), isMac),
          )?.label
        : null) ??
      nativeShortcuts?.find((other) => {
        if (other.id === bindingId || other.kind === "hold") return false;
        // The address shortcut is only captured when a workspace browser has focus.
        if (
          other.kind === "browser" &&
          bindingId === "message-input-focus-cmd-l-mac" &&
          combo === other.combo
        )
          return false;
        const assigned = Object.hasOwn(next, other.id) ? next[other.id] : other.combo;
        return assigned && shortcutChordsConflict(chord, parseBindingChord(assigned), isMac);
      })?.label;
    return conflict;
  }

  function defaultCombo(bindingId: string): string | undefined {
    return (
      DEFAULT_BINDINGS.find((binding) => binding.id === bindingId)?.combo ??
      nativeShortcuts?.find(({ id }) => id === bindingId)?.combo ??
      pluginShortcuts.find(({ id }) => id === bindingId)?.defaultCombo
    );
  }

  function isInvalidNumberedShortcut(bindingId: string, value: string | null | undefined): boolean {
    const binding = DEFAULT_BINDINGS.find((entry) => entry.id === bindingId);
    return Boolean(
      value &&
      binding?.payload?.type === "index" &&
      parseBindingChord(value).at(-1)?.code !== "Digit",
    );
  }

  async function applyNativeShortcut(
    bindingId: string,
    combo: string | null,
    next: typeof overrides,
  ): Promise<string | null> {
    const native = nativeShortcuts?.find(({ id }) => id === bindingId);
    if (native) return (await getDesktopHost()?.menu?.applyShortcuts?.(next, false)) ?? null;
    const plugin = pluginShortcuts.find(({ id }) => id === bindingId);
    return (await plugin?.apply?.(combo, false)) ?? null;
  }

  async function changeOverride(bindingId: string, value: string | null | undefined) {
    if (pendingRef.current) return false;
    setError(null);
    const next = withOverride(overrides, bindingId, value);
    const combo = value === undefined ? defaultCombo(bindingId) : value;
    if (isInvalidNumberedShortcut(bindingId, value)) {
      setError(t("settings.shortcuts.numberedPrompt"));
      return false;
    }
    const conflict = findConflict({ bindingId, value, combo, next });
    if (conflict) {
      setError(t("settings.shortcuts.conflict", { name: t(conflict) }));
      return false;
    }
    pendingRef.current = true;
    try {
      const problem = await applyNativeShortcut(bindingId, combo ?? null, next);
      if (problem) {
        setError(t(`settings.shortcuts.${problem}`));
        return false;
      }
      if (value === undefined) await removeOverride(bindingId);
      else if (value === null) await clearOverride(bindingId);
      else await setOverride(bindingId, value);
      return true;
    } catch {
      setError(t("settings.shortcuts.unavailableCombo"));
      return false;
    } finally {
      pendingRef.current = false;
    }
  }

  const saveCapture = useStableEvent(async () => {
    if (!capturingBindingId || capturedCombos.length === 0) return;
    const numbered = DEFAULT_BINDINGS.some(
      (binding) => binding.id === capturingBindingId && binding.payload?.type === "index",
    );
    const combos = numbered
      ? capturedCombos.map((combo, index) =>
          index === capturedCombos.length - 1 ? combo.replace(/(^|\+)[1-9]$/, "$1Digit") : combo,
        )
      : capturedCombos;
    if (await changeOverride(capturingBindingId, combos.join(" "))) cancelCapture();
  });

  useEffect(() => {
    if (!isFocused && capturingBindingId !== null) {
      cancelCapture();
    }
  }, [isFocused, capturingBindingId, cancelCapture]);

  useEffect(() => {
    if (isNative) return;
    if (capturingBindingId === null) return;

    function handleKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();

      if (event.repeat) return;
      if (holdCapture) {
        const modifiers = heldModifiersFromEvent(event);
        if (
          modifiers &&
          modifiers.split("+").length > 1 &&
          keyboardEventToComboString(event) === null
        ) {
          setCapturedCombos([modifiers]);
        }
        return;
      }

      if (event.code === "Backspace" && heldModifiersFromEvent(event) === null) {
        setCapturedCombos((current) => (current.length > 0 ? current.slice(0, -1) : current));
        return;
      }

      const comboString = keyboardEventToComboString(event);
      if (comboString === null) {
        setHeldModifiers(heldModifiersFromEvent(event));
        return;
      }

      setHeldModifiers(null);
      setCapturedCombos((current) => [...current, comboString]);
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [capturingBindingId, holdCapture]);

  useEffect(() => {
    return () => {
      setCapturingShortcut(false);
    };
  }, [setCapturingShortcut]);

  // Suppress desktop zoom accelerators while capturing so combos like Cmd+- are
  // recorded instead of zooming the window. No-op outside Electron.
  useEffect(() => {
    if (isNative || !capturing) return;
    const menu = getDesktopHost()?.menu;
    void menu?.setCapturingShortcut?.(true);
    return () => {
      void menu?.setCapturingShortcut?.(false);
    };
  }, [capturing]);

  async function resetNativeShortcuts(): Promise<string | null> {
    if (!isMac || !isDesktopApp) return null;
    const menu = getDesktopHost()?.menu;
    const applied: typeof pluginShortcuts = [];
    let problem: string | null = null;
    try {
      for (const shortcut of pluginShortcuts) {
        if (!shortcut.apply || !Object.hasOwn(overrides, shortcut.id)) continue;
        problem = await shortcut.apply(shortcut.defaultCombo, false);
        if (problem) return problem;
        applied.push(shortcut);
      }
      problem = (await menu?.applyShortcuts?.({}, false)) ?? null;
      return problem;
    } catch (cause) {
      problem = "unavailableCombo";
      throw cause;
    } finally {
      if (problem) {
        await Promise.allSettled(applied.map((shortcut) => shortcut.apply?.(shortcut.combo, true)));
      }
    }
  }

  const handleResetAll = useStableEvent(async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const problem = await resetNativeShortcuts();
      if (problem) setError(t(`settings.shortcuts.${problem}`));
      else {
        await resetAll();
        setError(null);
      }
    } catch {
      setError(t("settings.shortcuts.unavailableCombo"));
    } finally {
      pendingRef.current = false;
    }
  });
  const clearShortcut = useStableEvent((id: string) => void changeOverride(id, null));
  const restoreShortcut = useStableEvent((id: string) => void changeOverride(id, undefined));

  if (isNative) {
    return (
      <SettingsSection title={t("settings.sections.shortcuts")}>
        <View style={[settingsStyles.card, styles.mobileCard]}>
          <Text style={styles.mobileText}>{t("settings.shortcuts.unavailableOnMobile")}</Text>
        </View>
      </SettingsSection>
    );
  }

  const resetAllButton = hasOverrides ? (
    <Button variant="ghost" size="sm" onPress={handleResetAll}>
      {t("settings.shortcuts.actions.resetAll")}
    </Button>
  ) : undefined;

  return (
    <>
      {error && !capturingBindingId ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {sections.map(function (section, sectionIndex) {
        return (
          <SettingsSection
            key={section.id}
            title={t(section.titleKey)}
            trailing={sectionIndex === 0 ? resetAllButton : undefined}
          >
            <View style={settingsStyles.card}>
              {section.rows.map(function (row, index) {
                const bindingId = row.bindingId ?? null;
                const displayChord = row.chord;
                const hasOverride = bindingId !== null && Object.hasOwn(overrides, bindingId);

                return (
                  <View key={row.id}>
                    <ShortcutRowContainer
                      row={row}
                      bindingId={bindingId}
                      displayChord={displayChord}
                      hasOverride={hasOverride}
                      isCapturing={capturingBindingId === bindingId}
                      capturedCombos={
                        capturingBindingId === bindingId ? capturedCombos : EMPTY_CAPTURED_COMBOS
                      }
                      heldModifiers={capturingBindingId === bindingId ? heldModifiers : null}
                      onStartCapture={startCapture}
                      onSaveCapture={saveCapture}
                      onCancelCapture={cancelCapture}
                      onClearOverride={clearShortcut}
                      onRemoveOverride={restoreShortcut}
                    />
                    {error && capturingBindingId === bindingId ? (
                      <Text accessibilityRole="alert" style={styles.error}>
                        {error}
                      </Text>
                    ) : null}
                    {index < section.rows.length - 1 && <View style={styles.separator} />}
                  </View>
                );
              })}
            </View>
          </SettingsSection>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[3],
  },
  rowCapturing: {
    backgroundColor: theme.colors.surface2,
  },
  rowText: { flexShrink: 1 },
  rowLabel: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  rowKeys: {
    alignItems: "flex-end",
  },
  menuSlot: {
    width: 32,
    height: 32,
  },
  menuButton: {
    width: 32,
    height: 32,
    borderRadius: theme.borderRadius.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  menuButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  menuButtonPressed: {
    backgroundColor: theme.colors.surface3,
  },
  capturingText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
  unassignedText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
  error: { padding: theme.spacing[3], color: theme.colors.foreground },
  separator: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
  mobileCard: {
    padding: theme.spacing[4],
  },
  mobileText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
}));
