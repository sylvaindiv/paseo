import { artifactRuntimeHtml } from "./html.gen";
import type { ArtifactPalette } from "../artifact";
export interface ArtifactConfig {
  session: string;
  html: string;
  initial?: string;
  disabled: boolean;
  colorScheme?: "light" | "dark";
  palette?: ArtifactPalette;
}
export function artifactDocument(config: ArtifactConfig): string {
  const serialized = JSON.stringify(config).replace(/</g, "\\u003c");
  return artifactRuntimeHtml.replace("__PASEO_ARTIFACT_CONFIG__", () => serialized);
}
