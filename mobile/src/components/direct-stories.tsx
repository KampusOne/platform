import {StoryCaption} from "./story-caption";
import { orderedStories, viewedSegments, storyAudioFields } from "@/src/lib/story-tray";
import { useReplayUri } from "@/src/lib/media-replay";
import { openingMedia, openingStory, prepareStory, warmStory } from "@/src/lib/story-session";
import { StoryStylePicker, textFaces, type Soundtrack } from "./story-style";
import { originalStyle, storyCanvas, storyFontSize, type Presentation } from "@/src/lib/story-appearance";
import { queuePublication } from "@/src/lib/publishing";
import { requestPhotoEdit } from "@/src/lib/photo-edit-session";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Image, Pressable, StyleSheet, Text, TextInput, View, KeyboardAvoidingView, useWindowDimensions } from "react-native";
import { StoryViewer, StoryVideo } from "./story-viewer";
import { useReducedMotionPreference } from "./visual-system";
import { compactPostVideo, getPostVideoDurationMs } from "@/src/lib/post-video-processing";
import { requestVideoEdit } from "@/src/lib/video-edit-session";
import { uploadMessageFile } from "@/src/lib/message-upload";
import { SafeAreaView } from "react-native-safe-area-context";
import {StoryCelebration} from "./story-celebration";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { KeyboardModal as Modal, KeyboardScrollView as ScrollView } from "./keyboard-viewport";
import { ProfileAvatar } from "./profile-avatar";
import { api, ApiError } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { prepareJpeg } from "@/src/lib/uploads";
import { getDeviceCacheRevision, onDeviceCacheReset, readCache, writeCache, isDeviceCacheOwner } from "@/src/lib/device-cache";

export type Story = {
  photo: boolean;
  duration_ms: number | null;
  previewUrl?: string;
  previewUntil?: number;
  localExpiry?: number;
  ownText?: string;
  ownStyle?: Presentation;
  ownPalette?: Presentation["background"];
  seen: boolean;
  liked: boolean;
  id: string;
  author_id: string;
  display_name: string;
  profile_image_url: string | null;
  kind: "STORY" | "MILESTONE";
  created_at: string;
  expires_at: string;
};
type Attachment = { video: boolean; uri: string; uploadId: string; width: number; height: number; durationMs?: number };
type StoryList = { stories: Story[]; serverTime: number };
const storyError = (caught: unknown) => {
  if (caught instanceof ApiError && caught.status === 404)
    return "The stories service is unavailable. Try again later.";
  if (caught instanceof ApiError && caught.status >= 500)
    return "Stories are temporarily unavailable. Try again shortly.";
  return caught instanceof Error ? caught.message : "Check your connection and try again.";
};
const firstName = (story: Story) => story.display_name.trim().split(/\s+/)[0] || "Student";

type StripProps = {
  userId: string;
  disabled: boolean;
  refresher?: { current: (() => Promise<void>) | null };
};
export function DirectStories(props: StripProps) {
  return <StoryStrip key={props.userId} {...props} />;
}

