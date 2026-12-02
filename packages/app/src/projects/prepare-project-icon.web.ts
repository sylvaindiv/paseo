import {
  centeredProjectIconCrop,
  type PrepareProjectIcon,
  PROJECT_ICON_MIME_TYPE,
  PROJECT_ICON_SIZE,
  ProjectIconImageError,
  projectIconUpload,
} from "./prepare-project-icon.shared";

export const prepareProjectIcon: PrepareProjectIcon = async (bytes, mimeType) => {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
  try {
    const image = new Image();
    // Chromium can defer decode() until a hidden Electron window is visible.
    await new Promise<void>((resolve, reject) => {
      image.addEventListener("load", () => resolve(), { once: true });
      image.addEventListener("error", () => reject(new Error("Image did not load")), {
        once: true,
      });
      image.src = url;
    });
    const crop = centeredProjectIconCrop(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = PROJECT_ICON_SIZE;
    const context = canvas.getContext("2d");
    if (!context || crop.width === 0) throw new Error("Image has no drawable area");
    context.drawImage(
      image,
      crop.originX,
      crop.originY,
      crop.width,
      crop.height,
      0,
      0,
      PROJECT_ICON_SIZE,
      PROJECT_ICON_SIZE,
    );
    return projectIconUpload(canvas.toDataURL(PROJECT_ICON_MIME_TYPE).split(",")[1] ?? "");
  } catch (error) {
    throw new ProjectIconImageError("Couldn't load image", { cause: error });
  } finally {
    URL.revokeObjectURL(url);
  }
};
