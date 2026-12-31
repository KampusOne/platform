import { Ionicons } from "@expo/vector-icons";
import { MediaPreview, type MediaPlaybackMode, type MediaPlaybackHandle } from "./media-preview";
import { useRef, useState } from "react";
import { FlatList, Pressable, View, useWindowDimensions } from "react-native";
import { postPreviewAspect, visibleSlide } from "@/src/lib/video-source";
import { useAppearance } from "@/src/lib/appearance";
import type { FeedMediaItem } from "@/src/lib/feed-social";
import { MediaImage } from "./media-image";
import { ImageViewer } from "./image-viewer";

const gap = 8;

type Props = {
  items: FeedMediaItem[];
  postId: string;
  playbackMode: MediaPlaybackMode;
  suspended: boolean;
  watermark?: string | undefined;
  onPlaybackHandle?: ((handle:MediaPlaybackHandle|null)=>void) | undefined;
  onWatch?: ((seconds:number,duration:number)=>void) | undefined;
  onOpen: (state:{position:number;muted:boolean;mediaIndex:number})=>void;
};
export function PostMediaSlider({ items,postId,playbackMode,suspended,watermark,onPlaybackHandle,onWatch,onOpen }: Props) {
  const { width } = useWindowDimensions();
  const { theme } = useAppearance();
  const [active, setActive] = useState(0);
  const list = useRef<FlatList<FeedMediaItem>>(null);
  const current = useRef(0);
  const [viewer, setViewer] = useState<string | null>(null);
  const [measured, setMeasured] = useState(0);
  // Fit the post column, including nested/quoted cards, with a small hint of
  // the next item. The final resting offset is an exact multiple of the step.
  const column = measured || Math.max(100, width - 80);
  const slideWidth = Math.max(1, column - 22);
  const step = slideWidth + gap;
  const select = (x: number) => {
    const index = visibleSlide(x, step, items.length);
    if (current.current === index) return;
    current.current = index;
    setActive(index);
  };
  const first = items[0];
  const ratio = first?.width && first.height ? first.width / first.height : 1;
  const slideHeight = Math.min(355, slideWidth / postPreviewAspect(ratio));

  if (!items.length) return null;

  return (
    <View style={{ marginTop: 8 }} onLayout={event => setMeasured(Math.round(event.nativeEvent.layout.width))}>
      <FlatList
        key={column}
        ref={list}
        nestedScrollEnabled
        directionalLockEnabled
        removeClippedSubviews={false}
        extraData={active}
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
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => select(nativeEvent.contentOffset.x)}
        onScrollEndDrag={({ nativeEvent }) => select(nativeEvent.contentOffset.x)}
        onMomentumScrollEnd={({ nativeEvent }) => select(nativeEvent.contentOffset.x)}
        snapToAlignment="start"
        disableIntervalMomentum
        contentContainerStyle={{ gap, paddingRight: 22 }}
        renderItem={({ item, index }) => item.type?.startsWith("video/") ? (
          <View style={{ width:slideWidth,height:slideHeight,borderRadius:15,overflow:"hidden",backgroundColor:theme.surface }}>
            {index === active ? (
              <MediaPreview video url={item.url}
                label={`Video ${index + 1} of ${items.length}`}
                playbackMode={playbackMode}
                playbackKey={`${postId}:${index}`}
                frameHeight={slideHeight}
                initialAspect={item.width && item.height ? item.width/item.height : undefined}
                onWatch={onWatch}
                onPlaybackHandle={onPlaybackHandle}
                suspended={suspended || Boolean(viewer)}
                onOpen={state => onOpen({...state,mediaIndex:index})}
                {...(watermark ? {watermark} : {})}
              />
            ) : (
              <Pressable accessibilityRole="button" accessibilityLabel={`Show video ${index+1}`}
                onPress={event => {
                  event.stopPropagation();
                  list.current?.scrollToOffset({ offset:index * step, animated:true });
                }} style={{flex:1,justifyContent:"center",alignItems:"center"}}>
                <Ionicons name="play-circle-outline" color={theme.textMuted} size={32} />
              </Pressable>
            )}
          </View>
        ) : (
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
      <View style={{ flexDirection: "row", justifyContent: "center" }}>
        {items.map((item, i) => <Pressable key={i} accessibilityRole="button"
          accessibilityState={{selected:i===active}}
          accessibilityLabel={`Show ${item.type.startsWith("video/") ? "video" : "picture"} ${i+1} of ${items.length}`}
          onPress={event => {
            event.stopPropagation();
            list.current?.scrollToOffset({ offset:i * step, animated:true });
          }} style={{height:28, width:28, justifyContent:"center", alignItems:"center"}}>
          <View style={{
            height: 5, width: active === i ? 18 : 5, borderRadius: 3,
            backgroundColor: active === i ? theme.accentText : theme.border,
          }}/>
        </Pressable>)}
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