// Avoid redrawing the tray empty on a quick return. Media and signed URLs
// never leave memory. Only viewed IDs use the scoped, encrypted disk cache.
let hotTray: {owner:string; until:number; offset:number; rows:Story[]} | undefined;
const retryReceipt = new Set<string>();
onDeviceCacheReset(() => { hotTray=undefined; retryReceipt.clear(); });
function recordView(id:string) {
  const revision = getDeviceCacheRevision();
  retryReceipt.delete(id);
  void api("/v1/stories/" + id + "/view",{method:"PUT",body:"{}"}).catch(() => {
    if (revision === getDeviceCacheRevision()) retryReceipt.add(id);
  });
}
function StoryRing({items,children}:{items:Story[] | undefined; children:React.ReactNode}) {
  const {styles}=useThemeStyles(createStyles);
  if (!items?.length) return <View style={styles.ring}>{children}</View>;
  const watched=items.every(item=>item.seen);
  return <LinearGradient start={{x:0,y:0}} end={{x:1,y:1}}
    colors={watched ? ["#B9B5B2","#B9B5B2"] : ["#FFE9A2","#FFAD55","#FF7592"]}
    style={[styles.ring,{borderWidth:0}]}>
    <View style={{width:60,height:60,borderRadius:30,backgroundColor:"#A33E23",alignItems:"center",justifyContent:"center"}}>
      {children}
    </View>
  </LinearGradient>;
}
function StoryStrip({ userId, disabled, refresher }: StripProps) {
  const { styles } = useThemeStyles(createStyles);
  const reduced = useReducedMotionPreference();
  const revisionAtMount=useRef(getDeviceCacheRevision()).current;
  const [warm] = useState(() => !disabled && hotTray?.owner===userId && hotTray.until>Date.now() ? hotTray : undefined);
  const [stories, setStories] = useState<Story[]>(() => warm?.rows.filter(item => (item.localExpiry ?? 0) > Date.now()) ?? []);
  const [status, setStatus] = useState<"idle" | "ready" | "error">(warm?"ready":"idle");
  const [loadError, setLoadError] = useState("");
  const [composing, setComposing] = useState<"text" | "gallery" | null>(null);
  const params=useLocalSearchParams<{story?:string;days?:string;postId?:string}>();
  const [seed,seedWith]=useState("");
  const [opened, setOpened] = useState("");
  const [viewerShown, setViewerShown] = useState(false);
  const [foreground, setForeground] = useState(false);
  const [offset, setOffset] = useState(warm?.offset ?? 0);
  const [startAuthor, setStartAuthor] = useState(0);
  const version = useRef(0);
  const playingOrder = useRef<string[]>([]);
  const seenHere = useRef(new Set(stories.filter(item=>item.seen).map(item=>item.id)));
  const seenKey="story-seen."+userId;
  useEffect(()=>{
    if (disabled || !isDeviceCacheOwner(userId) || revisionAtMount!==getDeviceCacheRevision()) return;
    if (hotTray?.owner===userId && hotTray.until>Date.now()) hotTray={...hotTray,rows:stories};
  },[stories,userId,disabled,revisionAtMount]);
  const refresh = useCallback(async () => {
    if (disabled) return;
    const current = ++version.current;
    const revision = getDeviceCacheRevision();
    try {
      const [response, receipts] = await Promise.all([
        api<StoryList>("/v1/stories?preview=1", { cache: "no-store" }),
        readCache<string[]>(seenKey).catch(()=>null),
      ]);
      if (current !== version.current || revision !== getDeviceCacheRevision()) return;
      const receivedAt = Date.now();
      const serverTime = Number.isFinite(response.serverTime) ? response.serverTime : receivedAt;
      setOffset(serverTime - receivedAt);
      const ids = new Set(response.stories.map(item => item.id));
      if (Array.isArray(receipts)) for (const id of receipts) if(ids.has(id)) seenHere.current.add(id);
      for (const key of retryReceipt) if (!ids.has(key)) retryReceipt.delete(key);
      for (const item of response.stories) {
        if (item.seen) retryReceipt.delete(item.id);
        else if (item.author_id !== userId && retryReceipt.has(item.id)) recordView(item.id);
      }
      for (const key of seenHere.current) if (!ids.has(key)) seenHere.current.delete(key);
      const rows = viewedSegments(response.stories,seenHere.current)
        .filter(item => Date.parse(item.expires_at) > serverTime)
        .map(item => prepareStory(item, serverTime, receivedAt));
      hotTray={owner:userId,rows,offset:serverTime-receivedAt,until:receivedAt+45_000};
      setStories(rows);
      setStatus("ready");
    } catch (caught) {
      if (current === version.current) {
        if (caught instanceof ApiError && [401,403].includes(caught.status)) {
          hotTray=undefined;
          setStories([]);
          setOpened("");
        }
        setLoadError(caught instanceof ApiError && caught.status>0 && caught.status<500 ? storyError(caught) : "Stories offline · Tap to refresh");
        setStatus("error");
      }
    }
  }, [disabled, userId, seenKey]);

  useEffect(() => {
    if (!refresher) return;
    refresher.current = refresh;
    return () => { refresher.current = null; };
  }, [refresher, refresh]);

  useEffect(() => {
    setOpened("");
    setComposing(null);
    seedWith("");
    if (disabled) { setStories([]); setStatus("idle"); }
  }, [userId, disabled]);

  useEffect(()=>{
    if(disabled || !params.story)return;
    const initial=params.story==="streak" && /^[1-9]\d{0,4}$/.test(params.days||"")
      ? params.days+" day study streak"+'\n'+"One day at a time."
      : params.story==="post" && /^[0-9a-f-]{36}$/i.test(params.postId||"")
        ? "From my campus feed\nhttps://kampusone.app/s/post/"+params.postId : "";
    if(initial){seedWith(initial);setComposing("text");router.setParams({story:"",postId:"",days:""});}
  },[params.story,params.postId,params.days,disabled]);

  useFocusEffect(
    useCallback(() => {
      setForeground(!AppState.currentState || AppState.currentState === "active");
      void refresh();
      const listener = AppState.addEventListener("change", (state) => {
        setForeground(state === "active");
        if (state === "active") void refresh();
        else setOpened("");
      });
      return () => {
        version.current++;
        setForeground(false);
        setOpened("");
        listener.remove();
      };
    }, [refresh]),
  );
  useLiveRefresh("/v1/stories", refresh, 90_000, foreground && !disabled);

  // The viewer and strip read from one expiry-aware list, even offline.
  useEffect(() => {
    if (!stories.length) return;
    const next = Math.min(...stories.map((story) => Date.parse(story.expires_at)));
    const timer = setTimeout(
      () => {
        setStories((previous) => previous.filter((item) => Date.parse(item.expires_at) > Date.now() + offset));
      },
      Math.max(0, next - Date.now() - offset) + 20,
    );
    return () => clearTimeout(timer);
  }, [stories, offset]);

  const groups = useMemo(() => orderedStories(stories, userId, opened ? playingOrder.current : undefined),
    [stories, userId, opened]);
  const group = groups.find((items) => items.some((story) => story.id === opened));
  const index = group?.findIndex((item) => item.id === opened) ?? -1;
  const current = group?.[index];

  const self = groups.find(items => items[0]?.author_id === userId);
  useEffect(() => { if (!current) setViewerShown(false); }, [current]);

  // Match the exact story a tap or automatic advance will open.
  useEffect(() => {
    if (disabled || !foreground) return;
    const offset = Math.max(0, startAuthor - (self ? 0 : 1));
    const following = group && group !== self ? groups[groups.indexOf(group) + 1] : undefined;
    const candidates = current ? [group?.[index + 1] ?? openingStory(following)]
      : groups.slice(offset, offset + 3).map(openingStory);
    for (const item of candidates) if (item) warmStory(item, item.author_id === userId);
  }, [groups, group, current, userId, disabled, index, startAuthor, self, foreground]);

  const latest = self?.reduce((a,b)=>Date.parse(b.created_at)>Date.parse(a.created_at)?b:a);
  const authored=storyCanvas(latest?.ownStyle,latest?.ownPalette,false);
  const [failedImage, setFailedImage] = useState("");
  const preview = latest && !latest.duration_ms && !disabled && foreground ? openingMedia(latest) : null;
  const [savedThumb, setSavedThumb] = useState<{ story: string; uri: string }>();
  const image = useReplayUri(preview ?? "", "image", !!preview, latest?.localExpiry);
  const thumbnail = image || (latest && savedThumb?.story === latest.id ? savedThumb.uri : "");
  const open = (items: Story[]) => {
    if (!opened) playingOrder.current = groups.map(group => group[0]!.author_id);
    setOpened(openingStory(items)?.id ?? "");
  };
  if (disabled) return null;
  return (
    <>
      <ScrollView
        horizontal
        onScrollEndDrag={event => setStartAuthor(Math.max(0, Math.floor(event.nativeEvent.contentOffset.x / 81)))}
        onMomentumScrollEnd={event => setStartAuthor(Math.max(0, Math.floor(event.nativeEvent.contentOffset.x / 81)))}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
        style={{ flexGrow: 0, flexShrink: 0 }}
      >
        <View style={styles.tile}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={latest ? self?.every(item=>item.seen) ? "View your story again" : "View your new story" : "Write a story"}
            style={styles.tile}
            onPress={() => (self ? open(self) : setComposing("text"))}
          >
            <StoryRing items={self}>
              {thumbnail && thumbnail !== failedImage ? (
                <Image source={{ uri: thumbnail }} fadeDuration={0} style={styles.thumb}
                  onLoad={() => {
                    if (latest && thumbnail.startsWith("file:")) setSavedThumb({story: latest.id, uri: thumbnail});
                  }}
                  onError={() => setFailedImage(thumbnail)} />
              ) : latest?.duration_ms ? (
                <View style={styles.thumb}>
                  <ProfileAvatar name={latest.display_name} imageUrl={latest.profile_image_url} size={56} />
                  <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", borderRadius: 28, backgroundColor: "#31180E55" }]}>
                    <Ionicons name="play" size={21} color="white" />
                  </View>
                </View>
              ) : latest?.ownText ? (
                <LinearGradient colors={authored.background} start={{x:0,y:0}} end={{x:1,y:1}}
                   style={{width:56,height:56,borderRadius:28,alignItems:"center",overflow:"hidden",padding:7,justifyContent:authored.position}}>
                  <Text numberOfLines={3} style={{color:authored.text,backgroundColor:authored.plate,fontFamily:textFaces[authored.style.face],
                    fontSize:authored.style.size==="large"?11:9,textAlign:"center"}}>{latest.ownText}</Text>
                </LinearGradient>
              ) : latest ? (
                <ProfileAvatar name={latest.display_name} imageUrl={latest.profile_image_url} size={56} />
              ) : (
                <Ionicons name="aperture-outline" size={28} color="white" />
              )}
            </StoryRing>
            <Text style={styles.label}>{latest ? "My story" : "Add story"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add from gallery"
            hitSlop={7}
            style={styles.plus}
            onPress={() => setComposing("gallery")}
          >
            <Ionicons name="add" color="#A8462E" size={18} />
          </Pressable>
        </View>
        {groups
          .filter((items) => items !== self)
          .map((items) => {
            const author = items[0]!;
            return (
              <Pressable
                key={author.author_id}
                accessibilityRole="button"
                style={({pressed}) => [styles.tile, pressed && !reduced && { transform: [{scale: 0.96}] }]}
                accessibilityLabel={`View ${author.display_name}’s story`}
                onPress={() => open(items)}
              >
                <StoryRing items={items}>
                  {items.length > 1 && items.map((item, i) => (
                    <View key={item.id} pointerEvents="none"
                      style={{ position: "absolute", width: 3, height: 64, transform: [{rotate: (360 * i / items.length) + "deg"}] }}>
                      <View style={{ height: 3, backgroundColor: item.seen ? "#989896" : "#A33E23" }} />
                    </View>
                  ))}
                  <ProfileAvatar name={author.display_name} imageUrl={author.profile_image_url} size={56} />
                  {items.some((item) => item.kind === "MILESTONE") && (
                    <View style={styles.star}>
                      <Ionicons name="star" size={12} color="#703313" />
                    </View>
                  )}
                </StoryRing>
                <Text numberOfLines={1} style={styles.label}>
                  {firstName(author)}
                </Text>
              </Pressable>
            );
          })}
        {status === "error" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reload stories"
            style={styles.hint}
            onPress={() => void refresh()}
          >
            <Ionicons name="refresh-outline" color="white" size={17} />
            <Text style={styles.label} numberOfLines={3}>
              {loadError}
            </Text>
          </Pressable>
        ) : (
          !groups.length &&
          status === "ready" && (
            <View style={styles.hint}>
              <Text style={styles.label}>Share a moment with friends.</Text>
            </View>
          )
        )}
      </ScrollView>
      {composing && (
        <StoryComposer
          userId={userId}
          gallery={composing === "gallery"}
          initial={seed} close={() => {seedWith("");setComposing(null);}}
          posted={() => void refresh()}
        />
      )}
      {group && current && (
        <Modal
          visible
          animationType={reduced ? "none" : "fade"}
          statusBarTranslucent
          onShow={() => setViewerShown(true)}
          onRequestClose={() => setOpened("")}
        >
          <StoryViewer
            key={current.id}
            story={current}
            clockOffset={offset}
            jump={direction=>{const person=groups[groups.indexOf(group)+direction]; if(person)open(person);}}
            shown={viewerShown}
            mine={current.author_id === userId}
            index={index}
            count={group.length}
            go={(next) => {
              if (next === group.length && group !== self) {
                const following = groups[groups.indexOf(group) + 1];
                if (following) {
                  open(following);
                  return;
                }
              }
              setOpened(group[next]?.id ?? "");
            }}
            markSeen={(liked) => {
              if (getDeviceCacheRevision()!==revisionAtMount || !isDeviceCacheOwner(userId)) return;
              if (current.author_id!==userId && liked===undefined && !current.seen) recordView(current.id);
              seenHere.current.add(current.id);
              void writeCache(seenKey,[...seenHere.current].slice(-250),86_400_000).catch(()=>undefined);
              setStories((list) =>
                list.map((item) =>
                  item.id === current.id ? { ...item, seen: true, liked: liked ?? item.liked } : item,
                ),
              );
            }}
            deleted={() => {
              setOpened("");
              setStories((list) => list.filter((item) => item.id !== current.id));
              void refresh();
            }}
          />
        </Modal>
      )}
    </>
  );
}

