import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { Check } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { isWeb } from "@/constants/platform";
import type { Theme } from "@/styles/theme";

const ThemedCheck = withUnistyles(Check);
const checkColor = (theme: Theme) => ({ color: theme.colors.accentForeground });

export function ChoiceRow({
  label,
  description,
  checked,
  multiple,
  disabled,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  multiple: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const focus = useCallback(() => setFocused(true), []);
  const blur = useCallback(() => setFocused(false), []);
  const accessibilityState = useMemo(() => ({ checked, disabled }), [checked, disabled]);
  const pressableStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.optionItem,
      (hovered || checked) && styles.optionItemSelected,
      focused && !disabled && styles.optionItemFocused,
      pressed && styles.optionItemPressed,
      disabled && styles.optionItemDisabled,
    ],
    [checked, disabled, focused],
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // React Native Web handles Enter on Pressable, but only handles Space for the button role.
      if (event.key !== " ") return;
      event.preventDefault();
      if (!disabled && !event.repeat) onPress();
    },
    [disabled, onPress],
  );

  return (
    <Pressable
      style={pressableStyle}
      onPress={onPress}
      onFocus={focus}
      onBlur={blur}
      {...(isWeb ? { onKeyDown } : {})}
      disabled={disabled}
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={accessibilityState}
      aria-checked={checked}
    >
      <View style={styles.optionItemContent}>
        <View
          style={[
            styles.selectionControl,
            multiple ? styles.selectionControlCheckbox : styles.selectionControlRadio,
            checked && styles.selectionControlChecked,
            checked && multiple && styles.selectionControlFilled,
          ]}
        >
          {checked && multiple ? <ThemedCheck size={12} uniProps={checkColor} /> : null}
          {checked && !multiple ? <View style={styles.selectionRadioDot} /> : null}
        </View>
        <View style={styles.optionTextBlock}>
          <Text style={styles.optionLabel}>{label}</Text>
          {description ? <Text style={styles.optionDescription}>{description}</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  optionItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    borderWidth: theme.borderWidth[1],
    borderColor: "transparent",
  },
  optionItemSelected: { backgroundColor: theme.colors.surface2 },
  optionItemFocused: { borderColor: theme.colors.ring },
  optionItemDisabled: { opacity: theme.opacity[50] },
  optionItemPressed: {
    opacity: 0.9,
  },
  optionItemContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
  },
  optionTextBlock: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  optionLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    lineHeight: theme.fontSize.base * 1.5,
    color: theme.colors.foreground,
  },
  optionDescription: {
    fontSize: theme.fontSize.base,
    lineHeight: theme.fontSize.base * 1.4,
    color: theme.colors.foregroundMuted,
  },
  selectionControl: {
    width: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: theme.borderWidth[1],
    marginTop: theme.spacing[0.5],
    borderColor: theme.colors.foregroundMuted,
    flexShrink: 0,
  },
  selectionControlChecked: { borderColor: theme.colors.accent },
  selectionControlFilled: { backgroundColor: theme.colors.accent },
  selectionControlCheckbox: {
    borderRadius: theme.borderRadius.base,
  },
  selectionControlRadio: {
    borderRadius: 999,
  },
  selectionRadioDot: {
    backgroundColor: theme.colors.accent,
    width: 8,
    height: 8,
    borderRadius: 999,
  },
}));
