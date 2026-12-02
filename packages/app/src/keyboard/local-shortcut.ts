import {
  matchesCombo,
  parseBindingChord,
  type KeyboardShortcutInput,
} from "@/keyboard/keyboard-shortcuts";
import { isModifierKeyCode } from "@/keyboard/shortcut-string";

export type LocalShortcutState = Map<string, { next: number; combo: string; until: number }>;

export function matchLocalShortcut(
  state: LocalShortcutState,
  id: string,
  combo: string | null,
  event: KeyboardShortcutInput,
  isMac: boolean,
): "matched" | "prefix" | null {
  if (!combo || isModifierKeyCode(event.code)) return null;
  let chord;
  try {
    chord = parseBindingChord(combo);
  } catch {
    return null;
  }
  const now = performance.now();
  const previous = state.get(id);
  const step = previous?.combo === combo && previous.until > now ? previous.next : 0;
  state.delete(id);
  const expected = chord[step];
  if (!expected || !matchesCombo(expected, event, isMac)) return null;
  if (chord.length === step + 1) return "matched";
  state.set(id, { next: step + 1, combo, until: now + 1500 });
  return "prefix";
}
