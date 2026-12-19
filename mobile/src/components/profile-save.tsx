import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { ToolField, ToolButton } from "./toolkit";

// A code is requested only after an explicit press. Never cache it or include it in a URL.
export function ProfileSave({
  purpose,
  busy = false,
  disabled = false,
  onSave,
}: {
  purpose: "IDENTITY" | "ACADEMIC" | null;
  busy?: boolean;
  disabled?: boolean;
  onSave: (code?: string) => Promise<void>;
}) {
  const { user } = useAuth(),
    { theme } = useAppearance();
  const [sent, setSent] = useState(false),
    [value, setValue] = useState(""),
    [error, setError] = useState("");
  const [sending, setSending] = useState(false),
    [wait, setWait] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (wait < 1) return;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  useEffect(() => {
    setValue("");
    setSent(false);
    setError("");
    setWait(0);
  }, [user?.id, purpose]);
  async function send() {
    if (lock.current || wait || busy || !purpose) return;
    lock.current = true;
    setError("");
    setSending(true);
    try {
      await api("/v1/account/profile-code", { method: "POST", body: JSON.stringify({ purpose }) });
      setSent(true);
      setValue("");
      setWait(60);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The code could not be sent. Try again.");
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  const note = { fontSize: 14, fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 21 };
  if (!purpose)
    return (
      <ToolButton
        label={busy ? "Saving…" : "Save changes"}
        disabled={busy || disabled}
        onPress={() => void onSave()}
      />
    );
  return (
    <View style={{ gap: 6, marginVertical: 12 }}>
      <Text style={note} accessibilityLiveRegion="polite">
        {sent
          ? "Enter the six-digit code sent to " +
            (user?.email || "your email") +
            ". It expires in 10 minutes."
          : "Verify this change with a one-time code sent to " + (user?.email || "your account email") + "."}
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={{ ...note, color: theme.error }}>
          {error}
        </Text>
      )}
      {sent && (
        <>
          <ToolField
            label="Email code"
            value={value}
            editable={!busy && !sending}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            onChangeText={(input) => setValue(input.replace(/\D/g, "").slice(0, 6))}
          />
          <ToolButton
            label={busy ? "Saving…" : "Verify and save"}
            disabled={disabled || busy || sending || value.length !== 6}
            onPress={() => void onSave(value)}
          />
        </>
      )}
      <ToolButton
        label={
          sending ? "Sending…" : !sent ? "Email me a code" : wait ? "Resend in " + wait + "s" : "Resend code"
        }
        disabled={disabled || busy || sending || wait > 0}
        secondary={sent}
        onPress={() => void send()}
      />
    </View>
  );
}
