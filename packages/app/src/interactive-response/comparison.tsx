/* eslint-disable react/no-array-index-key -- Comparison rows and columns come from an immutable document. */
import { useCallback, useState } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";
import { styles } from "./styles";

export function Comparison({ columns, rows }: { columns: string[]; rows: string[][] }) {
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const normalized = columns.map((column) => column.trim().toLowerCase());
  const pair = normalized.slice(-2).join("/");
  const beforeAfter =
    (columns.length === 2 || columns.length === 3) &&
    (pair === "avant/après" || pair === "before/after");
  const fieldColumn = beforeAfter && columns.length === 3;
  const compact = width < (fieldColumn ? 480 : columns.length * 160);
  const headers = compact ? null : (
    <View style={styles.comparisonRow}>
      {columns.map((column, index) => (
        <View
          key={index}
          style={[styles.comparisonCell, fieldColumn && index === 0 && styles.comparisonField]}
        >
          <Text style={styles.comparisonHeading}>{column}</Text>
        </View>
      ))}
    </View>
  );

  return (
    <View onLayout={onLayout}>
      {headers}
      {rows.map((row, rowIndex) => {
        const beforeIndex = columns.length - 2;
        const afterIndex = beforeIndex + 1;
        const comparable =
          beforeAfter && row[beforeIndex] !== undefined && row[afterIndex] !== undefined;
        const changed = comparable && row[beforeIndex] !== row[afterIndex];
        return (
          <View key={rowIndex} style={[styles.comparisonRow, compact && styles.comparisonStack]}>
            {Array.from({ length: Math.max(columns.length, row.length) }, (_, index) => {
              const isField = fieldColumn && index === 0;
              const isAfter = index === afterIndex;
              return (
                <View
                  key={index}
                  style={[
                    compact ? styles.comparisonStackCell : styles.comparisonCell,
                    !compact && isField && styles.comparisonField,
                    changed && isAfter && styles.comparisonChanged,
                  ]}
                >
                  {compact && !isField && columns[index] && (
                    <Text style={styles.comparisonHeading}>{columns[index]}</Text>
                  )}
                  <Text selectable style={isField ? styles.comparisonLabel : styles.text}>
                    {row[index] ?? ""}
                  </Text>
                  {comparable && !changed && isAfter && (
                    <Text style={styles.muted}>{t("interactive.unchanged")}</Text>
                  )}
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}
