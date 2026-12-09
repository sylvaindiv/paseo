/* eslint-disable react/no-array-index-key -- Comparison rows and columns come from an immutable document. */
import { useCallback, useState } from "react";
import { Text, View, type LayoutChangeEvent, type TextStyle } from "react-native";
import { useTranslation } from "react-i18next";
import { isWeb } from "@/constants/platform";
import { styles } from "./styles";

interface ComparisonProps {
  columns: string[];
  rows: string[][];
}
const wrapLongWords: (TextStyle & { overflowWrap: "anywhere" }) | undefined = isWeb
  ? { overflowWrap: "anywhere" }
  : undefined;

function ComparisonVersion({
  label,
  value = "",
  proposed,
  compact,
  unchanged,
}: {
  label: string | undefined;
  value: string | undefined;
  proposed?: boolean;
  compact: boolean;
  unchanged?: boolean;
}) {
  const { t } = useTranslation();
  const link = value.match(/\n(https?:\/\/\S+)\s*$/);
  return (
    <View
      style={[
        styles.comparisonVersion,
        compact && styles.comparisonVersionCompact,
        proposed && styles.comparisonProposed,
      ]}
    >
      <Text style={styles.comparisonHeading}>{label}</Text>
      <Text selectable style={[styles.comparisonBody, wrapLongWords]}>
        {link ? value.slice(0, link.index).trimEnd() : value}
      </Text>
      {link ? (
        <Text selectable style={[styles.comparisonLink, wrapLongWords]}>
          {link[1]}
        </Text>
      ) : null}
      {unchanged ? <Text style={styles.muted}>{t("interactive.unchanged")}</Text> : null}
    </View>
  );
}

function TextComparison({ columns, rows, compact }: ComparisonProps & { compact: boolean }) {
  return (
    <View style={styles.comparisonEntries}>
      {rows.map(([entry, before, after], index) => (
        <View key={index} style={styles.comparisonEntry} testID="interactive-comparison-entry">
          <Text selectable style={styles.comparisonLabel}>
            {entry}
          </Text>
          <View style={[styles.comparisonVersions, compact && styles.comparisonVersionsCompact]}>
            <ComparisonVersion label={columns[1]} value={before} compact={compact} />
            <ComparisonVersion
              label={columns[2]}
              value={after}
              compact={compact}
              proposed
              unchanged={before === after}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

export function Comparison({ columns, rows }: ComparisonProps) {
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
  const grouped =
    columns.length === 3 &&
    rows.every((row) => row.length === 3) &&
    rows.filter(
      ([entry, before, after]) =>
        entry!.length <= 80 && before!.length >= 100 && after!.length >= 100,
    ).length >
      rows.length / 2;
  const tableWidth = Math.min(720, Math.max(360, columns.length * 240));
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
    <View onLayout={onLayout} style={styles.comparisonWidth(tableWidth)}>
      {grouped ? <TextComparison columns={columns} rows={rows} compact={width < 560} /> : headers}
      {!grouped &&
        rows.map((row, rowIndex) => {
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
                    <Text
                      selectable
                      style={[
                        isField ? styles.comparisonLabel : styles.comparisonBody,
                        wrapLongWords,
                      ]}
                    >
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
