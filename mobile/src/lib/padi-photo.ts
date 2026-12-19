import { Platform } from "react-native";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import type { ImagePickerAsset } from "expo-image-picker";
import { padiJpeg } from "./padi";

function cleanup(uri: string, source: string) {
  if (!uri || uri === source) return;
  try {
    if (Platform.OS === "web" && uri.startsWith("blob:")) URL.revokeObjectURL(uri);
    else if (Platform.OS !== "web" && uri.startsWith("file:")) new File(uri).delete();
  } catch {
    /* The system may already have cleared this cache file. */
  }
}

export async function preparePadiPhoto(asset: ImagePickerAsset, face = false) {
  // Decode one photo once. Reuse the progressively smaller bitmap and release
  // every native reference before processing the next item in a multi-pick.
  const context = ImageManipulator.manipulate(asset.uri);
  let edge = Math.max(asset.width, asset.height);
  const stages = face
    ? ([
        [320, 0.77],
        [240, 0.63],
        [160, 0.5],
      ] as const)
    : ([
        [840, 0.76],
        [640, 0.68],
        [500, 0.59],
        [360, 0.5],
        [240, 0.45],
      ] as const);
  try {
    for (const [bound, compress] of stages) {
      if (!edge || edge > bound) {
        context.resize(asset.width > asset.height ? { width: bound } : { height: bound });
        edge = bound;
      }
      const rendered = await context.renderAsync();
      try {
        // File.base64 reads the already encoded JPEG and avoids a second
        // compression pass and byte buffer on Android.
        const saved = await rendered.saveAsync({
          format: SaveFormat.JPEG,
          compress,
          base64: Platform.OS !== "android",
        });
        try {
          const bytes =
            saved.base64 ||
            (Platform.OS !== "web" && saved.uri.startsWith("file:")
              ? await new File(saved.uri).base64()
              : "");
          const encoded = padiJpeg(bytes);
          if (encoded) return encoded;
        } finally {
          cleanup(saved.uri, asset.uri);
        }
      } finally {
        if (Platform.OS === "web") cleanup((rendered as { uri?: string }).uri ?? "", asset.uri);
        rendered.release();
      }
    }
  } finally {
    context.release();
  }
  throw Error("Couldn’t compress this image. Choose another photo.");
}
