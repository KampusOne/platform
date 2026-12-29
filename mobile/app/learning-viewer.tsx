import { useEffect, useRef, useState } from "react";
import { FlatList, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, router } from "expo-router";
import type { TheaterMode } from "@/src/lib/learning-playback";
import { LearningNote } from "@/src/components/learning-note";
import { AudiobookPlayer } from "@/src/components/audiobook-player";
import { useAuth } from "@/src/auth/auth-context";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { api } from "@/src/lib/api";
import { ToolButton } from "@/src/components/toolkit";
import { KeyboardModal } from "@/src/components/keyboard-viewport";
import { LearningDocument } from "@/src/components/learning-document";
import { TutorialStudyWorkspace } from "@/src/components/tutorial-study-workspace";
import { TutorialEngagement,useTutorialEngagement } from "@/src/components/tutorial-engagement";
import { TutorialPlayer } from "@/src/components/tutorial-player";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { VerifiedBadge } from "@/src/components/verified-badge";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useAppearance } from "@/src/lib/appearance";
import { learningMediaUrl } from "@/src/lib/learning-media-url";
import { consumeKiraPlayback } from "@/src/lib/kira-play-intent";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { learningTitle } from "@/src/lib/learning-title";

type Part = { mediaId: string; title: string };
type Resource = {
  cover_url?: string | null;
  id: string;
  title: string;
  description?: string;
  resource_type: string;
  can_access: boolean;
  access_model: string;
  media_object_id: string | null;
  course_code?: string;
  tutor_profile_id?: string;
  tutor_name?: string;
  publisher_name?: string;
  tutor_image_url?: string | null;
  tutor_verified?: boolean;
  parts?: Part[];
};
export default function LearningViewer() {
  const { state, user } = useAuth(),
    { theme } = useAppearance();
  if (state === "authenticated" && user) return <OwnedLearningViewer key={cacheScopeForUser(user)} />;
  return (
    <SafeAreaView
      style={{
        flex: 1,
        backgroundColor: theme.canvas,
        justifyContent: "center",
        alignItems: "center",
        padding: 24,
        gap: 18,
      }}
    >
      {state === "loading" ? (
        <View accessibilityLabel="Opening learning material" style={{ width: "100%", flex: 1 }}>
          <ScreenSkeleton />
        </View>
      ) : (
        <>
          <Text style={{ color: theme.text, fontFamily: theme.font.body }}>
            Sign in to open this material.
          </Text>
          <ToolButton label="Sign in" onPress={() => router.push("/sign-in")} />
        </>
      )}
    </SafeAreaView>
  );
}
function OwnedLearningViewer() {
  const { id, part: initialPart, play } = useLocalSearchParams<{ id: string; part?: string; play?: string }>(),
    { theme } = useAppearance();
  const active = useActiveScreen();
  const { user } = useAuth();
  const verifiedResource=useRef<string|null>(null);
  const [playTicket, setPlayTicket] = useState<string | null>(null);
  useEffect(() => {
    if (user && typeof play === "string" && consumeKiraPlayback(user.id,id,play)) setPlayTicket(play);
  }, [user?.id,id,play]);
  const [mode, setMode] = useState<TheaterMode>("inline");
  const full = mode !== "inline";
  const reducedMotion = useReducedMotionPreference();
  const [resource, setResource] = useState<Resource | null>(null),
    [index, setIndex] = useState(0),
    [playback, setPlayback] = useState<{ url: string; kind: "file" | "embed"; qualities?: number[] } | null>(null);
  const [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [contentsOpen, setContentsOpen] = useState(false);
  useEffect(() => {
    verifiedResource.current=null;
    setResource(null);
    setPlayback(null);
    setMode("inline");
    setIndex(0);
    setError("");
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    setResource(null);
    setPlayback(null);
    if(!active)return ()=>controller.abort();
    setError("");
    void api<{ resource: Resource }>("/v1/student/tutorial-resources/" + id, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setResource(result.resource);
          if (verifiedResource.current!==id && initialPart && result.resource.parts?.[Number(initialPart)])
            setIndex(Number(initialPart));
          verifiedResource.current=id;
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted)
          setError(caught instanceof Error ? caught.message : "This material could not load.");
      });
    return () => controller.abort();
  }, [id, revision, initialPart,active]);
  const parts: Part[] = resource?.parts?.length
    ? resource.parts
    : resource?.media_object_id
      ? [{ mediaId: resource.media_object_id, title: resource.title }]
      : [];
  const part = parts[index],
    video = resource?.resource_type === "VIDEO",
    audio = resource?.resource_type === "AUDIOBOOK";
  const canAccess = active && !!resource && (resource.can_access || resource.access_model === "FREE");
  // The Kira route parameter is only a playback preference. Entitlements and
  // media URLs still come from the authenticated KampusOne resource endpoints.
  const autoPlay = active && !!playTicket && playTicket === play && resource?.can_access === true && index === 0 && revision === 0;
  const engagement=useTutorialEngagement(video&&canAccess&&resource?resource.id:null);
  const title = learningTitle(
      resource?.title,
      video ? "Video lesson" : audio ? "Audiobook" : "Learning material",
    ),
    partTitle = learningTitle(part?.title, parts.length > 1 ? `Lesson ${index + 1}` : title);
  useEffect(() => {
    const controller = new AbortController();
    setPlayback(null);
    if (!active || !resource || !canAccess) return () => controller.abort();
    setError("");
    if (!part?.mediaId) {
      setError("The file is unavailable. Reopen this material or contact the tutor.");
      return () => controller.abort();
    }
    void (async () => {
      const media = video
        ? await api<{ kind: "file" | "embed"; url?: string; qualities?: number[] }>(
            `/v1/tutorial-storage/playback/${part.mediaId}`,
            {
              method: "POST",
              signal: controller.signal,
            },
          )
        : { kind: "file" as const, url: undefined };
      // Newer servers send the address with the first answer.
      const url =
        media.kind === "embed" || ("url" in media && media.url)
          ? media.url
          : (
              await api<{ url: string }>(`/v1/media/${part.mediaId}/access`, {
                method: "POST",
                signal: controller.signal,
              })
            ).url;
      const safeUrl = learningMediaUrl(url, Platform.OS === "web" ? window.location.origin : undefined);
      if (!controller.signal.aborted) setPlayback({ url: safeUrl, kind: media.kind, ...("qualities" in media&&Array.isArray(media.qualities)?{qualities:media.qualities.filter(q=>[480,720,1080].includes(q))}:{}) });
    })().catch((caught) => {
      if (!controller.signal.aborted)
        setError(caught instanceof Error ? caught.message : "The file could not load.");
    });
    return () => controller.abort();
  }, [part?.mediaId, canAccess, video, revision, resource?.id,active]);
  const back = () => (router.canGoBack() ? router.back() : router.replace("/tutorials"));
  const selectPart = (next: number) => {
    if (next === index) {
      setContentsOpen(false);
      return;
    }
    setPlayback(null);
    setError("");
    setIndex(next);
    setContentsOpen(false);
  };
  const tutorName = resource?.tutor_name || resource?.publisher_name || "KampusOne tutor";
  const partRow = (item: Part, n: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open lesson ${n + 1}: ${learningTitle(item.title, `Lesson ${n + 1}`)}`}
      accessibilityState={{ selected: index === n }}
      onPress={() => selectPart(n)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        padding: 16,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: index === n ? theme.deepBrand : theme.border,
        backgroundColor: index === n ? theme.surfaceTint : theme.surface,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 10,
          backgroundColor: theme.surfaceTint,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons
          name={audio ? "headset-outline" : video ? "play" : "document-text-outline"}
          size={18}
          color={theme.deepBrand}
        />
      </View>
      <View style={{ flex: 1, gap: 5 }}>
        <Text style={{ color: theme.textMuted, fontSize: 11, fontFamily: theme.font.medium }}>
          Lesson {n + 1}
        </Text>
        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
          {learningTitle(item.title, `Lesson ${n + 1}`)}
        </Text>
      </View>
      {index === n ? (
        <Ionicons name="checkmark-circle" size={20} color={theme.deepBrand} />
      ) : (
        <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
      )}
    </Pressable>
  );
  const state = error ? (
    <View style={{ gap: 16, padding: 24, alignItems: "center" }}>
      <Ionicons name="cloud-offline-outline" size={32} color={theme.deepBrand} />
      <Text
        accessibilityRole="alert"
        style={{ color: theme.textMuted, fontFamily: theme.font.body, lineHeight: 22, textAlign: "center" }}
      >
        {error}
      </Text>
      <ToolButton secondary label="Try again" onPress={() => setRevision((n) => n + 1)} />
    </View>
  ) : !resource || (canAccess && !playback) ? (
    <View accessibilityLabel="Opening learning material" style={{ width: "100%", flex: 1 }}>
      <ScreenSkeleton />
    </View>
  ) : !canAccess ? (
    <View style={{ padding: 24, gap: 16 }}>
      <Text style={{ color: theme.text, fontFamily: theme.font.body }}>
        Get access to open this material and its lesson files.
      </Text>
      <ToolButton
        label="Get access"
        onPress={() => router.push({ pathname: "/learning-checkout", params: { resourceId: id } })}
      />
    </View>
  ) : null;
  const listening = audio && playback && !state;
  if(!active)return <SafeAreaView style={{flex:1,backgroundColor:theme.canvas}}/>;
  return (
    <SafeAreaView
      edges={full ? [] : ["top", "bottom"]}
      style={{ flex: 1, backgroundColor: full ? "#060606" : theme.canvas }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: listening ? 0 : 1,
          borderBottomColor: theme.border,
          display: full ? "none" : "flex",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={back}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="arrow-back" size={23} color={theme.text} />
        </Pressable>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            numberOfLines={1}
            style={{
              color: theme.text,
              fontFamily: theme.font.displayStrong,
              fontSize: 18,
              textAlign: listening ? "center" : "left",
            }}
          >
            {listening ? "Now playing" : video && parts.length <= 1 ? "Video lesson" : title}
          </Text>
          {!listening && !video && !!resource?.course_code && (
            <Text
              numberOfLines={1}
              style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11 }}
            >
              {resource.course_code} · {audio ? "Audiobook" : "Document"}
            </Text>
          )}
        </View>
        {parts.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Open contents, " + parts.length + " lessons"}
            onPress={() => setContentsOpen(true)}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="list-outline" size={24} color={theme.text} />
          </Pressable>
        ) : listening ? (
          <View style={{ width: 44 }} />
        ) : null}
      </View>
      {state ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>{state}</View>
      ) : (
        playback &&
        (video ? (
          <>
            <View
              accessibilityLabel="Lesson video player"
              style={
                full
                  ? { flex: 1, backgroundColor: "#000" }
                  : { aspectRatio: 16 / 9, width: "100%", minHeight: 180, backgroundColor: "#000" }
              }
            >
              <TutorialPlayer
                key={part?.mediaId}
                {...playback}
                label={partTitle}
                autoPlay={autoPlay}
                onQualifiedView={engagement.qualifiedView}
                {...(playback.qualities?.length?{qualities:playback.qualities}:{} )}
                selectQuality={async(quality,signal)=>{
                  if(!active||!part?.mediaId||!canAccess)throw Error("Reopen this lesson to verify access.");
                  const access=quality==="original"
                    ? await api<{url:string}>(`/v1/media/${part.mediaId}/access`,{method:"POST",cache:"no-store",signal})
                    : await api<{url:string}>(`/v1/tutorial-storage/playback/${part.mediaId}?quality=${quality}`,{method:"POST",cache:"no-store",signal});
                  return learningMediaUrl(access.url,Platform.OS==="web"?window.location.origin:undefined);
                }}
                refreshFile={async signal => {
                  if (!part?.mediaId) throw Error("Open this lesson again.");
                  const access = await api<{url:string}>(`/v1/media/${part.mediaId}/access`, {
                    method: "POST", cache: "no-store", timeoutMs: 8000, signal
                  });
                  return learningMediaUrl(access.url, Platform.OS === "web" ? window.location.origin : undefined);
                }}
                mode={mode}
                setMode={setMode}
                onRetry={() => setRevision((n) => n + 1)}
              />
            </View>
            {(<ScrollView style={{display:full?"none":"flex"}} contentContainerStyle={{ paddingBottom: 92 }}>
                <View style={{ padding: 20, gap: 18 }}>
                  <View style={{ gap: 7 }}>
                    {(parts.length > 1 || !!resource?.course_code) && (
                      <Text
                        style={{ color: theme.accentText, fontFamily: theme.font.semibold, fontSize: 12 }}
                      >
                        {[
                          resource?.course_code,
                          parts.length > 1 ? `Lesson ${index + 1} of ${parts.length}` : null,
                        ]
                          .filter(Boolean)
                          .join("  ·  ")}
                      </Text>
                    )}
                    <Text
                      style={{
                        color: theme.text,
                        fontFamily: theme.font.displayStrong,
                        fontSize: 24,
                        lineHeight: 31,
                      }}
                    >
                      {partTitle}
                    </Text>
                  </View>
                  {resource ? (
                    <Pressable
                      disabled={!resource.tutor_profile_id}
                      accessibilityRole="button"
                      accessibilityLabel={`View tutor ${tutorName}`}
                      onPress={() =>
                        resource.tutor_profile_id &&
                        router.push({
                          pathname: "/student-service",
                          params: { id: resource.tutor_profile_id },
                        })
                      }
                      style={{ flexDirection: "row", alignItems: "center", gap: 11 }}
                    >
                      <ProfileAvatar name={tutorName} imageUrl={resource.tutor_image_url} size={42} />
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11 }}>
                          Your tutor
                        </Text>
                        <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
                          <Text style={{ color: theme.text, fontFamily: theme.font.semibold, flexShrink: 1 }}>
                            {tutorName}
                          </Text>
                          {resource.tutor_verified === true ? (
                            <VerifiedBadge label="Verified tutor" size={14} />
                          ) : null}
                        </View>
                      </View>
                      {resource.tutor_profile_id ? (
                        <Ionicons name="chevron-forward" color={theme.textMuted} size={18} />
                      ) : null}
                    </Pressable>
                  ) : null}
                  {resource?<TutorialEngagement key={resource.id} title={resource.title} resourceId={resource.id} engagement={engagement}/>:null}
                  {resource&&part?<TutorialStudyWorkspace key={resource.id+":"+part.mediaId} resourceId={resource.id} lessonId={part.mediaId} title={partTitle}/>:null}
                  {resource?.description ? (
                    <Text
                      style={{
                        color: theme.textMuted,
                        fontFamily: theme.font.body,
                        fontSize: 14,
                        lineHeight: 22,
                      }}
                    >
                      {resource.description}
                    </Text>
                  ) : null}
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 10,
                      alignItems: "center",
                      padding: 14,
                      backgroundColor: theme.surfaceTint,
                      borderRadius: 14,
                    }}
                  >
                    <Ionicons name="hand-left-outline" color={theme.accentText} size={18} />
                    <Text
                      style={{
                        flex: 1,
                        color: theme.text,
                        fontSize: 12,
                        fontFamily: theme.font.body,
                        lineHeight: 18,
                      }}
                    >
                      Double tap left or right to skip 5 seconds. Hold for 2× speed. Swipe down for portrait or up for
                      landscape.
                    </Text>
                  </View>
                  {parts.length > 1 ? (
                    <View style={{ gap: 12, paddingTop: 8 }}>
                      <Text style={{ color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 20 }}>
                        Course contents
                      </Text>
                      {parts.map((item, n) => (
                        <View key={item.mediaId}>{partRow(item, n)}</View>
                      ))}
                    </View>
                  ) : null}
                </View>
              </ScrollView>
            )}
          </>
        ) : audio ? (
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between", paddingBottom: 24 }}
          >
            <AudiobookPlayer
              key={part?.mediaId}
              url={playback.url}
              autoPlay={autoPlay}
              title={partTitle}
              album={title}
              artist={tutorName}
              cover={resource?.cover_url}
              onRetry={() => setRevision((n) => n + 1)}
              chapter={parts.length > 1 ? "Chapter " + (index + 1) + " of " + parts.length : undefined}
              onPrevious={index > 0 ? () => selectPart(index - 1) : undefined}
              onNext={index + 1 < parts.length ? () => selectPart(index + 1) : undefined}
            />
            <Text
              style={{
                textAlign: "center",
                marginTop: 10,
                color: theme.textMuted,
                fontSize: 12,
                lineHeight: 18,
                fontFamily: theme.font.body,
                paddingHorizontal: 22,
              }}
            >
              Use the skip buttons to move 15 seconds or drag the timeline to any point.
            </Text>
          </ScrollView>
        ) : (
          <View style={{ flex: 1 }}>
            {parts.length > 1 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose document part"
                onPress={() => setContentsOpen(true)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 18,
                  minHeight: 44,
                  backgroundColor: theme.surfaceTint,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12 }}
                >
                  {index + 1} of {parts.length} · {partTitle}
                </Text>
                <Ionicons name="chevron-down" size={16} color={theme.deepBrand} />
              </Pressable>
            )}
            <LearningDocument
              key={part?.mediaId}
              url={playback.url}
              title={partTitle}
              onRefresh={() => setRevision((n) => n + 1)}
            />
          </View>
        ))
      )}
      {!!resource && canAccess && !video && <LearningNote title={title} hidden={full} bottomRight={video} />}
      <KeyboardModal
        visible={contentsOpen}
        transparent
        animationType={reducedMotion ? "none" : "slide"}
        onRequestClose={() => setContentsOpen(false)}
      >
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,.35)" }}>
          <SafeAreaView
            edges={["bottom"]}
            style={{
              maxHeight: "75%",
              backgroundColor: theme.canvas,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              gap: 14,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text
                style={{ flex: 1, color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 22 }}
              >
                Contents
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close contents"
                onPress={() => setContentsOpen(false)}
                style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name="close" size={24} color={theme.text} />
              </Pressable>
            </View>
            <FlatList
              data={parts}
              keyExtractor={(item) => item.mediaId}
              contentContainerStyle={{ gap: 10 }}
              renderItem={({ item, index: n }) => partRow(item, n)}
            />
          </SafeAreaView>
        </View>
      </KeyboardModal>
    </SafeAreaView>
  );
}
