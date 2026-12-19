import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useAppearance } from '@/src/lib/appearance';
import { ToolButton } from './toolkit';
import { learningViewerHtml } from '@/src/lib/learning-viewer.generated';

const readerSource = { html: learningViewerHtml, baseUrl: 'https://mobile.kampusone.app/documents/' };
export function LearningDocument({ url, title, onRefresh }: { url: string; title: string; onRefresh?: () => void }) {
  const view = useRef<WebView>(null), { theme, isDark } = useAppearance();
  const [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    view.current?.injectJavaScript(`window.openLearningDocument(${JSON.stringify({ url, title, dark: isDark })});true;`);
  }, [ready, url, title, isDark]);
  useEffect(() => {
    if (ready || failed) return;
    const timer = setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(timer);
  }, [ready, failed, revision]);
  if (failed) return <View style={{ flex: 1, padding: 24, gap: 18, alignItems: 'center', justifyContent: 'center' }}>
    <Text accessibilityRole="alert" style={{ color: theme.textMuted, fontFamily: theme.font.body, textAlign: 'center', lineHeight: 22 }}>The document reader could not connect. Try again when you are online.</Text>
    <ToolButton secondary label="Retry document" onPress={() => { setReady(false); setFailed(false); setRevision(n => n + 1); onRefresh?.(); }} />
  </View>;
  return <WebView key={revision} ref={view} source={readerSource} style={{ flex: 1, backgroundColor: theme.canvas }} nestedScrollEnabled bounces={false} setBuiltInZoomControls={false} setDisplayZoomControls={false} javaScriptEnabled allowFileAccess={false} mixedContentMode="never" originWhitelist={['https://mobile.kampusone.app']} onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url === readerSource.baseUrl} onLoadStart={() => setReady(false)} onLoadEnd={() => view.current?.injectJavaScript("if(window.openLearningDocument)window.ReactNativeWebView.postMessage('ready');true;")} onError={() => setFailed(true)} onHttpError={() => setFailed(true)} onRenderProcessGone={() => { setReady(false); setRevision(n => n + 1); }} onMessage={event => {
    if (event.nativeEvent.data === 'ready') setReady(true);
    else if (event.nativeEvent.data === 'refresh-access') onRefresh?.();
  }} />;
}
