/* eslint-disable react/no-array-index-key -- Data points come from an immutable document. */
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { styles } from "./styles";
import { AdaptiveColumns } from "./adaptive-columns";

function Chart({
  data,
  title,
  line,
  color,
  labelColor,
}: {
  data: { label: string; value: number }[];
  title: string;
  line: boolean;
  color: string;
  labelColor: string;
}) {
  const [selected, setSelected] = useState<number>();
  const scale = Math.max(1, ...data.map(({ value }) => Math.abs(value)));
  const values = data.map(({ value }) => value / scale);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const fraction = (value: number) => (value - low) / (high - low || 1);
  const zero = fraction(0);
  const x = (index: number) => (data.length === 1 ? 300 : 16 + (568 * index) / (data.length - 1));
  const y = (value: number) => 144 - fraction(value) * 128;
  const dense = data.length >= 6;

  return (
    <View style={[styles.chart, dense && styles.columnsWidth]}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {line && (
        <Svg viewBox="0 0 600 160" width="100%" height={128} accessible={false}>
          <Line x1={16} x2={584} y1={y(0)} y2={y(0)} stroke={labelColor} />
          <Polyline
            points={values.map((value, index) => `${x(index)},${y(value)}`).join(" ")}
            fill="none"
            stroke={color}
            strokeWidth={3}
          />
          {values.map((value, index) => (
            <Circle
              key={index}
              cx={x(index)}
              cy={y(value)}
              r={index === selected ? 9 : 4}
              fill={color}
            />
          ))}
        </Svg>
      )}
      <AdaptiveColumns enabled={dense} style={styles.chartPoints}>
        {data.map(({ label, value }, index) => {
          const end = fraction(values[index]!);
          const active = selected === index;
          return (
            <ChartPoint
              key={index}
              {...{ label, value, line, index, active, end, zero }}
              onSelect={setSelected}
            />
          );
        })}
      </AdaptiveColumns>
    </View>
  );
}

const SELECTED = { selected: true };
const UNSELECTED = { selected: false };

function ChartPoint({
  label,
  value,
  line,
  index,
  active,
  end,
  zero,
  onSelect,
}: {
  label: string;
  value: number;
  line: boolean;
  index: number;
  active: boolean;
  end: number;
  zero: number;
  onSelect: (index: number) => void;
}) {
  const select = useCallback(() => onSelect(index), [onSelect, index]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityState={active ? SELECTED : UNSELECTED}
      aria-pressed={active}
      onPress={select}
      style={[styles.chartPoint, active && styles.chartPointSelected]}
    >
      <View style={styles.chartPointCaption}>
        <Text style={styles.chartLabel}>{label}</Text>
        <Text style={styles.comparisonLabel}>{String(value)}</Text>
      </View>
      {!line && (
        <View style={styles.chartTrack}>
          <View
            style={[
              styles.chartFill,
              {
                left: `${100 * Math.min(zero, end)}%`,
                width: `${100 * Math.abs(zero - end)}%`,
              },
            ]}
          />
        </View>
      )}
    </Pressable>
  );
}

export const ThemedChart = withUnistyles(Chart);
export const chartColors = (theme: Theme) => ({
  color: theme.colors.accent,
  labelColor: theme.colors.border,
});
