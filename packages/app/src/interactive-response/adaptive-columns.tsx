import { Children, useCallback, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { styles } from "./styles";

export function AdaptiveColumns({
  enabled,
  style,
  children,
}: {
  enabled: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [wide, setWide] = useState(false);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    setWide(event.nativeEvent.layout.width >= 660);
  }, []);
  const twoColumns = enabled && wide;
  return (
    <View
      style={[style, enabled && styles.columnsWidth, twoColumns && styles.columns]}
      onLayout={enabled ? onLayout : undefined}
    >
      {enabled
        ? Children.map(children, (child) => (
            <View style={twoColumns ? styles.column : undefined}>{child}</View>
          ))
        : children}
    </View>
  );
}
