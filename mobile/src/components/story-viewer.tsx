import { useAuth } from "@/src/auth/auth-context";
import { inboxPreview, peekDirect } from "@/src/lib/inbox-session";
import { liveReads } from "@/src/lib/live-updates";
import { useToast } from "./toast";
import { authorStep, knownReplyThread, storyAge } from "@/src/lib/story-tray";
import {StoryCelebration} from "./story-celebration";
import {router} from "expo-router";
import { LikeHeart } from "./like-heart";
import {StoryCaption} from "./story-caption";
import { randomUUID } from "expo-crypto";
import { useReplayUri } from "@/src/lib/media-replay";
import { FAST_VIDEO_BUFFER_OPTIONS } from "@/src/lib/video-source";
import { loadStory, storyReplyPayload, firstStorySource, storyReady, peekStory, expiresLocally, type Activity, type StoryDetail as Detail } from "@/src/lib/story-session";
import { StoryMusic, textFaces, trackTitle } from "./story-style";
import { storyCanvas, storyFontSize } from "@/src/lib/story-appearance";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  PanResponder, Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { VideoView, useVideoPlayer } from "expo-video";
import { api, ApiError } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { theme } from "@/src/theme";
import { ProfileAvatar } from "./profile-avatar";
import type { Story } from "./direct-stories";

const stillMs = 5_000;
/** A photo or text with a song stays long enough to hear it. */
const songMs = 12_000;

type VideoProps = {
  uri: string;
  paused: boolean;
  preview?: boolean;
  muted?: boolean;
  started?: () => void;
  ended?: () => void;
  failed?: () => void;
  progress?: (seconds: number) => void;
};
export function StoryVideo(props: VideoProps) {
  const callbacks = useRef(props);
  callbacks.current = props;
  const player = useVideoPlayer({ uri: props.uri, contentType: "progressive" }, (p) => {
    // Story grants expire. Limit forward buffering instead of putting private
    // ranges into the native, process-wide video cache.
    if (!props.preview && Platform.OS !== "web") p.bufferOptions = FAST_VIDEO_BUFFER_OPTIONS;
    p.loop = !!props.preview;
    p.muted = !!props.preview || !!props.muted;
    p.timeUpdateEventInterval = props.preview ? 0 : 0.08;
  });
  useEffect(() => {
    const end = player.addListener("playToEnd", () => callbacks.current.ended?.());
    const status = player.addListener("statusChange", ({ status }) => {
      if (status === "error") callbacks.current.failed?.();
    });
    const clock = player.addListener("timeUpdate", ({ currentTime }) => callbacks.current.progress?.(currentTime));
    if (player.status === "error") callbacks.current.failed?.();
    return () => {
      end.remove();
      status.remove();
      clock.remove();
    };
  }, [player]);
  useEffect(() => {
    player.muted = !!props.preview || !!props.muted;
  }, [props.preview, props.muted, player]);
  useEffect(() => {
    if (props.paused) player.pause();
    else player.play();
  }, [props.paused, player]);
  return (
    <VideoView
      player={player}
      nativeControls={false}
      style={StyleSheet.absoluteFill}
      surfaceType="textureView"
      contentFit="contain"
      onFirstFrameRender={() => props.started?.()}
    />
  );
}

