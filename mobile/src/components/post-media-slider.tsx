import { useState } from "react";
import { FlatList, Pressable, View, useWindowDimensions } from "react-native";
import { postPreviewAspect } from "@/src/lib/video-source";
import { useAppearance } from "@/src/lib/appearance";
import type { FeedMediaItem } from "@/src/lib/feed-social";
import { MediaImage } from "./media-image";
import { ImageViewer } from "./image-viewer";

const gap = 8;

export function PostMediaSlider({ items }: { items: FeedMediaItem[] }) {
  const { width } = useWindowDimensions();
  const { theme } = useAppearance();
  const [active, setActive] = useState(0);
  const [viewer, setViewer] = useState<string | null>(null);
  const [measured, setMeasured] = useState(0);
  // Fit the post column, including nested/quoted cards, with a small hint of
  // the next item. The final resting offset is an exact multiple of the step.
  const column = measured || Math.max(100, width - 80);
  const slideWidth = Math.max(1, column - 22);
  const step = slideWidth + gap;
  const select = (x: number) => setActive(Math.max(0, Math.min(items.length - 1, Math.round(x / step))));
  const first = items[0];
  const ratio = first?.width && first.height ? first.width / first.height : 1;
  const slideHeight = Math.min(355, slideWidth / postPreviewAspect(ratio));

  if (!items.length) return null;

  return (
    <View style={{ marginTop: 8 }} onLayout={event => setMeasured(Math.round(event.nativeEvent.layout.width))}>
      <FlatList
        key={width}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        initialScrollIndex={Math.min(items.length - 1, active)}
        getItemLayout={(_, index) => ({length: slideWidth, offset: index * step, index})}
        horizontal
        data={items}
        keyExtractor={(item, index) => `${item.url}:${index}`}
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={step}
        onScrollEndDrag={({ nativeEvent }) => select(nativeEvent.targetContentOffset?.x ?? nativeEvent.contentOffset.x)}
        onMomentumScrollEnd={({ nativeEvent }) => select(nativeEvent.contentOffset.x)}
        snapToAlignment="start"
        disableIntervalMomentum
        contentContainerStyle={{ gap, paddingRight: 22 }}
        renderItem={({ item, index }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View post image ${index + 1} of ${items.length}`}
            onPress={(event) => {
              event.stopPropagation();
              setViewer(item.url);
            }}
            style={{ width: slideWidth }}
          >
            <MediaImage
              uri={item.url}
              accessibilityLabel={`Post image ${index + 1} of ${items.length}`}
              resizeMode="cover"
              style={{ width: slideWidth, height: slideHeight, borderRadius: 15 }}
            />
          </Pressable>
        )}
      />
      <View pointerEvents="none" style={{ flexDirection: "row", justifyContent: "center", gap: 5, marginTop: 7 }}>
        {items.map((_, i) => <View key={i} style={{
          height: 4, width: active === i ? 15 : 4, borderRadius: 3,
          backgroundColor: active === i ? theme.accentText : theme.border,
        }} />)}
      </View>
      <ImageViewer
        uri={viewer}
        label="Post image"
        downloadable
        onClose={() => setViewer(null)}
      />
    </View>
  );
}
