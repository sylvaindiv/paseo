import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import {
  ImageManipulator,
  type ImageManipulatorContext,
  type ImageRef,
  SaveFormat,
} from "expo-image-manipulator";
import {
  centeredProjectIconCrop,
  type PrepareProjectIcon,
  PROJECT_ICON_SIZE,
  ProjectIconImageError,
  projectIconUpload,
} from "./prepare-project-icon.shared";

export const prepareProjectIcon: PrepareProjectIcon = async (bytes) => {
  const file = new File(Paths.cache, `project-icon-${randomUUID()}.img`);
  let context: ImageManipulatorContext | undefined;
  let original: ImageRef | undefined;
  let cropContext: ImageManipulatorContext | undefined;
  let cropped: ImageRef | undefined;
  let exported: File | undefined;

  try {
    file.create();
    file.write(bytes);
    context = ImageManipulator.manipulate(file.uri);
    original = await context.renderAsync();
    cropContext = ImageManipulator.manipulate(original);
    cropped = await cropContext
      .crop(centeredProjectIconCrop(original.width, original.height))
      .resize({ width: PROJECT_ICON_SIZE, height: PROJECT_ICON_SIZE })
      .renderAsync();
    const result = await cropped.saveAsync({ format: SaveFormat.PNG, base64: true });
    exported = new File(result.uri);
    return projectIconUpload(result.base64 ?? "");
  } catch (error) {
    throw new ProjectIconImageError("Couldn't load image", { cause: error });
  } finally {
    cropped?.release();
    cropContext?.release();
    original?.release();
    context?.release();
    if (exported?.exists) exported.delete();
    if (file.exists) file.delete();
  }
};
