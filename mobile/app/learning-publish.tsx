import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { randomUUID } from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { ToolPage, ToolField, ToolButton } from "@/src/components/toolkit";
import { ChoiceField } from "@/src/components/choice-field";
import { api } from "@/src/lib/api";
import { uploadMessageFile } from "@/src/lib/message-upload";
import { uploadTutorialVideo } from "@/src/lib/tutorial-video-upload";
import { Ionicons } from "@expo/vector-icons";
import { MediaImage } from "@/src/components/media-image";
import { learningTitle } from "@/src/lib/learning-title";
import { pickLearningCover } from "@/src/lib/uploads";
import { nairaToKobo } from "@/src/lib/money-input";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { draftRecord, draftString, draftRows, draftIdentifier, draftFormatError } from "@/src/lib/draft-fields";
import { queuePublication } from "@/src/lib/publishing";
import { readOwnedDraft, getDeviceCacheRevision } from "@/src/lib/device-cache";

const subjects = [
  "General studies",
  "Mathematics",
  "Physics",
  "Chemistry",
  "Biology",
  "Computer engineering",
  "Computer science",
  "Engineering",
  "Medicine",
  "Law",
  "Business",
  "Orientation",
  "Motivation",
  "Study skills",
];
type Part = { mediaId: string; title: string };
const publishingMaterials = new Set<string>();
type Transfer = {
  start():Promise<Part[]>;
  notify?:(progress:number)=>void;
  phase?: (stage:"Preparing video"|"Preparing file"|"Starting upload"|"Uploading"|"Checking file")=>void;
};
const formats = [
  { value: "VIDEO", name: "Video", icon: "videocam-outline" },
  { value: "PDF", name: "PDF", icon: "document-text-outline" },
  { value: "NOTE", name: "Notes", icon: "reader-outline" },
  { value: "AUDIOBOOK", name: "Audio", icon: "headset-outline" },
  { value: "PAST_QUESTION", name: "Past questions", icon: "help-circle-outline" },
] as const;
export default function LearningPublish() {
  const { user } = useAuth();
  return <PublishEditor key={user?.id + "." + user?.universityId} />;
}
function PublishEditor() {
  const mounted = useRef(true),
    picking = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { user } = useAuth(),
    { theme } = useAppearance();
  const [title, setTitle] = useState(""),
    [description, setDescription] = useState(""),
    [courseCode, setCourseCode] = useState("");
  const [kind, setKind] = useState("VIDEO"),
    [subject, setSubject] = useState(subjects[0]!),
    [access, setAccess] = useState("FREE"),
    [price, setPrice] = useState(""),
    [cover, setCover] = useState<string | null>(null);
  const [transfer, setTransfer]=useState<Transfer|null>(null);
  const [parts, setParts] = useState<Part[]>([]),
    [uploading, setUploading] = useState(false),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(""),
    [error, setError] = useState("");
  const request = useRef({ key: randomUUID(), signature: "" }),
    lock = useRef(false);
  const draftKey = "learning-publish." + (user?.id ?? "anonymous");
  function restore(value: unknown) {
    const r = draftRecord(value),
      key = draftIdentifier(draftRecord(r.request), "key");
    if (
      !["VIDEO", "PDF", "NOTE", "PAST_QUESTION", "AUDIOBOOK"].includes(String(r.kind)) ||
      !["FREE", "PAID"].includes(String(r.access)) ||
      !key
    )
      throw draftFormatError();
    return {
      title: draftString(r, "title", "", 180),
      description: draftString(r, "description", "", 2000),
      courseCode: draftString(r, "courseCode", "", 24),
      kind: String(r.kind),
      subject: draftString(r, "subject", "", 80),
      access: String(r.access),
      price: draftString(r, "price", "", 20),
      cover: r.cover === null ? null : draftString(r, "cover", "", 4096),
      parts: draftRows(r, "parts", 30, (value) => {
        const part = draftRecord(value),
          mediaId = draftIdentifier(part, "mediaId");
        if (!mediaId) throw draftFormatError();
        return { mediaId, title: draftString(part, "title", "", 180) };
      }),
      request: { key, signature: draftString(draftRecord(r.request), "signature", "", 24000) },
    };
  }
  const restored = useOwnedDraftRestore<unknown>(
    draftKey,
    (value) => {
      if (value === null) return;
      const d = restore(value);
      if(publishingMaterials.has(d.request.key))return;
      setTitle(d.title);
      setDescription(d.description);
      setCourseCode(d.courseCode);
      setKind(d.kind);
      setSubject(d.subject);
      setAccess(d.access);
      setPrice(d.price);
      setCover(d.cover);
      setParts(d.parts);
      request.current = d.request;
    },
    Boolean(user),
  );
  const saved = useOwnedDraftSave(
    draftKey,
    { title, description, courseCode, kind, subject, access, price, cover, parts, request: request.current },
    restored.ready && !busy,
  );
  async function choose(asCover = false) {
    if (picking.current || uploading || busy || !user || !restored.ready) return;
    const revision = getDeviceCacheRevision(),
      selectedKind = kind;
    const current = () => mounted.current && revision === getDeviceCacheRevision();
    picking.current = true;
    setUploading(true);
    setError("");
    try {
      if (asCover) {
        setProgress("Preparing cover…");
        const image = await pickLearningCover();
        if (image && current()) setCover(image.url);
        return;
      }
      const result = await DocumentPicker.getDocumentAsync({
        type:
          kind === "VIDEO"
            ? ["video/mp4", "video/webm"]
            : kind === "AUDIOBOOK"
              ? ["audio/mpeg", "audio/mp4", "audio/wav"]
              : ["application/pdf"],
        copyToCacheDirectory: true,
        multiple: true,
      });
      if (result.canceled || !current()) return;
      if (parts.length + result.assets.length > 30) throw Error("A playlist can contain up to 30 files.");
      const added = new Set(parts.map((part) => part.mediaId));
      const completed:Part[]=[];
      let inflight: Promise<Part[]>|null=null;
      const task: Transfer={
        start(){
          if(!inflight)inflight=sendFiles().catch(error=>{inflight=null;throw error});
          return inflight;
        }
      };
      const assets=result.assets;
      const owner=user.id;
      async function sendFiles(){
      for (let n = completed.length; n < assets.length; n++) {
        if (revision!==getDeviceCacheRevision())throw Error("Session changed.");
        const file = assets[n]!;
        if ((file.size ?? 0) > (selectedKind === "VIDEO" ? 500 : 100) * 1024 * 1024)
          throw new Error(
            "Choose videos up to 500 MB and documents or audio up to 100 MB. Completed uploads are kept.",
          );
        const fallback: Record<string, string> = {
          webm: "video/webm",
          mp4: "video/mp4",
          mp3: "audio/mpeg",
          wav: "audio/wav",
          m4a: "audio/mp4",
          pdf: "application/pdf",
        };
        const source = {
          uri: file.uri,
          name: file.name,
          mimeType:
            file.mimeType ||
            fallback[file.name.split(".").pop()?.toLowerCase() || ""] ||
            "application/octet-stream",
        };
        const update = (value: number) => {
          task.notify?.((n+value)/assets.length);
          if (current())
            setProgress(
              "File " + (n + 1) + " of " + assets.length + " · " + Math.round(value * 100) + "%",
            );
        };
        const phase=(stage:import("@/src/lib/message-upload").UploadStage)=>{
          if (stage==="Ready"||stage==="Paused"||stage==="Failed") return;
          task.phase?.(stage);
          if (current() && stage!=="Uploading") setProgress("File "+(n+1)+" of "+assets.length+" · "+stage);
        };
        update(0);
        const id =
          selectedKind === "VIDEO"
            ? await uploadTutorialVideo(owner, source, update, phase)
            : await uploadMessageFile(owner, source, update, "resource",undefined,undefined,phase);
        if (revision!==getDeviceCacheRevision())throw Error("Session changed.");
        if (added.has(id)) throw Error("This file is already in your playlist. Your other files are kept.");
        added.add(id);
        const part={mediaId:id,title:learningTitle(file.name,"Part "+added.size).slice(0,180)};
        completed.push(part);
        if(current())setParts(existing=>[...existing,part]);
      }
      return completed;
      }
      setTransfer(task);
      await task.start();
    } catch (caught) {
      if (current())
        setError(caught instanceof Error ? caught.message : "Upload failed. Your completed files are kept.");
    } finally {
      picking.current = false;
      if (current()) {
        setTransfer(null);
        setUploading(false);
        setProgress("");
      }
    }
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= parts.length || busy || uploading) return;
    const ordered = parts.slice();
    ordered.splice(to, 0, ordered.splice(from, 1)[0]!);
    setParts(ordered);
  }
  async function publish() {
    const revision = getDeviceCacheRevision();
    if (lock.current || (!transfer && (picking.current || uploading || !parts.length)) || !restored.ready) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const body = {
        title,
        description,
        courseCode: courseCode.trim() || "GENERAL",
        subject,
        resourceType: kind,
        accessModel: access,
        priceKobo: access === "FREE" ? 0 : nairaToKobo(price),
        coverUrl: cover,
        parts,
      };
      if (access === "PAID" && body.priceKobo <= 0) throw Error("Set a price above zero or choose Free.");
      const signature = JSON.stringify(body);
      if (request.current.signature !== signature) request.current = { key: randomUUID(), signature };
      const snapshot = {
        title,
        description,
        courseCode,
        kind,
        subject,
        access,
        price,
        cover,
        parts,
        request: request.current,
      };
      await saved.persist(snapshot);
      if (!mounted.current || revision !== getDeviceCacheRevision()) return;
      const key = snapshot.request.key;
      queuePublication({
        title:"Learning material",
        run:async(progress,signal,setStage)=>{
          let activeDraft=snapshot;
          if(transfer){
            setStage("Uploading");
            transfer.notify=progress;
            transfer.phase=setStage;
            const uploaded=await transfer.start();
            if(signal.aborted)return;
            body.parts=[...parts,...uploaded.filter(file=>!parts.some(item=>item.mediaId===file.mediaId))];
            activeDraft={...snapshot,parts:body.parts,request:{key,signature:JSON.stringify(body)}};
            if(JSON.stringify(await readOwnedDraft(draftKey,revision))===JSON.stringify(snapshot))await saved.persist(activeDraft);
          }
          setStage("Publishing");
          if(signal.aborted)return;
          const result=await api<{id:string}>("/v1/agents/learning-publish",{
            method:"POST",signal,body:JSON.stringify({...body,requestId:key})
          });
          if(!result?.id)throw Error("Could not confirm this material. Check your dashboard.");
          if(!signal.aborted && JSON.stringify(await readOwnedDraft(draftKey,revision).catch(()=>null))===JSON.stringify(activeDraft))
            await saved.persist(null).catch(()=>undefined);
        },
        onSuccess:()=>{publishingMaterials.delete(key)},
        onFailure:()=>{publishingMaterials.delete(key)}
      });
      publishingMaterials.add(key);
      saved.discard();
      if(router.canGoBack())router.back();
      else router.replace({pathname:"/agent",params:{role:"TUTOR"}});
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Your material could not publish. Your uploaded files are kept.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const section = { color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 20 };
  const small = { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 };
  const format = formats.find((f) => f.value === kind)!;
  const disabled = busy || uploading;
  const hint =
    kind === "VIDEO"
      ? "MP4 or WebM · 500 MB each"
      : kind === "AUDIOBOOK"
        ? "MP3, M4A or WAV · 100 MB each"
        : "PDF · 100 MB each";
  if (!restored.ready)
    return (
      <ToolPage title="Upload">
        <DraftRecovery loading={restored.loading} error={restored.error} onRetry={restored.retry} />
      </ToolPage>
    );
  return (
    <ToolPage
      title="Upload"
      footer={
        <View style={{ gap: 8 }}>
          {!!error && (
            <Text style={{ ...small, color: theme.error }} accessibilityRole="alert">
              {error}
            </Text>
          )}
          <ToolButton
            label={busy ? "Publishing…" : transfer ? "Publish in background" : "Publish material"}
            disabled={
              busy || (!transfer && (uploading || !parts.length)) ||
              title.trim().length < 3 ||
              description.trim().length < 10 ||
              parts.some((part) => !part.title.trim())
            }
            onPress={() => void publish()}
          />
        </View>
      }
    >
      <View style={{ gap: 18, paddingTop: 8 }}>
        {!!saved.warning && (
          <Text accessibilityRole="alert" style={{ ...small, color: theme.error }}>
            {saved.warning}
          </Text>
        )}
        <Text style={section}>What are you teaching?</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {formats.map((item) => (
            <Pressable
              key={item.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: item.value === kind }}
              disabled={disabled || parts.length > 0}
              onPress={() => setKind(item.value)}
              style={{
                flexDirection: "row",
                gap: 7,
                paddingHorizontal: 12,
                minHeight: 44,
                alignItems: "center",
                borderRadius: 12,
                backgroundColor: item.value === kind ? "#244248" : theme.surface,
                borderWidth: 1,
                borderColor: item.value === kind ? "#244248" : theme.border,
                opacity: parts.length && item.value !== kind ? 0.55 : 1,
              }}
            >
              <Ionicons name={item.icon} size={18} color={item.value === kind ? "white" : theme.accentText} />
              <Text
                style={{
                  fontFamily: theme.font.medium,
                  color: item.value === kind ? "white" : theme.text,
                  fontSize: 13,
                }}
              >
                {item.name}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose material files"
          disabled={disabled || parts.length >= 30}
          onPress={() => void choose()}
          style={{
            padding: 19,
            borderRadius: 16,
            borderColor: theme.accentText,
            borderWidth: 1,
            borderStyle: "dashed",
            alignItems: "center",
            backgroundColor: theme.surfaceTint,
            gap: 7,
          }}
        >
          <Ionicons name="cloud-upload-outline" color={theme.accentText} size={30} />
          <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 15 }}>
            {parts.length ? "Add another file" : "Choose files"}
          </Text>
          <Text style={small}>{hint}</Text>
          <Text style={small}>{parts.length} of 30 files · One file or a playlist</Text>
        </Pressable>
        {uploading && (
          <Text accessibilityLiveRegion="polite" style={small}>
            {progress} · You can keep writing.
          </Text>
        )}
        {parts.map((part, index) => (
          <View key={part.mediaId} style={{ gap: 4 }}>
            <ToolField
              label={format.name + " · " + (index + 1)}
              value={part.title}
              editable={!busy}
              maxLength={180}
              onChangeText={(value) =>
                setParts((current) =>
                  current.map((p) => (p.mediaId === part.mediaId ? { ...p, title: value } : p)),
                )
              }
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              {(["arrow-up", "arrow-down", "trash-outline"] as const).map((icon, i) => {
                const off = disabled || (i === 0 && index === 0) || (i === 1 && index + 1 === parts.length);
                return (
                  <Pressable
                    key={icon}
                    accessibilityRole="button"
                    accessibilityLabel={["Move up", "Move down", "Remove file"][i] + " " + (index + 1)}
                    disabled={off}
                    onPress={() =>
                      i === 2
                        ? setParts((current) => current.filter((p) => p.mediaId !== part.mediaId))
                        : move(index, index + (i ? 1 : -1))
                    }
                    style={{
                      opacity: off ? 0.35 : 1,
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Ionicons name={icon} size={18} color={i === 2 ? theme.error : theme.text} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select vertical cover"
            disabled={disabled}
            onPress={() => void choose(true)}
            style={{
              width: "35%",
              maxWidth: 132,
              aspectRatio: 3 / 4,
              backgroundColor: "#23454A",
              borderRadius: 12,
              overflow: "hidden",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {cover ? (
              <MediaImage uri={cover} resizeMode="cover" style={{ width: "100%", height: "100%" }} />
            ) : (
              <Ionicons name={format.icon} size={36} color="#FFBD96" />
            )}
          </Pressable>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={section}>Cover photo</Text>
            <Text style={small}>Optional · 3 × 4 portrait crop</Text>
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => void choose(true)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text style={{ color: theme.accentText, fontFamily: theme.font.semibold }}>
                {cover ? "Change cover" : "Choose photo"}
              </Text>
            </Pressable>
            {cover && (
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => setCover(null)}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Text style={small}>Remove cover</Text>
              </Pressable>
            )}
          </View>
        </View>
        <Text style={section}>Material details</Text>
        <ToolField
          label={parts.length > 1 ? "Playlist title" : "Title"}
          placeholder="At least 3 characters"
          value={title}
          onChangeText={setTitle}
          editable={!busy}
          maxLength={180}
        />
        <ToolField
          label="Description"
          placeholder="What will students learn? At least 10 characters"
          value={description}
          onChangeText={setDescription}
          editable={!busy}
          multiline
          maxLength={2000}
        />
        <ChoiceField
          label="Subject"
          value={subject}
          disabled={busy}
          options={subjects.map((value) => ({ value, label: value }))}
          onChange={setSubject}
        />
        <ToolField
          label="Course code (optional)"
          value={courseCode}
          onChangeText={setCourseCode}
          editable={!busy}
          autoCapitalize="characters"
          maxLength={24}
        />
        <Text style={section}>Student access</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {["FREE", "PAID"].map((type) => (
            <Pressable
              key={type}
              accessibilityRole="radio"
              accessibilityState={{ checked: type === access }}
              disabled={busy}
              onPress={() => setAccess(type)}
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: type === access ? theme.accentText : theme.border,
                padding: 14,
              }}
            >
              <Ionicons
                name={type === access ? "radio-button-on" : "radio-button-off"}
                color={theme.accentText}
                size={19}
              />
              <Text style={{ fontFamily: theme.font.medium, color: theme.text }}>
                {type === "FREE" ? "Free" : "Paid"}
              </Text>
            </Pressable>
          ))}
        </View>
        {access === "PAID" ? (
          <ToolField
            label="Price for the whole material (₦)"
            value={price}
            onChangeText={setPrice}
            maxLength={20}
            keyboardType="decimal-pad"
            editable={!busy}
          />
        ) : null}
      </View>
    </ToolPage>
  );
}
