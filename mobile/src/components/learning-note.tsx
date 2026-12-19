import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { notePosition } from "@/src/lib/learning-playback";
import { notebookStore } from "@/src/lib/notebook-store";
import { plainNote } from "@/src/lib/notebook-document";
import type { Book, Source } from "@/src/lib/study-notebook";
import { NoteEditor } from "./kira-notes";
import { ChoiceField } from "./choice-field";
import { ToolButton, ToolField } from "./toolkit";
import { KeyboardModal } from "./keyboard-viewport";
import { useToast } from "./toast";

type Props = { title: string; hidden?: boolean; bottomRight?: boolean };
export function LearningNote(props: Props) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <StudentNote
      key={user.id + ":" + user.universityId}
      owner={user.id}
      campus={user.universityId}
      {...props}
    />
  );
}
function StudentNote({
  title,
  hidden,
  bottomRight,
  owner,
  campus,
}: Props & { owner: string; campus: string | null }) {
  const store = useMemo(() => notebookStore(owner, campus), [owner, campus]);
  const [books, setBooks] = useState<Book[]>([]),
    [selected, select] = useState("new"),
    [name, rename] = useState(""),
    [note, write] = useState("");
  const [open, edit] = useState(false),
    [removed, remove] = useState(false),
    [busy, pending] = useState(false),
    [error, fail] = useState("");
  const [location, place] = useState<{ left: number; top: number } | null>(null),
    [drag, dragging] = useState(false),
    [overTrash, target] = useState(false);
  const insets = useSafeAreaInsets(),
    { width, height } = useWindowDimensions(),
    { theme } = useAppearance(),
    toast = useToast();
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gesture = useRef({ x: 0, y: 0, active: false }),
    alive = useRef(true),
    lock = useRef(false);
  const current = notePosition(
    location?.left ?? (bottomRight ? width - 60 : 4),
    location?.top ?? (bottomRight ? height - insets.bottom - 84 : height * 0.52),
    width,
    height,
    insets.top + 50,
    insets.bottom + 40,
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(hold.current);
    };
  }, []);
  useEffect(() => {
    clearTimeout(hold.current);
    dragging(false);
    target(false);
    gesture.current.active = false;
  }, [hidden, width, height]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    pending(true);
    fail("");
    void store
      .list()
      .then((data) => {
        if (active) setBooks(data);
      })
      .catch(() => {
        if (active) fail("Couldn’t open your notebooks. Close this sheet and try again.");
      })
      .finally(() => {
        if (active) pending(false);
      });
    return () => {
      active = false;
    };
  }, [store, open]);
  function begin(e: GestureResponderEvent) {
    const { pageX: x, pageY: y } = e.nativeEvent;
    gesture.current = { x, y, active: false };
    hold.current = setTimeout(() => {
      gesture.current.active = true;
      dragging(true);
    }, 260);
  }
  function moving(e: GestureResponderEvent) {
    const { x, y, active } = gesture.current;
    const dx = e.nativeEvent.pageX - x,
      dy = e.nativeEvent.pageY - y;
    if (!active) {
      if (Math.hypot(dx, dy) > 14) clearTimeout(hold.current);
      return;
    }
    const next = notePosition(
      e.nativeEvent.pageX - 22,
      e.nativeEvent.pageY - 22,
      width,
      height,
      insets.top + 48,
      insets.bottom,
    );
    place(next);
    target(next.remove);
  }
  function end(e: GestureResponderEvent, canceled = false) {
    clearTimeout(hold.current);
    const { active, x, y } = gesture.current;
    const { pageX, pageY } = e.nativeEvent;
    if (!canceled) {
      if (active && notePosition(pageX - 22, pageY - 22, width, height, insets.top, insets.bottom).remove) {
        if (note.trim()) {
          edit(true);
          toast("Save your note before hiding the pencil.");
        } else {
          remove(true);
          toast("Pencil hidden until you reopen this lesson.");
        }
      }
      if (!active && Math.hypot(x - pageX, y - pageY) <= 14) edit(true);
    }
    dragging(false);
    target(false);
    gesture.current.active = false;
  }
  async function save() {
    if (busy || lock.current) return;
    lock.current = true;
    pending(true);
    fail("");
    try {
      const text = note.trim();
      if (!plainNote(text).trim()) throw Error("Write your note first.");
      const now = Date.now();
      const source: Source = {
        id: randomUUID(),
        kind: "note",
        text,
        name: title.slice(0, 120),
        selected: true,
      };
      const book: Book | undefined =
        selected === "new"
          ? {
              id: randomUUID(),
              title: (name.trim() || title).slice(0, 100),
              updated: now,
              sources: [],
              chat: [],
              outputs: [],
            }
          : (await store.list()).find((b) => b.id === selected);
      if (!book) throw Error("That notebook was removed. Choose another one.");
      await store.save({ ...book, updated: now, sources: [source, ...book.sources] });
      if (!alive.current) return;
      select(book.id);
      write("");
      rename("");
      edit(false);
      toast("Saved to " + book.title, "success");
    } catch (e) {
      if (alive.current) fail(e instanceof Error ? e.message : "Couldn’t save your note. Try again.");
    } finally {
      lock.current = false;
      if (alive.current) pending(false);
    }
  }
  if (hidden || removed) return null;
  const text = { fontFamily: theme.font.medium, color: theme.text };
  return (
    <>
      {drag && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            zIndex: 20,
            bottom: insets.bottom + 12,
            left: width / 2 - 33,
            borderRadius: 33,
            backgroundColor: overTrash ? "#ac3027" : "#332924df",
            width: 66,
            height: 66,
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Ionicons name={overTrash ? "trash" : "trash-outline"} color="#fff" size={26} />
        </View>
      )}
      <View
        accessible
        accessibilityLabel="Take a note"
        accessibilityRole="button"
        accessibilityHint="Hold and drag the pencil to the bin to hide it"
        onAccessibilityTap={() => edit(true)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={begin}
        onResponderMove={moving}
        onResponderRelease={(e) => end(e)}
        onResponderTerminate={(e) => end(e, true)}
        onResponderTerminationRequest={() => false}
        style={{
          position: "absolute",
          zIndex: 22,
          left: current.left,
          top: current.top,
          width: 44,
          height: 44,
          justifyContent: "center",
          alignItems: "center",
          ...(Platform.OS === "web" ? { touchAction: "none" } : {}),
        }}
      >
        <View
          pointerEvents="none"
          style={{
            backgroundColor: overTrash ? "#ac3027" : "#A44328",
            width: 32,
            height: 32,
            borderRadius: 16,
            borderWidth: 1.5,
            borderColor: "#FFF5EB",
            justifyContent: "center",
            alignItems: "center",
            elevation: 4,
          }}
        >
          <Ionicons name="create-outline" size={17} color="white" />
        </View>
      </View>
      <KeyboardModal
        visible={open}
        transparent
        animationType="none"
        onRequestClose={() => {
          if (!lock.current) edit(false);
        }}
      >
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#100D0966" }}>
          <SafeAreaView
            edges={["bottom"]}
            style={{
              maxHeight: "91%",
              backgroundColor: theme.canvas,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingHorizontal: 16,
              paddingTop: 10,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 8 }}>
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={{ ...text, fontFamily: theme.font.displayStrong, fontSize: 20, flex: 1 }}
              >
                {title}
              </Text>
              <Pressable
                disabled={busy}
                accessibilityLabel="Minimise note"
                accessibilityRole="button"
                onPress={() => edit(false)}
                style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name="chevron-down" size={23} color={theme.text} />
              </Pressable>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 12, paddingBottom: 16 }}
            >
              <ChoiceField
                label="Save to"
                value={selected}
                disabled={busy}
                options={[
                  { value: "new", label: "New notebook" },
                  ...books.map((b) => ({ value: b.id, label: b.title })),
                ]}
                onChange={select}
              />
              {selected === "new" && (
                <ToolField
                  label="Notebook title"
                  value={name}
                  placeholder={title}
                  maxLength={100}
                  editable={!busy}
                  onChangeText={rename}
                />
              )}
              <NoteEditor value={note} onChange={write} disabled={busy} />
              {!!error && (
                <Text accessibilityRole="alert" style={{ ...text, color: theme.error }}>
                  {error}
                </Text>
              )}
              <ToolButton
                label={busy ? "Please wait…" : "Save note"}
                disabled={busy || !plainNote(note).trim()}
                onPress={() => void save()}
              />
            </ScrollView>
          </SafeAreaView>
        </View>
      </KeyboardModal>
    </>
  );
}
