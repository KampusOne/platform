import { useState } from "react";
import { Pressable } from "react-native";
import { MediaImage } from "./media-image";
import { ImageViewer } from "./image-viewer";
import { postPreviewAspect } from "@/src/lib/video-source";

const dimensions = new Map<string, number>();
export function PostImage({ uri, label = "Post attachment", initialAspect }: { uri: string; label?: string; initialAspect?:number|undefined }) {
  const [known, setKnown] = useState<{ url: string; ratio: number }>();
  const aspect = postPreviewAspect(initialAspect || (known?.url === uri ? known.ratio : dimensions.get(uri)));
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`View ${label.toLowerCase()}`} onPress={(event) => { event.stopPropagation(); setOpen(true); }} style={{ marginTop: 8 }}>
      <MediaImage uri={uri} accessibilityLabel={label} resizeMode="cover"
        onLoad={({nativeEvent: {source}}) => {
          // Reuse the decoder's dimensions for legacy posts instead of a second network probe.
          if (initialAspect || !source?.height || !source.width) return;
          const ratio = source.width / source.height;
          if (dimensions.size >= 200) dimensions.delete(dimensions.keys().next().value!);
          dimensions.set(uri, ratio);
          setKnown({ url: uri, ratio });
        }}
        style={{ width: "100%", aspectRatio: aspect, maxHeight: 440, borderRadius: 15 }} />
    </Pressable>
    <ImageViewer uri={open ? uri : null} label={label} downloadable onClose={() => setOpen(false)} />
  </>;
}