export function StoryViewer({
  story,
  shown,
  mine,
  index,
  count,
  clockOffset=0, go, jump,
  deleted,
  markSeen,
}: {
  story: Story;
  shown: boolean;
  mine: boolean;
  index: number;
  count: number;
  clockOffset?:number;
  jump:(dir: 1 | -1)=>void;
  go: (i: number) => void;
  deleted: () => void;
  markSeen: (liked?: boolean) => void;
}) {
  const {user}=useAuth();
  const toast=useToast();
  const revision = useRef(getDeviceCacheRevision()).current;
  const url = "/v1/stories/" + story.id;
  const [detail, setDetail] = useState<Detail | null>(() => peekStory<Detail>(url));
  const [media, setMedia] = useState(() => firstStorySource(story, detail));
  const [expires, setExpires] = useState(() => detail ? expiresLocally(detail, story.expires_at)
    : story.localExpiry ?? Date.parse(story.expires_at));
  const image = useReplayUri(media ?? "", "image", !!media && !story.duration_ms, expires);
  const [reply, setReply] = useState("");
  const [typing, setTyping] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const [likesOnly, setLikesOnly] = useState(false);
  const intent = useRef({ body: "", id: "" });
  const lock = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [verified, setVerified] = useState(false);
  const [textLaidOut, setTextLaidOut] = useState(false);
  const [decodedUri, setDecodedUri] = useState("");
  const source = story.duration_ms ? media : image;
  const decoded = !!source && decodedUri === source;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [activity, setActivity] = useState<Activity | null>(() => peekStory<Activity>(url + "/viewers"));
  const [sheet, setSheet] = useState<"delete" | "views" | null>(null);
  const [down, setDown] = useState(false);
  const [liking, setLiking] = useState(false);
  const [liked, setLiked] = useState(story.liked);
  const [deleting, setDeleting] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const elapsed = useRef(0);
  const marked = useRef(story.seen);
  const firstSourceFailed = useRef(false);
  const next = useRef(() => go(index + 1));
  const { height, width } = useWindowDimensions();
  next.current = () => go(index + 1);

  // A signed media request and the text read can run concurrently. The worker
  // verifies current visibility on both paths, including each video byte range.
  useEffect(() => {
    let active = true;
    void loadStory<Detail>(url, true)
      .then((result) => {
        if (!active || getDeviceCacheRevision() !== revision) return;
        const until = expiresLocally(result, story.expires_at);
        if (until <= Date.now() || (!result.photoUrl && !result.body?.trim())) {
          setMedia(null);
          setDetail(null);
          setError("This story is no longer available.");
          return;
        }
        setVerified(true);
        setDetail(result);
        setExpires(until);
        setMedia(previous => !result.photoUrl || firstSourceFailed.current ? result.photoUrl : (previous ?? result.photoUrl));
      })
      .catch((caught) => {
        if (!active) return;
        setMedia(null);
        setDetail(null);
        setError(
          caught instanceof ApiError && caught.status === 404
            ? "This story is no longer available."
            : "Couldn't open the story. Check your connection.",
        );
      });
    return () => {
      active = false;
    };
  }, [attempt, url, revision, story.expires_at]);

  function failed() {
    if (!firstSourceFailed.current && (!verified || media !== detail?.photoUrl)) {
      firstSourceFailed.current = true;
      setMedia(verified ? detail?.photoUrl ?? null : null);
      return;
    }
    setError("The attachment couldn’t play. Tap to retry.");
  }

  const [activityRequest, refreshActivity] = useState(0);
  const [paging, setPaging] = useState(false);
  const [activitySource, setActivitySource] = useState(url + "/viewers");
  const activityVersion = useRef(0);
  const [activityFailed, setActivityFailed] = useState(false);
  const activityPath = url + "/viewers" + (likesOnly ? "?likes=1" : "");
  async function morePeople() {
    if (!mine || !activity?.nextCursor || paging || activitySource !== activityPath) return;
    const version = activityVersion.current;
    setPaging(true);
    try {
      const path = activityPath + (likesOnly ? "&" : "?") + "cursor=" + encodeURIComponent(activity.nextCursor);
      const page = await loadStory<Activity>(path, true);
      if (!active.current || version !== activityVersion.current || revision !== getDeviceCacheRevision()) return;
      const existing = new Set(activity.people.map(person => person.viewer_id));
      const people = [...activity.people, ...page.people.filter(person => !existing.has(person.viewer_id))];
      setActivity({ ...page, people });
      setNotice("");
    } catch {
      if (active.current && version === activityVersion.current) setNotice("Couldn’t load more people. Try again.");
    } finally {
      if (active.current && version === activityVersion.current) setPaging(false);
    }
  }
  useEffect(() => {
    if (!mine) return;
    let active = true;
    activityVersion.current++;
    setActivityFailed(false);
    setPaging(false);
    const saved = peekStory<Activity>(activityPath);
    if (saved) { setActivity(saved); setActivitySource(activityPath); }
    void loadStory<Activity>(activityPath, true)
      .then((result) => {
        if (active && revision === getDeviceCacheRevision()) {
          activityVersion.current++;
          setPaging(false);
          setActivity(result);
          setActivitySource(activityPath);
          setNotice("");
        }
      })
      .catch(() => {
        if (active && revision === getDeviceCacheRevision()) setActivityFailed(true);
      });
    return () => {
      active = false;
    };
  }, [mine, activityPath, activityRequest, revision]);

  const track = detail?.song ?? detail?.music ?? detail?.soundtrack;
  const ready = storyReady({ shown, verified, detail, expires, source, decodedUri, textLaidOut, error });
  const paused = down || !!sheet || !!error || typing || sending || !!reply;
  const move=useRef(jump); move.current=jump;
  const swipe=useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture:(_,g)=>Math.abs(g.dx)>12 && Math.abs(g.dx)>1.4*Math.abs(g.dy),
    onPanResponderGrant:()=>setDown(true), onPanResponderTerminate:()=>setDown(false),
    onPanResponderRelease:(_,g)=>{setDown(false);const step=authorStep(g.dx,g.dy);if(step)move.current(step);}
  })).current;
  async function sendReply() {
    const body = reply.trim();
    if (!body || !ready || !detail || mine || lock.current || revision !== getDeviceCacheRevision()) return;
    lock.current = true;
    setSending(true); setReply(""); Keyboard.dismiss();
    setSent(false);
    setNotice("");
    let threadId: string | undefined;
    try {
      if (intent.current.body !== body) intent.current = { body, id: randomUUID() };
      const inbox = user ? peekDirect<{threads:{id:string;user_id?:string;status:string}[]}>(user.id+"."+user.universityId) : undefined;
      const thread = knownReplyThread(inbox?.threads,story.author_id) ??
        (await api<{thread:{id:string;status:string}}>("/v1/messages/threads", {
          method: "POST", body: JSON.stringify({ userId: story.author_id }),
        })).thread;
      // Switching stories after tapping Send must not cancel the submitted reply.
      // A change of account, however, always cancels the pending operation.
      if (revision !== getDeviceCacheRevision()) return;
      if (thread.status !== "ACCEPTED") throw new Error("Accept this chat in Messages before replying.");
      if (expires <= Date.now()) throw Error("This story has expired.");
      threadId=thread.id;
      inboxPreview.stage(threadId,intent.current.id,body,new Date().toISOString());
      const receipt = await api<{message:{id:string}}>("/v1/messages/threads/" + threadId + "/messages", {
        method: "POST",
        body: JSON.stringify(storyReplyPayload(detail,story.id,intent.current)),
      });
      if (revision !== getDeviceCacheRevision()) return;
      if (receipt.message?.id !== intent.current.id) throw Error("Couldn’t confirm your reply. Tap send to retry.");
      inboxPreview.settle(threadId,intent.current.id);
      liveReads.event(["/v1/messages/inbox","/v1/messages/threads/"+threadId]);
      intent.current = { body: "", id: "" };
      if (active.current) setSent(true);
    } catch (error) {
      if (revision !== getDeviceCacheRevision()) return;
      if (threadId) inboxPreview.settle(threadId,intent.current.id,true);
      if (!active.current) toast("Couldn’t confirm your story reply. Check Messages.", "error",()=>router.push("/messages"));
      else {
        setReply(draft => draft || body);
        setNotice(error instanceof Error ? error.message : "Couldn't send this reply. Try again.");
      }
    } finally {
      lock.current = false;
      if (active.current) setSending(false);
    }
  }
  // Stalled media should always offer recovery, without consuming the story timer.
  useEffect(() => {
    if (!detail?.photoUrl || decoded || error) return;
    const timer = setTimeout(() => setError("The attachment took too long to open. Tap to retry."), 20_000);
    return () => clearTimeout(timer);
  }, [detail, decoded, error]);
  useEffect(() => {
    if (marked.current || !ready) return;
    // A fast skip before the first painted frame is not a view.
    const frame = requestAnimationFrame(() => {
      if (!active.current || marked.current || Date.now() >= expires || getDeviceCacheRevision() !== revision) return;
      marked.current = true;
      // DirectStories records this once and retries a failed receipt on refresh.
      markSeen();
    });
    return () => cancelAnimationFrame(frame);
  }, [mine, ready, url, revision, markSeen, expires]);

  useEffect(() => {
    if (!ready || paused || story.duration_ms) return;
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: Math.max(0, (track ? songMs : stillMs) - elapsed.current),
      easing: Easing.linear,
      useNativeDriver: false,
    });
    const start = Date.now();
    animation.start(({ finished }) => {
      if (finished) next.current();
    });
    return () => {
      animation.stop();
      elapsed.current += Math.max(0, Date.now() - start);
    };
  }, [ready, paused, story.duration_ms, progress, track]);

  const onReady = useCallback(() => { if (source) setDecodedUri(source); }, [source]);
  async function toggleLike() {
    if (!ready || liking || getDeviceCacheRevision() !== revision) return;
    const value = !liked;
    setLiking(true);
    setLiked(value);
    setNotice("");
    try {
      await api(url + "/view", { method: "PUT", body: JSON.stringify({ liked: value }) });
      markSeen(value);
    } catch {
      setLiked(!value);
      setNotice("Couldn't save your reaction. Tap the heart to retry.");
    } finally {
      setLiking(false);
    }
  }

  async function remove() {
    if (deleting || getDeviceCacheRevision() !== revision) return;
    setDeleting(true);
    try {
      await api(url, { method: "DELETE" });
      deleted();
    } catch {
      setNotice("Couldn’t delete the story. Please try again.");
      setSheet(null);
    } finally {
      setDeleting(false);
    }
  }

  const hasMedia = story.photo || !!media;
  const { background, dark, ink, secondary, style, text, plate } =
    storyCanvas(detail?.presentation,detail?.palette,hasMedia);
  const panel = dark ? "#211C1A" : "#FFFFFF";
  const tint = dark ? "#FFFFFF1C" : "#4023180A";
  const videoMs = story.duration_ms;
  const sharedPost=detail?.body.match(/https:\/\/kampusone\.app\/s\/post\/([0-9a-f-]{36})(?:\s|$)/i);
  const milestone = story.kind === "MILESTONE";
  const fontSize = storyFontSize(style,detail?.body.length ?? 0,width,height);
  return (
    <LinearGradient
      colors={background} start={{x:0,y:0}} end={{x:1,y:1}}
      style={s.full}
    >
      {milestone && !hasMedia && <StoryCelebration/>}
      {track && <StoryMusic track={track} paused={paused || !ready} />}
      {media && !error && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {!videoMs && image && <Image source={{uri:image}} blurRadius={22} resizeMode="cover" style={[StyleSheet.absoluteFill,{opacity:.55}]}/>}
          {videoMs ? (
            <StoryVideo
              key={media}
              uri={media}
              paused={paused || !shown || !detail}
              muted={!!track}
              started={onReady}
              failed={failed}
              ended={() => next.current()}
              progress={(seconds) => {
                progress.setValue(Math.min(1, (seconds * 1000) / videoMs));
                if (seconds >= 60 && !paused) next.current();
              }}
            />
          ) : image ? (
            <Image
              key={image}
              style={StyleSheet.absoluteFill}
              source={{ uri: image }}
              fadeDuration={0}
              resizeMode="contain"
              onLoad={onReady}
              onError={failed}
            />
          ) : null}
        </View>
      )}
      {hasMedia && <LinearGradient pointerEvents="none" colors={dark?["#100903DB","transparent","transparent","#100903DB"]:["#FFFFFFED","transparent","transparent","#FFFFFFED"]} locations={[0,.25,.78,1]} style={StyleSheet.absoluteFill}/>}
      <KeyboardAvoidingView style={s.full} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <SafeAreaView style={s.full} pointerEvents="box-none">
        <View style={s.tracks}>
          {Array.from({ length: count }, (_, i) => (
            <View key={i} style={[s.track, { backgroundColor: dark ? "#FFFFFF40" : "#40231825" }]}>
              <Animated.View
                style={[
                  s.bar, { backgroundColor: dark ? "#FFD8BF" : "#A54329" },
                  {
                    width:
                      i < index
                        ? "100%"
                        : i > index
                          ? "0%"
                          : progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
                  },
                ]}
              />
            </View>
          ))}
        </View>
        <View style={s.top}>
          <ProfileAvatar name={story.display_name} imageUrl={story.profile_image_url} size={36} />
          <View style={s.full}>
            <Text numberOfLines={1} style={[s.name, { color: ink }]}>
              {mine ? "My story" : story.display_name}
            </Text>
            <Text numberOfLines={1} style={[s.sub, { color: secondary }]}>
              {milestone ? "Milestone · " : ""}
              {storyAge(story.created_at,Date.now()+clockOffset)}
            </Text>
            {track ? (
              <Text numberOfLines={1} style={[s.sub, { color: secondary }]}>
                ♫ {trackTitle(track)} · {typeof track === "string" ? "KampusOne" : track.artist}
              </Text>
            ) : null}
          </View>
          {mine && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete story"
              onPress={() => setSheet("delete")}
              style={s.icon}
            >
              <Ionicons name="trash-outline" size={20} color={ink} />
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close story"
            onPress={() => go(-1)}
            style={s.icon}
          >
            <Ionicons name="close" size={28} color={ink} />
          </Pressable>
        </View>
        <View style={s.full}>
          {!error && !!detail?.body && (
            <StoryCaption value={style}>
              {milestone && !hasMedia && <Ionicons name="trophy-outline" color={ink} size={37} />}
              <Text
                onLayout={() => setTextLaidOut(true)}
                adjustsFontSizeToFit
                numberOfLines={24}
                style={[
                  s.body, { color:text, fontSize, fontFamily:textFaces[style.face], backgroundColor:plate,
                    paddingHorizontal:12, paddingVertical:7, borderRadius:12, maxWidth:"100%", maxHeight:"100%" },
                ]}
              >
                {sharedPost?detail.body.replace(sharedPost[0],"").trim()||"Campus post":detail.body}
              </Text>
            </StoryCaption>
          )}
          <View {...swipe.panHandlers} style={[StyleSheet.absoluteFill, { flexDirection: "row" }]}>
            {[-1, 1].map((step) => (
              <Pressable
                key={step}
                accessibilityRole="button"
                accessibilityLabel={step < 0 ? "Previous story" : "Next story"}
                onPressIn={() => setDown(true)}
                onLongPress={() => setDown(true)}
                delayLongPress={230}
                onPressOut={() => setDown(false)}
                onPress={() => go(index + step)}
                style={{ flex: step < 0 ? 1 : 2 }}
              />
            ))}
          </View>
          {sharedPost && !error && <Pressable accessibilityRole="link" onPress={()=>{go(-1); router.push({pathname:"/post",params:{id:sharedPost[1]!}});}}
            style={{position:"absolute",bottom:"15%",alignSelf:"center",borderRadius:30,paddingHorizontal:20,paddingVertical:14,backgroundColor:"#fff",flexDirection:"row",alignItems:"center",gap:8}}>
            <Ionicons name="newspaper-outline" size={18} color="#5E3226"/><Text style={{color:"#5E3226",fontWeight:"700"}}>Open post</Text>
          </Pressable>}
          {!!error && (
            <Pressable
              accessibilityRole="button"
              style={s.retry}
              onPress={() => {
                firstSourceFailed.current = false;
                elapsed.current = 0;
                progress.setValue(0);
                setError("");
                setMedia(null);
                setDetail(null);
                setDecodedUri("");
                setVerified(false);
                setTextLaidOut(false);
                setAttempt((i) => i + 1);
              }}
            >
              <Ionicons name="refresh" color={ink} size={23} />
              <Text style={[s.copySmall, {color: ink}]}>{error}</Text>
            </Pressable>
          )}
        </View>
        {!!notice && (
          <Text accessibilityRole="alert" style={[s.copySmall, { color: ink, backgroundColor: panel, borderRadius: 12, padding: 8, marginHorizontal: 24 }]}>
            {notice}
          </Text>
        )}
        <View style={s.footer}>
          {mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View story activity"
              style={[s.stats, {backgroundColor: tint}]}
              onPress={() => {
                setLikesOnly(false);
                setSheet("views");
                refreshActivity((value) => value + 1);
              }}
            >
              <Ionicons name="eye-outline" color={ink} size={21} />
              <Text style={[s.name, { color: ink }]}>{activity?.views ?? "–"}</Text>
              <Ionicons name="heart-outline" color={ink} size={20} />
              <Text style={[s.name, { color: ink }]}>{activity?.likes ?? "–"}</Text>
              <Ionicons name="chevron-up" color={secondary} size={16} />
            </Pressable>
          ) : (
            <>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingLeft: 16, backgroundColor: panel,
              borderColor: dark ? "#FFFFFF42" : "#33251E32", borderWidth: 1, borderRadius: 24, marginRight: 10 }}>
              <TextInput accessibilityLabel="Reply to story" editable={ready && !sending} multiline maxLength={1000}
                value={reply} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
                onChangeText={value => { setReply(value); setSent(false); setNotice(""); }}
                selectionColor="#70ADFF" placeholder={sending ? "Sending…" : sent ? "Sent to Messages" : "Reply to story…"} placeholderTextColor={secondary}
                style={{ flex: 1, minHeight: 46, maxHeight: 112, paddingVertical: 11, fontFamily: theme.font.body, fontSize: 15, color: ink }} />
              {!!reply.trim() && <Pressable accessibilityRole="button" accessibilityLabel="Send private reply" disabled={sending || !ready}
                style={[s.icon, { opacity: sending ? 0.4 : 1 }]} onPress={() => void sendReply()}>
                <Ionicons color={dark?"#FFD8BF":"#A54329"} name="arrow-up-circle" size={35} />
              </Pressable>}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={liked ? "Unlike" : "Like"}
              accessibilityState={{ selected: liked }}
              onPress={() => void toggleLike()}
              style={s.icon}
            >
              <LikeHeart active={Boolean(liked)} size={29} idle={ink} />
            </Pressable>
            </>
          )}
        </View>
        {sheet && (
          <View style={s.overlay}>
            <Pressable
              accessibilityLabel="Dismiss"
              style={StyleSheet.absoluteFill}
              onPress={() => setSheet(null)}
            />
            <SafeAreaView edges={["bottom"]} style={[s.panel, {backgroundColor: panel}]}>
              <View style={s.top}>
                <Text style={[s.title, s.full, {color: ink}]}>
                  {sheet === "views" ? "Story activity" : "Delete this story?"}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setSheet(null)}
                  style={s.icon}
                >
                  <Ionicons name="close" size={23} color={ink} />
                </Pressable>
              </View>
              {sheet === "delete" ? (
                <Pressable disabled={deleting} style={s.delete} onPress={() => void remove()}>
                  <Text style={s.name}>{deleting ? "Deleting…" : "Delete story"}</Text>
                </Pressable>
              ) : (
                <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 16 }}>
                  <View style={{ flexDirection: "row", gap: 12 }}>
                    {([false, true] as const).map(likes => (
                      <Pressable key={String(likes)} accessibilityRole="tab" accessibilityState={{selected: likesOnly === likes}}
                        onPress={() => setLikesOnly(likes)} style={{ minHeight: 42, paddingHorizontal: 16, justifyContent: "center",
                          borderRadius: 16, backgroundColor: likesOnly === likes ? tint : "transparent" }}>
                        <Text style={[s.name, { color: ink }]}>{likes ? "Likes" : "Views"} {likes ? activity?.likes : activity?.views}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {!!notice && <Text accessibilityRole="alert" style={[s.sub, {color: secondary}]}>{notice}</Text>}
                  {activityFailed && <Pressable accessibilityRole="button" onPress={() => refreshActivity(value => value + 1)}
                    style={{ minHeight: 44, paddingHorizontal: 12, alignItems: "center", flexDirection: "row", gap: 9, backgroundColor: tint, borderRadius: 14 }}>
                    <Ionicons name="refresh" size={17} color={ink} />
                    <Text style={[s.sub, { color: ink }]}>Couldn’t refresh activity. Tap to retry.</Text>
                  </Pressable>}
                  {likesOnly && activity?.likes === 0 && <Text style={[s.name, {color: ink}]}>No likes yet.</Text>}
                  {!likesOnly && activity?.views === 0 && <Text style={[s.name, { color: ink }]}>Nobody has seen this story yet.</Text>}
                  {activity?.people.filter(person => !likesOnly || person.liked).map((person) => (
                    <View style={s.viewer} key={person.viewer_id}>
                      <ProfileAvatar name={person.display_name} imageUrl={person.profile_image_url} size={38} />
                      <Text style={[s.name, s.full, { color: ink }]}>{person.display_name}</Text>
                      {person.liked && <Ionicons name="heart" color="#FF8C6E" size={21} />}
                    </View>
                  ))}
                  {activity?.nextCursor && activitySource === activityPath && <Pressable accessibilityRole="button" disabled={paging}
                    onPress={() => void morePeople()} style={{ minHeight: 44, justifyContent: "center", alignItems: "center" }}>
                    <Text style={[s.name, { color: ink }]}>{paging ? "Opening…" : "Show more"}</Text>
                  </Pressable>}
                </ScrollView>
              )}
            </SafeAreaView>
          </View>
        )}
      </SafeAreaView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  full: { flex: 1 },
  tracks: { flexDirection: "row", gap: 3, marginHorizontal: 10, marginTop: 9 },
  track: { flex: 1, height: 3, backgroundColor: "#ffffff4d", borderRadius: 3, overflow: "hidden" },
  bar: { height: 3, backgroundColor: "#fff" },
  top: { flexDirection: "row", gap: 9, alignItems: "center", paddingHorizontal: 15, paddingVertical: 12 },
  icon: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  name: { fontFamily: theme.font.bold, color: "#fff", fontSize: 14 },
  sub: { fontFamily: theme.font.medium, color: "#ffffffd9", fontSize: 12, marginTop: 3 },
  copy: { flex: 1, paddingHorizontal: 20, justifyContent: "center", alignItems: "center", gap: 14 },
  body: {
    color: "white",
    fontFamily: theme.font.displayStrong,
    textAlign: "center",
  },
  copySmall: { fontFamily: theme.font.medium, color: "#fff", fontSize: 14, textAlign: "center" },
  retry: { alignItems: "center", padding: 24, gap: 12, marginTop: "30%" },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingVertical: 12, paddingHorizontal: 20 },
  stats: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 15,
    paddingVertical: 12,
    borderRadius: 25,
    backgroundColor: "#ffffff20",
    marginRight: "auto",
  },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: "#0007", justifyContent: "flex-end" },
  panel: {
    maxHeight: "72%",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: "#201D1C",
    paddingTop: 6,
  },
  title: { fontFamily: theme.font.displayStrong, fontSize: 21, color: "#fff" },
  viewer: { flexDirection: "row", gap: 12, alignItems: "center" },
  delete: { backgroundColor: theme.deepBrand, margin: 18, padding: 15, borderRadius: 25, alignItems: "center" },
});
