import { createContext } from "react";
import type { InteractiveState } from "@getpaseo/protocol/interactive-response-schema";
import type { ArtifactWidth } from "./artifact";
type EditableValue = string | number;
export type FieldChange =
  | EditableValue
  | ((previous: InteractiveState[string] | undefined) => EditableValue);
export const InteractiveFields = createContext<{
  state: InteractiveState;
  disabled: boolean;
  proposalVisible?: boolean;
  artifactAvailableWidth?: number;
  reportArtifactWidth?: (name: string, session: string, width: ArtifactWidth) => void;
  change: (name: string, value: FieldChange) => void;
  registerRuntime: (flush: () => Promise<void>) => () => void;
}>({ state: {}, disabled: true, change: () => {}, registerRuntime: () => () => {} });
