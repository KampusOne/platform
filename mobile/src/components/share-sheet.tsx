import { router } from "expo-router";
import { useToast } from "./toast";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import {
  FlatList, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import { api, peekApiCache } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import {
  copyShare, registerShareSheet, systemShare, type SharePayload, type ShareOutcome,
} from "@/src/lib/share-content";
import { ProfileAvatar } from "./profile-avatar";
import { SkeletonBlock } from "./skeleton";
import { useReducedMotionPreference } from "./product-ui";

type Contact = {
  id: string;
  user_id: string;
  status: string;
  initiator_id: string;
  display_name: string;
  profile_image_url: string | null;
};
type InboxPage = {threads: Contact[]; nextCursor?: string | null};
type Pending = { content: SharePayload; done: (result: ShareOutcome) => void };
const inbox = "/v1/messages/inbox?filter=All";
const shortcuts = {
  copy: { label: "Copy link", icon: "link-outline" },
  whatsapp: { label: "WhatsApp", icon: "logo-whatsapp" },
  story: { label: "My story", icon: "add-circle-outline" },
  more: { label: "Other apps", icon: "share-social-outline" },
} as const;
type Shortcut = keyof typeof shortcuts;

function available(page: InboxPage | undefined) {
  return page?.threads?.filter(c => c.status === "ACCEPTED") ?? [];
}

export function ShareSheetHost() {
  const toast = useToast();
  const { user, state } = useAuth();
  const { theme, styles } = useThemeStyles(createStyles);
  const { height } = useWindowDimensions();
  const reduced = useReducedMotionPreference();
  const [pending, setPending] = useState<Pending | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selected, setSelected] = useState<Contact[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [inboxError, setInboxError] = useState("");
  const [reload, setReload] = useState(0);
  const [cursor, setCursor] = useState("");
  const [nextCursor, setNextCursor] = useState("");
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  const active = useRef<Pending | null>(null);
  const lock = useRef(false);
  const keys = useRef(new Map<string, string>());
  const signedIn = !!user && state === "authenticated";

  function close(result: ShareOutcome = sent.length ? "shared" : "cancelled") {
    if (lock.current) return;
    Keyboard.dismiss();
    active.current?.done(result);
    active.current = null;
    setPending(null);
    setSelected([]);
    setNote("");
    setQuery("");
    setContacts([]);
  }
  useEffect(() => {
    const unregister = registerShareSheet(content => new Promise(done => {
      if (lock.current) { done("cancelled"); return; }
      active.current?.done("cancelled");
      const request = { content, done };
      active.current = request;
      keys.current.clear();
      setSent([]);
      setSelected([]);
      setQuery("");
      setNote("");
      setError("");
      setInboxError("");
      setCursor("");
      setNextCursor("");
      setLoading(signedIn);
      setContacts(signedIn ? available(peekApiCache<InboxPage>(inbox)) : []);
      setPending(request);
    }));
    return () => {
      unregister();
      active.current?.done("cancelled");
      active.current = null;
      lock.current = false;
      keys.current.clear();
      setPending(null);
      setBusy(false);
      setContacts([]);
      setSelected([]);
      setNote("");
      setQuery("");
    };
  }, [user?.id, user?.universityId, signedIn]);

  useEffect(() => {
    if (!pending || !signedIn) return;
    const controller = new AbortController();
    setLoading(true);
    setInboxError("");
    const path = cursor ? inbox + "&before=" + encodeURIComponent(cursor) : inbox;
    void api<InboxPage>(path, { cache: "no-store", signal: controller.signal, timeoutMs: 12000 })
      .then(page => {
        if (controller.signal.aborted || active.current !== pending) return;
        const rows = available(page);
        setContacts(previous => cursor
          ? [...new Map([...previous, ...rows].map(row => [row.id, row])).values()] : rows);
        setNextCursor(page.nextCursor ?? "");
      })
      .catch(() => {
        if (!controller.signal.aborted) setInboxError("Couldn’t load chats. Tap to retry.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [pending, reload, signedIn, user?.id, cursor]);

  function toggle(contact: Contact) {
    if (busy || sent.includes(contact.id)) return;
    setError("");
    setSelected(current => current.some(c => c.id === contact.id)
      ? current.filter(c => c.id !== contact.id) : [...current, contact]);
  }

  async function send() {
    if (!pending || !selected.length || lock.current) return;
    lock.current = true;
    setBusy(true);
    Keyboard.dismiss();
    setError("");
    const content = pending.content;
    const body = [note.trim(), content.message || content.title, content.url].filter(Boolean).join("\n");
    const queue = [...selected];
    // Each conversation is a distinct send. Retain unconfirmed message IDs for retry.
    const failed = new Set<string>();
    async function deliver() {
      while (active.current === pending) {
        const target = queue.shift();
        if (!target) return;
        try {
          const id = keys.current.get(target.id) ?? randomUUID();
          keys.current.set(target.id, id);
          const receipt = await api<{ message: { id: string } }>(
            "/v1/messages/threads/" + target.id + "/messages",
            {method: "POST", body: JSON.stringify({id, body}), timeoutMs: 15000},
          );
          if (receipt.message?.id !== id) throw new Error("Missing message receipt");
          if (active.current !== pending) return;
          setSent(current => [...current, target.id]);
        } catch {
          failed.add(target.id);
        }
      }
    }
    await Promise.all([deliver(), deliver()]);
    if (active.current !== pending) return;
    lock.current = false;
    setBusy(false);
    if (failed.size) {
      setSelected(current => current.filter(c => failed.has(c.id)));
      setError("Couldn’t confirm " + failed.size + (failed.size === 1 ? " message. " : " messages. ") + "Retry the remaining chats.");
      return;
    }
    close("shared");
    toast(selected.length === 1 ? "Sent to " + selected[0]!.display_name : "Sent to " + selected.length + " chats", "success");
  }

  async function external(kind: Shortcut) {
    if (!pending || lock.current) return;
    setError("");
    Keyboard.dismiss();
    const content = pending.content;
    try {
      if (kind === "story") {
        if (!content.url) return;
        close();
        router.push({pathname: "/messages", params: {story:"post", postId:content.url.split("/").pop()!}});
        return;
      }
      let result: ShareOutcome;
      if (kind === "copy") result = (await copyShare(content)) ? "copied" : "manual";
      else if (kind === "whatsapp") {
        const target = content.url ? "https://wa.me/?text=" : "whatsapp://send?text=";
        await Linking.openURL(target + encodeURIComponent([content.message || content.title, content.url].filter(Boolean).join("\n")));
        result = "shared";
      } else result = await systemShare(content);
      if (active.current !== pending) return;
      if (result === "manual") setError(content.url ? "Select the link below to copy it." : "Select the receipt above to copy it.");
      else if (result !== "cancelled") close(result);
      if (result === "copied") toast(content.url ? "Link copied" : "Receipt copied", "success");
    } catch {
      if (active.current === pending) setError(content.url ?
        "Couldn’t open sharing. Select the link below to copy it." : "Couldn’t open sharing. Select the receipt above to copy it.");
    }
  }

  if (!pending) return null;
  const term = query.trim().toLowerCase();
  const rows = contacts.filter(c => !term || c.display_name.toLowerCase().includes(term));
  const receipt = !pending.content.url;
  const isPost = /^https:\/\/(?:links\.)?kampusone\.app\/s\/post\/[\da-f-]{36}$/i.test(pending.content.url ?? "");
  const actions: Shortcut[] = signedIn && isPost ? ["copy", "whatsapp", "story", "more"] :
    receipt && Platform.OS === "web" ? ["copy", "more"] : ["copy", "whatsapp", "more"];
  const more = () => { if (!loading && !inboxError && nextCursor && nextCursor !== cursor) setCursor(nextCursor); };
  return (
    <Modal transparent visible animationType={reduced ? "none" : "slide"} onRequestClose={() => close()}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.scrim}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sharing" onPress={() => close()} style={StyleSheet.absoluteFill} />
        <SafeAreaView accessibilityViewIsModal edges={["bottom"]} style={[styles.sheet, signedIn && {height: Math.min(650, height * .79)}]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            {signedIn ? <View style={styles.search}>
              <Ionicons name="search-outline" color={theme.textMuted} size={20} />
              <TextInput value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false}
                placeholder="Search" accessibilityLabel="Search conversations" placeholderTextColor={theme.textMuted}
                editable={!busy} style={styles.input} />
              {!!query && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}
                onPress={() => setQuery("")}><Ionicons name="close-circle" size={20} color={theme.textMuted}/></Pressable>}
            </View> : <Text style={styles.name}>Share</Text>}
            <Pressable accessibilityRole="button" accessibilityLabel="Close share sheet" disabled={busy}
              onPress={() => close()} style={styles.close}><Ionicons name="close" color={theme.text} size={22}/></Pressable>
          </View>
          {receipt && (!signedIn || height > 520 || !selected.length) && <View style={styles.receipt}>
            <Ionicons name="receipt-outline" color={theme.accentText} size={24}/>
            <Text selectable style={{flex:1, fontFamily:theme.font.medium, fontSize:13, lineHeight:18, color:theme.text}}>
              {pending.content.message}
            </Text>
          </View>}
          {signedIn && <FlatList style={{flex:1}} data={rows} keyExtractor={item => item.id}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            onEndReached={term ? undefined : more} onEndReachedThreshold={.6}
            ListEmptyComponent={!loading && !inboxError ? <Text style={styles.info}>{term ? "No matching conversations" : "Your recent chats will appear here"}</Text> : null}
            ListFooterComponent={inboxError ? <Pressable accessibilityRole="button" onPress={() => setReload(n => n + 1)}>
              <Text style={[styles.info, {color:theme.accentText}]}>{inboxError}</Text>
            </Pressable> : loading ? <View style={{paddingHorizontal:20}}>
              {Array.from({length: rows.length ? 1 : 4},(_, i) => <View key={i} style={styles.row}>
                <SkeletonBlock width={44} height={44} radius={22} />
                <SkeletonBlock width={i % 2 ? "38%" : "53%"} height={14} radius={8} />
              </View>)}
            </View> : nextCursor && term ? <Pressable accessibilityRole="button" onPress={more}><Text style={styles.info}>Search older chats</Text></Pressable> : null}
            renderItem={({item}) => {
              const chosen = selected.some(contact => contact.id === item.id);
              const delivered = sent.includes(item.id);
              return <Pressable accessibilityRole="checkbox" accessibilityState={{checked:chosen || delivered, disabled:busy || delivered}}
                accessibilityLabel={item.display_name + (delivered ? ", sent" : "")} disabled={busy || delivered}
                onPress={() => toggle(item)} style={({pressed}) => [styles.row, {paddingHorizontal:20}, pressed && styles.pressed]}>
                <ProfileAvatar name={item.display_name} imageUrl={item.profile_image_url} size={45}/>
                <Text numberOfLines={1} style={styles.name}>{item.display_name}</Text>
                {delivered ? <Text style={styles.delivered}>Sent</Text> : chosen ?
                  <Ionicons name="checkmark-circle" color={theme.accentText} size={25}/> : <View style={styles.ring}/>}
              </Pressable>;
            }} />}
          {!!error && <View style={{paddingHorizontal:20,paddingVertical:6}}>
            <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
            {!selected.length && !receipt && <Text selectable style={styles.link}>{pending.content.url}</Text>}
          </View>}
          {selected.length ? <View style={styles.compose}>
            <TextInput value={note} onChangeText={setNote} editable={!busy && !keys.current.size} multiline maxLength={400}
              placeholder="Write a message" accessibilityLabel="Add a message" placeholderTextColor={theme.textMuted} style={styles.note}/>
            <View style={styles.sendRow}>
              <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
                style={{maxWidth:"40%"}} contentContainerStyle={{paddingRight:8}}>
                {selected.map((contact, index) => <Pressable key={contact.id} accessibilityRole="button" disabled={busy}
                  accessibilityLabel={"Remove " + contact.display_name} onPress={() => toggle(contact)}
                  style={[styles.avatar, !!index && {marginLeft:-9}]}>
                  <ProfileAvatar name={contact.display_name} imageUrl={contact.profile_image_url} size={34}/>
                </Pressable>)}
              </ScrollView>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void send()}
                style={({pressed}) => [styles.primary, (pressed || busy) && styles.pressed]}>
                <Text style={styles.primaryText}>{busy ? "Sending…" : selected.length > 1 ? "Send separately" : "Send"}</Text>
                <Ionicons name="arrow-up" size={19} color={theme.surface}/>
              </Pressable>
            </View>
          </View> : <View style={styles.actions}>
            {actions.map(kind => <Pressable key={kind} accessibilityRole="button" disabled={busy}
              onPress={() => void external(kind)} style={({pressed}) => [styles.action, pressed && styles.pressed]}>
              <View style={[styles.icon, kind === "whatsapp" && {backgroundColor:"#137842"}, kind === "story" && {backgroundColor:theme.deepBrand}]}>
                <Ionicons name={shortcuts[kind].icon} size={24} color={kind === "whatsapp" || kind === "story" ? "#fff" : theme.surface}/>
              </View>
              <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit>{kind === "copy" && receipt ? "Copy receipt" : shortcuts[kind].label}</Text>
            </Pressable>)}
          </View>}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (theme: Theme) => StyleSheet.create({
  scrim: {flex:1, justifyContent:"flex-end", alignItems:"center", backgroundColor:"#09070466"},
  sheet: {width:"100%", maxWidth:540, maxHeight:"94%", overflow:"hidden", backgroundColor:theme.surface,
    borderTopLeftRadius:26, borderTopRightRadius:26},
  handle: {width:36, height:4, borderRadius:2, backgroundColor:theme.border, alignSelf:"center", marginTop:9},
  header: {paddingLeft:20, paddingRight:8, paddingVertical:12, gap:6, flexDirection:"row", alignItems:"center"},
  search: {flex:1, minHeight:43, paddingHorizontal:14, flexDirection:"row", alignItems:"center",
    backgroundColor:theme.surfaceMuted, borderRadius:24, gap:8},
  input: {flex:1, minWidth:0, color:theme.text, fontSize:15, fontFamily:theme.font.body, paddingVertical:8},
  close: {width:44,height:44,alignItems:"center",justifyContent:"center"},
  receipt: {marginHorizontal:20, marginBottom:8, padding:12, borderRadius:16, backgroundColor:theme.surfaceMuted, gap:12, flexDirection:"row"},
  row: {flexDirection:"row", alignItems:"center", minHeight:64, gap:13},
  name: {flex:1, fontFamily:theme.font.semibold, fontSize:15, color:theme.text},
  ring: {width:21,height:21,borderWidth:1.5,borderColor:theme.border,borderRadius:11,marginRight:2},
  delivered: {fontFamily:theme.font.semibold, fontSize:13, color:theme.success},
  error: {fontFamily:theme.font.medium, color:theme.error, fontSize:13},
  link: {fontFamily:theme.font.body, fontSize:13, color:theme.accentText, paddingVertical:5},
  info: {fontFamily:theme.font.medium, textAlign:"center", color:theme.textMuted, padding:20},
  actions: {flexDirection:"row", paddingTop:15, paddingBottom:18, paddingHorizontal:10,
    justifyContent:"space-evenly", borderTopWidth:StyleSheet.hairlineWidth, borderTopColor:theme.border},
  action: {alignItems:"center", gap:7, maxWidth:94, flex:1},
  icon: {width:46, height:46, alignItems:"center", justifyContent:"center", backgroundColor:theme.text, borderRadius:23},
  label: {fontSize:11.5, color:theme.text, fontFamily:theme.font.medium},
  compose: {borderTopWidth:StyleSheet.hairlineWidth, borderTopColor:theme.border, paddingHorizontal:18, paddingBottom:12},
  note: {minHeight:48, maxHeight:86, paddingVertical:10, color:theme.text, fontFamily:theme.font.body, fontSize:15},
  sendRow: {gap:12, flexDirection:"row", alignItems:"center"},
  avatar: {borderColor:theme.surface, borderWidth:2, borderRadius:20},
  primary: {flex:1, minHeight:48, borderRadius:24, paddingHorizontal:10, gap:6, backgroundColor:theme.text, flexDirection:"row", alignItems:"center", justifyContent:"center"},
  primaryText: {color:theme.surface, fontFamily:theme.font.semibold, fontSize:14},
  pressed: {opacity:.68},
});
