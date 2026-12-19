import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { noteLines, noteDocument, plainNote } from "@/src/lib/notebook-document";
import { useInk } from "./kira-design";

export function NotePage({ value }: { value: string }) {
  const { ink, t } = useInk();
  return (
    <Text selectable style={{ color: ink, fontFamily: t.font.body, fontSize: 16, lineHeight: 26 }}>
      {noteLines(value).map(({ heading, spans }, i) => (
        <Text key={i} style={heading ? { fontFamily: t.font.displayStrong,
          fontSize: [16, 28, 23, 19][heading]!, lineHeight: [26, 38, 32, 28][heading]! } : null}>
          {i ? "\n" : ""}
          {spans.map((span, j) => (
            <Text key={j} style={[span.bold && { fontFamily: t.font.bold }, span.italic && { fontStyle: "italic" }]}>
              {span.text}
            </Text>
          ))}
        </Text>
      ))}
    </Text>
  );
}

export function NoteEditor({
  value, onChange, disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}) {
  const { t, muted, line, d } = useInk();
  const frame = useRef<HTMLIFrameElement>(null);
  // Keep the document and its selection alive while the parent saves each change.
  const current = useRef(value);
  const [source, setSource] = useState(() => ({ html: noteDocument(value, d) }));
  const theme = useRef(d);
  useEffect(() => {
    if (current.current === value && theme.current === d) return;
    current.current = value;
    theme.current = d;
    setSource({ html: noteDocument(value, d) });
  }, [value, d]);
  const receive = useCallback((data: string) => {
    if (disabled || typeof data !== "string") return;
    try {
      const msg = JSON.parse(data);
      if (msg?.type === "note" && typeof msg.value === "string" && msg.value.length <= 50000) {
        current.current = msg.value;
        onChange(msg.value);
      }
    } catch { /* Ignore messages unrelated to this document. */ }
  }, [disabled, onChange]);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    function listen(event: MessageEvent) {
      if (event.source === frame.current?.contentWindow) receive(event.data);
    }
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [receive]);
  const text = plainNote(value).trim();
  return (
    <View style={{ gap: 7 }}>
      <View pointerEvents={disabled ? "none" : "auto"} style={{
        height: 306, overflow: "hidden", borderRadius: 16, borderWidth: 1, borderColor: line,
      }}>
        {Platform.OS === "web" ? (
          <iframe ref={frame} title="Note editor" sandbox="allow-scripts" srcDoc={source.html}
            style={{ border: 0, height: "100%", width: "100%" }} />
        ) : (
          <WebView source={source} originWhitelist={["about:blank"]} allowFileAccess={false}
            onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
            onMessage={({ nativeEvent }) => receive(nativeEvent.data)}
            javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows={false}
            keyboardDisplayRequiresUserAction={false} nestedScrollEnabled />
        )}
      </View>
      <Text style={{ color: muted, fontFamily: t.font.medium, fontSize: 12 }}>
        {text ? text.split(/\s+/).length : 0} words
      </Text>
    </View>
  );
}
