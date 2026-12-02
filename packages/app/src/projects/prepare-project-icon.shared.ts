import type { ProjectIconSource } from "@getpaseo/protocol/messages";
import { Buffer } from "buffer";

export const PROJECT_ICON_SIZE = 256;
export const PROJECT_ICON_MIME_TYPE = "image/png";

export type PrepareProjectIcon = (
  bytes: Uint8Array,
  mimeType: string,
) => Promise<Extract<ProjectIconSource, { type: "upload" }>>;

export class ProjectIconImageError extends Error {}

export function centeredProjectIconCrop(width: number, height: number) {
  const side = Math.min(width, height);
  return {
    originX: Math.floor((width - side) / 2),
    originY: Math.floor((height - side) / 2),
    width: side,
    height: side,
  };
}

export function projectIconUpload(data: string) {
  const size = Buffer.byteLength(data, "base64");
  if (size === 0 || size > 512 * 1024) throw new Error("Invalid project icon size");
  return { type: "upload" as const, data };
}
