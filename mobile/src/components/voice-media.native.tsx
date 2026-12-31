import { useRef } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { peerPage } from "../lib/voice-page";
import type { VoicePeer } from "../lib/voice-peer";

// An isolated local HTML document has a secure base URL for getUserMedia.
// Never navigate it to a remote page or grant file access.
const source = { html: peerPage, baseUrl: "https://voice.kampusone.invalid/" };
export function VoiceMedia({ peer }: { peer: VoicePeer }) {
  const view = useRef<WebView>(null);
  const fail = () => peer.onMessage('{"type":"failed"}', () => {});
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
    >
      <WebView
        ref={view}
        source={source}
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        domStorageEnabled={false}
        cacheEnabled={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mixedContentMode="never"
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) =>
          request.url === source.baseUrl || request.url === "about:blank"
        }
        onError={fail}
        onRenderProcessGone={fail}
        onMessage={(event) =>
          peer.onMessage(event.nativeEvent.data, (value) => {
            const command = JSON.stringify(value).replace(/[\u2028\u2029]/g, "");
            view.current?.injectJavaScript("window.kampusVoice(" + command + ");true;");
          })
        }
        style={{ width: 1, height: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