function StoryComposer({
  initial,
  close,
  posted,
  userId,
  gallery,
}: {
  close: () => void;
  posted: () => void;
  userId: string;
  gallery: boolean;
  initial:string;
}) {
  const { styles, theme } = useThemeStyles(createStyles);
  const { width,height } = useWindowDimensions();
  const reduced = useReducedMotionPreference();
  const kind:Story["kind"] = /^\d+ day study streak/.test(initial)?"MILESTONE":"STORY";
  const [body, setBody] = useState(initial);
  const [presentation, setPresentation] = useState<Presentation>(kind==="MILESTONE"?{...originalStyle,background:"lagoon",face:"script",size:"large"}:initial?{...originalStyle,background:"orchid",size:"small"}:originalStyle);
  const [track, setTrack] = useState<Soundtrack | null>(null);
  const [file, setFile] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const input = useRef<TextInput>(null);
  const revision = useRef(getDeviceCacheRevision()).current;
  const active = useRef(true);
  const picked = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const valid = () => active.current && revision === getDeviceCacheRevision();

  async function pick(camera = false) {
    if (locked.current) return;
    locked.current = true;
    setBusy("Choosing media…");
    setError("");
    try {
      if (camera && Platform.OS !== "web") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) throw Error("Allow camera access or choose from your gallery.");
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images", "videos"],
        quality: 1,
        allowsEditing: false,
        videoMaxDuration: 60,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !valid()) return;
      const item = result.assets[0];
      if (!item?.uri) throw Error("Choose another photo or video.");
      setBusy("Preparing preview…");
      const uploadId = Crypto.randomUUID();
      if (item.type === "video" || item.mimeType?.startsWith("video/")) {
        const durationMs = await getPostVideoDurationMs(item.uri, item.duration ?? undefined);
        const clip = {
          uri: item.uri,
          type: item.mimeType ?? "video/mp4",
          name: "story.mp4",
          width: item.width, height: item.height,
          durationMs,
          maxDurationMs: 60_000,
        };
        if (Platform.OS === "web" && (durationMs > 60_000 || clip.type !== "video/mp4"))
          throw Error("Choose an MP4 up to one minute long, or trim the video in the Android app.");
        const edited = durationMs > 60_000 || clip.type !== "video/mp4" ? await requestVideoEdit(clip) : clip;
        if (!edited || !valid()) return;
        if (edited.type !== "video/mp4") throw Error("Choose an MP4 video up to one minute long.");
        if (Platform.OS === "web" && (item.fileSize ?? 0) > 50 * 1024 * 1024 && edited === clip)
          throw Error("Choose a video up to 50 MB.");
        if (valid()) setFile({uri:edited.uri, durationMs:edited.durationMs, width:edited.width ?? item.width, height:edited.height ?? item.height, video:true, uploadId});
      } else {
        const saved = await prepareJpeg(item, 1440, 0.8);
        if (valid()) setFile({ ...saved, video: false, uploadId });
      }
      if (valid() && !file) setPresentation(previous=>({...previous,plate:true,position:"bottom",size:"small"}));
    } catch (caught) {
      setError(storyError(caught));
    } finally {
      setBusy("");
      locked.current = false;
    }
  }

  async function editAttachment() {
    if (!file || locked.current || !valid()) return;
    locked.current = true;
    setBusy("Editing…");
    setError("");
    try {
      const uploadId = Crypto.randomUUID();
      if (file.video) {
        const clip = await requestVideoEdit({
          ...file, name:"story.mp4", type:"video/mp4", durationMs:file.durationMs!, maxDurationMs:60_000,
        });
        if (clip && valid()) setFile({video:true,uri:clip.uri,durationMs:clip.durationMs,width:clip.width ?? file.width,height:clip.height ?? file.height,uploadId});
      } else {
        const image = await requestPhotoEdit("post",file);
        if (image && valid()) setFile({...image,video:false,uploadId});
      }
    } catch (caught) {
      if (valid()) setError(storyError(caught));
    } finally {
      if (valid()) setBusy("");
      locked.current = false;
    }
  }

  const canPost = !busy && Boolean(body.trim() || file);
  function share() {
    if (locked.current || !canPost || !valid()) return;
    locked.current = true;
    setError("");
    try {
      // Freeze this publication before the editor closes. Reuse both IDs if the
      // confirmation is lost. A later composer has its own independent draft.
      const id = Crypto.randomUUID();
      let mediaId: string | undefined;
      queuePublication({
        title: kind === "MILESTONE" ? "Milestone" : "Story",
        async run(progress,signal) {
          const check = () => {
            if (signal.aborted || revision !== getDeviceCacheRevision()) throw Error("Story cancelled.");
          };
          check();
          if (file && !mediaId) {
            const uri = file.video ? await compactPostVideo(file,60_000) : file.uri;
            check();
            progress(0.08);
            mediaId = await uploadMessageFile(userId,{
              uri,localId:file.uploadId,name:file.video?"story.mp4":"story.jpg",mimeType:file.video?"video/mp4":"image/jpeg",
            },fraction=>progress(0.08+fraction*0.82),"message",undefined,signal,undefined,"story");
          }
          check();
          const data = {
            id, kind, body:body.trim(), mediaId, video:file?.video || undefined,
            ...storyAudioFields(track),
          };
          const palette = ["paper","mint","sky","apricot"].includes(presentation.background) ? presentation.background : undefined;
          const post = (payload:object) => api("/v1/stories",{method:"POST",signal,body:JSON.stringify(payload)});
          try {
            await post({...data,palette,presentation});
          } catch (error) {
            // Older servers validate a strict body. Never silently strip a
            // custom design or soundtrack, or retry a possibly committed post.
            if (!(error instanceof ApiError && error.status===400 && error.code==="BAD_REQUEST" &&
                (error.details?.fields || error.message.includes("missing or invalid")))) throw error;
            check();
            if (track && typeof track !== "string")
              throw Error("The server couldn’t save this song and caption together. Your story is still in the queue.");
            const classic = file ? !body.trim() || (presentation.position==="bottom" && presentation.plate &&
              presentation.size==="small" && presentation.face==="bold" && presentation.ink==="auto")
              : presentation.position==="middle" && !presentation.plate && presentation.size==="medium" &&
                presentation.face==="bold" && presentation.ink==="auto";
            if (!palette || !classic || presentation.x != null || presentation.y != null || presentation.zoom != null) throw Error("This story design needs the updated story service. Retry after the update.");
            try {
              await post({...data,palette:palette==="paper"?undefined:palette});
            } catch (legacyError) {
              if ((track || palette!=="paper") && legacyError instanceof ApiError && legacyError.status===400)
                throw Error("Music and colours need the updated story service. Your story hasn't been posted.");
              throw legacyError;
            }
          }
        },
        onSuccess:posted,
      });
      close();
    } catch (caught) {
      locked.current = false;
      setError(storyError(caught));
    }
  }

  const canvas = storyCanvas(presentation,null,!!file);
  const button = (label:string, icon:keyof typeof Ionicons.glyphMap, action:()=>void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!!busy} onPress={action}
      style={({pressed})=>[styles.tool,pressed && {opacity:0.6}]}>
      <Ionicons name={icon} color={theme.text} size={21}/>
    </Pressable>
  );
  return (
    <Modal visible animationType={reduced ? "none" : "slide"} onRequestClose={()=>{if(!busy)close();}}
      onShow={()=>{
        if (gallery && !picked.current) {picked.current=true; void pick();}
      }}>
      <KeyboardAvoidingView style={{flex:1,backgroundColor:theme.surface}} behavior={Platform.OS==="ios"?"padding":undefined}>
        <SafeAreaView style={styles.full}>
          <View style={styles.toolbar}>
            {button("Close story editor","close",close)}
            <Text style={{fontFamily:theme.font.bold,color:theme.text,fontSize:17,flex:1,textAlign:"center"}}>Your story</Text>
            <Pressable accessibilityRole="button" accessibilityState={{disabled:!canPost}} disabled={!canPost}
              style={[styles.share,!canPost&&{opacity:0.46}]} onPress={share}>
              <Text style={styles.shareText}>Share</Text>
            </Pressable>
          </View>
          <LinearGradient colors={canvas.background} start={{x:0,y:0}} end={{x:1,y:1}} style={styles.canvas}>
            {kind==="MILESTONE" && <StoryCelebration/>}
            {file && (file.video ? <StoryVideo uri={file.uri} paused={!!busy} preview /> :
              <Image source={{uri:file.uri}} style={StyleSheet.absoluteFill} resizeMode="contain" fadeDuration={0}/>)}
            <Pressable accessibilityLabel="Add story text" onPress={()=>input.current?.focus()} style={StyleSheet.absoluteFill}/>
            <StoryCaption value={presentation} change={setPresentation}>
              <TextInput ref={input} multiline maxLength={400} value={body} onChangeText={setBody}
                placeholder={file?"Add a caption…":kind==="STORY"?"Tap to type":"What are you celebrating?"}
                placeholderTextColor={file ? canvas.text : canvas.secondary} accessibilityLabel="Story text"
                selectionColor="#6CACFF" textAlign="center" textAlignVertical="center"
                style={{fontFamily:textFaces[presentation.face],fontSize:storyFontSize(presentation,body.length,width,height),
                  color:canvas.text,textAlign:"center",maxHeight:"100%",maxWidth:"100%",minWidth:112,minHeight:48,paddingVertical:7,paddingHorizontal:12,
                  borderRadius:12,backgroundColor:canvas.plate}}/>
            </StoryCaption>
            {!!busy && <Text accessibilityLiveRegion="polite" style={[styles.detail,{color:canvas.ink,padding:10}]}>{busy}</Text>}
          </LinearGradient>
          <View style={styles.tools}>
            {button("Choose from gallery","images-outline",()=>void pick())}
            {button("Take a photo or video","camera-outline",()=>void pick(true))}
            {file && Platform.OS!=="web" && button(file.video?"Trim video":"Crop photo",file.video?"cut-outline":"crop-outline",()=>void editAttachment())}
            {file && button("Remove attachment","trash-outline",()=>{setFile(null);setPresentation(prev=>({...prev,plate:false,position:"middle"}));})}
            <View style={{flex:1}}/>
            <Text style={{fontSize:12,color:theme.textMuted}}>Drag text · Pinch to resize</Text>
          </View>
          <StoryStylePicker value={presentation} track={track} disabled={!!busy} onChange={setPresentation} onTrack={setTrack}/>
          {error ? <Text accessibilityRole="alert" style={[styles.detail,{color:theme.error}]}>{error}</Text> :
            null}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    strip: { paddingHorizontal: 16, paddingVertical: 6, gap: 11, alignItems: "center" },
    tile: { alignItems: "center", width: 70, gap: 6 },
    ring: {
      width: 64,
      height: 64,
      borderRadius: 32,
      borderWidth: 2,
      borderColor: "#ffdbbf",
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: "#ffffff12",
    },
    thumb: { width: 56, height: 56, borderRadius: 28 },
    plus: {
      position: "absolute",
      right: 0,
      top: 40,
      backgroundColor: "#fff",
      borderWidth: 2,
      borderColor: "#A8462E",
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
    },
    star: { position: "absolute", bottom: 0, right: 0, backgroundColor: "#ffd5a5", padding: 4, borderRadius: 12 },
    hint: { width: 185, gap: 5, alignItems: "flex-start" },
    label: { color: "#fff", fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 },
    full: { flex: 1 },
    toolbar: { paddingHorizontal: 12, paddingVertical: 7, alignItems: "center", flexDirection: "row", gap: 6 },
    name: { fontFamily: theme.font.displayStrong, color: theme.text, fontSize: 22, flex: 1 },
    share: { backgroundColor: theme.deepBrand, paddingVertical: 11, paddingHorizontal: 20, borderRadius: 30 },
    shareText: { fontFamily: theme.font.bold, color: "#fff" },
    canvas:{flex:1,marginHorizontal:10,overflow:"hidden",borderRadius:24,borderWidth:StyleSheet.hairlineWidth,borderColor:theme.border},
    tools:{flexDirection:"row",alignItems:"center",paddingHorizontal:14,gap:4,paddingTop:6},
    tool:{width:42,height:42,justifyContent:"center",alignItems:"center",borderRadius:21,backgroundColor:theme.surfaceMuted},
    detail:{fontSize:11,lineHeight:15,fontFamily:theme.font.medium,textAlign:"center",color:theme.textMuted,paddingVertical:5,paddingHorizontal:12},
  });
