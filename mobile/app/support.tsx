import { useEffect, useState } from "react";
import { Text, View } from 'react-native';
import { useLocalSearchParams } from "expo-router";
import {
  ToolButton,
  ToolField,
  ToolPage,
  ToolRow,
} from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { newRequestId, supportRequests, supportStatusLabel, type SupportRequest } from '@/src/lib/support-requests';
import { useAppearance } from '@/src/lib/appearance';
export default function Support() {
  const params = useLocalSearchParams<{ category?: string; request?: string }>();
  const toast = useToast();
  const { theme } = useAppearance();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  // Kept until the server confirms, so a retried send reuses the same request ID.
  const [openRequestId, setOpenRequestId] = useState(newRequestId);
  const [selected, setSelected] = useState<string | null>(typeof params.request === 'string' ? params.request : null);
  const [followUp, setFollowUp] = useState('');
  const [followUpId, setFollowUpId] = useState(newRequestId);
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  async function load(signal?: AbortSignal) {
    try {
      const payload = await api<unknown>("/v1/account/support", signal ? { signal } : {});
      if (signal?.aborted) return;
      setRequests(supportRequests(payload));
      setLoadError('');
    } catch (e) {
      if (signal?.aborted) return;
      setLoadError(e instanceof Error ? e.message : 'Could not load requests');
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);
  async function send() {
    setBusy(true);
    try {
      await api("/v1/account/support", {
        method: "POST",
        body: JSON.stringify({
          category: [
            "ACCOUNT",
            "ORDER",
            "TUTORIAL",
            "DELIVERY",
            "PAYMENT",
            "SAFETY",
            "CONTENT",
            "APPEAL",
            "PRIVACY",
          ].includes(params.category ?? "")
            ? params.category
            : "ACCOUNT",
          subject,
          body,
          clientRequestId: openRequestId,
        }),
      });
      setSubject("");
      setBody("");
      setOpenRequestId(newRequestId());
      await load();
      toast("Request sent", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not send request", "error");
    } finally {
      setBusy(false);
    }
  }
  async function sendFollowUp(requestId: string) {
    setSendingFollowUp(true);
    try {
      await api(`/v1/account/support/${requestId}/messages`, { method: "POST", body: JSON.stringify({ body: followUp, clientRequestId: followUpId }) });
      setFollowUp("");
      setFollowUpId(newRequestId());
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not send your message", "error");
    } finally {
      setSendingFollowUp(false);
    }
  }
  return (
    <ToolPage title="Help & support">
      <ToolField
        label="Subject"
        maxLength={160}
        value={subject}
        onChangeText={setSubject}
      />
      <ToolField
        label="How can we help?"
        maxLength={4000}
        value={body}
        onChangeText={setBody}
        multiline
      />
      <ToolButton
        label={busy ? "Sending…" : "Send request"}
        disabled={busy || subject.trim().length < 3 || body.trim().length < 5}
        onPress={() => void send()}
      />
      {loadError ? <>
        <Text accessibilityRole="alert" style={{ color: theme.error, marginTop: 18 }}>{loadError}</Text>
        <ToolButton label="Reload my requests" secondary onPress={() => void load()} />
      </> : null}
      {requests.map((r) => (
        <View key={r.id}>
          <ToolRow
            title={r.subject}
            detail={r.messages.length ? supportStatusLabel(r.status) : r.reply ?? r.status.replaceAll("_", " ").toLowerCase()}
            {...(r.messages.length ? { onPress: () => setSelected(selected === r.id ? null : r.id) } : {})}
          />
          {selected === r.id && r.messages.length ? (
            <View accessibilityLabel={`Conversation: ${r.subject}`} style={{ gap: 10, paddingVertical: 10 }}>
              {r.messages.map((m) => (
                <View key={m.id} style={{ alignSelf: m.author === 'you' ? 'flex-end' : m.author === 'system' ? 'center' : 'flex-start', maxWidth: '88%', backgroundColor: m.author === 'you' ? theme.brand : theme.surface, borderRadius: 14, padding: 12 }}>
                  {m.author !== 'system' ? <Text style={{ color: m.author === 'you' ? '#fff' : theme.textMuted, fontSize: 12, marginBottom: 4 }}>{m.authorName}</Text> : null}
                  <Text style={{ color: m.author === 'you' ? '#fff' : m.author === 'system' ? theme.textMuted : theme.text, fontSize: m.author === 'system' ? 12 : 15 }}>{m.body}</Text>
                </View>
              ))}
              {/* Replying to a resolved ticket reopens the same ticket instead of starting a new one. */}
              <ToolField label={r.status === 'RESOLVED' ? "Reply to reopen" : "Reply"} maxLength={4000} value={followUp} onChangeText={setFollowUp} multiline />
              <ToolButton label={sendingFollowUp ? "Sending…" : "Send reply"} disabled={sendingFollowUp || !followUp.trim()} onPress={() => void sendFollowUp(r.id)} />
            </View>
          ) : null}
        </View>
      ))}
    </ToolPage>
  );
}
