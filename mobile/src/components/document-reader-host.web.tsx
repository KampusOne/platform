import { createElement, useEffect, useRef, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { receiveReaderMessage, getDocumentRead, getServerDocumentRead, subscribeDocumentRead } from '@/src/lib/document-read-session';
export function DocumentReaderHost() {
  const request = useSyncExternalStore(subscribeDocumentRead, getDocumentRead, getServerDocumentRead);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!request) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return;
      receiveReaderMessage(request,event.data,data=>frame.current?.contentWindow?.postMessage(data,window.location.origin));
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, [request]);
  if (!request) return null;
  return <View accessible={false} pointerEvents='none' style={{position:'absolute',height:1,width:1,opacity:0}}>
    {createElement('iframe', { key: request.id, ref: frame, onLoad:()=>frame.current?.contentWindow?.postMessage(request,window.location.origin), title: 'Private document reader', srcDoc: '<!doctype html><meta name="referrer" content="no-referrer"><script src="/documents/reader.js"></script>', style: { width: 1, height: 1, border: 0, position: 'absolute', opacity: 0 }, sandbox: 'allow-scripts allow-same-origin' })}
  </View>;
}
