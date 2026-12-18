import { localFileSourceToPath } from "@/attachments/utils";
import {
  resolveFilePreviewReadTarget,
  type FilePreviewReadTarget,
} from "@/file-explorer/preview-target";

export type AssistantImageSourceResolution =
  | { kind: "direct"; uri: string }
  | ({ kind: "file_rpc"; decodedTarget?: FilePreviewReadTarget } & FilePreviewReadTarget);

export function resolveAssistantImageSource(input: {
  source: string;
  workspaceRoot?: string;
}): AssistantImageSourceResolution | null {
  const source = input.source.trim();
  if (!source) {
    return null;
  }

  if (/^(https?:|data:|blob:)/i.test(source)) {
    return { kind: "direct", uri: source };
  }

  const path = localFileSourceToPath(source);
  const workspaceRoot = input.workspaceRoot;
  const readTarget = resolveFilePreviewReadTarget({ path, workspaceRoot });
  if (!readTarget) {
    return null;
  }

  const decodedPath = localFileSourceToPath(source, { decodePlainPath: true });
  const decodedTarget =
    path === decodedPath
      ? null
      : resolveFilePreviewReadTarget({ path: decodedPath, workspaceRoot });
  return decodedTarget
    ? { kind: "file_rpc", ...readTarget, decodedTarget }
    : { kind: "file_rpc", ...readTarget };
}
