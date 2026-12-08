/* eslint-disable react/no-array-index-key -- Document sources are immutable; these positional rows never reorder. */
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { InteractiveSlider } from "./slider";
import { useContext, useCallback } from "react";
import { Text, View } from "react-native";
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { interactiveComponentSchemas } from "@getpaseo/protocol/interactive-response";
import { EditingTextInput } from "@/components/ui/text-input";
import { Button } from "@/components/ui/button";
import { MermaidFence } from "@/components/markdown/fence/mermaid";
import { Comparison } from "./comparison";
import { ThemedChart, chartColors } from "./chart";
import { styles } from "./styles";
import { HtmlArtifact } from "./html-artifact";

import { InteractiveFields } from "./fields";
const ThemedHtmlArtifact = withUnistyles(HtmlArtifact);
const artifactColors = (theme: Theme) => ({ colorScheme: theme.colorScheme });
const SELECTED = { selected: true };
const UNSELECTED = { selected: false };
function SelectionOption({ name, option }: { name: string; option: string }) {
  const { state, change, disabled } = useContext(InteractiveFields);
  const selected = state[name] === option;
  const select = useCallback(() => change(name, option), [change, name, option]);
  return (
    <Button
      size="sm"
      variant={selected ? "default" : "outline"}
      accessibilityState={selected ? SELECTED : UNSELECTED}
      aria-pressed={selected}
      disabled={disabled}
      onPress={select}
      style={styles.option}
      textStyle={styles.optionText}
    >
      {option}
    </Button>
  );
}
function Field({
  name,
  label,
  options,
  min,
  max,
}: {
  name: string;
  label: string;
  options?: string[];
  min?: number;
  max?: number;
}) {
  const { state, change, disabled } = useContext(InteractiveFields);
  const changeText = useCallback(
    (text: string) => {
      if (min === undefined) change(name, text);
      else {
        const number = Number(text);
        if (text && Number.isFinite(number) && number >= min && number <= Number(max))
          change(name, number);
      }
    },
    [change, name, min, max],
  );
  const value = state[name];
  if (min !== undefined && max !== undefined)
    return (
      <InteractiveSlider
        name={name}
        label={label}
        min={min}
        max={max}
        value={typeof value === "number" ? value : min}
        disabled={disabled}
        onChange={change}
      />
    );
  return (
    <View style={styles.content}>
      <Text style={styles.text}>{label}</Text>
      {options ? (
        <View style={styles.row}>
          {options.map((option) => (
            <SelectionOption key={option} name={name} option={option} />
          ))}
        </View>
      ) : (
        <EditingTextInput
          accessibilityLabel={label}
          editable={!disabled}
          style={styles.input}
          initialValue={value === undefined ? "" : String(value)}
          keyboardType={min === undefined ? "default" : "numeric"}
          onChangeText={changeText}
        />
      )}
    </View>
  );
}
const EMPTY_TEXT_STYLE = {};
export const library = createLibrary({
  root: "Layout",
  components: [
    defineComponent({
      name: "Text",
      description: "Text",
      props: interactiveComponentSchemas.Text,
      component: ({ props }) => <Text style={styles.text}>{props.content}</Text>,
    }),
    ...(["Layout", "Form"] as const).map((name) =>
      defineComponent({
        name,
        description: name,
        props: interactiveComponentSchemas[name],
        component: ({ props, renderNode }) => (
          <View style={styles.content}>
            {props.children.map((child, i) => (
              <View key={i}>{renderNode(child)}</View>
            ))}
          </View>
        ),
      }),
    ),
    defineComponent({
      name: "Comparison",
      description: "Comparison",
      props: interactiveComponentSchemas.Comparison,
      component: ({ props }) => <Comparison {...props} />,
    }),
    defineComponent({
      name: "Selection",
      description: "Selection",
      props: interactiveComponentSchemas.Selection,
      component: ({ props }) => <Field {...props} />,
    }),
    defineComponent({
      name: "Input",
      description: "Input",
      props: interactiveComponentSchemas.Input,
      component: ({ props }) => <Field {...props} />,
    }),
    defineComponent({
      name: "Slider",
      description: "Slider",
      props: interactiveComponentSchemas.Slider,
      component: ({ props }) => <Field {...props} />,
    }),
    ...(["BarChart", "LineChart"] as const).map((name) =>
      defineComponent({
        name,
        description: name,
        props: interactiveComponentSchemas[name],
        component: ({ props }) => (
          <ThemedChart {...props} line={name === "LineChart"} uniProps={chartColors} />
        ),
      }),
    ),
    defineComponent({
      name: "Mermaid",
      description: "Mermaid",
      props: interactiveComponentSchemas.Mermaid,
      component: ({ props }) => (
        <MermaidFence
          code={props.source}
          phase="complete"
          inheritedStyles={EMPTY_TEXT_STYLE}
          textStyle={EMPTY_TEXT_STYLE}
        />
      ),
    }),
    defineComponent({
      name: "HtmlArtifact",
      description: "HtmlArtifact",
      props: interactiveComponentSchemas.HtmlArtifact,
      component: ({ props }) => (
        <ThemedHtmlArtifact
          html={props.html}
          name={props.name ?? "artifact"}
          uniProps={artifactColors}
        />
      ),
    }),
  ],
});
