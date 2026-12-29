import Constants from "expo-constants";
import { useLearningCapture } from '@/src/lib/learning-capture';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useAppearance } from '@/src/lib/appearance';
import { ToolButton } from './toolkit';
import { learningViewerHtml } from '@/src/lib/learning-viewer.generated';

// The HTML is packaged locally. Its base controls the origin of signed media reads.
const readerOrigin = Constants.expoConfig?.extra?.staging === true
  ? 'https://kampusone-api-staging.divine-haze-54eb.workers.dev'
  : 'https://mobile.kampusone.app';
const readerSource = { html: learningViewerHtml, baseUrl: readerOrigin + '/documents/' };
export function LearningDocument({ url, title, onRefresh }: { url: string; title: string; onRefresh?: () => void }) {
  const view = useRef<WebView>(null), { theme, isDark } = useAppearance();
  const [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  const protection=useLearningCapture('learning-document', true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    view.current?.injectJavaScript(`window.openLearningDocument(${JSON.stringify({ url, title, dark: isDark })});true;`);
  }, [ready, url, title, isDark]);
  useEffect(() => {
    if (ready || failed || protection==='pending') return;
    const timer = setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(timer);
  }, [ready, failed, revision, protection]);
  if(protection==="pending")return <View style={{flex:1,backgroundColor:theme.canvas}} />;
  if(protection==="denied")return <View style={{flex:1,justifyContent:"center",padding:24}}>
    <Text accessibilityRole="alert" style={{color:theme.text}}>Screen protection could not start. Close this reader and open it again.</Text>
  </View>;
  if (failed) return <View style={{ flex: 1, padding: 24, gap: 18, alignItems: 'center', justifyContent: 'center' }}>
    <Text accessibilityRole="alert" style={{ color: theme.textMuted, fontFamily: theme.font.body, textAlign: 'center', lineHeight: 22 }}>The document reader could not connect. Try again when you are online.</Text>
    <ToolButton secondary label="Retry document" onPress={() => { setReady(false); setFailed(false); setRevision(n => n + 1); onRefresh?.(); }} />
  </View>;
  return <WebView key={revision} ref={view} source={readerSource} style={{ flex: 1, backgroundColor: theme.canvas }} nestedScrollEnabled bounces={false} setBuiltInZoomControls={false} setDisplayZoomControls={false} javaScriptEnabled allowFileAccess={false} mixedContentMode="never" originWhitelist={[readerOrigin]} onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url === readerSource.baseUrl} onLoadStart={() => setReady(false)} onLoadEnd={() => view.current?.injectJavaScript("if(window.openLearningDocument)window.ReactNativeWebView.postMessage('ready');true;")} onError={() => setFailed(true)} onHttpError={() => setFailed(true)} onRenderProcessGone={() => { setReady(false); setRevision(n => n + 1); }} onMessage={event => {
    if (event.nativeEvent.data === 'ready') setReady(true);
    else if (event.nativeEvent.data === 'refresh-access') onRefresh?.();
  }} />;
}
