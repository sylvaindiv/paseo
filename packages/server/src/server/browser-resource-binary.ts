import { fileURLToPath } from "node:url";

export function browserResourceBinary(): string {
  // Electron cannot execute a native binary inside asar.
  return fileURLToPath(
    new URL(
      import.meta.url.endsWith(".ts")
        ? "../../dist/server/server/paseo-browser-resource"
        : "./paseo-browser-resource",
      import.meta.url,
    ),
  ).replace(/\.asar\//, ".asar.unpacked/");
}
