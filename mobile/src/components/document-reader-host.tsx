import Constants from "expo-constants";
import { useRef, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { receiveReaderMessage, getDocumentRead, getServerDocumentRead, subscribeDocumentRead, finishDocumentRead } from '@/src/lib/document-read-session';
import { studyReaderHtml } from '@/src/lib/study-reader.generated';
// The HTML is packaged locally. Its base controls the origin of signed media reads.
const readerOrigin = Constants.expoConfig?.extra?.staging === true
  ? 'https://kampusone-api-staging.divine-haze-54eb.workers.dev'
  : 'https://mobile.kampusone.app';
const studySource = { html:studyReaderHtml,baseUrl: readerOrigin + "/documents/" };
export function DocumentReaderHost() {
  const request = useSyncExternalStore(subscribeDocumentRead, getDocumentRead, getServerDocumentRead);
  const web = useRef<WebView>(null);
  if (!request) return null;
  const send=(data:object)=>{
    const method = 'type' in data && data.type === 'scan-result' ? 'completeCampusScan' :
      'type' in data && data.type === 'chunk-result' ? 'completeCampusChunk' : 'readCampusDocument';
    web.current?.injectJavaScript(`window.${method} && window.${method}(${JSON.stringify(data)});true;`);
  };
  return <View accessible={false} pointerEvents="none" style={{position:"absolute",height:1,width:1,opacity:0}}>
    <WebView key={request.id} ref={web} source={studySource} allowFileAccess={false} mixedContentMode="never"
      javaScriptEnabled originWhitelist={[readerOrigin]}
      onShouldStartLoadWithRequest={r => r.url === 'about:blank' || r.url === studySource.baseUrl}
      onLoadEnd={()=>{if(getDocumentRead()===request)send(request);}}
      onMessage={event=>receiveReaderMessage(request,event.nativeEvent.data,send)}
      onRenderProcessGone={()=>finishDocumentRead(request.id,undefined,'The document reader closed. Retry a smaller file.')}
      onError={()=>finishDocumentRead(request.id,undefined,'The document reader could not open. Retry your saved file.')} />
  </View>;
}
